// src/components/checker/advancedReportExport.ts
// Advanced report PDF (the "intelligent grader" report a teacher hands to a student / parent):
//   1. Overview — score, correct/partial/wrong counts, where the marks were lost (error profile, marks that were
//      easy to recover), concept mastery, strengths, focus areas, a study plan for next week.
//   2. Question summary table (paginates — never "continued" and cut).
//   3. One section per question, in paper order (not-attempted ones too, with their model answer): the student's
//      own answer cropped from the copy and shown large (full page width — answerRegions() finds where each answer
//      starts and ends), the marking points with what was expected / what the student wrote / why marks were lost,
//      step-wise analysis, the model answer and how to improve.
// Nothing is ever dropped for lack of room: text flows onto new pages. Plain Canvas (A4 at 150 dpi) + jsPDF.
// Requires solutions (session) + advice (sheet) from the advanced pipeline (migration 48); without them the
// report still has the marks, the crops and the marking points.

import { supabase } from "@/lib/supabaseClient";
import { BUCKET, countedTotal, signedUrls } from "./copyCheckerApi";
import type { CheckSession, CheckSheet, RubricQuestion } from "./copyCheckerApi";
import type {
  Advice, AdviceLeaf, GradedQuestion, PointGrade, Solutions, StepStatus,
} from "./AiGradeBreakdown";
import { ERROR_LABEL, STEP_LABEL, VERDICT_STYLE, effectiveMarks } from "./AiGradeBreakdown";
import { publishedMarksText, sheetTotal } from "./checkerExport";
import { REPORT_OVAL, drawOval, ringSize, variantFor } from "./reportOval";
import { fitPages } from "./reportSize";
import { safeList, safeText } from "./reportLanguage";
import { classAverage, observations, topicsToFocus, type ClassAverage } from "./reportSummary";
import { markedCopyPages } from "./markedCopyExport";
import { type Measure, type Slice, answerInkExtent, answerRegions, inkGridFromLuma, wrapText } from "./markedCopyLayout";

const W = 1240, H = 1754;             // A4 at 150 dpi
const PAGE_QUALITY = 0.88;
const P = 60;                          // side padding
const TOP = 64;                        // first line of every page
const BOTTOM = H - 84;                 // footer below this
const BODY_H = BOTTOM - TOP;
const CONTENT_W = W - 2 * P;

const SANS = "Inter, 'Segoe UI', Arial, sans-serif";
const F = {
  body: `25px ${SANS}`, bodyB: `600 25px ${SANS}`, small: `22px ${SANS}`, smallB: `600 22px ${SANS}`,
  label: `bold 21px ${SANS}`, h2: `bold 34px ${SANS}`, h1: `bold 40px ${SANS}`,
};
const LH = { body: 36, small: 31 };
// Soft, low-glare palette: muted text colours that still read clearly on paper (all ≥ 4.5:1 on white), pastel
// fills, and separate lighter BAR tints so long rows of bars don't glare.
const COL = {
  bg: "#FFFFFF", fg: "#1F2937", muted: "#5B6472", faint: "#9AA1AC", border: "#ECEEF1", panel: "#F6F7F9",
  green: "#2F7552", greenBg: "#F1F8F4", greenBorder: "#D3EADD",
  amber: "#9A5B13", amberBg: "#FDF8EF", amberBorder: "#F1E1C2",
  red: "#B23B34", redBg: "#FCF3F2", redBorder: "#F1D6D3",
  blue: "#335C9E", blueBg: "#F2F6FC", blueBorder: "#D6E2F3",
  violet: "#5E4A9E", violetBg: "#F6F4FB", violetBorder: "#E1DBF1",
};
const BAR = { track: "#EEF0F3", green: "#8CC7A6", amber: "#EBC07F", red: "#E9A39C", blue: "#9DB8E3", muted: "#C3C8D0" };
const barTint = (fg: string) => fg === COL.green ? BAR.green : fg === COL.amber ? BAR.amber : fg === COL.red ? BAR.red
  : fg === COL.blue ? BAR.blue : BAR.muted;
const STEP_COL: Record<StepStatus, string> = { correct: COL.green, partial: COL.amber, missing: COL.faint, wrong: COL.red };
const STEP_ICON: Record<StepStatus, string> = { correct: "✓", partial: "◐", missing: "○", wrong: "✗" };
const VERDICT_ICON = { full: "✓", mostly: "◐", partial: "◐", none: "✗" } as const;

type Ctx = CanvasRenderingContext2D;
type Status = "correct" | "partial" | "wrong" | "skipped";

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function classify(gq: GradedQuestion): Status {
  if (gq.counted === false || gq.not_attempted) return "skipped";
  const got = effectiveMarks(gq);
  if (got >= gq.max_marks * 0.95) return "correct";
  return got > 0 ? "partial" : "wrong";
}
const STATUS: Record<Status, { label: string; fg: string; bg: string }> = {
  correct: { label: "Correct", fg: COL.green, bg: COL.greenBg },
  partial: { label: "Partly correct", fg: COL.amber, bg: COL.amberBg },
  wrong: { label: "Needs work", fg: COL.red, bg: COL.redBg },
  skipped: { label: "Not attempted", fg: COL.muted, bg: COL.panel },
};

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
}

// ── Flow: writes top to bottom and opens a new page whenever the next thing doesn't fit ──

/** One finished page. `evidence` marks a page that shows the student's own writing (an answer crop or a
 *  submitted page), which is what has to stay readable when a heavy report is made to fit (reportSize.ts). */
export type ReportPage = { jpeg: string; evidence: boolean };

/** Only the page being written has a canvas. An A4 canvas at 150 dpi is 8 MB of pixels, and keeping all of
 *  them until the end cost 720 MB on a 64-page report; a finished page is now a JPEG string and its canvas is
 *  released before the next one is drawn on. */
class Flow {
  private done: ReportPage[] = [];
  private canvas: HTMLCanvasElement | null = null;
  ctx!: Ctx;
  y = TOP;
  evidence = false;
  readonly measure: Measure = (t, f) => { this.ctx.font = f; return this.ctx.measureText(t).width; };

  constructor(private readonly footerLeft: string) { this.page(); }

  page() {
    this.seal();
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    this.canvas = c;
    this.ctx = c.getContext("2d")!;
    this.ctx.fillStyle = COL.bg; this.ctx.fillRect(0, 0, W, H);
    this.ctx.textBaseline = "top"; this.ctx.textAlign = "left";
    this.y = TOP;
  }

  /** Footer, encode, release. */
  private seal() {
    const c = this.canvas;
    if (!c) return;
    footer(this.ctx, this.footerLeft);
    this.done.push({ jpeg: c.toDataURL("image/jpeg", PAGE_QUALITY), evidence: this.evidence });
    c.width = c.height = 0;
    this.canvas = null;
    this.evidence = false;
  }

  /** Every page, the last one included. The Flow cannot be written to afterwards. */
  finish(): ReportPage[] {
    this.seal();
    return this.done;
  }
  get room() { return BOTTOM - this.y; }
  get atTop() { return this.y <= TOP + 1; }
  ensure(h: number) { if (h > this.room && !this.atTop) this.page(); }
  gap(h: number) { if (!this.atTop) this.y += h; }

  /** Wrapped text, page breaks between lines — nothing is ever cut. */
  text(text: string, o: { font?: string; color?: string; x?: number; w?: number; lh?: number; prefix?: { text: string; color: string; font?: string } } = {}) {
    const font = o.font ?? F.body, lh = o.lh ?? LH.body, x = o.x ?? P;
    // room for the prefix ("✓", "1.", "+0.5") so the text never runs into it
    const indent = o.prefix ? Math.max(36, Math.ceil(this.measure(o.prefix.text, o.prefix.font ?? F.bodyB)) + 14) : 0;
    const lines = wrapText(text, (o.w ?? CONTENT_W - (x - P)) - indent, this.measure, font);
    lines.forEach((line, i) => {
      this.ensure(lh);
      if (i === 0 && o.prefix) {
        this.ctx.font = o.prefix.font ?? F.bodyB;
        this.ctx.fillStyle = o.prefix.color;
        this.ctx.fillText(o.prefix.text, x, this.y);
      }
      this.ctx.font = font; this.ctx.fillStyle = o.color ?? COL.fg;
      this.ctx.fillText(line, x + indent, this.y);
      this.y += lh;
    });
  }

  /** Coloured section label; keeps at least `keep` px of what follows on the same page. */
  label(text: string, fg: string, _bg: string, _border: string, keep = 2 * LH.body) {
    // clean heading: a short accent mark, the title, a hairline — no filled boxes
    this.ensure(52 + keep);
    roundRect(this.ctx, P, this.y + 9, 6, 24, 3, barTint(fg) === BAR.muted ? "#D5D9DF" : barTint(fg));
    this.ctx.font = F.label; this.ctx.fillStyle = fg;
    this.ctx.fillText(text.toUpperCase(), P + 18, this.y + 10);
    this.ctx.strokeStyle = COL.border; this.ctx.lineWidth = 1.5;
    this.ctx.beginPath(); this.ctx.moveTo(P, this.y + 46); this.ctx.lineTo(P + CONTENT_W, this.y + 46); this.ctx.stroke();
    this.y += 60;
  }

  /** Rounded chip at (x, y); returns its width. */
  chip(x: number, y: number, text: string, fg: string, bg: string, font = F.smallB) {
    this.ctx.font = font;
    const w = this.ctx.measureText(text).width + 28;
    roundRect(this.ctx, x, y, w, 40, 20, bg);
    this.ctx.fillStyle = fg;
    this.ctx.fillText(text, x + 14, y + 8);
    return w;
  }

  /** Horizontal bar: label left, bar in the middle, value right. */
  bar(label: string, frac: number, value: string, color: string) {
    this.ensure(48);
    const labelW = 430, valueW = 190, barX = P + labelW + 16, barW = CONTENT_W - labelW - valueW - 32;
    this.ctx.font = F.body; this.ctx.fillStyle = COL.fg;
    const shown = wrapText(label, labelW, this.measure, F.body)[0] ?? "";
    this.ctx.fillText(shown === label ? shown : `${shown.replace(/\s*\S*$/, "")}…`, P, this.y + 4, labelW);
    roundRect(this.ctx, barX, this.y + 12, barW, 16, 8, BAR.track);
    if (frac > 0) roundRect(this.ctx, barX, this.y + 12, Math.max(16, barW * Math.min(1, frac)), 16, 8, barTint(color));
    this.ctx.font = F.smallB; this.ctx.fillStyle = color; this.ctx.textAlign = "right";
    this.ctx.fillText(value, P + CONTENT_W, this.y + 6);
    this.ctx.textAlign = "left";
    this.y += 48;
  }

  /** A band of a page image at full content width; shrinks only to fit a page. */
  crop(img: HTMLImageElement, s: Slice, badge: string | null, badgeCol: string) {
    const sy = Math.round(s.top * img.naturalHeight);
    const sh = Math.max(1, Math.round((s.bottom - s.top) * img.naturalHeight));
    let scale = CONTENT_W / img.naturalWidth;
    if (sh * scale > BODY_H) scale = BODY_H / sh;                  // taller than a page: fit the page
    let h = Math.round(sh * scale);
    if (h > this.room) {
      if (this.room >= h * 0.8) { scale *= this.room / h; h = Math.floor(this.room); }  // a little smaller beats a new page
      else this.page();
    }
    const w = Math.round(img.naturalWidth * scale);
    const x = P + Math.round((CONTENT_W - w) / 2);
    this.evidence = true;
    this.ctx.drawImage(img, 0, sy, img.naturalWidth, sh, x, this.y, w, h);
    this.ctx.strokeStyle = "#D1D5DB"; this.ctx.lineWidth = 2;
    this.ctx.strokeRect(x, this.y, w, h);
    if (badge) {
      this.ctx.font = `bold 34px ${SANS}`;
      const bw = this.ctx.measureText(badge).width + 40;
      roundRect(this.ctx, x + w - bw - 14, this.y + 14, bw, 56, 28, "rgba(255,255,255,0.92)", badgeCol);
      this.ctx.fillStyle = badgeCol;
      this.ctx.fillText(badge, x + w - bw + 6, this.y + 25);
    }
    this.y += h + 14;
  }
}

/** The band cut down to where the student actually wrote (blank paper above / below dropped); null when the band
 * is blank. If the pixels can't be read, the band is kept as it is. */
function trimToInk(img: HTMLImageElement, s: Slice): Slice | null {
  try {
    const cols = 124;
    const k = cols / img.naturalWidth;
    const sy = s.top * img.naturalHeight, sh = (s.bottom - s.top) * img.naturalHeight;
    const rows = Math.max(1, Math.round(sh * k));
    const c = document.createElement("canvas");
    c.width = cols; c.height = rows;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    const luma = new Uint8ClampedArray(cols * rows);
    for (let i = 0; i < luma.length; i++) luma[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const f = (s.bottom - s.top) / rows;                 // page fraction per grid row
    // a cut-off run up to ~1.2% of the page tall at the bottom edge is the next answer's label;
    // 3 cells per row: a ruled margin line alone isn't writing
    const ext = answerInkExtent(inkGridFromLuma(luma, cols, rows, 1), Math.max(1, Math.round(0.012 / f)), 3);
    if (!ext) return null;
    // less than one written line (~1.5% of the page) is the edge of a neighbouring answer, not this one
    if ((ext.last - ext.first + 1) * f < 0.015) return null;
    const top = s.top + Math.max(0, ext.first - 3) * f;
    // never back into the next answer's label (one row more: its faint top edge may not have counted as ink)
    const endRow = ext.end < rows ? ext.end - 1 : rows;
    const bottom = s.top + Math.min(endRow, ext.last + 4) * f;
    const limit = s.top + endRow * f;
    return { page: s.page, top, bottom: Math.max(bottom, Math.min(limit, top + 0.05)) };
  } catch {
    return s;
  }
}

// ── Overview ──────────────────────────────────────────────────────

/** One line on how the paper was marked. The score behind it, how sure each answer was and what the
 *  second examiner found are the teacher's working, not the student's: they stay in the teacher's own
 *  view (AiGradeBreakdown) and never reach this report. A student reads their marks and why marks went;
 *  a number saying how much to trust those marks only invites an argument about them. */
function markingNote(f: Flow) {
  f.text("Every mark is tied to a point of the marking scheme and to the student's own words, which are quoted below.",
    { font: F.small, lh: LH.small, color: COL.muted });
  f.y += 16;
}

const TYPE_LABEL: Record<string, string> = {
  mcq: "Multiple choice", one_word: "One word / fill in", short: "Short answer", long: "Long answer",
  numerical: "Numericals", derivation: "Derivations", diagram: "Diagrams", case_based: "Case-based", assertion_reason: "Assertion–reason",
  descriptive: "Descriptive", definition: "Definitions",
};
const typeLabel = (t: string) => TYPE_LABEL[t] ?? (t.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()));

/** Marks by kind of question (MCQ, short, long, numericals…) — where the student is strong / weak as a test-taker. */
function sectionAnalysis(f: Flow, counted: GradedQuestion[], rubricQ: Map<string, RubricQuestion>) {
  const by = new Map<string, { got: number; max: number; n: number }>();
  for (const q of counted) {
    const t = rubricQ.get(q.q_no)?.answer_type || "";
    if (!t) continue;
    const e = by.get(t) ?? { got: 0, max: 0, n: 0 };
    e.got += q.not_attempted ? 0 : effectiveMarks(q); e.max += q.max_marks; e.n += 1;
    by.set(t, e);
  }
  if (by.size < 2) return;                                  // one kind only: the score above already says it
  f.label("Marks by type of question", COL.blue, COL.blueBg, COL.blueBorder, 3 * 48);
  for (const [t, e] of [...by.entries()].sort((a, b) => a[1].got / a[1].max - b[1].got / b[1].max)) {
    const pct = e.max ? e.got / e.max : 0;
    f.bar(`${typeLabel(t)} (${e.n} Q)`, pct, `${fmt(e.got)}/${fmt(e.max)} · ${Math.round(pct * 100)}%`,
      pct >= 0.75 ? COL.green : pct >= 0.5 ? COL.amber : COL.red);
  }
  f.y += 16;
}

/** Mistakes a student can fix next time without new learning (slips, missed steps / terms / units, misreading). */
const RECOVERABLE = new Set(["calculation", "incomplete", "keyword_missing", "presentation", "misread_question"]);

/** "Potential" and "Easy marks": the score this copy would have with the easy slips fixed, and which questions. */
function potentialTiles(f: Flow, total: number, paperMax: number, counted: GradedQuestion[], advice: Advice | null) {
  const easy = advice?.recoverable_marks ?? 0;
  if (!advice || easy <= 0 || paperMax <= 0) return;
  const qs = counted.filter(q => leafKeys(q).some(k => RECOVERABLE.has(String(advice.by_leaf[k]?.error_type || ""))))
    .map(q => `Q${q.q_no}`);
  const potential = Math.min(paperMax, total + easy);
  const { ctx } = f;
  const w = Math.floor((CONTENT_W - 16) / 2);
  const tile = (x: number, eyebrow: string, big: string, small: string) => {
    roundRect(ctx, x, f.y, w, 132, 14, COL.greenBg, COL.greenBorder);
    ctx.textAlign = "center"; ctx.fillStyle = COL.green;
    ctx.font = F.label; ctx.fillText(eyebrow, x + w / 2, f.y + 16);
    ctx.font = `bold 44px ${SANS}`; ctx.fillText(big, x + w / 2, f.y + 46);
    ctx.font = F.small; ctx.fillStyle = COL.muted;
    ctx.fillText(small, x + w / 2, f.y + 98, w - 32);
    ctx.textAlign = "left";
  };
  tile(P, "POTENTIAL SCORE", `${Math.round(potential / paperMax * 100)}%`, `${fmt(potential)} of ${fmt(paperMax)} with the easy slips fixed`);
  tile(P + w + 16, "EASY MARKS LOST", `+${fmt(easy)}`, qs.length ? qs.slice(0, 8).join(", ") + (qs.length > 8 ? "…" : "") : "slips, steps, key terms, units");
  f.y += 156;
}

function overview(f: Flow, session: CheckSession, sheet: CheckSheet, counted: GradedQuestion[], paperMax: number,
  advice: Advice | null, blind: boolean, rubricQ: Map<string, RubricQuestion>) {
  const { ctx } = f;
  ctx.fillStyle = COL.violet; ctx.font = F.label;
  ctx.fillText("ADVANCED REPORT · STEP-WISE CHECKING", P, f.y);
  ctx.fillStyle = COL.fg; ctx.font = F.h1;
  ctx.fillText(session.title, P, f.y + 34, CONTENT_W);
  ctx.fillStyle = COL.muted; ctx.font = F.body;
  ctx.fillText([session.class_grade && `Class ${session.class_grade}`, session.subject,
    new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })].filter(Boolean).join(" · "),
    P, f.y + 86, CONTENT_W);
  ctx.strokeStyle = COL.border; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(P, f.y + 136); ctx.lineTo(P + CONTENT_W, f.y + 136); ctx.stroke();
  f.y += 164;

  if (!blind) {
    ctx.fillStyle = COL.fg; ctx.font = `600 32px ${SANS}`;
    ctx.fillText(sheet.student_name, P, f.y, CONTENT_W);
    if (sheet.roll_no) {
      const nw = ctx.measureText(sheet.student_name).width;
      ctx.fillStyle = COL.muted; ctx.font = F.body;
      ctx.fillText(`Roll No. ${sheet.roll_no}`, P + nw + 24, f.y + 6);
    }
    f.y += 52;
  }

  if (REPORT_OVAL) f.y += 26;
  const total = sheetTotal(sheet) ?? 0;
  const totalStr = publishedMarksText(sheet) ?? fmt(total);   // one final number, never "17+2*"
  const pct = paperMax > 0 ? total / paperMax : 0;
  const scoreCol = pct >= 0.75 ? COL.green : pct >= 0.5 ? COL.amber : COL.red;
  ctx.font = `bold 88px ${SANS}`;
  const tw = ctx.measureText(totalStr).width;
  // The teacher's ring round the total. It is clearly bigger than the number — about twice the height of the
  // digits, with a gap at each end — so the number is set in from the margin by what the ring overhangs,
  // keeping the ring a full 16px inside the page margin (44px from the paper's edge) instead of on it.
  const ring = REPORT_OVAL ? ringSize(tw, 88) : null;
  const textX = ring ? P + ring.padX - 16 : P;
  if (ring) {
    // room above it for the student's name and below it for the progress bar, which the old, snugger
    // ring did not need
    drawOval(ctx, { x: textX - ring.padX, y: f.y - ring.padY + 4, w: ring.w, h: ring.h },
             variantFor(sheet.id, sheet.session_id));
  }
  ctx.fillStyle = COL.fg; ctx.font = `bold 88px ${SANS}`;
  ctx.fillText(totalStr, textX, f.y);
  ctx.fillStyle = COL.faint; ctx.font = `600 44px ${SANS}`;
  ctx.fillText(` / ${fmt(paperMax)} marks`, textX + tw + (ring ? ring.padX + 10 : 0), f.y + 38);
  ctx.textAlign = "right"; ctx.font = `bold 44px ${SANS}`; ctx.fillStyle = scoreCol;
  ctx.fillText(`${Math.round(pct * 100)}%`, P + CONTENT_W, f.y + 38);
  ctx.textAlign = "left";
  f.y += 112 + (ring ? 26 : 0);
  roundRect(ctx, P, f.y, CONTENT_W, 16, 8, BAR.track);
  if (pct > 0) roundRect(ctx, P, f.y, Math.max(16, CONTENT_W * Math.min(1, pct)), 16, 8, barTint(scoreCol));
  f.y += 44;

  const count = (s: Status) => counted.filter(q => classify(q) === s).length;
  const tiles = (["correct", "partial", "wrong", "skipped"] as Status[]).filter(s => s !== "skipped" || count(s) > 0);
  const tw2 = Math.floor((CONTENT_W - (tiles.length - 1) * 16) / tiles.length);
  tiles.forEach((s, i) => {
    const x = P + i * (tw2 + 16);
    roundRect(ctx, x, f.y, tw2, 100, 14, STATUS[s].bg, COL.border);
    ctx.fillStyle = STATUS[s].fg; ctx.textAlign = "center";
    ctx.font = `bold 44px ${SANS}`; ctx.fillText(String(count(s)), x + tw2 / 2, f.y + 12);
    ctx.font = F.smallB; ctx.fillText(STATUS[s].label, x + tw2 / 2, f.y + 66);
    ctx.textAlign = "left";
  });
  f.y += 124;

  potentialTiles(f, total, paperMax, counted, advice);
  markingNote(f);
  sectionAnalysis(f, counted, rubricQ);

  if (!advice) return;

  // where the marks were lost
  const profile = Object.entries(advice.error_profile || {})
    .filter(([t, v]) => t !== "none" && v && v.marks_lost > 0) as [keyof typeof ERROR_LABEL, { count: number; marks_lost: number }][];
  if (profile.length) {
    f.label("Where the marks were lost", COL.red, COL.redBg, COL.redBorder, 3 * 48);
    const lost = advice.marks_lost ?? profile.reduce((a, [, v]) => a + v.marks_lost, 0);
    if ((advice.recoverable_marks ?? 0) > 0) {
      f.text(`${fmt(advice.recoverable_marks!)} of the ${fmt(lost)} marks lost were easy to recover — slips, missing steps, key terms or units, not gaps in understanding.`,
        { font: F.bodyB, color: COL.fg });
      f.y += 10;
    }
    const most = Math.max(...profile.map(([, v]) => v.marks_lost));
    for (const [t, v] of profile.sort((a, b) => b[1].marks_lost - a[1].marks_lost)) {
      f.bar(ERROR_LABEL[t] ?? t, most ? v.marks_lost / most : 0,
        `−${fmt(v.marks_lost)} (${v.count} Q)`, t === "conceptual" ? COL.red : t === "not_attempted" ? COL.muted : COL.amber);
    }
    f.y += 16;
  }

  if (advice.concept_mastery?.length) {
    f.label("Concept mastery", COL.blue, COL.blueBg, COL.blueBorder, 3 * 48);
    for (const c of advice.concept_mastery) {
      const col = c.level === "strong" ? COL.green : c.level === "developing" ? COL.amber : COL.red;
      f.bar(c.concept, c.pct / 100, `${fmt(c.got)}/${fmt(c.max)} · ${Math.round(c.pct)}%`, col);
    }
    f.y += 16;
  }

  const strengths = safeList(advice.strengths);
  if (strengths.length) {
    f.label("Strengths", COL.green, COL.greenBg, COL.greenBorder);
    for (const s of strengths) f.text(s, { prefix: { text: "✓", color: COL.green } });
    f.y += 16;
  }
  const focus = safeList(advice.focus);
  if (focus.length) {
    f.label("Focus areas", COL.amber, COL.amberBg, COL.amberBorder);
    for (const s of focus) f.text(s, { prefix: { text: "→", color: COL.amber } });
    f.y += 16;
  }
  if (advice.study_plan?.length) {
    f.label("Study plan for next week", COL.violet, COL.violetBg, COL.violetBorder, 3 * LH.body);
    advice.study_plan.forEach((p, i) => {
      f.text(safeText(p.task), { font: F.bodyB, prefix: { text: `${i + 1}.`, color: COL.violet } });
      const why = safeText(p.why);
      if (why) f.text(why, { font: F.small, lh: LH.small, color: COL.muted, x: P + 36 });
      f.y += 8;
    });
  }
}

/** How the class did, and two or three things that actually happened on this paper.
 *
 *  Every number is arithmetic over the stored marks. The class average appears only once the session has
 *  enough graded copies to mean anything, and says how many it is drawn from, because "class average
 *  48%" with no denominator is a figure a parent cannot judge. */
function howItWent(f: Flow, counted: GradedQuestion[], total: number, paperMax: number,
                   cls: ClassAverage | null) {
  const pct = paperMax > 0 ? Math.round((total / paperMax) * 1000) / 10 : 0;
  f.label("How this paper went", COL.blue, COL.blueBg, COL.blueBorder, 3 * LH.body);
  f.text(`${fmt(total)} out of ${fmt(paperMax)} — ${pct}%.`, { font: F.bodyB });
  if (cls) {
    const d = Math.round((pct - cls.avgPct) * 10) / 10;
    const how = d > 0 ? `${d} above` : d < 0 ? `${Math.abs(d)} below` : "level with";
    f.text(`Class average ${cls.avgPct}% across ${cls.copies} checked copies — this paper is ${how} it.`,
      { color: COL.fg });
  }
  const obs = observations(counted);
  for (const o of obs) f.text(`${o.ref}: ${o.note}`, { prefix: { text: "•", color: COL.blue } });
  f.y += 16;
}

/** Topics to focus on — the concepts the marks actually went on, biggest first.
 *
 *  Omitted entirely when nothing qualifies: an empty card telling a student to "keep practising" is
 *  worse than no card. Concept names come from the advice already generated for this copy, so this
 *  section adds no model call and no cost. */
function topicsCard(f: Flow, counted: GradedQuestion[], advice: Advice | null) {
  const topics = topicsToFocus(counted, advice);
  if (!topics.length) return;
  f.label("Topics to focus on", COL.red, COL.redBg, COL.redBorder, 3 * LH.body);
  for (const t of topics) {
    f.text(`${t.concept} — ${fmt(t.marksLost)} ${t.marksLost === 1 ? "mark" : "marks"} (${t.refs.join(", ")})`,
      { font: F.bodyB, prefix: { text: "!", color: COL.red } });
  }
  f.y += 16;
}

// ── Question summary table ───────────────────────────────────────

function summaryTable(f: Flow, counted: GradedQuestion[], advice: Advice | null) {
  const cols = { q: P, marks: P + 110, status: P + 260, note: P + 500 };
  // The reliability column that used to sit on the right is gone: it is the teacher's working. The
  // width it took now goes to "what went wrong", which is what the student is here to read.
  const noteW = P + CONTENT_W - cols.note;
  const header = () => {
    f.ctx.fillStyle = COL.panel; f.ctx.fillRect(P, f.y, CONTENT_W, 44);
    f.ctx.fillStyle = COL.muted; f.ctx.font = F.label;
    f.ctx.fillText("Q", cols.q + 12, f.y + 11); f.ctx.fillText("MARKS", cols.marks, f.y + 11);
    f.ctx.fillText("RESULT", cols.status, f.y + 11); f.ctx.fillText("CONCEPT · WHAT WENT WRONG", cols.note, f.y + 11);
    f.y += 54;
  };
  f.page();
  f.ctx.fillStyle = COL.fg; f.ctx.font = F.h2; f.ctx.fillText("Question-wise summary", P, f.y); f.y += 60;
  header();
  for (const q of counted) {
    const st = classify(q);
    const leaves = leafKeys(q).map(k => advice?.by_leaf[k]).filter((a): a is AdviceLeaf => !!a);
    const concept = leaves.map(a => a.concept).filter(Boolean)[0];
    const errs = [...new Set(leaves.map(a => a.error_type).filter(t => t && t !== "none" && t !== "not_attempted"))]
      .map(t => ERROR_LABEL[t as keyof typeof ERROR_LABEL]);
    const note = [concept, errs.join(", ") || (st === "correct" ? "" : null), st !== "correct" && !errs.length ? shortFeedback(q) : null]
      .filter(Boolean).join(" · ");
    const lines = note ? wrapText(note, noteW, f.measure, F.small) : [];
    const rowH = Math.max(48, lines.length * LH.small + 14);
    if (rowH > f.room) { f.page(); header(); }
    f.ctx.fillStyle = COL.fg; f.ctx.font = F.bodyB; f.ctx.fillText(`Q${q.q_no}`, cols.q + 12, f.y + 6);
    f.ctx.font = F.body; f.ctx.fillText(q.not_attempted ? `— / ${fmt(q.max_marks)}` : `${fmt(effectiveMarks(q))} / ${fmt(q.max_marks)}`, cols.marks, f.y + 6);
    f.ctx.font = F.smallB; f.ctx.fillStyle = STATUS[st].fg; f.ctx.fillText(STATUS[st].label, cols.status, f.y + 8);
    f.ctx.font = F.small; f.ctx.fillStyle = COL.muted;
    lines.forEach((l, i) => f.ctx.fillText(l, cols.note, f.y + 8 + i * LH.small));
    f.y += rowH;
    f.ctx.strokeStyle = COL.border; f.ctx.lineWidth = 1.5;
    f.ctx.beginPath(); f.ctx.moveTo(P, f.y - 4); f.ctx.lineTo(P + CONTENT_W, f.y - 4); f.ctx.stroke();
  }
}

function shortFeedback(q: GradedQuestion): string {
  const t = (q.feedback || "").trim();
  if (!t || t === "See sub-part feedback") return "";
  return t.length > 140 ? `${t.slice(0, 137).replace(/\s+\S*$/, "")}…` : t;
}

/** Advice / solution keys of a question: its counted sub-parts, else the question itself. */
function leafKeys(q: GradedQuestion): string[] {
  const subs = q.has_subparts ? (q.subpart_grades || []).filter(s => s.counted !== false) : [];
  return subs.length ? subs.map(s => s.sub_id) : [q.q_no];
}

// ── Per-question sections ────────────────────────────────────────

function points(f: Flow, pts: PointGrade[]) {
  for (const p of pts) {
    const lost = p.marks_awarded < p.max_marks;
    const col = p.marks_awarded >= p.max_marks ? COL.green : p.marks_awarded > 0 ? COL.amber : COL.red;
    const icon = p.marks_awarded >= p.max_marks ? "✓" : VERDICT_ICON[p.verdict] ?? (p.marks_awarded > 0 ? "◐" : "✗");
    f.ensure(LH.body * 2);
    f.ctx.font = F.smallB; f.ctx.fillStyle = col; f.ctx.textAlign = "right";
    if (p.max_marks > 0) f.ctx.fillText(`${fmt(p.marks_awarded)}/${fmt(p.max_marks)}`, P + CONTENT_W, f.y + 3);
    f.ctx.textAlign = "left";
    f.text(p.text || p.expected || "Marking point", { font: F.bodyB, w: CONTENT_W - 110, prefix: { text: icon, color: col } });
    const sub = { font: F.small, lh: LH.small, x: P + 36 };
    if (p.expected && p.expected !== p.text) f.text(`Expected: ${p.expected}`, { ...sub, color: COL.muted });
    if (p.evidence) f.text(`Student wrote: ${p.evidence}`, { ...sub, color: COL.fg });
    const why = safeText(p.reason);
    if (lost && why) f.text(`Why marks were cut: ${why}`, { ...sub, color: COL.red });
    f.y += 10;
  }
}

function questionSection(f: Flow, q: GradedQuestion, rq: RubricQuestion | undefined, regions: Slice[],
  images: Map<number, HTMLImageElement>, solutions: Solutions | null, advice: Advice | null) {
  // start on a fresh page unless most of this one is still free
  // (a not-attempted question is only a header + model answer, so it just needs room for that)
  if (f.room < (q.not_attempted ? 460 : BODY_H * 0.55)) f.page(); else f.gap(24);
  const st = classify(q);
  const got = effectiveMarks(q);
  const keys = leafKeys(q);
  const leaves = keys.map(k => advice?.by_leaf[k]);

  // header
  roundRect(f.ctx, P, f.y, CONTENT_W, 76, 14, STATUS[st].bg);
  f.ctx.fillStyle = COL.fg; f.ctx.font = F.h2; f.ctx.fillText(`Question ${q.q_no}`, P + 24, f.y + 20);
  f.ctx.textAlign = "right"; f.ctx.fillStyle = STATUS[st].fg;
  f.ctx.fillText(q.not_attempted ? `— / ${fmt(q.max_marks)}` : `${fmt(got)} / ${fmt(q.max_marks)}`, P + CONTENT_W - 24, f.y + 20);
  f.ctx.textAlign = "left";
  f.y += 90;
  let cx = P;
  cx += f.chip(cx, f.y, STATUS[st].label, STATUS[st].fg, STATUS[st].bg) + 10;
  const concept = leaves.map(a => a?.concept).find(Boolean);
  if (concept) cx += f.chip(cx, f.y, concept, COL.blue, COL.blueBg) + 10;
  const errs = [...new Set(leaves.map(a => a?.error_type).filter(t => t && t !== "none" && t !== "not_attempted"))];
  for (const e of errs) if (cx < P + CONTENT_W - 260) cx += f.chip(cx, f.y, ERROR_LABEL[e as keyof typeof ERROR_LABEL], COL.red, COL.redBg) + 10;
  f.y += 56;

  const mcq = !q.has_subparts && rq?.answer_type === "mcq" ? mcqOptions(rq, q) : null;
  if (mcq) {
    if (mcq.stem) f.text(mcq.stem, { font: F.body, color: COL.muted });
    f.y += 6;
    optionList(f, mcq);
    f.y += 12;
  } else if (rq?.question_text?.trim()) {
    f.text(rq.question_text.trim(), { font: F.body, color: COL.muted });
    f.y += 12;
  }

  // the student's answer, large
  if (!q.not_attempted) {
    const onCopy = regions.filter(s => images.has(s.page));
    const trimmed = onCopy.map(s => trimToInk(images.get(s.page)!, s)).filter((s): s is Slice => !!s);
    const shown = trimmed.length ? trimmed : onCopy;          // all blank: still show where the answer should be
    f.label("Student's answer", COL.muted, COL.panel, COL.border, 400);
    if (shown.length) {
      shown.forEach((s, i) => f.crop(images.get(s.page)!, s, i === 0 ? `${fmt(got)}/${fmt(q.max_marks)}` : null, STATUS[st].fg));
      if (shown.length > 1) f.text(`Answer continues across ${shown.length} pages of the copy.`, { font: F.small, lh: LH.small, color: COL.faint });
    } else {
      f.text("The checker could not locate this answer on the copy's pages.", { font: F.small, lh: LH.small, color: COL.faint });
    }
    f.y += 14;
  }

  // marking
  const subs = q.has_subparts ? (q.subpart_grades || []).filter(s => s.counted !== false) : [];
  const anyPoints = subs.length ? subs.some(s => s.points?.length) : !!q.points?.length;
  if (!q.not_attempted && (anyPoints || q.feedback || subs.length)) {
    f.label("How it was marked", COL.fg, COL.panel, COL.border);
    if (subs.length) {
      for (const s of subs) {
        const rs = rq?.subparts?.find(x => x.sub_id === s.sub_id);
        f.ensure(LH.body * 3);
        f.text(`Part ${s.sub_id} — ${fmt(s.marks_awarded)}/${fmt(s.max_marks)}`, { font: `bold 27px ${SANS}`, color: COL.fg });
        if (rs?.text?.trim()) f.text(rs.text.trim(), { font: F.small, lh: LH.small, color: COL.muted });
        if (s.points?.length) points(f, s.points);
        else if (s.feedback) f.text(s.feedback, { color: COL.fg });
        f.y += 10;
      }
    } else if (q.points?.length) {
      points(f, q.points);
    }
    // Scrubbed as it is drawn, not in the database: a report stored before the backend guard existed
    // keeps its wording on disk (that is what the marking said) but must not print it now.
    const feedback = safeText(q.feedback);
    if (feedback && feedback !== "See sub-part feedback") f.text(feedback, { color: COL.muted, font: F.small, lh: LH.small });
    if (q.teacher_note?.trim()) f.text(`Teacher: ${q.teacher_note.trim()}`, { font: F.bodyB, color: COL.red });
    f.y += 12;
  }

  // what a full-mark answer needed: the points not fully met, with the marks each would have added
  const missedPts = (subs.length ? subs.flatMap(s => (s.points || []).map(p => ({ p, part: s.sub_id }))) : (q.points || []).map(p => ({ p, part: "" })))
    .filter(({ p }) => p.marks_awarded < p.max_marks);
  if (!q.not_attempted && missedPts.length) {
    const gain = missedPts.reduce((a, { p }) => a + (p.max_marks - p.marks_awarded), 0);
    f.label(`For full marks (+${fmt(gain)})`, COL.green, COL.greenBg, COL.greenBorder);
    for (const { p, part } of missedPts) {
      const what = (p.expected || p.text || "").trim();
      if (!what) continue;
      f.text(`${part ? `(${part}) ` : ""}${what}`, { prefix: { text: `+${fmt(p.max_marks - p.marks_awarded)}`, color: COL.green, font: F.smallB } });
    }
    f.y += 12;
  }

  // step-wise analysis
  const withSteps = keys.map((k, i) => ({ k, a: leaves[i] })).filter(x => x.a?.steps?.length);
  if (withSteps.length) {
    f.label("Step-wise analysis", COL.violet, COL.violetBg, COL.violetBorder);
    for (const { k, a } of withSteps) {
      if (withSteps.length > 1 || keys.length > 1) f.text(`Part ${k}`, { font: F.bodyB });
      for (const s of a!.steps!) {
        f.text(`${s.step} — ${STEP_LABEL[s.status]}`, { font: F.bodyB, color: COL.fg, prefix: { text: STEP_ICON[s.status], color: STEP_COL[s.status] } });
        const stepNote = safeText(s.note);
        if (stepNote) f.text(stepNote, { font: F.small, lh: LH.small, color: COL.muted, x: P + 36 });
        f.y += 6;
      }
    }
    f.y += 12;
  }

  // model answer
  const sols = keys.map(k => ({ k, s: solutions?.by_leaf[k]?.solution?.trim() })).filter(x => x.s);
  if (sols.length) {
    f.label("Model answer", COL.blue, COL.blueBg, COL.blueBorder);
    for (const { k, s } of sols) {
      if (sols.length > 1) f.text(`Part ${k}`, { font: F.bodyB, color: COL.blue });
      richText(f, s!);
      f.y += 10;
    }
    f.y += 8;
  }

  // how to improve
  const fixes = safeList(leaves.flatMap(a => a?.fixes || []));
  const enc = safeList(leaves.map(a => a?.encouragement));
  if (fixes.length || enc.length) {
    f.label("How to improve", COL.amber, COL.amberBg, COL.amberBorder);
    for (const x of fixes) f.text(x, { prefix: { text: "→", color: COL.amber } });
    for (const e of enc) f.text(e, { color: COL.green, font: `italic 25px ${SANS}` });
  }
}

// ── Model answers: text with "| a | b |" tables (journal entries, ledger accounts, data tables) drawn as tables ──

const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim().replace(/\*\*/g, ""));
const isRule = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** Splits text into plain paragraphs and tables (2+ consecutive lines with 2+ "|" cells). */
export function richBlocks(text: string): ({ kind: "text"; text: string } | { kind: "table"; rows: string[][] })[] {
  const out: ({ kind: "text"; text: string } | { kind: "table"; rows: string[][] })[] = [];
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const isRow = (l: string) => (l.match(/\|/g) || []).length >= 2;
    if (isRow(lines[i]) && i + 1 < lines.length && isRow(lines[i + 1])) {
      const rows: string[][] = [];
      while (i < lines.length && isRow(lines[i])) { if (!isRule(lines[i])) rows.push(cellsOf(lines[i])); i += 1; }
      const n = Math.max(...rows.map(r => r.length));
      out.push({ kind: "table", rows: rows.map(r => [...r, ...Array(n - r.length).fill("")]) });
    } else {
      const last = out[out.length - 1];
      if (last && last.kind === "text") last.text += `\n${lines[i]}`;
      else out.push({ kind: "text", text: lines[i] });
      i += 1;
    }
  }
  return out.filter(b => b.kind === "table" || b.text.trim());
}

function table(f: Flow, rows: string[][]) {
  const n = rows[0]?.length || 0;
  if (!n) return;
  const font = F.small, lh = LH.small, pad = 10;
  // width by content: amount columns stay narrow, the particulars column gets the rest
  const want = Array.from({ length: n }, (_, c) => Math.min(520, Math.max(90, ...rows.map(r => f.measure(r[c] || "", font) + 2 * pad))));
  const scale = Math.min(1, CONTENT_W / want.reduce((a, b) => a + b, 0));
  const widths = want.map(w => w * scale);
  const widest = widths.indexOf(Math.max(...widths));          // the particulars column gets the spare width
  widths[widest] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const wrapped = rows.map((r, ri) => r.map((t, c) => wrapText(t, widths[c] - 2 * pad, f.measure, ri === 0 ? F.smallB : font)));
  const heights = wrapped.map(cells => Math.max(1, ...cells.map(c => c.length)) * lh + 2 * pad - 6);
  const total = heights.reduce((a, b) => a + b, 0);
  if (total <= BODY_H) f.ensure(total);                          // a table that fits a page is never split
  rows.forEach((r, ri) => {
    const cells = wrapped[ri];
    const h = heights[ri];
    f.ensure(h);
    if (ri === 0) { f.ctx.fillStyle = COL.panel; f.ctx.fillRect(P, f.y, CONTENT_W, h); }
    let x = P;
    cells.forEach((lines, c) => {
      const numeric = ri > 0 && /^[₹\s\d,.()-]+$/.test(r[c]) && r[c].trim() !== "";
      f.ctx.font = ri === 0 ? F.smallB : font; f.ctx.fillStyle = ri === 0 ? COL.muted : COL.fg;
      f.ctx.textAlign = numeric ? "right" : "left";
      lines.forEach((l, li) => f.ctx.fillText(l, numeric ? x + widths[c] - pad : x + pad, f.y + pad - 3 + li * lh));
      f.ctx.textAlign = "left";
      x += widths[c];
    });
    f.ctx.strokeStyle = "#DADDE2"; f.ctx.lineWidth = 1.2;
    f.ctx.strokeRect(P, f.y, CONTENT_W, h);
    x = P;
    for (let c = 0; c < n - 1; c++) { x += widths[c]; f.ctx.beginPath(); f.ctx.moveTo(x, f.y); f.ctx.lineTo(x, f.y + h); f.ctx.stroke(); }
    f.y += h;
  });
  f.y += 12;
}

/** A model answer: paragraphs as text, tables as tables. */
function richText(f: Flow, text: string) {
  for (const b of richBlocks(text)) {
    if (b.kind === "table") table(f, b.rows);
    else f.text(b.text.trim(), { color: COL.fg });
  }
}

// ── MCQ: the options, the key's answer and the student's choice ──

interface Mcq { stem: string; options: { letter: string; text: string }[]; correct: string | null; chosen: string | null }

const OPTION_RE = /(?:^|\s)\(?([a-dA-D])\)\s*([\s\S]+?)(?=\s+\(?[a-dA-D]\)\s|$)/g;
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) || []));
function overlap(a: string, b: string): number {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  A.forEach(w => { if (B.has(w)) n += 1; });
  return n / Math.max(A.size, B.size);
}

/** Options read from the question text ("(a) … (b) …"); null when there aren't at least two. */
export function mcqOptions(rq: RubricQuestion, q: GradedQuestion): Mcq | null {
  const text = (rq.question_text || "").trim();
  const options = [...text.matchAll(OPTION_RE)].map(m => ({ letter: m[1].toLowerCase(), text: m[2].trim().replace(/[.;,]$/, "") }));
  if (options.length < 2 || new Set(options.map(o => o.letter)).size !== options.length) return null;
  const first = text.search(/(?:^|\s)\(?[a-dA-D]\)\s/);
  const stem = first > 0 ? text.slice(0, first).trim() : "";
  const keyText = (rq.points?.[0]?.expected || "").trim();
  const keyLabel = keyText.match(/^\(?\s*(?:option\s*)?([a-d])\s*[).:]/i)?.[1]?.toLowerCase();
  const correct = (rq.correct_option || keyLabel || "").toLowerCase() || null;
  const said = (q.student_answer_summary || q.points?.[0]?.evidence || "").trim();
  let chosen = said.match(/^\(?\s*(?:option\s*)?([a-d])\s*[).:]/i)?.[1]?.toLowerCase() ?? null;
  if (!chosen && said) {
    const best = options.map(o => ({ o, s: overlap(said, o.text) })).sort((a, b) => b.s - a.s)[0];
    if (best && best.s >= 0.6) chosen = best.o.letter;
  }
  return { stem, options, correct: options.some(o => o.letter === correct) ? correct : null, chosen };
}

function optionList(f: Flow, m: Mcq) {
  for (const o of m.options) {
    const isKey = o.letter === m.correct, isMine = o.letter === m.chosen;
    const col = isKey ? COL.green : isMine ? COL.red : COL.muted;
    const tag = isKey && isMine ? "  ✓ correct · student's answer" : isKey ? "  ✓ correct" : isMine ? "  ✗ student's answer" : "";
    const lines = wrapText(`${o.text}${tag}`, CONTENT_W - 76, f.measure, isKey || isMine ? F.bodyB : F.body);
    const h = lines.length * LH.body + 12;
    f.ensure(h);
    if (isKey || isMine) roundRect(f.ctx, P, f.y - 2, CONTENT_W, h, 10, isKey ? COL.greenBg : COL.redBg);
    f.ctx.font = F.smallB; f.ctx.fillStyle = col;
    f.ctx.fillText(o.letter.toUpperCase(), P + 18, f.y + 6);
    f.ctx.font = isKey || isMine ? F.bodyB : F.body; f.ctx.fillStyle = isKey || isMine ? col : COL.fg;
    lines.forEach((l, i) => f.ctx.fillText(l, P + 56, f.y + 4 + i * LH.body));
    f.y += h + 4;
  }
}

/** The copy as the student handed it in, one page per sheet, so every crop above can be checked in context. */
function appendix(f: Flow, images: Map<number, HTMLImageElement>, count: number) {
  for (let i = 0; i < count; i++) {
    const img = images.get(i);
    if (!img) continue;
    f.page();
    f.ctx.fillStyle = COL.faint; f.ctx.font = F.label;
    f.ctx.fillText(`SUBMITTED PAGES · PAGE ${i + 1} OF ${count}`, P, f.y);
    f.y += 44;
    const scale = Math.min(CONTENT_W / img.naturalWidth, (BOTTOM - f.y) / img.naturalHeight);
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const x = P + Math.round((CONTENT_W - w) / 2);
    f.evidence = true;
    f.ctx.drawImage(img, x, f.y, w, h);
    f.ctx.strokeStyle = "#D5D9DF"; f.ctx.lineWidth = 2; f.ctx.strokeRect(x, f.y, w, h);
    f.y += h;
  }
}

/** The rule and the report's name at the foot of a page. "Page i of N" is added to the PDF afterwards
 *  (stampPageNumbers): N is not known until the last page is finished, and by then the canvases are gone. */
function footer(ctx: Ctx, left: string) {
  ctx.strokeStyle = COL.border; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(P, H - 64); ctx.lineTo(W - P, H - 64); ctx.stroke();
  ctx.font = `20px ${SANS}`; ctx.fillStyle = COL.faint; ctx.textBaseline = "top";
  ctx.textAlign = "left"; ctx.fillText(left, P, H - 50, CONTENT_W - 200);
}

/** Same place, size and colour as the rest of the footer: 20 px on a 150 dpi page is 9.6 pt. */
function stampPageNumbers(pdf: import("jspdf").jsPDF, pages: number) {
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9.6);
  pdf.setTextColor(154, 161, 172);
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.text(`Page ${i} of ${pages}`, ((W - P) * 210) / W, ((H - 50) * 297) / H, { align: "right", baseline: "top" });
  }
}

// ── Main builder ──────────────────────────────────────────────────

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

export async function buildAdvancedReportPdf(
  session: CheckSession, sheet: CheckSheet,
  solutions: Solutions | null, advice: Advice | null,
  opts: { urls: Record<string, string>; blind: boolean;
          /** The session's other copies, for the class average. Omitted = no average shown. */
          classSheets?: CheckSheet[] },
): Promise<Blob> {
  const r = sheet.ai_result;
  if (!r) throw new Error("This copy has not been checked yet.");
  const { jsPDF } = await import("jspdf");

  const paperMax = session.rubric ? countedTotal(session.rubric) : (r.max_marks || 0);
  const all = r.graded_questions || [];
  const counted = all.filter(q => q.counted !== false);

  const pagePaths = markedCopyPages(sheet);
  const missing = pagePaths.filter(p => !opts.urls[p]);
  const urls = missing.length ? { ...opts.urls, ...(await signedUrls(missing)) } : opts.urls;
  const images = new Map<number, HTMLImageElement>();
  await Promise.all(pagePaths.map(async (p, i) => {
    if (urls[p]) { try { images.set(i, await loadImage(urls[p])); } catch { /* that page's crops are skipped */ } }
  }));
  const regions = answerRegions(all, pagePaths.length);
  const rubricQ = new Map((session.rubric?.questions || []).map(q => [q.q_no, q] as const));

  const f = new Flow([session.title, opts.blind ? null : sheet.student_name].filter(Boolean).join(" · "));
  overview(f, session, sheet, counted, paperMax, advice, opts.blind, rubricQ);
  howItWent(f, counted, sheetTotal(sheet) ?? 0, paperMax, classAverage(opts.classSheets || [], paperMax));
  topicsCard(f, counted, advice);
  summaryTable(f, counted, advice);
  all.forEach((q, i) => {
    if (q.counted === false) return;
    questionSection(f, q, rubricQ.get(q.q_no), regions[i], images, solutions, advice);
  });
  appendix(f, images, pagePaths.length);
  const pages = await fitPages(f.finish());     // unchanged unless the report would not fit (reportSize.ts)

  const pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a4" });
  pages.forEach((jpeg, i) => {
    if (i) pdf.addPage("a4", "p");
    pdf.addImage(jpeg, "JPEG", 0, 0, 210, 297);
  });
  stampPageNumbers(pdf, pages.length);
  return pdf.output("blob");
}

export function advancedReportFileName(session: CheckSession, sheet: CheckSheet, blind: boolean): string {
  const clean = (t: string) => t.replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 50);
  const who = blind ? "student" : clean(sheet.student_name) || "student";
  return `${clean(session.title) || "check"}_${who}_report.pdf`;
}

export async function downloadAdvancedReport(
  session: CheckSession, sheet: CheckSheet,
  solutions: Solutions | null, advice: Advice | null,
  opts: { urls: Record<string, string>; blind: boolean;
          /** The session's other copies, for the class average. Omitted = no average shown. */
          classSheets?: CheckSheet[] },
): Promise<void> {
  const blob = await buildAdvancedReportPdf(session, sheet, solutions, advice, opts);
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  if (!uid) throw new Error("Please log in again.");
  const folder = `${uid}/${session.id}/${sheet.id}/rendered`;
  const path = `${folder}/report_${Date.now()}.pdf`;
  const store = supabase.storage.from(BUCKET);
  const { error } = await store.upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(error.message);
  // keep only the newest report of this sheet (the marked copy, marked_<ts>.pdf, is left alone)
  const { data: old } = await store.list(folder);
  const stale = (old || []).map(f => `${folder}/${f.name}`).filter(p => p !== path && /\/report_\d+\.pdf$/.test(p));
  if (stale.length) await store.remove(stale);
  const { data: signed, error: signError } = await store.createSignedUrl(path, 600, {
    download: advancedReportFileName(session, sheet, opts.blind),
  });
  if (signError || !signed?.signedUrl) throw new Error(signError?.message || "Could not create the download link.");
  window.location.assign(signed.signedUrl);
}

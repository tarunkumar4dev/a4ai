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
  Advice, AdviceLeaf, CopyReliability, GradedQuestion, PointGrade, Reliability, SecondCheck, Solutions, StepStatus,
} from "./AiGradeBreakdown";
import { ERROR_LABEL, RELIABILITY_STYLE, STEP_LABEL, VERDICT_STYLE, effectiveMarks } from "./AiGradeBreakdown";
import { marksText, sheetTotal } from "./checkerExport";
import { markedCopyPages } from "./markedCopyExport";
import { type Measure, type Slice, answerInkExtent, answerRegions, inkGridFromLuma, wrapText } from "./markedCopyLayout";

const W = 1240, H = 1754;             // A4 at 150 dpi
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
const COL = {
  bg: "#FFFFFF", fg: "#111827", muted: "#4B5563", faint: "#9CA3AF", border: "#E5E7EB", panel: "#F3F4F6",
  green: "#047857", greenBg: "#ECFDF5", greenBorder: "#A7F3D0",
  amber: "#B45309", amberBg: "#FFFBEB", amberBorder: "#FDE68A",
  red: "#DC2626", redBg: "#FEF2F2", redBorder: "#FECACA",
  blue: "#1D4ED8", blueBg: "#EFF6FF", blueBorder: "#BFDBFE",
  violet: "#6D28D9", violetBg: "#F5F3FF", violetBorder: "#DDD6FE",
};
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

class Flow {
  pages: HTMLCanvasElement[] = [];
  ctx!: Ctx;
  y = TOP;
  readonly measure: Measure = (t, f) => { this.ctx.font = f; return this.ctx.measureText(t).width; };

  constructor() { this.page(); }

  page() {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    this.ctx = c.getContext("2d")!;
    this.ctx.fillStyle = COL.bg; this.ctx.fillRect(0, 0, W, H);
    this.ctx.textBaseline = "top"; this.ctx.textAlign = "left";
    this.pages.push(c);
    this.y = TOP;
  }
  get room() { return BOTTOM - this.y; }
  get atTop() { return this.y <= TOP + 1; }
  ensure(h: number) { if (h > this.room && !this.atTop) this.page(); }
  gap(h: number) { if (!this.atTop) this.y += h; }

  /** Wrapped text, page breaks between lines — nothing is ever cut. */
  text(text: string, o: { font?: string; color?: string; x?: number; w?: number; lh?: number; prefix?: { text: string; color: string; font?: string } } = {}) {
    const font = o.font ?? F.body, lh = o.lh ?? LH.body, x = o.x ?? P;
    const indent = o.prefix ? 36 : 0;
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
  label(text: string, fg: string, bg: string, border: string, keep = 2 * LH.body) {
    this.ensure(48 + keep);
    roundRect(this.ctx, P, this.y, CONTENT_W, 40, 8, bg, border);
    this.ctx.font = F.label; this.ctx.fillStyle = fg;
    this.ctx.fillText(text.toUpperCase(), P + 16, this.y + 10);
    this.y += 54;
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
    roundRect(this.ctx, barX, this.y + 10, barW, 20, 10, "#E5E7EB");
    if (frac > 0) roundRect(this.ctx, barX, this.y + 10, Math.max(20, barW * Math.min(1, frac)), 20, 10, color);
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

const REL_COL: Record<Reliability["level"], { fg: string; bg: string; border: string }> = {
  high: { fg: COL.green, bg: COL.greenBg, border: COL.greenBorder },
  medium: { fg: COL.amber, bg: COL.amberBg, border: COL.amberBorder },
  low: { fg: COL.red, bg: COL.redBg, border: COL.redBorder },
};

/** How far the marking can be trusted: score, how many answers are reliable, what the second examiner found. */
function reliabilityPanel(f: Flow, r: CopyReliability | null) {
  if (!r || r.score == null || !r.level) return;
  const c = REL_COL[r.level];
  f.label("How reliable is this marking", c.fg, c.bg, c.border, 3 * LH.body);
  f.text(`Marking reliability ${r.score}/100 — ${RELIABILITY_STYLE[r.level].label.toLowerCase()}.`, { font: F.bodyB, color: c.fg });
  f.text(`${r.questions.high} answers reliable · ${r.questions.medium} fairly reliable · ${r.questions.low} marked "check this" for the teacher.`,
    { color: COL.fg });
  const sc = r.second_check;
  if (sc?.checked) {
    f.text(`A second AI examiner independently re-marked the ${sc.checked} answer${sc.checked === 1 ? "" : "s"} most likely to be disputed: `
      + `agreed on ${sc.agreed}${sc.disagreed ? `, differed on ${sc.disagreed} (sent to the teacher; marks not changed)` : ""}.`, { color: COL.fg });
  }
  f.text("Every mark is tied to a point of the marking scheme and to the student's own words, which are quoted below. "
    + "Reliability goes down for unclear handwriting, borderline points, an estimated marking split or any automatic-check mismatch.",
    { font: F.small, lh: LH.small, color: COL.muted });
  f.y += 16;
}

const TYPE_LABEL: Record<string, string> = {
  mcq: "Multiple choice", one_word: "One word / fill in", short: "Short answer", long: "Long answer",
  numerical: "Numericals", derivation: "Derivations", diagram: "Diagrams", case_based: "Case-based", assertion_reason: "Assertion–reason",
};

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
    f.bar(`${TYPE_LABEL[t] ?? t.replace(/_/g, " ")} (${e.n} Q)`, pct, `${fmt(e.got)}/${fmt(e.max)} · ${Math.round(pct * 100)}%`,
      pct >= 0.75 ? COL.green : pct >= 0.5 ? COL.amber : COL.red);
  }
  f.y += 16;
}

function overview(f: Flow, session: CheckSession, sheet: CheckSheet, counted: GradedQuestion[], paperMax: number,
  advice: Advice | null, blind: boolean, rubricQ: Map<string, RubricQuestion>) {
  const { ctx } = f;
  roundRect(ctx, P, f.y, CONTENT_W, 150, 16, COL.violetBg, COL.violetBorder);
  ctx.fillStyle = COL.violet; ctx.font = F.label;
  ctx.fillText("ADVANCED REPORT · STEP-WISE CHECKING", P + 28, f.y + 22);
  ctx.fillStyle = COL.fg; ctx.font = F.h1;
  ctx.fillText(session.title, P + 28, f.y + 56, CONTENT_W - 56);
  ctx.fillStyle = COL.muted; ctx.font = F.body;
  ctx.fillText([session.class_grade && `Class ${session.class_grade}`, session.subject].filter(Boolean).join(" · "),
    P + 28, f.y + 106, CONTENT_W - 56);
  f.y += 178;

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

  const total = sheetTotal(sheet) ?? 0;
  const totalStr = marksText(sheet) ?? fmt(total);
  const pct = paperMax > 0 ? total / paperMax : 0;
  const scoreCol = pct >= 0.75 ? COL.green : pct >= 0.5 ? COL.amber : COL.red;
  ctx.fillStyle = scoreCol; ctx.font = `bold 96px ${SANS}`;
  ctx.fillText(totalStr, P, f.y);
  const tw = ctx.measureText(totalStr).width;
  ctx.fillStyle = COL.muted; ctx.font = `bold 46px ${SANS}`;
  ctx.fillText(` / ${fmt(paperMax)}`, P + tw, f.y + 40);
  ctx.textAlign = "right"; ctx.font = `bold 46px ${SANS}`; ctx.fillStyle = scoreCol;
  ctx.fillText(`${Math.round(pct * 100)}%`, P + CONTENT_W, f.y + 40);
  ctx.textAlign = "left";
  f.y += 120;
  roundRect(ctx, P, f.y, CONTENT_W, 24, 12, "#E5E7EB");
  if (pct > 0) roundRect(ctx, P, f.y, Math.max(24, CONTENT_W * Math.min(1, pct)), 24, 12, scoreCol);
  f.y += 52;

  const count = (s: Status) => counted.filter(q => classify(q) === s).length;
  const tiles = (["correct", "partial", "wrong", "skipped"] as Status[]).filter(s => s !== "skipped" || count(s) > 0);
  const tw2 = Math.floor((CONTENT_W - (tiles.length - 1) * 18) / tiles.length);
  tiles.forEach((s, i) => {
    const x = P + i * (tw2 + 18);
    roundRect(ctx, x, f.y, tw2, 110, 14, STATUS[s].bg);
    ctx.fillStyle = STATUS[s].fg; ctx.textAlign = "center";
    ctx.font = `bold 48px ${SANS}`; ctx.fillText(String(count(s)), x + tw2 / 2, f.y + 14);
    ctx.font = F.smallB; ctx.fillText(STATUS[s].label, x + tw2 / 2, f.y + 72);
    ctx.textAlign = "left";
  });
  f.y += 140;

  reliabilityPanel(f, sheet.ai_result?.reliability ?? null);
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

  if (advice.strengths?.length) {
    f.label("Strengths", COL.green, COL.greenBg, COL.greenBorder);
    for (const s of advice.strengths) f.text(s, { prefix: { text: "✓", color: COL.green } });
    f.y += 16;
  }
  if (advice.focus?.length) {
    f.label("Focus areas", COL.amber, COL.amberBg, COL.amberBorder);
    for (const s of advice.focus) f.text(s, { prefix: { text: "→", color: COL.amber } });
    f.y += 16;
  }
  if (advice.study_plan?.length) {
    f.label("Study plan for next week", COL.violet, COL.violetBg, COL.violetBorder, 3 * LH.body);
    advice.study_plan.forEach((p, i) => {
      f.text(p.task, { font: F.bodyB, prefix: { text: `${i + 1}.`, color: COL.violet } });
      if (p.why) f.text(p.why, { font: F.small, lh: LH.small, color: COL.muted, x: P + 36 });
      f.y += 8;
    });
  }
}

// ── Question summary table ───────────────────────────────────────

function summaryTable(f: Flow, counted: GradedQuestion[], advice: Advice | null) {
  const cols = { q: P, marks: P + 110, status: P + 260, note: P + 500 };
  const withTrust = counted.some(q => q.reliability);
  const trustR = P + CONTENT_W - 12;                        // right edge of the reliability column
  const noteW = P + CONTENT_W - cols.note - (withTrust ? 130 : 0);
  const header = () => {
    f.ctx.fillStyle = COL.panel; f.ctx.fillRect(P, f.y, CONTENT_W, 44);
    f.ctx.fillStyle = COL.muted; f.ctx.font = F.label;
    f.ctx.fillText("Q", cols.q + 12, f.y + 11); f.ctx.fillText("MARKS", cols.marks, f.y + 11);
    f.ctx.fillText("RESULT", cols.status, f.y + 11); f.ctx.fillText("CONCEPT · WHAT WENT WRONG", cols.note, f.y + 11);
    if (withTrust) { f.ctx.textAlign = "right"; f.ctx.fillText("RELIABILITY", trustR, f.y + 11); f.ctx.textAlign = "left"; }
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
    if (q.reliability && !q.not_attempted) {
      f.ctx.font = F.smallB; f.ctx.fillStyle = REL_COL[q.reliability.level].fg; f.ctx.textAlign = "right";
      f.ctx.fillText(`${q.reliability.score}${q.reliability.level === "low" ? " · check" : ""}`, trustR, f.y + 8);
      f.ctx.textAlign = "left";
    }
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
    f.ctx.fillText(`${fmt(p.marks_awarded)}/${fmt(p.max_marks)}`, P + CONTENT_W, f.y + 3);
    f.ctx.textAlign = "left";
    f.text(p.text || p.expected || "Marking point", { font: F.bodyB, w: CONTENT_W - 110, prefix: { text: icon, color: col } });
    const sub = { font: F.small, lh: LH.small, x: P + 36 };
    if (p.expected && p.expected !== p.text) f.text(`Expected: ${p.expected}`, { ...sub, color: COL.muted });
    if (p.evidence) f.text(`Student wrote: ${p.evidence}`, { ...sub, color: COL.fg });
    if (lost && p.reason) f.text(`Why marks were cut: ${p.reason}`, { ...sub, color: COL.red });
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
  if (q.reliability && !q.not_attempted) {
    const rel = q.reliability, text = `Reliability ${rel.score}`;
    f.ctx.font = F.smallB;
    const w = f.ctx.measureText(text).width + 28;
    if (cx + w > P + CONTENT_W) { f.y += 50; cx = P; }
    f.chip(P + CONTENT_W - w, f.y, text, REL_COL[rel.level].fg, REL_COL[rel.level].bg);
  }
  f.y += 56;

  if (rq?.question_text?.trim()) {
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
    if (q.feedback && q.feedback !== "See sub-part feedback") f.text(q.feedback, { color: COL.muted, font: F.small, lh: LH.small });
    if (q.teacher_note?.trim()) f.text(`Teacher: ${q.teacher_note.trim()}`, { font: F.bodyB, color: COL.red });
    f.y += 12;
    trustNote(f, q, subs);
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
        if (s.note) f.text(s.note, { font: F.small, lh: LH.small, color: COL.muted, x: P + 36 });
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
      f.text(s!, { color: COL.fg });
      f.y += 10;
    }
    f.y += 8;
  }

  // how to improve
  const fixes = leaves.flatMap(a => a?.fixes || []);
  const enc = leaves.map(a => a?.encouragement).filter((s): s is string => !!s);
  if (fixes.length || enc.length) {
    f.label("How to improve", COL.amber, COL.amberBg, COL.amberBorder);
    for (const x of fixes) f.text(x, { prefix: { text: "→", color: COL.amber } });
    for (const e of enc) f.text(e, { color: COL.green, font: `italic 25px ${SANS}` });
  }
}

/** Why this mark can (or can't yet) be trusted, and the second examiner's differing view, if any. */
function trustNote(f: Flow, q: GradedQuestion, subs: { sub_id: string; max_marks: number; second_check?: SecondCheck }[]) {
  const rel: Reliability | undefined = q.reliability;
  const checks = (subs.length ? subs.map(s => ({ id: s.sub_id, max: s.max_marks, sc: s.second_check }))
    : [{ id: "", max: q.max_marks, sc: q.second_check }]).filter(x => x.sc);
  if (!rel && !checks.length) return;
  const col = rel ? REL_COL[rel.level].fg : COL.muted;
  if (rel) {
    const why = [...rel.good, ...rel.bad].join(" · ");
    f.text(`Reliability ${rel.score}/100${why ? ` — ${why}` : ""}`, { font: F.small, lh: LH.small, color: col });
  }
  for (const { id, max, sc } of checks) {
    const part = id ? `Part ${id}: a` : "A";
    if (sc!.agree) {
      f.text(`${part} second AI examiner marked it independently and agreed (${fmt(sc!.marks)}/${fmt(max)}).`,
        { font: F.small, lh: LH.small, color: COL.green });
    } else {
      f.text(`${part} second AI examiner gave ${fmt(sc!.marks)}/${fmt(max)}. Sent to the teacher; the marks above were not changed.`,
        { font: F.smallB, lh: LH.small, color: COL.amber });
      for (const p of sc!.points) {
        f.text(`${p.id}: ${VERDICT_STYLE[p.first]?.label ?? p.first} → ${VERDICT_STYLE[p.second]?.label ?? p.second}${p.reason ? ` — ${p.reason}` : ""}`,
          { font: F.small, lh: LH.small, color: COL.muted, x: P + 36 });
      }
    }
  }
  f.y += 12;
}

function footers(pages: HTMLCanvasElement[], left: string) {
  pages.forEach((c, i) => {
    const ctx = c.getContext("2d")!;
    ctx.strokeStyle = COL.border; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(P, H - 64); ctx.lineTo(W - P, H - 64); ctx.stroke();
    ctx.font = `20px ${SANS}`; ctx.fillStyle = COL.faint; ctx.textBaseline = "top";
    ctx.textAlign = "left"; ctx.fillText(left, P, H - 50, CONTENT_W - 200);
    ctx.textAlign = "right"; ctx.fillText(`Page ${i + 1} of ${pages.length}`, W - P, H - 50);
    ctx.textAlign = "left";
  });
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
  opts: { urls: Record<string, string>; blind: boolean },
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

  const f = new Flow();
  overview(f, session, sheet, counted, paperMax, advice, opts.blind, rubricQ);
  summaryTable(f, counted, advice);
  all.forEach((q, i) => {
    if (q.counted === false) return;
    questionSection(f, q, rubricQ.get(q.q_no), regions[i], images, solutions, advice);
  });
  footers(f.pages, [session.title, opts.blind ? null : sheet.student_name].filter(Boolean).join(" · "));

  let pdf: InstanceType<typeof jsPDF> | null = null;
  for (const c of f.pages) {
    if (!pdf) pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a4" });
    else pdf.addPage("a4", "p");
    pdf.addImage(c.toDataURL("image/jpeg", 0.88), "JPEG", 0, 0, 210, 297);
  }
  if (!pdf) throw new Error("No pages generated.");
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
  opts: { urls: Record<string, string>; blind: boolean },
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

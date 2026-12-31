// src/components/checker/markedCopyExport.ts
// "Red pen" marked copy, like a teacher checks in school: the tick and circled marks of every answer are written
// on the page itself, right next to where that answer starts (page_index + y_start from the grader), in the
// emptiest spot near it (an ink map of the page keeps the red pen off the student's writing). The sub-part marks
// and the comment go beside it only on blank paper; otherwise the marks get a marker (①) and the comment goes, in
// full, into "Teacher's notes" in a white band added under that page. Page 1 has the circled total at the top;
// a summary page at the end lists every question. No review flag, confidence or "needs review" label is ever
// drawn: this is the copy a student and their parent read, and the teacher keeps those signals in the checker view.
// Layout rules: markedCopyLayout.ts (pure, tested). Plain Canvas + jsPDF; font served from /fonts (no CDN).
// Pages: the backend's upright, student-ordered page images (ai_result.norm_pages — works for PDF uploads too);
// older results without them use the uploaded photos. Stopgap until the backend renderer (checker v4, G4).
// Delivery (reportDownload.ts): saved straight from the browser; the Android WebView app, which can't save a
// blob: URL, gets it through an https signed URL with a download filename instead.

import { MARKED_COPY_TAG } from "./markedCopyGuard";
import { pageBudget, TARGET_BYTES } from "@/lib/pdfCompress";
import { countedTotal } from "./copyCheckerApi";
import { pageUrls, renderInOrder } from "./copyPageImages";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import { totalOutOf } from "./copyTotal";
import { deliverPdf, type Delivery, type TeacherDownloads } from "./reportDownload";
import { REPORT_OVAL, drawOval, ringSize, variantFor } from "./reportOval";
import type { GradedQuestion, SheetFlag } from "./AiGradeBreakdown";
import {
  type InkGrid, type LayoutFonts, type Measure, type Note, type Rect, type Tick,
  findSpot, inkGridFromLuma, layoutOnPage, marksText as qMarksText, questionComment,
  summaryRows, wrapText, answerRegions,
} from "./markedCopyLayout";
import { ANSWER_UNDERLINE, chooseLines, pickUnderlined, textLines } from "./answerUnderline";

const RED = "#DC2626";
const RED_LIGHT = "#FCA5A5";
const GREY = "#6B7280";
const HAND = "CaveatRed, 'Comic Sans MS', cursive";
const SANS = "Inter, 'Segoe UI', Arial, sans-serif";
// Sizes are tuned for an A4 page 1240 px wide (150 dpi) and scaled to the real image width,
// so a 4000 px phone photo gets proportionally larger marks.
const BASE_W = 1240;
const INK_CELL = 10;                 // ink map resolution at BASE_W (page px per cell)

let _fontReady: Promise<boolean> | null = null;

function loadFont(): Promise<boolean> {
  if (!_fontReady) {
    _fontReady = new FontFace("CaveatRed", "url(/fonts/Caveat-Bold.ttf)").load()
      .then(f => { document.fonts.add(f); return true; })
      .catch(() => false); // system cursive fallback
  }
  return _fontReady;
}

const canvasMeasure = (ctx: CanvasRenderingContext2D): Measure => (text, font) => {
  ctx.font = font;
  return ctx.measureText(text).width;
};

function fontsFor(s: number): LayoutFonts {
  return {
    marks: `bold ${46 * s}px ${HAND}`, marksH: 58 * s,
    sub: `${20 * s}px ${SANS}`, subH: 26 * s,
    comment: `${30 * s}px ${HAND}`, commentH: 32 * s,
  };
}

/** Ink map of the page (see markedCopyLayout.inkGridFromLuma). If the pixels can't be read, the whole page counts
 * as written on: marks still go next to each answer (on a white backing), comments go to the notes. */
function inkGridOf(img: HTMLImageElement, cell: number): InkGrid {
  const cols = Math.max(1, Math.ceil(img.naturalWidth / cell)), rows = Math.max(1, Math.ceil(img.naturalHeight / cell));
  try {
    const c = document.createElement("canvas");
    c.width = cols; c.height = rows;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    const luma = new Uint8ClampedArray(cols * rows);
    for (let i = 0; i < luma.length; i++) luma[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    return inkGridFromLuma(luma, cols, rows, cell);
  } catch {
    return { cols, rows, cell, ink: new Uint8Array(cols * rows).fill(1) };
  }
}

/** A teacher's tick (full or part marks) or cross (zero), drawn as pen strokes in a box of height h. */
function drawTick(ctx: CanvasRenderingContext2D, tick: Tick, x: number, y: number, h: number, s: number, width = 5) {
  if (tick === "none") return;
  ctx.save();
  ctx.strokeStyle = RED; ctx.lineWidth = width * s; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath();
  if (tick === "zero") {
    const m = h * 0.22, w = h * 0.62;
    ctx.moveTo(x + 2 * s, y + m); ctx.lineTo(x + 2 * s + w, y + h - m);
    ctx.moveTo(x + 2 * s + w, y + m); ctx.lineTo(x + 2 * s, y + h - m);
  } else {
    ctx.moveTo(x + 2 * s, y + h * 0.55);
    ctx.lineTo(x + h * 0.28, y + h * 0.82);
    ctx.lineTo(x + h * 0.78, y + h * 0.12);
    // partial: the tick stays a tick (a cross through it reads as "wrong"); the circled marks say how much
  }
  ctx.stroke();
  ctx.restore();
}

function whiteBacking(ctx: CanvasRenderingContext2D, r: Rect, s: number, alpha = 0.88) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#FFFFFF";
  const p = 4 * s;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(r.x - p, r.y - p, r.w + 2 * p, r.h + 2 * p, 8 * s);
  else ctx.rect(r.x - p, r.y - p, r.w + 2 * p, r.h + 2 * p);
  ctx.fill();
  ctx.restore();
}

/** Sheet-level notes for page 1's margin, a few words each. */
function sheetNotes(flags: SheetFlag[] | undefined): string[] {
  const notes: string[] = [];
  for (const f of flags || []) {
    if (f.code === "PAGES_REORDERED") notes.push("Pages put in order");
    else if (f.code === "PAGE_ROTATED" && f.page != null) notes.push(`p.${f.page + 1} turned upright`);
    else if (f.code === "BLANK_PAGE" && f.page != null) notes.push(`p.${f.page + 1} blank`);
  }
  return notes;
}

/** The "Teacher's notes" band under the page (comments that had no blank space next to their answer, answers the
 * grader could not place, sheet notes) + the footer strip. Always at least the footer strip. */
function notesBand(measure: Measure, notes: Note[], extra: string[], width: number, s: number) {
  const font = `${30 * s}px ${HAND}`;
  const lines: { text: string; marker: string | null }[] = [];
  for (const n of notes) {
    wrapText(`Q${n.q_no}: ${n.text}`, width - 80 * s, measure, font)
      .forEach((t, i) => lines.push({ text: t, marker: i === 0 ? n.marker : null }));
  }
  for (const e of extra) wrapText(e, width - 80 * s, measure, font).forEach(t => lines.push({ text: t, marker: null }));
  const footerH = 48 * s;
  const body = lines.length ? (74 + lines.length * 36 + 16) * s : 0;
  return { height: Math.round(body + footerH), body: Math.round(body), lines, font };
}

const LINE_W = 800;                  // working width for finding lines of handwriting

/** Light red underlines under a line or two of the chosen answers, skipping anything already written by the marker. */
function drawUnderlines(ctx: CanvasRenderingContext2D, img: HTMLImageElement, marks: Underline[], taken: Rect[], s: number) {
  if (!marks.length) return;
  const w = LINE_W, h = Math.round((img.naturalHeight / img.naturalWidth) * w);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const luma = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) luma[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
  c.width = c.height = 0;
  const k = img.naturalWidth / w;
  ctx.save();
  ctx.strokeStyle = "rgba(220,38,38,0.6)"; ctx.lineWidth = 2.4 * s; ctx.lineCap = "round";
  for (const m of marks) {
    const lines = textLines(luma, w, h, m.top * h, m.bottom * h);
    for (const l of chooseLines(m.seed, lines)) {
      const x0 = l.x0 * k, x1 = l.x1 * k, y = l.baseline * k + 5 * s;
      if (taken.some(t => x0 < t.x + t.w && t.x < x1 && y > t.y - 4 * s && y < t.y + t.h + 4 * s)) continue;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.quadraticCurveTo((x0 + x1) / 2, y + 4 * s, x1, y - 1 * s);
      ctx.stroke();
    }
  }
  ctx.restore();
}

interface Underline { seed: string; top: number; bottom: number }

/** One page: the student's page with the marks written next to each answer, notes band + footer below. */
function renderPage(img: HTMLImageElement, questions: (GradedQuestion & { prefY: number })[], opts: {
  totalText: string | null; footer: string; sheetNotes: string[]; firstMarker: number; extraNotes: string[];
  assignmentMode?: boolean;
  underlines?: Underline[];
  /** Which of the hand-drawn rings goes round the total on this page; null = the plain double underline. */
  ovalVariant?: number | null;
}): { canvas: HTMLCanvasElement; markersUsed: number } {
  const w = img.naturalWidth, h = img.naturalHeight;
  const s = Math.max(0.5, w / BASE_W);
  const pad = 18 * s;
  const fonts = fontsFor(s);
  const grid = inkGridOf(img, INK_CELL * s);

  const probe = document.createElement("canvas").getContext("2d")!;
  const measure = canvasMeasure(probe);
  const tickW = 46 * s;
  const chipSize = (text: string) => ({ w: tickW + measure(text, fonts.marks) + 60 * s, h: fonts.marksH + 8 * s });

  // page 1: the total, top right, in the emptiest spot of the top band (like a teacher's circled total)
  const taken: Rect[] = [];
  let total: (Rect & { ink: number }) | null = null;
  const totalFont = `bold ${62 * s}px ${HAND}`;
  // A teacher's circle round the total is clearly bigger than the number it rings, so the spot reserved for
  // it is the size of the RING, not of the digits: that is what keeps every other mark and the page edge
  // clear of it, and findSpot already keeps it off the student's writing as far as the page allows.
  const textW = opts.totalText ? measure(opts.totalText, totalFont) : 0;
  const ring = opts.totalText && opts.ovalVariant != null ? ringSize(textW, 62 * s) : null;
  if (opts.totalText) {
    const tw = ring ? ring.w : textW + 40 * s, th = ring ? ring.h : 92 * s;
    total = findSpot(grid, tw, th, { anchorY: 0, minY: 8 * s, maxY: Math.max(h * 0.16, th + 16 * s), minX: w * 0.35, pageW: w, pad, taken: [] })
      ?? { x: w - pad - tw, y: 8 * s, w: tw, h: th, ink: 1 };
    taken.push(total);
  }

  const layout = layoutOnPage(questions, {
    grid, pageW: w, pageH: h, top: 6 * s, bottom: h - 6 * s, pad, chipSize,
    blockWidth: Math.min(w * 0.36, 430 * s), fonts, measure, firstMarker: opts.firstMarker, taken,
    assignmentMode: opts.assignmentMode,
  });
  const band = notesBand(measure, layout.notes, [...opts.extraNotes, ...opts.sheetNotes], w, s);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h + band.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, w, h);
  ctx.textBaseline = "top";
  ctx.textAlign = "left";

  // under the marks, so every number and comment stays on top
  drawUnderlines(ctx, img, opts.underlines || [], [
    ...(total ? [total] : []),
    ...layout.placed.flatMap(p => [p.chip, ...(p.block ? [p.block] : [])]),
  ], s);

  if (total && opts.totalText && ring && opts.ovalVariant != null) {
    // Backing goes under the number only. The ring is drawn over the page like real ink, and wiping the
    // student's writing round it to make room would be worse than the pen crossing a line of it.
    const inner = { x: total.x + ring.padX, y: total.y + ring.padY, w: textW, h: 62 * s };
    if (total.ink > 0.02) whiteBacking(ctx, inner, s);
    ctx.font = totalFont; ctx.fillStyle = RED;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(opts.totalText, total.x + total.w / 2, total.y + total.h / 2 + 3 * s);
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    drawOval(ctx, total, opts.ovalVariant, RED, 3.5 * s);
  } else if (total && opts.totalText) {
    if (total.ink > 0.02) whiteBacking(ctx, total, s);
    ctx.font = totalFont; ctx.fillStyle = RED;
    ctx.fillText(opts.totalText, total.x + 20 * s, total.y + 8 * s);
    ctx.strokeStyle = RED; ctx.lineWidth = 3.5 * s; ctx.lineCap = "round";
    const ux0 = total.x + 14 * s, ux1 = total.x + total.w - 14 * s;
    ctx.beginPath(); ctx.moveTo(ux0, total.y + 76 * s); ctx.lineTo(ux1, total.y + 76 * s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ux0 + 8 * s, total.y + 84 * s); ctx.lineTo(ux1 - 8 * s, total.y + 84 * s); ctx.stroke();
  }

  for (const p of layout.placed) {
    const c = p.chip;
    if (p.stroke) {
      // the big tick / cross across the answer, see-through like real red ink
      ctx.save();
      ctx.globalAlpha = 0.85;
      drawTick(ctx, p.tick, p.stroke.x, p.stroke.y, p.stroke.h, s, 7);
      ctx.restore();
    }
    if (c.ink > 0.02) whiteBacking(ctx, c, s);
    if (!p.stroke) drawTick(ctx, p.tick, c.x, c.y + 6 * s, c.h - 12 * s, s);
    ctx.font = fonts.marks; ctx.fillStyle = RED;
    const tx = c.x + (p.stroke ? 18 * s : tickW + 16 * s);
    const [marks, ...rest] = p.text.split(" ");
    ctx.fillText(marks, tx, c.y + 6 * s);
    // circle the marks, like a teacher does; the note marker (①) sits just outside the circle
    const mw = measure(marks, fonts.marks);
    if (rest.length) ctx.fillText(rest.join(" "), tx + mw + 22 * s, c.y + 6 * s);
    ctx.strokeStyle = RED; ctx.lineWidth = 2.5 * s;
    ctx.beginPath();
    ctx.ellipse(tx + mw / 2, c.y + c.h / 2, mw / 2 + 12 * s, c.h / 2 - 2 * s, -0.06, 0, Math.PI * 2);
    ctx.stroke();

    if (p.block) {
      const b = p.block;
      if (b.ink > 0) whiteBacking(ctx, b, s, 0.7);
      let y = b.y;
      b.lines.forEach((line, i) => {
        const isSub = i < b.subLines;
        ctx.font = isSub ? fonts.sub : fonts.comment;
        ctx.fillStyle = isSub ? "#991B1B" : RED;
        ctx.fillText(line, b.x, y);
        y += isSub ? fonts.subH : fonts.commentH;
      });
    }
  }

  if (band.body) {
    ctx.strokeStyle = RED_LIGHT; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w, h); ctx.stroke();
    ctx.font = `bold ${26 * s}px ${SANS}`;
    ctx.fillStyle = RED;
    ctx.fillText("Teacher's notes", 28 * s, h + 22 * s);
    ctx.font = band.font;
    band.lines.forEach((l, i) => {
      const y = h + (70 + i * 36) * s;
      if (l.marker) ctx.fillText(l.marker, 28 * s, y);
      ctx.fillText(l.text, 68 * s, y);
    });
  }
  ctx.font = `${18 * s}px ${SANS}`;
  ctx.fillStyle = GREY;
  ctx.textAlign = "right";
  ctx.fillText(opts.footer, w - 24 * s, h + band.body + 14 * s, w - 48 * s);
  return { canvas, markersUsed: layout.notes.length };
}

/** Summary page(s), A4 at 150 dpi: total and one row per question (Q, marks, max, comment). */
function renderSummary(sheet: CheckSheet, questions: GradedQuestion[], totalText: string | null, blind: boolean,
                       title: string, assignmentMode = false): HTMLCanvasElement[] {
  const W = 1240, H = 1754, P = 70;
  const cols = { q: P, marks: P + 110, max: P + 240, comment: P + 350 };
  const commentW = W - P - cols.comment;
  const pages: HTMLCanvasElement[] = [];
  let ctx!: CanvasRenderingContext2D;
  let y = 0;
  const measure: Measure = (t, f) => { ctx.font = f; return ctx.measureText(t).width; };
  const body = `21px ${SANS}`, small = `18px ${SANS}`;

  const newPage = (first: boolean) => {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    ctx = c.getContext("2d")!;
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "top"; ctx.textAlign = "left";
    pages.push(c);
    y = P;
    if (first) {
      ctx.fillStyle = "#111827"; ctx.font = `bold 34px ${SANS}`;
      ctx.fillText(assignmentMode ? "Assignment Feedback Summary" : "Summary", P, y); y += 50;
      ctx.font = `22px ${SANS}`; ctx.fillStyle = GREY;
      ctx.fillText([title, blind ? null : sheet.student_name, sheet.roll_no && !blind ? `Roll ${sheet.roll_no}` : null]
        .filter(Boolean).join(" · "), P, y, W - 2 * P);
      y += 44;
      if (!assignmentMode && totalText) {
        ctx.fillStyle = RED; ctx.font = `bold 56px ${HAND}`;
        ctx.fillText(`Total ${totalText}`, P, y); y += 84;
      } else {
        ctx.fillStyle = "#047857"; ctx.font = `bold 24px ${SANS}`;
        ctx.fillText("Feedback & Question-Wise Status (No Marks Shown)", P, y); y += 44;
      }
    } else {
      ctx.fillStyle = GREY; ctx.font = `20px ${SANS}`; ctx.fillText("Summary (continued)", P, y); y += 40;
    }
    ctx.font = `bold 20px ${SANS}`; ctx.fillStyle = "#111827";
    if (assignmentMode) {
      ctx.fillText("Q", cols.q, y); ctx.fillText("Status", cols.marks, y); ctx.fillText("Feedback", cols.comment, y);
    } else {
      ctx.fillText("Q", cols.q, y); ctx.fillText("Marks", cols.marks, y); ctx.fillText("Max", cols.max, y);
      ctx.fillText("Comment", cols.comment, y);
    }
    y += 32;
    ctx.strokeStyle = "#D1D5DB"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(P, y - 6); ctx.lineTo(W - P, y - 6); ctx.stroke();
  };

  newPage(true);
  const rows = summaryRows(questions, assignmentMode);
  for (const r of rows) {
    const sub = r.sub ? wrapText(r.sub, commentW, measure, small) : [];
    const com = r.comment ? wrapText(r.comment, commentW, measure, body) : [];
    const rowH = Math.max(30, sub.length * 24 + com.length * 28) + 14;
    if (y + rowH > H - P) newPage(false);
    ctx.fillStyle = "#111827"; ctx.font = `bold 21px ${SANS}`;
    ctx.fillText(`Q${r.q_no}`, cols.q, y);
    ctx.font = body;
    ctx.fillText(r.marks, cols.marks, y);
    if (!assignmentMode) ctx.fillText(r.max, cols.max, y);
    let cy = y;
    ctx.font = small; ctx.fillStyle = GREY;
    for (const l of sub) { ctx.fillText(l, cols.comment, cy); cy += 24; }
    ctx.font = body; ctx.fillStyle = "#111827";
    for (const l of com) { ctx.fillText(l, cols.comment, cy); cy += 28; }
    y += rowH;
    ctx.strokeStyle = "#F3F4F6";
    ctx.beginPath(); ctx.moveTo(P, y - 7); ctx.lineTo(W - P, y - 7); ctx.stroke();
  }

  return pages;
}

export interface MarkedCopyOptions {
  /** Signed URL map path→url (from signedUrls()); missing pages are signed on demand. */
  urls: Record<string, string>;
  /** When true, the student's name appears nowhere in the PDF (content or file name). */
  blind: boolean;
  signal?: AbortSignal;
}

/** Storage paths of the page images the grader's positions refer to. */
export function markedCopyPages(sheet: CheckSheet): string[] {
  const norm = sheet.ai_result?.norm_pages;
  if (norm?.length) return [...norm].sort((a, b) => a.index - b.index).map(p => p.path);
  return sheet.pages.filter(p => !p.endsWith(".pdf"));
}

/** The day the copy was checked as "31-Dec-2026", for the file name. Empty string when there is no usable
 *  date, so the name simply drops the date rather than printing "Invalid Date". */
export function checkedDateLabel(sheet: CheckSheet): string {
  const raw = sheet.checked_at || sheet.updated_at || sheet.created_at;
  if (!raw) return "";
  const d = new Date(raw);
  if (isNaN(d.getTime())) return "";
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return `${String(d.getDate()).padStart(2, "0")}-${mon}-${d.getFullYear()}`;
}

/** File name for a downloaded or parent-shared checked copy: student first, then the test, then the date it
 *  was checked — so a teacher can find and forward it ("Aman_Economics Simple_31-Dec-2026_marked.pdf").
 *  Blind mode keeps the student's name out. Always ends "_marked.pdf" / "_report.pdf" so markedCopyGuard
 *  still recognises a re-uploaded copy by its name. */
export function checkedFileName(session: CheckSession, sheet: CheckSheet, blind: boolean,
                                kind: "marked" | "report"): string {
  const clean = (t: string) => t.replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 50);
  const who = blind ? "student" : clean(sheet.student_name) || "student";
  const title = clean(session.title) || "check";
  const parts = [who, title, checkedDateLabel(sheet)].filter(Boolean);
  return `${parts.join("_")}_${kind}.pdf`;
}

export function markedCopyFileName(session: CheckSession, sheet: CheckSheet, blind: boolean): string {
  return checkedFileName(session, sheet, blind, "marked");
}

/** Builds the marked copy for one checked sheet (no upload). */
export async function buildMarkedCopyPdf(session: CheckSession, sheet: CheckSheet, options: MarkedCopyOptions): Promise<Blob> {
  const r = sheet.ai_result;
  if (!r) throw new Error("This copy has not been checked yet.");
  options.signal?.throwIfAborted();
  const pages = markedCopyPages(sheet);
  if (!pages.length) throw new Error("No page images to mark.");
  const [{ jsPDF }, urls] = await Promise.all([
    import("jspdf"), pageUrls(pages, options.urls), loadFont(),
  ]);

  const released = sheet.status === "approved" && !sheet.review_blocked;
  const questions = (r.graded_questions || []).map(q => ({ ...q, review_released: released }));
  const byPage = new Map<number, GradedQuestion[]>();
  const placeable = (q: GradedQuestion) => q.page_index != null && q.page_index >= 0 && q.page_index < pages.length;
  for (const q of questions) {
    if (q.counted === false || !placeable(q)) continue;
    byPage.set(q.page_index!, [...(byPage.get(q.page_index!) || []), q]);
  }
  const assignmentMode = session.rubric?.document_type === "assignment";

  // Older results (before page_index existed) or answers the grader could not place: written in the notes under
  // page 1 (marks + comment, or qualitative status + comment for assignments).
  const unplacedNotes = questions
    .filter(q => q.counted !== false && !placeable(q))
    .map(q => {
      const c = questionComment(q);
      return `${qMarksText(q, assignmentMode)}${c ? ` — ${c}` : ""} (answer not located on the pages)`;
    });

  // One final total, like 21/40 (copyTotal.ts), never a split like 19+2* with a footnote. This copy goes to the
  // student and their parent; how the total was made up is the teacher's working and stays in their view.
  const paperMax = session.rubric ? countedTotal(session.rubric) : r.max_marks ?? sheet.max_marks;
  const totalText = assignmentMode ? null : sheet.review_blocked ? "Pending" : totalOutOf(sheet, paperMax);
  const summaryTotal = assignmentMode ? null : totalText;
  const notes = sheetNotes(r.sheet_flags);
  let pdf: InstanceType<typeof jsPDF> | null = null;
  // Leave room for the summary. Budget noisy scans as we go instead of building
  // a second (potentially very large) PDF to fit the private bucket's limit.
  let used = 0;
  const addCanvas = (canvas: HTMLCanvasElement, remaining: number) => {
    const pdfW = 210;
    const pdfH = Math.round((canvas.height / canvas.width) * pdfW);
    const orientation = pdfW > pdfH ? "l" : "p";
    if (!pdf) pdf = new jsPDF({ orientation, unit: "mm", format: [pdfW, pdfH] });
    else pdf.addPage([pdfW, pdfH], orientation);
    const budget = pageBudget(used, remaining, TARGET_BYTES);
    let jpeg = canvas.toDataURL("image/jpeg", 0.85);
    for (const quality of [0.72, 0.6, 0.5]) {
      if (jpeg.length * 0.75 <= budget) break;
      jpeg = canvas.toDataURL("image/jpeg", quality);
    }
    canvas.width = canvas.height = 0;
    used += jpeg.length * 0.75 + 4096;
    pdf.addImage(jpeg, "JPEG", 0, 0, pdfW, pdfH);
  };

  // Which written answers get an underline, and the band of the page each one is written in.
  const typeOf = new Map((session.rubric?.questions || []).map(q => [String(q.q_no), q.answer_type]));
  const chosen = ANSWER_UNDERLINE && !assignmentMode ? pickUnderlined(String(sheet.id), questions.map(q => ({
    q_no: q.q_no, max_marks: q.max_marks, answer_type: q.answer_type ?? typeOf.get(String(q.q_no)),
    marks: q.teacher_marks ?? q.marks_awarded ?? 0, notAttempted: q.not_attempted,
  }))) : new Set<string>();
  const underlines = new Map<number, Underline[]>();
  answerRegions(questions, pages.length).forEach((slices, i) => {
    const q = questions[i], first = slices[0];
    if (!first || q.y_start == null || !chosen.has(q.q_no)) return;
    underlines.set(first.page, [...(underlines.get(first.page) || []),
      { seed: `${sheet.id}:${q.q_no}`, top: first.top, bottom: first.bottom }]);
  });

  let nextMarker = 1;                          // ①, ② … count on across the whole copy
  await renderInOrder(urls, (img, i) => {
    const qs = (byPage.get(i) || []).map(q => ({ ...q, prefY: ((q.y_start ?? 500) / 1000) * img.naturalHeight }));
    const footer = `${options.blind ? "" : `${sheet.student_name} · `}${i + 1}/${pages.length}`;
    const { canvas, markersUsed } = renderPage(img, qs, {
      totalText: i === 0 ? totalText : null, footer, sheetNotes: i === 0 ? notes : [], firstMarker: nextMarker,
      extraNotes: i === 0 ? unplacedNotes : [],
      assignmentMode,
      underlines: underlines.get(i),
      // Page 1 only, and fixed by the copy's id: the same report downloaded twice is identical, and the
      // parent's copy (parentCopy.ts renders through this same builder) gets the same ring as the teacher's.
      ovalVariant: i === 0 && REPORT_OVAL ? variantFor(sheet.id, sheet.session_id) : null,
    });
    nextMarker += markersUsed;
    addCanvas(canvas, pages.length - i + 1);
  }, options.signal);
  const summary = renderSummary(sheet, questions, summaryTotal, options.blind, session.title, assignmentMode);
  summary.forEach((c, index) => addCanvas(c, summary.length - index));

  pdf!.setProperties?.({ creator: MARKED_COPY_TAG });
  return pdf!.output("blob");
}

/** Builds the marked copy and saves it on this device (reportDownload.ts). Teacher's own download. */
export async function downloadMarkedCopy(
  session: CheckSession, sheet: CheckSheet, options: MarkedCopyOptions, downloads?: TeacherDownloads,
): Promise<Delivery> {
  const target = { sessionId: session.id, sheetId: sheet.id, kind: "marked" as const,
    fileName: markedCopyFileName(session, sheet, options.blind) };
  // The same PDF the parent gets: teachers forward this download, so it carries nothing that is only theirs.
  const build = () => buildMarkedCopyPdf(session, sheet, options);
  return downloads ? downloads.save(session, sheet, options.blind, target, build) : deliverPdf(await build(), target);
}

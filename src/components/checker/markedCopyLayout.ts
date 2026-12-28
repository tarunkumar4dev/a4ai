// src/components/checker/markedCopyLayout.ts
// Where the red pen writes on a marked copy — pure functions (no canvas), so they can be tested with a fixture copy.
// Keep every symbol outside the scan. Use page-specific notes for located deductions.
import { effectiveMarks } from "./AiGradeBreakdown";
import type { GradedQuestion } from "./AiGradeBreakdown";
import { isClean } from "./reportLanguage";

/** Width of `text` in px when drawn with `font` (canvas measureText in the app, a stub in tests). */
export type Measure = (text: string, font: string) => number;

const MARKERS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳"];
export const marker = (n: number) => MARKERS[n - 1] || `(${n})`;

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** Word wrap to `maxW`; a word longer than a line is split by characters. Never drops text. */
export function wrapText(text: string, maxW: number, measure: Measure, font: string): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n+/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, font) <= maxW) { line = next; continue; }
      if (line) lines.push(line);
      if (measure(word, font) <= maxW) { line = word; continue; }
      // one very long word: as many characters per line as fit
      let chunk = "";
      for (const ch of word) {
        if (chunk && measure(chunk + ch, font) > maxW) { lines.push(chunk); chunk = ""; }
        chunk += ch;
      }
      line = chunk;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** "(i) 1/1 · (ii) 1.5/3 · (iii) 1/2 = 3.5/6" — in Assignment mode uses qualitative ticks only. */
export function subpartLine(q: GradedQuestion, assignmentMode = false): string | null {
  if (q.review_required || q.teacher_marks != null && q.teacher_marks !== q.marks_awarded) return null;
  const subs = (q.has_subparts ? q.subpart_grades || [] : []).filter(s => s.counted !== false);
  if (subs.length < 2) return null;
  const label = (id: string) => {
    const bare = id.replace(new RegExp(`^Q?${q.q_no.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "i"), "").trim() || id;
    return /^\(.*\)$/.test(bare) ? bare : `(${bare.replace(/^[(]|[)]$/g, "")})`;
  };
  if (assignmentMode === true) {
    return subs
      .map(s => `${label(s.sub_id)} ${s.marks_awarded >= s.max_marks ? "✓" : s.marks_awarded > 0 ? "◐" : "✗"}`)
      .join(" · ");
  }
  const parts = subs.map(s => `${label(s.sub_id)} ${fmt(s.marks_awarded)}/${fmt(s.max_marks)}`);
  return `${parts.join(" · ")} = ${fmt(effectiveMarks(q))}/${fmt(q.max_marks)}`;
}

/** The teacher's note, else the reason marks were lost, else the question's feedback — in full. */
export function questionComment(q: GradedQuestion): string | null {
  if (q.teacher_note?.trim()) return q.teacher_note.trim();
  if (q.teacher_marks != null || q.not_attempted || q.review_required || effectiveMarks(q) >= q.max_marks) return null;
  const counted = q.has_subparts ? (q.subpart_grades || []).filter(s => s.counted !== false) : [];
  const points = q.has_subparts ? counted.flatMap(s => s.points || []) : q.points || [];
  // The model's words, written on a copy the parent reads: each reason is checked on its own (reportLanguage.ts)
  // so one stored line with "AI" or a hedge in it costs that line, not the whole remark. The teacher's own note
  // above is printed as they wrote it.
  const lost = points.filter(p => p.marks_awarded < p.max_marks && p.reason?.trim() && isClean(p.reason))
    .map(p => p.reason.trim());
  const feedback = isClean(q.feedback) ? q.feedback || "" : "";
  const text = (lost.length ? lost.join(" ") : feedback).trim();
  return text && text !== "See sub-part feedback" ? text : null;
}

const pending = (q: GradedQuestion) => q.review_required && !q.review_released && q.teacher_marks == null;

export function marksText(q: GradedQuestion, assignmentMode = false): string {
  if (pending(q)) return "Q" + q.q_no + " Pending";
  if (q.not_attempted) return `Q${q.q_no} —`;
  const got = effectiveMarks(q);
  if (assignmentMode === true) {
    const status = got >= q.max_marks ? "✓ Checked" : got > 0 ? "◐ Partial" : "✗ Revise";
    return `Q${q.q_no} ${status}`;
  }
  const tick = got >= q.max_marks ? "✓ " : got === 0 ? "✗ " : "";
  return `Q${q.q_no} ${tick}${fmt(got)}/${fmt(q.max_marks)}`;
}

export interface LayoutFonts { marks: string; sub: string; comment: string; marksH: number; subH: number; commentH: number }

// ── Ink map: where the student wrote ──────────────────────────────────

/** Coarse map of the page: 1 = a cell with ink (writing, diagram), 0 = paper. `cell` = page px per cell. */
export interface InkGrid { cols: number; rows: number; cell: number; ink: Uint8Array }
export interface Rect { x: number; y: number; w: number; h: number }

/**
 * Ink map from a downscaled grey image (one luminance value per cell, row-major). A cell is ink when it is clearly
 * darker than the paper; "paper" = the 85th-percentile brightness of this page, so a grey phone photo or faint
 * ruled lines don't count as writing.
 */
export function inkGridFromLuma(luma: ArrayLike<number>, cols: number, rows: number, cell: number, contrast = 38): InkGrid {
  const n = cols * rows;
  const sorted = Array.from({ length: n }, (_, i) => luma[i]).sort((a, b) => a - b);
  const paper = sorted[Math.min(n - 1, Math.floor(n * 0.85))] ?? 255;
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = luma[i] < paper - contrast ? 1 : 0;
  return { cols, rows, cell, ink };
}

/** Share of ink cells under `r` (0..1). Outside the page counts as ink, so boxes stay on the page. */
export function inkIn(g: InkGrid, r: Rect): number {
  const c0 = Math.floor(r.x / g.cell), c1 = Math.ceil((r.x + r.w) / g.cell);
  const r0 = Math.floor(r.y / g.cell), r1 = Math.ceil((r.y + r.h) / g.cell);
  let ink = 0, total = 0;
  for (let rr = r0; rr < r1; rr++) for (let cc = c0; cc < c1; cc++) {
    total += 1;
    if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols || g.ink[rr * g.cols + cc]) ink += 1;
  }
  return total ? ink / total : 1;
}

const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * Best spot for a w×h box near height `anchorY`, inside [minY, maxY] and x ≥ minX: the least ink first, then the
 * closest to the anchor, then the furthest right (where a line of writing usually ends). Never on a taken box.
 */
export function findSpot(g: InkGrid, w: number, h: number, o: {
  anchorY: number; minY: number; maxY: number; minX: number; pageW: number; pad: number; taken: Rect[]; gap?: number;
}): (Rect & { ink: number }) | null {
  const gap = o.gap ?? 6;
  const xMax = o.pageW - o.pad - w;
  const yMax = o.maxY - h;
  if (xMax < o.minX - 1e-6 || yMax < o.minY - 1e-6) return null;
  const xStep = Math.max(g.cell, w / 4), yStep = Math.max(g.cell, h / 3);
  let best: (Rect & { ink: number }) | null = null, bestScore = Infinity;
  for (let y = o.minY; y <= yMax + 1e-6; y += yStep) {
    for (let x = xMax; x >= o.minX - 1e-6; x -= xStep) {
      const r = { x, y, w, h };
      if (o.taken.some(t => overlaps(r, t, gap))) continue;
      const ink = inkIn(g, r);
      // ink dominates; 1 page-height of distance ≈ 40% ink; hugging the right edge is a light tie-break
      const score = ink * 10 + (Math.abs(y - o.anchorY) / (g.rows * g.cell)) * 4 + ((xMax - x) / o.pageW) * 1.2;
      if (score < bestScore) { bestScore = score; best = { ...r, ink }; }
    }
  }
  return best;
}

/** Leftmost ink x (page px) in the rows y0..y1 — where the answer's "Ans 3)" label starts — or null when blank. */
export function inkLeftAt(g: InkGrid, y0: number, y1: number): number | null {
  const r0 = Math.max(0, Math.floor(y0 / g.cell)), r1 = Math.min(g.rows, Math.ceil(y1 / g.cell));
  let best = Infinity;
  for (let r = r0; r < r1; r++) {
    for (let c = 0; c < Math.min(g.cols, best); c++) {
      if (g.ink[r * g.cols + c]) { best = c; break; }
    }
  }
  return best === Infinity ? null : best * g.cell;
}

/** Lowest inked y (page px) in the rows y0..y1 — where the answer's writing ends — or null when blank. */
export function inkBottomAt(g: InkGrid, y0: number, y1: number): number | null {
  const r0 = Math.max(0, Math.floor(y0 / g.cell)), r1 = Math.min(g.rows, Math.ceil(y1 / g.cell));
  for (let r = r1 - 1; r >= r0; r--) {
    for (let c = 0; c < g.cols; c++) if (g.ink[r * g.cols + c]) return (r + 1) * g.cell;
  }
  return null;
}

/**
 * The big tick / cross a teacher draws across the answer itself (a see-through pen stroke, no backing).
 * Every marked answer gets one: a one-line answer just gets a smaller stroke, and where the usual places are
 * already used it is still drawn, so no question is ever left without its tick or cross.
 */
export function strokeSpot(g: InkGrid, startY: number, endY: number, chipH: number, pageW: number, taken: Rect[]): Rect {
  const top = startY + chipH * 0.5;
  // over the writing, not the blank paper after it: stop at the answer's last inked row
  const last = inkBottomAt(g, top, endY);
  const bottom = Math.min(endY - chipH * 0.15, last == null ? endY : last);
  const size = Math.max(chipH * 1.2, Math.min((bottom - top) * 0.85, pageW * 0.13));
  const y = Math.max(0, Math.min(top + Math.max(0, bottom - top - size) / 2, g.rows * g.cell - size));
  const at = (f: number) => ({ x: pageW * f - size / 2, y, w: size, h: size });
  const free = [0.6, 0.45, 0.75, 0.3, 0.88, 0.16].map(at).find(r => !taken.some(t => overlaps(r, t, 4)));
  return free ?? at(0.88);
}

/**
 * Where a teacher writes the circled marks: AT the question — in the margin just left of the "Ans 3)" label when
 * there is room, else just above / on the start line beside the label. Only when all of that is covered in writing
 * does it move along the same line to blank paper (never far from the start of the answer). Never on a taken box.
 */
export function teacherSpot(g: InkGrid, w: number, h: number, o: {
  startY: number; top: number; bottom: number; pageW: number; pad: number; taken: Rect[]; gap?: number;
}): (Rect & { ink: number }) | null {
  const gap = o.gap ?? 6;
  const left = inkLeftAt(g, o.startY - h * 0.2, o.startY + h * 1.1);
  const xMax = o.pageW - o.pad - w;
  if (xMax < o.pad) return null;
  const label = left ?? o.pad + w * 0.5;
  const margin = label - o.pad >= w * 0.9;              // room for the marks left of the label
  const anchorX = Math.min(xMax, Math.max(o.pad, margin ? label - w - 4 : label));
  const anchorY = margin ? o.startY - h * 0.2 : o.startY - h * 0.95;
  const yMin = Math.max(o.top, o.startY - h * 1.6), yMax = Math.min(o.bottom - h, o.startY + h * 0.9);
  if (yMax < yMin - 1e-6) return null;
  const xStep = Math.max(g.cell, w / 6), yStep = Math.max(g.cell, h / 4);
  let best: (Rect & { ink: number }) | null = null, bestScore = Infinity;
  for (let y = yMin; y <= yMax + 1e-6; y += yStep) {
    for (let x = o.pad; x <= xMax + 1e-6; x += xStep) {
      const r = { x, y, w, h };
      if (o.taken.some(t => overlaps(r, t, gap))) continue;
      const ink = inkIn(g, r);
      // ink dominates — blank paper anywhere on the question's lines beats covering the student's writing (a
      // teacher writes the marks at the end of the question line rather than over the answer); then staying on the
      // question's line, then near the label
      const score = ink * 40 + (Math.abs(y - anchorY) / h) * 0.5 + (Math.abs(x - anchorX) / o.pageW) * 4;
      if (score < bestScore) { bestScore = score; best = { ...r, ink }; }
    }
  }
  return best;
}

/**
 * Where the teacher's remark goes: on blank paper right under the answer's last written line, starting at the
 * answer's own left edge (and before the next answer starts) — the way a teacher writes a remark at the end of an
 * answer. Tries the normal width, then the full width from the answer's edge (fewer, longer lines). null when the
 * answer runs straight into the next one or to the page bottom: the remark then goes to the notes under the page.
 */
export function answerEndSpot(g: InkGrid, fit: (width: number) => { lines: string[]; subLines: number; h: number }, o: {
  startY: number; endY: number; pageW: number; pad: number; taken: Rect[]; maxInk: number; blockWidth: number;
}): (Rect & { ink: number; lines: string[]; subLines: number }) | null {
  // no ink found (faint pencil the map missed): just under the answer's start line
  const last = inkBottomAt(g, o.startY + 1, o.endY - 2) ?? o.startY + g.cell;
  const left = Math.max(o.pad, inkLeftAt(g, o.startY, last) ?? o.pad);
  // a remark under an answer reads best as one or two long lines; the narrow block only when that doesn't fit
  const widths = [Math.min(o.pageW - o.pad - left, o.pageW * 0.75), o.blockWidth].filter((w, i, a) => w >= 160 && a.indexOf(w) === i);
  for (const width of widths) {
    const t = fit(width);
    const y = last + Math.max(6, g.cell);
    if (y + t.h > o.endY - 4) continue;
    const step = Math.max(g.cell, width / 8);
    for (let x = left; x + width <= o.pageW - o.pad + 1e-6; x += step) {
      const r = { x, y, w: width, h: t.h };
      if (o.taken.some(tk => overlaps(r, tk, 6))) continue;
      const ink = inkIn(g, r);
      if (ink <= o.maxInk) return { ...r, ink, lines: t.lines, subLines: t.subLines };
      break;                                   // writing right under the answer: moving sideways would be "the side"
    }
  }
  return null;
}

export interface StepMark {
  question: string;
  page: number;
  box: [number, number, number, number];
  tick: Tick;
  comment: string;
}

/** Keep evidence on the page where it was read, even when the answer starts elsewhere. */
export function stepsFor(questions: GradedQuestion[], pages: number): StepMark[] {
  const steps: StepMark[] = [];
  for (const q of questions) {
    if (q.counted === false || q.not_attempted || q.teacher_marks != null || q.teacher_note ||
        q.review_required || q.second_check?.agree === false || q.legibility_issue) continue;
    for (const leaf of q.has_subparts ? q.subpart_grades || [] : [q]) {
      if (leaf.counted === false || leaf.review_required || leaf.second_check?.agree === false) continue;
      for (const p of leaf.points || []) {
        if (!p.region || !p.evidence?.trim() || p.borderline || p.max_marks <= 0) continue;
        const { page_index: page, bbox: box } = p.region;
        if (!Number.isInteger(page) || page < 0 || page >= pages || !Array.isArray(box) || box.length !== 4 ||
            !box.every(x => Number.isFinite(x) && x >= 0 && x <= 1000) ||
            box[0] >= box[2] || box[1] >= box[3]) continue;
        const full = p.marks_awarded === p.max_marks && p.verdict === "full";
        const wrong = p.marks_awarded === 0 && p.verdict === "none";
        const comment = !full && p.reason?.trim() && isClean(p.reason) ? p.reason.trim() : "";
        // A missing component has no physical location. Never cross a nearby correct step.
        const tick = p.error_type === "DEPENDENT_ERROR" ? "none" : full ? "full" :
          wrong && p.verified && comment ? "zero" : "none";
        steps.push({ question: q.q_no, page, box, tick, comment });
      }
    }
  }
  return steps;
}

/** Symbols stay in a reserved strip outside the scan. A note can survive a missing or crowded anchor. */
export function layoutSteps(steps: StepMark[], grid: InkGrid, w: number, h: number, size: number, first: number) {
  const marks: { y: number; tick: Tick; marker: string; question: string }[] = [];
  const notes: Note[] = [];
  for (const step of [...steps].sort((a, b) => a.box[1] - b.box[1])) {
    const [left, top, right, bottom] = step.box;
    const box = { x: left * w / 1000, y: top * h / 1000, w: (right-left) * w / 1000, h: (bottom-top) * h / 1000 };
    const y = box.y + (box.h - size) / 2;
    const id = step.comment ? marker(first + notes.length) : "";
    if (id) notes.push({ marker: id, q_no: step.question, text: step.comment });
    const conflict = steps.some(other => other !== step && other.tick !== step.tick &&
      other.tick !== "none" && step.tick !== "none" && other.box[0] < right && left < other.box[2] &&
      other.box[1] < bottom && top < other.box[3]);
    if (conflict || y < 0 || y + size > h || inkIn(grid, box) <= 0 || marks.some(m => Math.abs(m.y - y) < size * 1.2)) continue;
    if (step.tick !== "none" || id) marks.push({ y, tick: step.tick, marker: id, question: step.question });
  }
  return { marks, notes };
}

// ── Marks on the page ───────────────────────────────────────────────

export type Tick = "full" | "partial" | "zero" | "none";
export const tickOf = (q: GradedQuestion): Tick => {
  if (q.not_attempted) return "none";
  const got = effectiveMarks(q);
  return got >= q.max_marks ? "full" : got > 0 ? "partial" : "zero";
};
/** What the teacher writes next to an answer: "3/4" (or qualitative tick / "N.A." in Assignment mode). */
export const chipText = (q: GradedQuestion, assignmentMode = false) => {
  if (pending(q)) return "Pending";
  if (q.not_attempted) return "N.A.";
  if (assignmentMode === true) {
    const got = effectiveMarks(q);
    return got >= q.max_marks ? "OK" : got > 0 ? "Part" : "Rev";
  }
  return `${fmt(effectiveMarks(q))}/${fmt(q.max_marks)}`;
};

export interface OnPage {
  q_no: string;
  chip: Rect & { ink: number };           // circled marks — always on the page, at the question's number
  text: string;                           // "3/4" (+ " ①" when the comment went to the notes)
  tick: Tick;
  /** the big tick / cross across the answer; null → the small tick goes beside the marks instead */
  stroke: Rect | null;
  /** sub-part marks (first `subLines` lines, small font) + comment, only on blank paper */
  block: (Rect & { ink: number; lines: string[]; subLines: number }) | null;
}
export interface Note { marker: string; q_no: string; text: string }
export interface PageMarks { placed: OnPage[]; notes: Note[] }

/** Reserve space for the score, then put any overflow in the notes band. */
export function layoutOnPage(questions: (GradedQuestion & { prefY: number })[], o: {
  grid: InkGrid; pageW: number; pageH: number; top: number; bottom: number; pad: number;
  chipSize: (text: string) => { w: number; h: number };
  blockWidth: number; fonts: LayoutFonts; measure: Measure; firstMarker?: number; taken?: Rect[];
  maxBlockInk?: number; assignmentMode?: boolean; steps?: StepMark[];
}): PageMarks {
  const qs = [...questions].sort((a, b) => a.prefY - b.prefY);
  const taken: Rect[] = [...(o.taken || [])];
  const placed: OnPage[] = [];
  const notes: Note[] = [];
  const near = o.pageH * 0.06;
  const maxInk = o.maxBlockInk ?? 0.03;
  let n = (o.firstMarker || 1) - 1;

  qs.forEach((q, i) => {
    const nextY = i + 1 < qs.length ? qs[i + 1].prefY : o.bottom;
    let text = chipText(q, Boolean(o.assignmentMode));
    const located = (o.steps || []).filter(step => step.question === q.q_no && step.comment);
    const comment = located.reduce((text, step) => text.replace(step.comment, "").trim(), questionComment(q) || "");
    const sub = subpartLine(q, Boolean(o.assignmentMode));
    const size = o.chipSize(`${text} ①`);           // room for a marker, whether or not it is needed
    const minY = Math.max(o.top, q.prefY - size.h * 0.6);
    const maxY = Math.min(o.bottom, Math.max(q.prefY + near + size.h, minY + size.h));
    const chip = teacherSpot(o.grid, size.w, size.h, {
      startY: q.prefY, top: o.top, bottom: o.bottom, pageW: o.pageW, pad: o.pad, taken,
    }) ?? findSpot(o.grid, size.w, size.h, {     // crowded: anywhere at that height, even over earlier marks' gap
      anchorY: q.prefY, minY: Math.max(0, minY - near), maxY: Math.min(o.pageH, maxY + near), minX: o.pad,
      pageW: o.pageW, pad: o.pad, taken, gap: 0,
    }) ?? { x: o.pageW - o.pad - size.w, y: Math.min(Math.max(o.top, q.prefY), o.bottom - size.h), w: size.w, h: size.h, ink: 1 };
    taken.push(chip);
    // Precise, evidence-backed ticks (stepsFor) sit right on the step they grade. Here, a plain big tick / cross
    // across the whole answer — the only signal we can give when the grader sent no per-point region (it never
    // does today), restored to how a teacher actually marks a copy.
    const tick: Tick = pending(q) ? "none" : tickOf(q);
    const stroke = tick === "none" ? null : strokeSpot(o.grid, q.prefY, nextY, size.h, o.pageW, taken);
    if (stroke) taken.push(stroke);
    let block: OnPage["block"] = null;
    const body = [sub, comment].filter(Boolean) as string[];
    if (body.length) {
      const fit = (width: number) => {
        const subL = sub ? wrapText(sub, width, o.measure, o.fonts.sub) : [];
        const comL = comment ? wrapText(comment, width, o.measure, o.fonts.comment) : [];
        return { lines: [...subL, ...comL], subLines: subL.length, h: subL.length * o.fonts.subH + comL.length * o.fonts.commentH };
      };
      // on the answer, like a teacher: right under the last line the student wrote — never in a side column
      const spot = answerEndSpot(o.grid, fit, {
        startY: q.prefY, endY: Math.min(o.bottom, nextY), pageW: o.pageW, pad: o.pad, taken, maxInk, blockWidth: o.blockWidth,
      });
      if (spot) {
        block = spot;
        taken.push(spot);
      } else {
        n += 1;
        const m = marker(n);
        text = `${text} ${m}`;
        notes.push({ marker: m, q_no: q.q_no, text: body.join(" — ") });
      }
    }
    placed.push({ q_no: q.q_no, chip, text, tick, stroke, block });
  });
  return { placed, notes };
}

// ── Answer regions (advanced report: the student's answer cropped and shown large) ──

/** A horizontal band of one page image, as fractions of its height. */
export interface Slice { page: number; top: number; bottom: number }

/**
 * Where each answer is written: from its start (page_index + y_start) to where the next answer starts — on the same
 * page, or across pages when the answer continues (at most 3 bands). Aligned with `questions`; [] when the grader
 * could not place the answer. Older results without y_start get their whole page.
 */
export function answerRegions(questions: GradedQuestion[], pageCount: number): Slice[][] {
  const valid = (q: GradedQuestion) => q.counted !== false && q.page_index != null && q.page_index >= 0 && q.page_index < pageCount;
  const starts = questions.filter(valid)
    .map(q => ({ page: q.page_index as number, y: q.y_start == null ? 0 : Math.min(1, Math.max(0, q.y_start / 1000)) }))
    .sort((a, b) => a.page - b.page || a.y - b.y);
  return questions.map(q => {
    if (!valid(q)) return [];
    const page = q.page_index as number;
    if (q.y_start == null) return [{ page, top: 0, bottom: 1 }];
    const y = Math.min(1, Math.max(0, q.y_start / 1000));
    const next = starts.find(s => s.page > page || (s.page === page && s.y > y + 0.02));
    const out: Slice[] = [];
    if (!next) out.push({ page, top: y, bottom: 1 });
    else if (next.page === page) out.push({ page, top: y, bottom: next.y });
    else {
      out.push({ page, top: y, bottom: 1 });
      for (let p = page + 1; p < next.page && out.length < 3; p++) out.push({ page: p, top: 0, bottom: 1 });
      if (next.y > 0.08 && out.length < 3) out.push({ page: next.page, top: 0, bottom: next.y });
    }
    // a little air above (the question number); stop just before the next answer's number, so a one-line
    // answer doesn't drag in the next one; still at least about two ruled lines tall
    return out.map(s => {
      // ~2 ruled lines of air above: the AI's y_start often lands a line or two low on a dense page, and the
      // answer's own first line (with its number) must never be cut off the top
      const top = Math.max(0, s.top - 0.035);
      const bottom = Math.min(1, Math.max(s.bottom < 1 ? s.bottom - 0.005 : 1, top + 0.045));
      return { page: s.page, top, bottom };
    });
  });
}

/** Runs of consecutive grid rows with writing (≥ `minCells` ink cells each), top to bottom. */
export function inkRowRuns(g: InkGrid, minCells = 2): { first: number; last: number }[] {
  const runs: { first: number; last: number }[] = [];
  for (let r = 0; r < g.rows; r++) {
    let n = 0;
    for (let c = 0; c < g.cols; c++) n += g.ink[r * g.cols + c];
    if (n < minCells) continue;
    const prev = runs[runs.length - 1];
    if (prev && prev.last === r - 1) prev.last = r; else runs.push({ first: r, last: r });
  }
  return runs;
}

/**
 * Rows of a band that hold this answer's writing, or null when there is none. A short run cut by the band's
 * bottom edge is the top of the next answer's "Ans 5)" label and is dropped (`edgeRows` = how tall it may be).
 * `end` is the row any padding below the writing must stop at. (The top edge is left alone: a band starts
 * with this answer's own label.)
 */
export function answerInkExtent(g: InkGrid, edgeRows: number, minCells = 2):
  { first: number; last: number; end: number } | null {
  const runs = inkRowRuns(g, minCells);
  let end = g.rows;
  const tail = runs[runs.length - 1];
  if (runs.length > 1 && tail.last === g.rows - 1 && tail.last - tail.first + 1 <= edgeRows) {
    runs.pop();
    end = tail.first;
  }
  return runs.length ? { first: runs[0].first, last: runs[runs.length - 1].last, end } : null;
}

/** One row of the summary page. Review flags and confidence are the teacher's working: they stay in the checker
 *  view and never reach this PDF, which is the copy a student and their parent read. */
export interface SummaryRow { q_no: string; marks: string; max: string; sub: string | null; comment: string }

export function summaryRows(questions: GradedQuestion[], assignmentMode = false): SummaryRow[] {
  const isAsg = assignmentMode === true;
  return questions.filter(q => q.counted !== false).map(q => {
    const got = effectiveMarks(q);
    const statusStr = q.not_attempted ? "—" : got >= q.max_marks ? "Correct" : got > 0 ? "Partial" : "Revise";
    return {
      q_no: q.q_no,
      marks: pending(q) ? "—" : isAsg ? statusStr : (q.not_attempted ? "—" : fmt(got)),
      max: isAsg ? "" : fmt(q.max_marks),
      sub: subpartLine(q, isAsg),
      comment: pending(q) ? "Pending" : q.not_attempted ? "Not attempted" : questionComment(q) || (got >= q.max_marks ? "Correct" : ""),
    };
  });
}


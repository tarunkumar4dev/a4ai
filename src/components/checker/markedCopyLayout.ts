// src/components/checker/markedCopyLayout.ts
// Where the red pen writes on a marked copy — pure functions (no canvas), so they can be tested with a fixture copy.
// Rule (like a teacher checking in school): every answer gets a red tick / cross — right after the last word of a
// one-line answer (an MCQ), or big and see-through across a longer answer — and its circled marks on the answer's own
// line (the margin, else right after the tick / the writing). The grader's start line (page_index + y_start) is moved
// to the written line it means, found with an ink map of the page. The marks and the remark never sit on the
// student's ink and nothing is whited out: the remark goes on blank paper right under the answer's last line, and
// where there is none the marks get a numbered marker (①, ②) and the remark is written in full under the page
// ("Teacher's notes", a white band added below the image). Nothing is cut short.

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
  if (q.not_attempted || effectiveMarks(q) >= q.max_marks) return null;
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

export function marksText(q: GradedQuestion, assignmentMode = false): string {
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

/**
 * Ink map of a phone photo of a copy, from a grey image drawn at k×k samples per cell (row-major, cols·k wide).
 * A cell is ink when its darkest sample is clearly darker than the paper AROUND it (the brightest cell within
 * `radius` cells), so the darker lower half or a corner of a photo is not writing, and a thin pen stroke still counts
 * (the average of a whole cell washes it out). "Clearly" = at least `contrast`, and at least `rel` of the page's
 * strongest marks (its pen strokes), so faint ruled lines and show-through from the back of the page stay paper.
 * A flat run of cells one cell tall is a ruled line, not writing, and is dropped.
 */
export function inkGridFromFine(luma: ArrayLike<number>, cols: number, rows: number, k: number, cell: number,
  o: { contrast?: number; rel?: number; radius?: number } = {}): InkGrid {
  const contrast = o.contrast ?? 38, rel = o.rel ?? 0.55, R = o.radius ?? 6;
  const n = cols * rows, fw = cols * k;
  const dark = new Float32Array(n), mean = new Float32Array(n);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let mn = 255, sum = 0;
    for (let dy = 0; dy < k; dy++) {
      const base = (r * k + dy) * fw + c * k;
      for (let dx = 0; dx < k; dx++) { const v = luma[base + dx] ?? 255; sum += v; if (v < mn) mn = v; }
    }
    dark[r * cols + c] = mn; mean[r * cols + c] = sum / (k * k);
  }
  // the paper level round each cell: the brightest cell average within R cells (a separable max filter)
  const across = new Float32Array(n), paper = new Float32Array(n);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let m = 0;
    for (let cc = Math.max(0, c - R); cc <= Math.min(cols - 1, c + R); cc++) m = Math.max(m, mean[r * cols + cc]);
    across[r * cols + c] = m;
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let m = 0;
    for (let rr = Math.max(0, r - R); rr <= Math.min(rows - 1, r + R); rr++) m = Math.max(m, across[rr * cols + c]);
    paper[r * cols + c] = m;
  }
  const drop = new Float32Array(n);
  for (let i = 0; i < n; i++) drop[i] = paper[i] - dark[i];
  const sorted = Float32Array.from(drop).sort();
  const strongest = sorted[Math.min(n - 1, Math.floor(n * 0.995))] ?? 0;
  const t = Math.max(contrast, rel * strongest);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = drop[i] > t ? 1 : 0;
  // ruled lines: runs of ≥ 3 cells in a row with nothing above or below
  const lone = (r: number, c: number) => ink[r * cols + c] === 1
    && (r === 0 || !ink[(r - 1) * cols + c]) && (r === rows - 1 || !ink[(r + 1) * cols + c]);
  const flat: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols;) {
      if (!lone(r, c)) { c++; continue; }
      let e = c;
      while (e < cols && lone(r, e)) e++;
      if (e - c >= 3) for (let x = c; x < e; x++) flat.push(r * cols + x);
      c = e;
    }
  }
  for (const i of flat) ink[i] = 0;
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

/** Rightmost ink x (page px, the right edge of the cell) in the rows y0..y1 — where a line of writing ends — or null. */
export function inkRightAt(g: InkGrid, y0: number, y1: number): number | null {
  const r0 = Math.max(0, Math.floor(y0 / g.cell)), r1 = Math.min(g.rows, Math.ceil(y1 / g.cell));
  let right: number | null = null;
  for (let r = r0; r < r1; r++) for (let c = g.cols - 1; c >= 0; c--) {
    if (g.ink[r * g.cols + c]) { right = Math.max(right ?? 0, (c + 1) * g.cell); break; }
  }
  return right;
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
  writing?: InkGrid;
}): (Rect & { ink: number; lines: string[]; subLines: number }) | null {
  const wg = o.writing ?? g;
  // no ink found (faint pencil the map missed): just under the answer's start line
  const last = inkBottomAt(wg, o.startY + 1, o.endY - 2) ?? o.startY + g.cell;
  const left = Math.max(o.pad, inkLeftAt(wg, o.startY, last) ?? o.pad);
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

/**
 * The ink map without what is not the student's writing but shows up on a phone photo: the table or background beside
 * the page, the page's own edge and shadow, a thumb holding the copy. Those are (1) the runs of columns from the left
 * and right edges that are inked in at least `share` of the rows, and (2) any blob that touches the edge of the photo
 * and is taller than `tallRows` rows (a line of writing is a few rows tall). Used to find the written lines and where
 * they start and end; whether a spot is blank is still read from the real map.
 */
export function writingGrid(g: InkGrid, share = 0.3, tallRows = 12): InkGrid {
  const freq = new Array(g.cols).fill(0);
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) freq[c] += g.ink[r * g.cols + c];
  const border = (c: number) => freq[c] >= g.rows * share;
  let lo = 0, hi = g.cols - 1;
  while (lo < g.cols && border(lo)) lo++;
  while (hi >= 0 && border(hi)) hi--;
  const ink = new Uint8Array(g.ink);
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (c < lo || c > hi) ink[r * g.cols + c] = 0;
  // tall blobs touching the photo's edge (8-connected)
  const seen = new Uint8Array(ink.length);
  const onEdge = (i: number) => {
    const r = Math.floor(i / g.cols), c = i % g.cols;
    return r === 0 || c === 0 || r === g.rows - 1 || c === g.cols - 1 || c === lo || c === hi;
  };
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start] || !onEdge(start)) continue;
    const blob: number[] = [start];
    seen[start] = 1;
    let top = g.rows, bottom = -1, touches = false;
    for (let k = 0; k < blob.length; k++) {
      const i = blob[k], r = Math.floor(i / g.cols), c = i % g.cols;
      top = Math.min(top, r); bottom = Math.max(bottom, r);
      if (onEdge(i)) touches = true;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) continue;
        const j = rr * g.cols + cc;
        if (ink[j] && !seen[j]) { seen[j] = 1; blob.push(j); }
      }
    }
    if (touches && bottom - top + 1 > tallRows) for (const i of blob) ink[i] = 0;
  }
  return { ...g, ink };
}

/**
 * Where the answer's own writing ends: the last inked row below `startY`, stopping at the first blank stretch taller
 * than `gap` (a few empty ruled lines) or at `endY`. Faint show-through from the back of the page further down is
 * not part of the answer, so a tick is never drawn over it.
 */
export function answerEnd(g: InkGrid, startY: number, endY: number, gap: number): number | null {
  const r0 = Math.max(0, Math.floor(startY / g.cell)), r1 = Math.min(g.rows, Math.ceil(endY / g.cell));
  const maxBlank = Math.max(1, Math.ceil(gap / g.cell));
  let last: number | null = null, blank = 0;
  for (let r = r0; r < r1; r++) {
    let n = 0;
    for (let c = 0; c < g.cols; c++) n += g.ink[r * g.cols + c];
    if (n >= 2) { last = r; blank = 0; }
    else if (++blank > maxBlank) break;           // also before any ink: nothing written right below = no answer here
  }
  return last == null ? null : (last + 1) * g.cell;
}

/**
 * The grader's start lines are estimates: on a page of MCQs they are often evenly spaced and a line too high at the
 * top and too low further down. Each is moved to the top of a written line (a run of inked rows that starts in the
 * left part of the page — where an answer or its "Q3" label starts) within `reach` of it, keeping the answers in
 * order and never two on one line; the closest overall fit wins. One with no written line within reach stays.
 * Returns the new start lines in the order given.
 */
export function snapToLines(g: InkGrid, ys: number[], pageW: number, reach: number): number[] {
  // one stray row (a dot, the tail of a letter) between two runs does not make a new line
  const runs = inkRowRuns(g, 2).reduce<{ first: number; last: number }[]>((acc, run) => {
    const prev = acc[acc.length - 1];
    if (prev && run.first - prev.last <= 2) prev.last = run.last; else acc.push({ ...run });
    return acc;
  }, []);
  const tops = runs
    .map(run => run.first * g.cell)
    .filter(y => (inkLeftAt(g, y, y + g.cell * 2) ?? pageW) <= pageW * 0.45);
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const n = order.length, m = tops.length, miss = reach * 2;
  // best[i][j]: the cost of placing answers i.. on lines j.. (moved distance; `miss` for one left where it is)
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    best[i][m] = best[i + 1][m] + miss;
    for (let j = m - 1; j >= 0; j--) {
      const d = Math.abs(order[i].y - tops[j]);
      best[i][j] = Math.min(best[i][j + 1], miss + best[i + 1][j], d <= reach ? d + best[i + 1][j + 1] : Infinity);
    }
  }
  const out = [...ys];
  for (let i = 0, j = 0; i < n;) {
    const d = j < m ? Math.abs(order[i].y - tops[j]) : Infinity;
    if (j < m && d <= reach && best[i][j] === d + best[i + 1][j + 1]) { out[order[i].i] = tops[j]; i++; j++; }
    else if (j < m && best[i][j] === best[i][j + 1]) j++;
    else i++;
  }
  return out;
}

/**
 * The tick / cross a teacher draws for an answer, see-through like real ink (no backing). Across the answer's own
 * writing when it runs over a few lines, sized to it; for a one-line answer (an MCQ, a one-word answer) a tick a
 * little taller than the line, just right of the last word written on it, on blank paper. null when there is no room:
 * the small tick beside the marks is enough.
 */
export function strokeSpot(g: InkGrid, wg: InkGrid, o: {
  startY: number; endY: number; chipH: number; pageW: number; pad: number; taken: Rect[];
}): Rect | null {
  const { startY, endY, chipH, pageW, pad, taken } = o;
  const last = answerEnd(wg, startY + 1, endY - 2, chipH * 1.6);
  const bottom = Math.min(endY - chipH * 0.15, last ?? startY + chipH * 0.8);
  if (bottom - startY > chipH * 1.8) {
    const top = startY + chipH * 0.5;
    const size = Math.min((bottom - top) * 0.85, pageW * 0.13);
    const y = top + (bottom - top - size) / 2;
    for (const f of [0.6, 0.45, 0.75, 0.3]) {
      const r = { x: pageW * f - size / 2, y, w: size, h: size };
      if (!taken.some(t => overlaps(r, t, 4))) return r;
    }
    return null;
  }
  const size = chipH * 1.25;
  const y = Math.max(0, bottom - size * 0.9);
  const right = inkRightAt(wg, startY, bottom) ?? pad;
  for (let x = right + chipH * 0.3; x + size <= pageW - pad + 1e-6; x += Math.max(g.cell, size / 4)) {
    const r = { x, y, w: size, h: size };
    if (taken.some(t => overlaps(r, t, 4))) continue;
    if (inkIn(g, r) <= 0.04) return r;
  }
  return null;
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
  if (q.not_attempted) return "N.A.";
  if (assignmentMode === true) {
    const got = effectiveMarks(q);
    return got >= q.max_marks ? "OK" : got > 0 ? "Part" : "Rev";
  }
  return `${fmt(effectiveMarks(q))}/${fmt(q.max_marks)}`;
};

export interface OnPage {
  q_no: string;
  chip: Rect & { ink: number };           // circled marks — margin / end of the question's line, never on ink
  text: string;                           // "3/4" (+ " ①" when the comment went to the notes)
  tick: Tick;
  /** the big tick / cross across the answer (see-through, like real ink); null → the small tick beside the marks */
  stroke: Rect | null;
  /** sub-part marks (first `subLines` lines, small font) + comment, only on blank paper */
  block: (Rect & { ink: number; lines: string[]; subLines: number }) | null;
}
export interface Note { marker: string; q_no: string; text: string }
export interface PageMarks { placed: OnPage[]; notes: Note[] }

/**
 * Where the circled marks go, the way a teacher marks a copy, and never on the student's ink (no white box over it):
 *   1. the left margin, on the question's own line, just left of where the writing starts;
 *   2. the end of the question's own line, just right of the last word written on it (MCQ / one-line answers);
 *   3. just above the "Ans 3)" label (teacherSpot), when that gap is blank;
 * null when none of these is ink-free: the marks then go to the notes under the page.
 */
export function chipSpot(g: InkGrid, w: number, h: number, o: {
  startY: number; top: number; bottom: number; pageW: number; pad: number; taken: Rect[]; gap?: number;
  /** the writing-only map (writingGrid) for where the line's writing starts / ends; defaults to `g` */
  writing?: InkGrid;
}): (Rect & { ink: number }) | null {
  const gap = o.gap ?? 6;
  const wg = o.writing ?? g;
  const ys: number[] = [];
  for (const dy of [-0.2, -0.35, -0.05, -0.5, 0.1]) {
    const y = o.startY + h * dy;
    if (y >= o.top && y + h <= o.bottom) ys.push(y);
  }
  const free = (r: Rect) => !o.taken.some(t => overlaps(r, t, gap)) && inkIn(g, r) === 0;
  const lineTop = o.startY - h * 0.2, lineBottom = o.startY + h * 1.1;
  // 1. margin left of the writing on this line
  const left = inkLeftAt(wg, lineTop, lineBottom);
  if (left != null && left - gap - w >= o.pad) {
    for (const y of ys) {
      for (let x = left - gap - w; x >= o.pad - 1e-6; x -= Math.max(g.cell, w / 6)) {
        const r = { x, y, w, h };
        if (free(r)) return { ...r, ink: 0 };
      }
    }
  }
  // 2. the end of this line: right of the last ink on it
  const right = inkRightAt(wg, lineTop, lineBottom);
  const x0 = (right ?? o.pad) + gap * 3;
  for (const y of ys) {
    for (let x = x0; x + w <= o.pageW - o.pad + 1e-6; x += Math.max(g.cell, w / 6)) {
      const r = { x, y, w, h };
      if (free(r)) return { ...r, ink: 0 };
    }
  }
  // 3. above the label, the old teacher's spot — only if it is blank paper
  const above = teacherSpot(g, w, h, o);
  return above && above.ink === 0 && free(above) ? above : null;
}

/** One mark per answer region: when several graded questions point at the same written block (the mapping's region,
 *  else the same page and start), only one is marked on the page — counted before not counted, attempted before not,
 *  then the higher marks. The others are in the summary table. */
export function oneMarkPerRegion<T extends GradedQuestion>(questions: T[], regionOf: (q: T) => string | null): T[] {
  const best = new Map<string, T>();
  const keep: T[] = [];
  const rank = (q: T) => [q.counted === false ? 0 : 1, q.not_attempted ? 0 : 1, effectiveMarks(q) || 0];
  const better = (a: T, b: T) => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i];
    return false;
  };
  for (const q of questions) {
    const key = regionOf(q);
    if (key == null) { keep.push(q); continue; }
    const cur = best.get(key);
    if (!cur) { best.set(key, q); keep.push(q); }
    else if (better(q, cur)) { keep[keep.indexOf(cur)] = q; best.set(key, q); }
  }
  return keep;
}

/**
 * Marks for every answer on one page, in answer order, the way a teacher marks a copy: the circled marks on the
 * question's line (chipSpot — margin, else the end of the line, else above the label; the notes when none is blank
 * paper), a big see-through tick / cross across the answer's own writing, and the comment only on blank paper right
 * under the answer — otherwise marker + note. A not-attempted question is never marked on a page (summary table only).
 * The marks and comments never sit on the student's ink and nothing is whited out.
 * `chipSize(text)` gives the chip's size for its text.
 */
export function layoutOnPage(questions: (GradedQuestion & { prefY: number })[], o: {
  grid: InkGrid; pageW: number; pageH: number; top: number; bottom: number; pad: number;
  chipSize: (text: string) => { w: number; h: number };
  blockWidth: number; fonts: LayoutFonts; measure: Measure; firstMarker?: number; taken?: Rect[];
  maxBlockInk?: number; assignmentMode?: boolean;
}): PageMarks {
  const writing = writingGrid(o.grid);
  const attempted = questions.filter(q => !q.not_attempted);
  const snapped = snapToLines(writing, attempted.map(q => q.prefY), o.pageW, o.chipSize("0/0").h * 2.2);
  const qs = attempted.map((q, i) => ({ ...q, prefY: snapped[i] })).sort((a, b) => a.prefY - b.prefY);
  const taken: Rect[] = [...(o.taken || [])];
  const placed: OnPage[] = [];
  const notes: Note[] = [];
  const maxInk = o.maxBlockInk ?? 0;
  let n = (o.firstMarker || 1) - 1;

  qs.forEach((q, i) => {
    const nextY = i + 1 < qs.length ? qs[i + 1].prefY : o.bottom;
    let text = chipText(q, Boolean(o.assignmentMode));
    const comment = questionComment(q);
    const sub = subpartLine(q, Boolean(o.assignmentMode));
    const size = o.chipSize(`${text} ①`);           // room for a marker, whether or not it is needed
    const tick = tickOf(q);
    // the tick first (right after a one-line answer, or across a longer one), then the circled marks beside it
    const stroke = tick === "none" ? null : strokeSpot(o.grid, writing, {
      startY: q.prefY, endY: Math.min(o.bottom, nextY), chipH: size.h, pageW: o.pageW, pad: o.pad, taken,
    });
    const chip = chipSpot(o.grid, size.w, size.h, {
      startY: q.prefY, top: o.top, bottom: o.bottom, pageW: o.pageW, pad: o.pad, taken: stroke ? [...taken, stroke] : taken, writing,
    });
    const body = [sub, comment].filter(Boolean) as string[];
    if (!chip) {
      // no blank paper beside this answer: the marks (and anything to say) go to the notes, never onto the writing
      notes.push({ marker: "", q_no: q.q_no, text: [text, ...body].join(" — ") });
      return;
    }
    taken.push(chip);
    if (stroke) taken.push(stroke);

    let block: OnPage["block"] = null;
    if (body.length) {
      const fit = (width: number) => {
        const subL = sub ? wrapText(sub, width, o.measure, o.fonts.sub) : [];
        const comL = comment ? wrapText(comment, width, o.measure, o.fonts.comment) : [];
        return { lines: [...subL, ...comL], subLines: subL.length, h: subL.length * o.fonts.subH + comL.length * o.fonts.commentH };
      };
      // on the answer, like a teacher: right under the last line the student wrote, on blank paper only
      const spot = answerEndSpot(o.grid, fit, {
        startY: q.prefY, endY: Math.min(o.bottom, nextY), pageW: o.pageW, pad: o.pad, taken, maxInk, blockWidth: o.blockWidth,
        writing,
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
      marks: isAsg ? statusStr : (q.not_attempted ? "—" : fmt(got)),
      max: isAsg ? "" : fmt(q.max_marks),
      sub: subpartLine(q, isAsg),
      comment: q.not_attempted ? "Not attempted" : questionComment(q) || (got >= q.max_marks ? "Correct" : ""),
    };
  });
}


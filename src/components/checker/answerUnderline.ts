// A light red underline under a line or two of a written (theory) answer, the way a teacher marks while reading.
// Purely a drawing: it never reads or changes marks. Which answers and which lines get one is fixed by the copy's
// id and the question number, so the same report downloaded twice is identical.

/** The off switch (same style as reportOval.ts): false puts the marked copy back exactly as it was. */
export const ANSWER_UNDERLINE = true;

/** A line of handwriting on a grey image, in that image's pixels. */
export interface TextLine { x0: number; x1: number; top: number; bottom: number; baseline: number }

/** FNV-1a: small, stable across browsers. */
export function stableHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

const OBJECTIVE = /mcq|objective|true|false|fill|blank|match|one.?word|assertion|map|numeric|diagram/i;

export interface UnderlineQuestion {
  q_no: string; max_marks: number; answer_type?: string | null;
  marks: number; notAttempted?: boolean;
}

/** About half of the written answers that earned marks; at least one when there is any. */
export function pickUnderlined(seed: string, questions: UnderlineQuestion[]): Set<string> {
  const eligible = questions.filter(q =>
    !q.notAttempted && q.marks > 0 && q.max_marks >= 2 && !OBJECTIVE.test(q.answer_type || ""));
  const picked = eligible.filter(q => stableHash(`${seed}:${q.q_no}`) % 2 === 0);
  if (!picked.length && eligible.length) picked.push(eligible[stableHash(seed) % eligible.length]);
  return new Set(picked.map(q => q.q_no));
}

/**
 * Lines of handwriting inside rows [y0, y1) of a grey image. Printed ruled lines are long unbroken dark runs, which
 * handwriting is not, so those runs are removed first. Anything too tall to be one line (a diagram) is skipped.
 */
export function textLines(luma: ArrayLike<number>, width: number, height: number, y0: number, y1: number): TextLine[] {
  const top = Math.max(0, Math.floor(y0)), bot = Math.min(height, Math.ceil(y1));
  const rows = bot - top;
  if (rows < 6 || width < 50) return [];
  const R = Math.max(8, Math.round(width / 40));              // half-window for the local paper brightness
  const maxRun = Math.round(width * 0.07);
  const ink = new Uint8Array(rows * width);
  const sum = new Float64Array(width + 1);
  for (let r = 0; r < rows; r++) {
    const off = (top + r) * width;
    for (let x = 0; x < width; x++) sum[x + 1] = sum[x] + luma[off + x];
    for (let x = 0; x < width; x++) {
      const a = Math.max(0, x - R), b = Math.min(width, x + R + 1);
      if (luma[off + x] < (sum[b] - sum[a]) / (b - a) - 28) ink[r * width + x] = 1;
    }
    for (let x = 0; x < width;) {                              // drop ruled-line runs
      if (!ink[r * width + x]) { x++; continue; }
      let e = x;
      while (e < width && ink[r * width + e]) e++;
      if (e - x > maxRun) ink.fill(0, r * width + x, r * width + e);
      x = e;
    }
  }
  const m = Math.round(width * 0.1);                            // margin line, page edges, spiral binding
  const count = Array.from({ length: rows }, (_, r) => {
    let n = 0;
    for (let x = m; x < width - m; x++) n += ink[r * width + x];
    return n;
  });
  const minRow = Math.max(3, Math.round(width * 0.012));
  const lines: TextLine[] = [];
  for (let r = 0; r < rows;) {
    if (count[r] < minRow) { r++; continue; }
    let e = r;
    while (e < rows && count[e] >= minRow) e++;
    const h = e - r;
    if (h >= width * 0.012 && h <= width * 0.08) {
      const cols: number[] = [];
      let tall = 0;                                              // columns where the ink rises like a letter does
      for (let x = m; x < width - m; x++) {
        let a = -1, b = -1;
        for (let k = r; k < e; k++) if (ink[k * width + x]) { if (a < 0) a = k; b = k; }
        if (a < 0) continue;
        cols.push(x);
        if (b - a >= width * 0.008) tall++;
      }
      const peak = Math.max(...count.slice(r, e));
      let base = e - 1;
      while (base > r && count[base] < peak * 0.35) base--;     // the letters' feet, not the descenders
      const x0 = cols[0], x1 = cols[cols.length - 1];
      // a slanted or faded ruled line is thin in every column; writing is not
      if (x1 - x0 >= width * 0.3 && cols.length >= (x1 - x0) * 0.35 && tall >= cols.length * 0.3) {
        lines.push({ x0, x1, top: top + r, bottom: top + e, baseline: top + base });
      }
    }
    r = e;
  }
  return lines;
}

/** One line of the answer (two for a long one), never its first line (question number / heading) when it has more,
 * nor its last when there are three or more (the region's end can run into the next answer). */
export function chooseLines(seed: string, lines: TextLine[]): TextLine[] {
  const inner = lines.length >= 3 ? lines.slice(1, -1) : lines.length === 2 ? lines.slice(1) : lines;
  if (!inner.length) return [];
  const first = stableHash(seed) % inner.length;
  const out = [inner[first]];
  if (inner.length >= 6) out.push(inner[(first + Math.floor(inner.length / 2)) % inner.length]);
  return out;
}

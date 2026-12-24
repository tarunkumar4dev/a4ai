import { describe, expect, it } from "vitest";
import fixture from "./fixtures/markedCopy2Page.json";
import type { GradedQuestion } from "../AiGradeBreakdown";
import {
  type InkGrid, type LayoutFonts, type Measure, type Rect, answerRegions, chipText, findSpot, inkGridFromFine, inkGridFromLuma, inkIn, inkRowRuns,
  answerInkExtent, layoutOnPage, marksText, oneMarkPerRegion, questionComment, snapToLines, subpartLine, summaryRows, tickOf, wrapText,
  writingGrid,
} from "../markedCopyLayout";

// 10 px per character: deterministic stand-in for canvas measureText
const measure: Measure = t => t.length * 10;
const FONTS: LayoutFonts = { marks: "m", sub: "s", comment: "c", marksH: 40, subH: 24, commentH: 28 };
const W = 1240;
const H = fixture.page_height;
const CELL = 10;
const qs = fixture.graded_questions as unknown as GradedQuestion[];
const onPage = (i: number) => qs.filter(q => q.page_index === i).map(q => ({ ...q, prefY: ((q.y_start ?? 500) / 1000) * H }));

/** A page grid: blank, with ink wherever `inked(x, y)` (page px) is true. */
function grid(inked: (x: number, y: number) => boolean = () => false): InkGrid {
  const cols = Math.ceil(W / CELL), rows = Math.ceil(H / CELL);
  const ink = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) ink[r * cols + c] = inked(c * CELL, r * CELL) ? 1 : 0;
  return { cols, rows, cell: CELL, ink };
}
const OPTS = {
  pageW: W, pageH: H, top: 6, bottom: H - 6, pad: 18, blockWidth: 400, fonts: FONTS, measure,
  chipSize: (t: string) => ({ w: measure(t, "m") + 70, h: 50 }),
};
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxes = (placed: ReturnType<typeof layoutOnPage>["placed"]) =>
  placed.flatMap(p => [p.chip, ...(p.block ? [p.block] : []), ...(p.stroke ? [p.stroke] : [])]);

describe("text helpers", () => {
  it("wraps without dropping a single word", () => {
    const text = questionComment(qs[2])!;
    const lines = wrapText(text, 310, measure, "c");
    expect(lines.join(" ")).toBe(text);
    expect(lines.every(l => measure(l, "c") <= 310)).toBe(true);
    expect(text).not.toContain("…");
  });

  it("splits a word longer than the line instead of losing it", () => {
    expect(wrapText("abcdefghij", 40, measure, "c")).toEqual(["abcd", "efgh", "ij"]);
  });

  it("sub-part marks: (i) 1/1 · (ii) 1.5/3 · (iii) 1/2 = 3.5/6", () => {
    expect(subpartLine(qs[5])).toBe("(i) 1/1 · (ii) 1.5/3 · (iii) 1/2 = 3.5/6");
  });

  it("chip text and tick like a teacher writes them", () => {
    expect(qs.map(chipText)).toEqual(["2/2", "1/3", "2/4", "3/5", "1/3", "3.5/6", "N.A."]);
    expect(qs.map(tickOf)).toEqual(["full", "partial", "partial", "partial", "partial", "partial", "none"]);
  });
});

describe("ink map", () => {
  it("a grey phone photo: only real writing is ink, not the paper tone or faint ruled lines", () => {
    const cols = 10, rows = 10;
    const luma = new Array(cols * rows).fill(185);      // grey paper
    for (let c = 0; c < cols; c++) luma[3 * cols + c] = 165;   // faint ruled line
    luma[55] = 60; luma[56] = 70;                         // pen
    const g = inkGridFromLuma(luma, cols, rows, 1);
    expect(Array.from(g.ink).reduce((a, b) => a + b, 0)).toBe(2);
    expect(g.ink[55]).toBe(1);
  });

  it("a phone photo: thin pen strokes are ink; the darker lower half, ruled lines and show-through are not", () => {
    const cols = 40, rows = 40, k = 3, fw = cols * k, fh = rows * k;
    const luma: number[] = new Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) luma[y * fw + x] = 200 - (60 * y) / fh;   // darker towards the bottom
    for (let r = 4; r < rows; r += 5) for (let x = 0; x < fw; x++) luma[(r * k + 1) * fw + x] -= 45;   // ruled lines, one sample thick
    for (let y = 25 * k; y < 27 * k; y++) for (let x = 20 * k; x < 24 * k; x++) luma[y * fw + x] -= 25;  // show-through: faint
    for (let y = 11 * k; y < 13 * k; y++) luma[y * fw + 10 * k + 1] = 70;   // pen: one sample wide, 2 cells tall
    for (let y = 33 * k; y < 36 * k; y++) luma[y * fw + 30 * k + 1] = 50;   // pen low on the page, across a ruled line
    const g = inkGridFromFine(luma, cols, rows, k, 1);
    const at = (c: number, r: number) => g.ink[r * cols + c];
    expect([at(10, 11), at(10, 12), at(30, 33), at(30, 34), at(30, 35)]).toEqual([1, 1, 1, 1, 1]);
    expect(Array.from(g.ink).reduce((a, b) => a + b, 0)).toBe(5);
  });

  it("a thumb holding the copy is not writing; a question number near the page edge is", () => {
    const g = grid((x, y) => (x < 60 && y >= 800 && y < 1100) || (x < 40 && y >= 200 && y < 240) || (x >= 200 && x < 600 && y >= 200 && y < 240));
    const wg = writingGrid(g);
    expect(inkIn(wg, { x: 0, y: 800, w: 60, h: 300 })).toBe(0);     // the thumb
    expect(inkIn(wg, { x: 0, y: 200, w: 40, h: 40 })).toBe(1);      // "Q1" at the edge
    expect(inkIn(wg, { x: 200, y: 200, w: 400, h: 40 })).toBe(1);
  });

  it("outside the page counts as ink", () => {
    expect(inkIn(grid(), { x: W - 50, y: 0, w: 100, h: 20 })).toBeGreaterThan(0.4);
    expect(inkIn(grid(), { x: 100, y: 100, w: 100, h: 20 })).toBe(0);
  });

  it("findSpot keeps off the writing and near the anchor", () => {
    const g = grid((x) => x < 900);                       // student wrote across the left 3/4
    const s = findSpot(g, 200, 50, { anchorY: 500, minY: 400, maxY: 650, minX: 300, pageW: W, pad: 18, taken: [] })!;
    expect(s.ink).toBe(0);
    expect(s.x).toBeGreaterThanOrEqual(900);
    expect(Math.abs(s.y - 500)).toBeLessThanOrEqual(60);
  });

  it("findSpot returns null when the box can't fit", () => {
    expect(findSpot(grid(), 2000, 50, { anchorY: 0, minY: 0, maxY: 100, minX: 0, pageW: W, pad: 18, taken: [] })).toBeNull();
  });
});

describe("marks on the page (2-page fixture copy)", () => {
  it("blank paper: every answer's marks sit next to where it starts, comments written beside them", () => {
    const { placed, notes } = layoutOnPage(onPage(0), { ...OPTS, grid: grid() });
    expect(placed.map(p => p.q_no)).toEqual(["1", "2"]);
    for (const p of placed) {
      const q = onPage(0).find(x => x.q_no === p.q_no)!;
      expect(Math.abs(p.chip.y - q.prefY)).toBeLessThanOrEqual(H * 0.06 + 50);
    }
    const q2 = placed.find(p => p.q_no === "2")!;
    expect(q2.text).toBe("1/3");
    expect(q2.block!.lines.join(" ")).toBe("Wrote the formula for kinetic energy instead of potential energy.");
    expect(notes).toHaveLength(0);
  });

  it("the remark is written ON the answer, under its last line, from the answer's left edge — not in a side column", () => {
    const q2 = onPage(0).find(q => q.q_no === "2")!;
    const end = q2.prefY + 400;
    const g = grid((x, y) => x >= 90 && x < 700 && y >= q2.prefY && y < end);
    const p = layoutOnPage(onPage(0), { ...OPTS, grid: g }).placed.find(x => x.q_no === "2")!;
    expect(p.block).not.toBeNull();
    expect(p.block!.y).toBeGreaterThanOrEqual(end);
    expect(p.block!.y).toBeLessThanOrEqual(end + 40);
    expect(p.block!.x).toBeLessThanOrEqual(100);               // starts where the answer starts, not at the right
    expect(p.block!.ink).toBe(0);
  });

  it("an answer that runs to the page bottom: the remark goes to the notes, never beside the writing", () => {
    const q2 = onPage(0).find(q => q.q_no === "2")!;
    const g = grid((x, y) => x >= 90 && x < 700 && y >= q2.prefY);
    const { placed, notes } = layoutOnPage(onPage(0), { ...OPTS, grid: g });
    expect(placed.find(x => x.q_no === "2")!.block).toBeNull();
    expect(notes.map(n => n.q_no)).toContain("2");
  });

  it("the marks and remarks never sit on the student's writing — only the see-through tick crosses it (D5)", () => {
    const g = grid((x) => x < 800);
    const { placed } = layoutOnPage(onPage(1), { ...OPTS, grid: g });
    expect(placed.length).toBeGreaterThan(0);
    for (const p of placed) expect(p.chip.ink).toBe(0);
    for (const p of placed) expect(inkIn(g, p.chip)).toBe(0);
    for (const p of placed) if (p.block) expect(p.block.ink).toBe(0);
  });

  it("nothing overlaps, even with Q8/Q9/Q10 crowded together; the unattempted Q12 is not marked", () => {
    const { placed } = layoutOnPage(onPage(1), { ...OPTS, grid: grid((x) => x < 800) });
    expect(placed.map(p => p.q_no)).toEqual(["8", "9", "10", "11"]);
    const b = boxes(placed);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(overlap(b[i], b[j])).toBe(false);
    for (const r of b) { expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.w).toBeLessThanOrEqual(W); }
  });

  it("a page full of writing, no margin anywhere: nothing on the page, the marks and comments in the notes", () => {
    const { placed, notes } = layoutOnPage(onPage(1), { ...OPTS, grid: grid(() => true), firstMarker: 3 });
    expect(placed).toHaveLength(0);
    expect(notes.map(n => n.q_no)).toEqual(["8", "9", "10", "11"]);   // Q12 was not attempted: summary only
    expect(notes.every(n => n.marker === "")).toBe(true);            // no marker: nothing on the page to point from
    expect(notes[0].text).toBe(`2/4 — ${questionComment(qs[2])}`);
    expect(notes[3].text).toBe(`${chipText(qs[5])} — ${subpartLine(qs[5])} — Missing the final numerical answer with units.`);
  });

  it("with a margin, a comment with no blank paper under its answer goes to the notes with a marker", () => {
    // writing x 160..1150 on every line: margin on the left, no blank paper under any answer
    const { placed, notes } = layoutOnPage(onPage(1), { ...OPTS, grid: grid((x) => x >= 160 && x < 1150), firstMarker: 3 });
    expect(placed.find(p => p.q_no === "8")!.text).toBe("2/4 ③");
    for (const q of ["8", "9", "10", "11"]) {
      const p = placed.find(x => x.q_no === q);
      const own = notes.filter(n => n.q_no === q);
      if (p) {                                     // in the margin; its comment in the notes, pointed to by a marker
        expect(p.chip.ink).toBe(0);
        expect(p.chip.x + p.chip.w).toBeLessThanOrEqual(160);
        expect(own.every(n => n.marker !== "")).toBe(true);
      } else {                                     // marks too wide for the margin: marks + comment in the notes
        const gq = onPage(1).find(x => x.q_no === q)!;
        expect(own).toHaveLength(1);
        expect(own[0].marker).toBe("");
        expect(own[0].text.startsWith(chipText(gq))).toBe(true);
      }
    }
  });

  it("like a teacher: marks in the margin right beside the question number, on its line", () => {
    // writing from x=160 (a ruled margin on the left), every line of the page
    const { placed } = layoutOnPage(onPage(1), { ...OPTS, grid: grid((x) => x >= 160 && x < 1150) });
    for (const p of placed) {
      const q = onPage(1).find(x => x.q_no === p.q_no)!;
      expect(p.chip.ink).toBe(0);
      expect(p.chip.x + p.chip.w).toBeLessThanOrEqual(160);             // in the margin, not the far right
      expect(Math.abs(p.chip.y - q.prefY)).toBeLessThanOrEqual(2 * 50);  // on the question's own line
    }
  });

  it("no left margin: marks in the right margin on the question's line — never in a gap inside the writing", () => {
    // each answer is written from the left edge to x=1000, with a blank gap above each label
    const qsP = onPage(0);
    const inked = (x: number, y: number) => x < 1000 && qsP.some((q, i) => {
      const end = i + 1 < qsP.length ? qsP[i + 1].prefY - 60 : H;
      return y >= q.prefY && y < end;
    });
    const { placed } = layoutOnPage(qsP, { ...OPTS, grid: grid(inked) });
    expect(placed).toHaveLength(qsP.length);
    for (const p of placed) {
      const q = qsP.find(x => x.q_no === p.q_no)!;
      expect(p.chip.ink).toBe(0);
      expect(p.chip.x).toBeGreaterThanOrEqual(1000);                     // right of the writing
      expect(Math.abs(p.chip.y - q.prefY)).toBeLessThanOrEqual(2 * 50);  // on the question's line
    }
  });

  it("a longer answer: a big see-through tick / cross across its own writing, sized to it", () => {
    const q2 = onPage(0).find(q => q.q_no === "2")!;
    const end = q2.prefY + 400;
    const g = grid((x, y) => x >= 90 && x < 700 && y >= q2.prefY && y < end);
    const p = layoutOnPage(onPage(0), { ...OPTS, grid: g }).placed.find(x => x.q_no === "2")!;
    expect(p.stroke).not.toBeNull();
    expect(p.stroke!.y).toBeGreaterThanOrEqual(q2.prefY);
    expect(p.stroke!.y + p.stroke!.h).toBeLessThanOrEqual(end + 1);
    expect(p.stroke!.h).toBeGreaterThan(100);
    expect(p.stroke!.w).toBeLessThanOrEqual(W * 0.13 + 1e-6);
  });

  // six MCQs written one per line (x 80..300, 40 px tall); the grader's start lines are evenly spaced guesses, a line
  // high at the top and low at the bottom (as on a real copy)
  const MCQ_LINES = [160, 252, 346, 440, 527, 621];
  const MCQ_GUESS = [132, 247.5, 363, 478.5, 594, 709.5];
  const mcqs = (marks: number[]) => MCQ_GUESS.map((y, i) => ({
    ...qs[0], q_no: String(i + 1), max_marks: 1, marks_awarded: marks[i], has_subparts: false, subpart_grades: [], points: [],
    feedback: "", teacher_note: null, final_marks: null, grace_marks: null, prefY: y,
  }) as unknown as GradedQuestion & { prefY: number });
  const mcqInk = (x: number, y: number) => x >= 80 && x < 300 && MCQ_LINES.some(l => y >= l && y < l + 40);

  it("the grader's evenly spaced start lines move to the written lines, in order, one answer per line", () => {
    const g = grid(mcqInk);
    const ys = snapToLines(g, MCQ_GUESS, W, 110);
    ys.forEach((y, i) => expect(Math.abs(y - MCQ_LINES[i])).toBeLessThanOrEqual(CELL));
    // a stray mark far right (show-through from the back of the page) is not a line to snap to
    const g2 = grid((x, y) => mcqInk(x, y) || (x >= 800 && x < 900 && y >= 680 && y < 700));
    snapToLines(g2, MCQ_GUESS, W, 110).forEach((y, i) => expect(Math.abs(y - MCQ_LINES[i])).toBeLessThanOrEqual(CELL));
    // nothing written near a guess: it stays where it is
    expect(snapToLines(grid(), [300], W, 110)).toEqual([300]);
  });

  it("a page of MCQs: a tick right after each answer on its own line, then the circled marks; a cross for a wrong one", () => {
    const g = grid(mcqInk);
    const { placed, notes } = layoutOnPage(mcqs([1, 1, 1, 0, 1, 1]), { ...OPTS, grid: g });
    expect(placed.map(p => p.q_no)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(notes).toHaveLength(0);
    const mid = (r: Rect) => r.y + r.h / 2;
    placed.forEach((p, i) => {
      const line = MCQ_LINES[i] + 20;
      expect(Math.abs(mid(p.chip) - line)).toBeLessThanOrEqual(30);        // marks on the answer's own line
      expect(p.chip.ink).toBe(0);
      expect(p.stroke).not.toBeNull();
      const s = p.stroke!;
      expect(s.x).toBeGreaterThanOrEqual(300);                              // just after the last word
      expect(s.x).toBeLessThan(400);
      expect(s.h).toBeGreaterThan(40);                                      // a little taller than the line
      expect(Math.abs(mid(s) - line)).toBeLessThanOrEqual(30);
      expect(inkIn(g, s)).toBe(0);
      expect(p.chip.x).toBeGreaterThan(s.x);                                // tick, then the marks
    });
    expect(placed[3].tick).toBe("zero");
    const b = boxes(placed);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(overlap(b[i], b[j])).toBe(false);
  });

  it("no stray tick: faint marks far below the last answer do not stretch its tick down the page", () => {
    const g = grid((x, y) => mcqInk(x, y) || (y >= 900 && (y / CELL) % 6 === 0 && x >= 400 && x < 430));
    const { placed } = layoutOnPage(mcqs([1, 1, 1, 1, 1, 1]), { ...OPTS, grid: g });
    const last = placed[placed.length - 1].stroke!;
    expect(last.y + last.h).toBeLessThanOrEqual(MCQ_LINES[5] + 40 + 20);
  });

  it("an unattempted question is never marked on a page, wherever the grader put it", () => {
    const na = { ...qs[6], not_attempted: true, page_index: 0, y_start: null, prefY: 500 } as GradedQuestion & { prefY: number };
    const { placed, notes } = layoutOnPage([...onPage(0), na], { ...OPTS, grid: grid((x) => x < 800) });
    expect(placed.map(p => p.q_no)).not.toContain(na.q_no);
    expect(notes.map(n => n.q_no)).not.toContain(na.q_no);
    expect(placed.map(p => p.text).join(" ")).not.toContain("N.A.");
  });

  it("one mark per answer region", () => {
    const a = { ...qs[0], q_no: "5", page_index: 0, y_start: 300, marks_awarded: 0 } as GradedQuestion;
    const b = { ...qs[0], q_no: "7", page_index: 0, y_start: 300, marks_awarded: 2 } as GradedQuestion;
    const c = { ...qs[0], q_no: "8", page_index: 0, y_start: 600 } as GradedQuestion;
    const byStart = (q: GradedQuestion) => `p:${q.page_index}:${q.y_start}`;
    expect(oneMarkPerRegion([a, b, c], byStart).map(q => q.q_no)).toEqual(["7", "8"]);   // the one with marks
    const notCounted = { ...b, counted: false };
    expect(oneMarkPerRegion([a, notCounted], byStart).map(q => q.q_no)).toEqual(["5"]);
    expect(oneMarkPerRegion([a, b], () => null).map(q => q.q_no)).toEqual(["5", "7"]);  // no region known: both
  });

  it("taken boxes (the total on page 1) are never written over", () => {
    const total = { x: W - 400, y: 0, w: 380, h: 200 };
    const { placed } = layoutOnPage(onPage(0), { ...OPTS, grid: grid(), taken: [total] });
    for (const r of boxes(placed)) expect(overlap(r, total)).toBe(false);
  });
});

describe("answer regions (advanced report crops)", () => {
  it("each answer runs to where the next one starts, across pages", () => {
    const r = answerRegions(qs, 2);
    const near = (got: { page: number; top: number; bottom: number }[], want: [number, number, number][]) => {
      expect(got).toHaveLength(want.length);
      want.forEach(([p, t, b], i) => {
        expect(got[i].page).toBe(p);
        expect(got[i].top).toBeCloseTo(t, 6);
        expect(got[i].bottom).toBeCloseTo(b, 6);
      });
    };
    // tops start ~2 ruled lines above y_start (the AI's estimate often lands a line or two low)
    near(r[0], [[0, 0.045, 0.295]]);                        // Q1: 80 → stops just above Q2 at 300
    near(r[1], [[0, 0.265, 1], [1, 0, 0.115]]);             // Q2 → stops just above Q8 on p.2
    near(r[6], [[1, 0.895, 1]]);                            // last answer: to the page end
  });

  it("inkRowRuns groups written rows; stray dots don't count", () => {
    const g: InkGrid = { cols: 4, rows: 6, cell: 1, ink: new Uint8Array(24) };
    expect(inkRowRuns(g)).toEqual([]);
    g.ink.set([1, 1, 0, 0], 4);                             // row 1: two cells
    g.ink.set([0, 1, 0, 0], 12);                            // row 3: one stray dot → ignored
    g.ink.set([1, 1, 1, 0], 16);                            // row 4
    g.ink.set([1, 1, 0, 0], 20);                            // row 5
    expect(inkRowRuns(g)).toEqual([{ first: 1, last: 1 }, { first: 4, last: 5 }]);
    expect(inkRowRuns(g, 1)).toEqual([{ first: 1, last: 1 }, { first: 3, last: 5 }]);
    expect(inkRowRuns(g, 3)).toEqual([{ first: 4, last: 4 }]);
  });

  it("answerInkExtent drops the next answer's cut-off label at the bottom edge, keeps the answer", () => {
    const rows = 20, cols = 4;
    const g: InkGrid = { cols, rows, cell: 1, ink: new Uint8Array(rows * cols) };
    const line = (r: number) => g.ink.set([1, 1, 1, 1], r * cols);
    expect(answerInkExtent(g, 2)).toBeNull();
    [1, 2, 5, 6, 7, 10, 11, 12].forEach(line);              // this answer, its own label at the top
    line(18); line(19);                                     // next "Ans 5)" label, cut by the bottom edge
    expect(answerInkExtent(g, 2)).toEqual({ first: 1, last: 12, end: 18 });
    // the same band without the neighbour: padding may run to the band end
    g.ink.fill(0, 18 * cols);
    expect(answerInkExtent(g, 2)).toEqual({ first: 1, last: 12, end: 20 });
    // a single tall run touching the edge is writing that continues, not a neighbour
    const h: InkGrid = { cols, rows: 6, cell: 1, ink: new Uint8Array(24).fill(1) };
    expect(answerInkExtent(h, 2)).toEqual({ first: 0, last: 5, end: 6 });
  });

  it("unplaced or off-the-copy answers get no region; no y_start → whole page", () => {
    const q = (o: Partial<GradedQuestion>) => ({ ...qs[0], ...o }) as GradedQuestion;
    const r = answerRegions([q({ page_index: null as unknown as number }), q({ page_index: 5 }), q({ page_index: 0, y_start: null as unknown as number })], 2);
    expect(r[0]).toEqual([]);
    expect(r[1]).toEqual([]);
    expect(r[2]).toEqual([{ page: 0, top: 0, bottom: 1 }]);
  });
});

describe("summary page", () => {
  it("one row per question with marks, max and full comment", () => {
    const rows = summaryRows(qs);
    expect(rows.map(r => [r.q_no, r.marks, r.max])).toEqual([
      ["1", "2", "2"], ["2", "1", "3"], ["8", "2", "4"], ["9", "3", "5"], ["10", "1", "3"], ["11", "3.5", "6"], ["12", "—", "2"],
    ]);
    expect(rows[0].comment).toBe("Correct");
    expect(rows[6].comment).toBe("Not attempted");
    expect(rows[5].sub).toBe("(i) 1/1 · (ii) 1.5/3 · (iii) 1/2 = 3.5/6");
  });

  it("carries no review flag or confidence, even for answers the check flagged", () => {
    // Q9 is flagged (hard to read + needs_review) and Q11 has a sub-part to review in the fixture: the student's
    // copy says nothing about it. The teacher sees those flags in the checker view, not on this PDF.
    expect(qs.some(q => q.needs_review || q.legibility_issue)).toBe(true);
    const rows = summaryRows(qs);
    expect(rows.every(r => !("review" in r))).toBe(true);
    const printed = rows.flatMap(r => [r.marks, r.max, r.sub ?? "", r.comment]).join(" ");
    expect(printed).not.toMatch(/review|confiden|unsure|hard to read/i);
  });
});

describe("what the parent reads", () => {
  const base = qs[1];
  const q = (o: Partial<GradedQuestion>) => ({ ...base, teacher_note: undefined, ...o }) as GradedQuestion;
  const pt = (reason: string, got = 0) => ({ id: "p", text: "", expected: "", max_marks: 1, marks_awarded: got,
    verdict: "none", evidence: "", reason, borderline: false });

  it("drops a stored reason that names the AI or hedges, and keeps the others", () => {
    const c = questionComment(q({ has_subparts: false, marks_awarded: 0, max_marks: 3, points: [
      pt("Units missing in the final answer."), pt("The AI could not verify this step."), pt("The student seems to have misread it."),
      pt("Formula is correct.", 1),
    ] as never }));
    expect(c).toBe("Units missing in the final answer.");
  });

  it("falls back to feedback only when the feedback itself is clean", () => {
    const none = { has_subparts: false, marks_awarded: 0, max_marks: 3, points: [] as never };
    expect(questionComment(q({ ...none, feedback: "Derivation incomplete." }))).toBe("Derivation incomplete.");
    expect(questionComment(q({ ...none, feedback: "This is likely an AI misread." }))).toBeNull();
  });

  it("prints the teacher's own note as written", () => {
    expect(questionComment(q({ teacher_note: "Seen in class; AI was strict here." }))).toBe("Seen in class; AI was strict here.");
  });

  it("a wrong assignment answer says Revise, never Review", () => {
    const wrong = q({ marks_awarded: 0, max_marks: 2, not_attempted: false, teacher_marks: undefined });
    expect(marksText(wrong, true)).toBe(`Q${wrong.q_no} ✗ Revise`);
    expect(summaryRows([wrong], true)[0].marks).toBe("Revise");
  });
});

import { describe, expect, it } from "vitest";
import { chooseLines, pickUnderlined, textLines } from "./answerUnderline";

const q = (q_no: string, extra = {}) => ({ q_no, max_marks: 3, marks: 2, answer_type: "short", ...extra });

/** White page, ruled lines every 40 px, and a "handwritten" row (dashes) above some of them. */
function page(written: number[], w = 800, h = 400) {
  const luma = new Uint8Array(w * h).fill(230);
  const dark = (x: number, y: number) => { luma[y * w + x] = 60; };
  for (let y = 40; y < h; y += 40) for (let x = 0; x < w; x++) dark(x, y);
  for (const row of written) {
    for (let y = row * 40 - 18; y < row * 40 - 3; y++) {
      for (let x = 120; x < 640; x++) if (x % 14 < 8) dark(x, y);
    }
  }
  return luma;
}

describe("answer underline", () => {
  it("picks only written answers that earned marks, the same ones every time", () => {
    const qs = [q("1", { answer_type: "mcq", max_marks: 2 }), q("2", { marks: 0 }), q("3", { notAttempted: true }),
      q("4", { max_marks: 1 }), ...Array.from({ length: 20 }, (_, i) => q(String(10 + i)))];
    const a = pickUnderlined("sheet-1", qs);
    expect([...a]).toEqual([...pickUnderlined("sheet-1", qs)]);
    for (const n of ["1", "2", "3", "4"]) expect(a.has(n)).toBe(false);
    expect(a.size).toBeGreaterThan(5);
    expect(a.size).toBeLessThan(15);
  });

  it("gives at least one answer an underline", () => {
    expect(pickUnderlined("x", [q("7")]).size).toBe(1);
  });

  it("finds the written rows and ignores ruled lines", () => {
    const lines = textLines(page([2, 3, 5]), 800, 400, 0, 400);
    expect(lines).toHaveLength(3);
    expect(lines[0].baseline).toBeGreaterThan(70);
    expect(lines[0].baseline).toBeLessThan(80);
    expect(textLines(page([]), 800, 400, 0, 400)).toEqual([]);
  });

  it("skips the heading and the last line", () => {
    const lines = textLines(page([2, 3, 5]), 800, 400, 0, 400);
    expect(chooseLines("s", lines)).toEqual([lines[1]]);
  });
});

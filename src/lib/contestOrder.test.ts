// Contest anti-cheat: per-student question and option order.
import { describe, expect, it } from "vitest";
import { applyOrder, displayLetter } from "./contestOrder";

const mk = (id: string, n: number, labels = ["A", "B", "C", "D"]) => ({
  id,
  questionNumber: n,
  questionText: `text ${id}`,
  options: labels.map((l) => ({ label: l, text: `${id}-${l}` })),
});
const Q = () => [mk("q1", 1), mk("q2", 2), mk("q3", 3)];

describe("applyOrder", () => {
  it("is the identity when no order is sent (old backend)", () => {
    for (const out of [applyOrder(Q()), applyOrder(Q(), null, null), applyOrder(Q(), [], {}), applyOrder(Q(), undefined, undefined)]) {
      expect(out.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
      expect(out.map((q) => q.questionNumber)).toEqual([1, 2, 3]);
      expect(out[0].options.map((o) => o.label)).toEqual(["A", "B", "C", "D"]);
      expect(out[0].options.map((o) => o.letter)).toEqual(["A", "B", "C", "D"]);
    }
  });

  it("reorders questions and renumbers them 1..N", () => {
    const out = applyOrder(Q(), ["q3", "q1", "q2"]);
    expect(out.map((q) => q.id)).toEqual(["q3", "q1", "q2"]);
    expect(out.map((q) => q.questionNumber)).toEqual([1, 2, 3]);
    expect(out.map((q) => q.displayNumber)).toEqual([1, 2, 3]);
  });

  it("renumbers question_number too (API shape) and does not invent fields", () => {
    const api = [{ id: "a", question_number: 1, options: [] }, { id: "b", question_number: 2, options: [] }];
    const out = applyOrder(api, ["b", "a"]);
    expect(out.map((q) => q.question_number)).toEqual([1, 2]);
    expect(out.map((q) => q.id)).toEqual(["b", "a"]);
    expect("questionNumber" in out[0]).toBe(false);
  });

  it("shows new letters but keeps the original label for the answer", () => {
    const out = applyOrder(Q(), undefined, { q1: ["C", "A", "D", "B"] });
    const opts = out[0].options;
    expect(opts.map((o) => o.letter)).toEqual(["A", "B", "C", "D"]);
    expect(opts.map((o) => o.label)).toEqual(["C", "A", "D", "B"]);
    // the first option on screen is lettered A but sends C, and carries its own text
    expect(opts[0]).toMatchObject({ letter: "A", label: "C", text: "q1-C" });
    // other questions without an entry stay as they were
    expect(out[1].options.map((o) => o.label)).toEqual(["A", "B", "C", "D"]);
  });

  it("partial question order: unknown ids dropped, missing ids appended in original order", () => {
    const out = applyOrder(Q(), ["zzz", "q3", "q3"]);
    expect(out.map((q) => q.id)).toEqual(["q3", "q1", "q2"]);
    expect(out.map((q) => q.questionNumber)).toEqual([1, 2, 3]);
  });

  it("partial option order: unknown labels dropped, missing labels appended", () => {
    const out = applyOrder(Q(), undefined, { q1: ["D", "X", "B"], ghost: ["A"] });
    expect(out[0].options.map((o) => o.label)).toEqual(["D", "B", "A", "C"]);
    expect(out[0].options.map((o) => o.letter)).toEqual(["A", "B", "C", "D"]);
    expect(out).toHaveLength(3);
  });

  it("ignores malformed order values", () => {
    const out = applyOrder(Q(), "nope" as unknown as string[], { q1: "nope" as unknown as string[] });
    expect(out.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
    expect(out[0].options.map((o) => o.label)).toEqual(["A", "B", "C", "D"]);
  });

  it("handles questions without options (short / long answers) and does not mutate the input", () => {
    const input: { id: string; questionNumber: number; options?: { label: string; text: string }[] }[] = [
      { id: "s1", questionNumber: 1 },
      mk("q2", 2),
    ];
    const snapshot = JSON.stringify(input);
    const out = applyOrder(input, ["q2", "s1"], { q2: ["B", "A"] });
    expect(out[1].options).toEqual([]);
    expect(out[0].options.map((o) => o.label)).toEqual(["B", "A", "C", "D"]);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("displayLetter", () => {
  it("maps 0..n to A, B, C...", () => {
    expect([0, 1, 25].map(displayLetter)).toEqual(["A", "B", "Z"]);
    expect(displayLetter(26)).toBe("27");
  });
});

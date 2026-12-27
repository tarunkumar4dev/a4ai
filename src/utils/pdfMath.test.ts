import { describe, expect, it } from "vitest";
import {
  assignmentInstructions,
  assignmentPiValue,
  assignmentTotalMarks,
  headingWithMarks,
  latexToPdfText,
  stripPiNote,
} from "./pdfMath";

// The two answers from the teacher's real key: the same calculation, flat vs nested exponent braces.
const Q3 = String.raw`Slant height $l = \sqrt{r^2 + h^2} = \sqrt{7^2 + 24^2} = \sqrt{625} = 25$ m.`;
const Q5 = String.raw`Slant height $l = \sqrt{r^{2}+h^{2}} = \sqrt{7^{2}+24^{2}} = \sqrt{49+576} = \sqrt{625} = 25$ m.`;

describe("latexToPdfText (jsPDF fallback maths)", () => {
  it("Q5: nested braces close in the right place and leave no raw caret", () => {
    expect(latexToPdfText(Q5)).toBe("Slant height l = √(r²+h²) = √(7²+24²) = √(49+576) = √(625) = 25 m.");
  });

  it("Q3: flat exponents still render", () => {
    expect(latexToPdfText(Q3)).toBe("Slant height l = √(r² + h²) = √(7² + 24²) = √(625) = 25 m.");
  });

  it("nested and flat forms of one expression agree", () => {
    expect(latexToPdfText(String.raw`$\sqrt{r^{2}+h^{2}}$`)).toBe(latexToPdfText(String.raw`$\sqrt{r^2+h^2}$`));
  });

  it("handles nested frac, exponents the font cannot draw, and an unclosed brace", () => {
    expect(latexToPdfText(String.raw`\frac{x^{2}+1}{\sqrt{y}}`)).toBe("(x²+1/√(y))");
    expect(latexToPdfText(String.raw`x^{10}`)).toBe("x^(10)");
    expect(() => latexToPdfText(String.raw`\sqrt{x^{2}`)).not.toThrow();
  });

  it("does not eat \\left as \\le", () => {
    expect(latexToPdfText(String.raw`\left( a \leq b \right)`)).toBe("( a ≤ b )");
  });
});

describe("assignment marks and the one pi instruction", () => {
  const qs = [
    { marks: 1, text: "Find the area. (Take π = 22/7)" },
    { marks: 1, text: "Find the volume." },
    { marks: 2, text: "Find the CSA (use $\\pi = \\frac{22}{7}$) of the cone." },
  ];

  it("sums marks, and returns null when no question has any", () => {
    expect(assignmentTotalMarks(qs)).toBe(4);
    expect(assignmentTotalMarks([{ text: "a" }, { marks: 0 }])).toBeNull();
  });

  it("builds section headings with their marks", () => {
    expect(headingWithMarks("Multiple Choice Questions", [{ marks: 1 }, { marks: 1 }, { marks: 1 }])).toBe(
      "Multiple Choice Questions (3 × 1 = 3 Marks)",
    );
    expect(headingWithMarks("Long Answer Questions", [{ marks: 5 }, { marks: 4 }])).toBe("Long Answer Questions (9 Marks)");
    expect(headingWithMarks("X", [{ marks: 1 }, {}])).toBe("X");
  });

  it("states pi once when all notes agree, and strips the per-question notes", () => {
    expect(assignmentPiValue(qs)).toBe("22/7");
    expect(assignmentInstructions(qs)).toEqual(["Marks are shown against each question.", "Take π = 22/7 wherever required."]);
    expect(stripPiNote(qs[0].text)).toBe("Find the area.");
    expect(stripPiNote(qs[2].text)).toBe("Find the CSA of the cone.");
  });

  it("keeps the notes where they are when the values differ", () => {
    expect(assignmentPiValue([{ text: "a (Take π = 22/7)" }, { text: "b (Take π = 3.14)" }])).toBeNull();
  });

  it("prints no pi instruction when no question asks for one", () => {
    expect(assignmentInstructions([{ marks: 1, text: "plain" }])).toEqual(["Marks are shown against each question."]);
  });
});

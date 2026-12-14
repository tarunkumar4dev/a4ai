import { describe, expect, it } from "vitest";
import {
  canonicalizeEquation,
  checkNumericalAnswer,
  checkTextAnswerVariants,
  gradePracticeAnswerClient,
  isSingleScalarNumerical,
  normalizeMathText,
  parseCanonicalUnit,
  parseNumericQuantity,
} from "./answerKeyGrading";

describe("answerKeyGrading helpers", () => {
  it("normalizes unicode math characters and superscripts cleanly", () => {
    expect(normalizeMathText("2 × 10^8 m s⁻¹")).toBe("2 * 10^8 m s-1");
    expect(normalizeMathText("v = −37.5 cm")).toBe("v = -37.5 cm");
  });

  it("canonicalizes compatible physics units", () => {
    expect(parseCanonicalUnit("m s^-1")).toBe("m/s");
    expect(parseCanonicalUnit("m s⁻¹")).toBe("m/s");
    expect(parseCanonicalUnit("Dioptre")).toBe("d");
    expect(parseCanonicalUnit("centimeters")).toBe("cm");
  });

  it("parses scientific notation, decimals, fractions, and simple variable prefixes", () => {
    const q1 = parseNumericQuantity("2 × 10^8 m s⁻¹");
    expect(q1.ok).toBe(true);
    expect(q1.value).toBeCloseTo(2e8);
    expect(q1.unitCanon).toBe("m/s");

    const q2 = parseNumericQuantity("P = −0.5 D");
    expect(q2.ok).toBe(true);
    expect(q2.value).toBeCloseTo(-0.5);
    expect(q2.unitCanon).toBe("d");

    const q3 = parseNumericQuantity("+1/3");
    expect(q3.ok).toBe(true);
    expect(q3.value).toBeCloseTo(1 / 3, 5);

    // Reject multi-part descriptive physics sentences cleanly
    expect(parseNumericQuantity("v = +1.15 m (image 1.15 m behind the mirror); m = +0.23").ok).toBe(false);
    expect(parseNumericQuantity("30 cm in front of the mirror").ok).toBe(false);
  });

  it("distinguishes single-scalar numerical keys from multi-part word problems", () => {
    expect(isSingleScalarNumerical("10 cm", ["10 cm", "f = 10 cm"])).toBe(true);
    expect(isSingleScalarNumerical("P = −0.5 D", ["−0.5 D"])).toBe(true);
    expect(isSingleScalarNumerical("2 × 10^8 m s⁻¹", ["2e8 m/s"])).toBe(true);
    expect(
      isSingleScalarNumerical(
        "v = +1.15 m (image 1.15 m behind the mirror); image is virtual, erect and diminished (m = +0.23).",
        ["Image at 1.15 m behind the mirror"],
      ),
    ).toBe(false);
  });

  it("evaluates numerical tolerance, compatible unit conversions, and rejects bad units or values", () => {
    expect(checkNumericalAnswer("10.05 cm", "10 cm", ["f = 10 cm"], "cm", 0.1)).toBe(true);
    expect(checkNumericalAnswer("10.05", "10 cm", ["f = 10 cm"], "cm", 0.1)).toBe(true);
    expect(checkNumericalAnswer("0.1 m", "10 cm", [], "cm", 0)).toBe(true);
    expect(checkNumericalAnswer("10.5 cm", "10 cm", [], "cm", 0.1)).toBe(false);
    expect(checkNumericalAnswer("10 D", "10 cm", [], "cm", 0.1)).toBe(false);
    expect(checkNumericalAnswer("2e8 m/s", "2 × 10^8 m s⁻¹", ["200000000 m/s"], "m s^-1", 0)).toBe(true);
  });

  it("normalizes accepted short/fill-in variants and equations without naive substring false positives", () => {
    expect(checkTextAnswerVariants("Convex Mirror ", "convex mirror", ["diverging mirror"])).toBe(true);
    expect(checkTextAnswerVariants("diverging mirror", "convex mirror", ["diverging mirror"])).toBe(true);
    // Reject mere substring
    expect(checkTextAnswerVariants("mirror", "convex mirror", ["diverging mirror"])).toBe(false);

    // Chemical equations preserve case
    expect(canonicalizeEquation("2H2+O2→2H2O")).toBe("2H2 + O2 -> 2H2O");
    expect(checkTextAnswerVariants("2H2 + O2 -> 2H2O", "2H2+O2→2H2O", [], true)).toBe(true);
    expect(checkTextAnswerVariants("Co", "CO", [], true)).toBe(false);
  });

  it("grades all modes deterministically and refuses grading review_required or unverified keys", () => {
    // Correct MCQ
    expect(
      gradePracticeAnswerClient({
        mode: "mcq",
        options: ["Water", "Glass", "Plastic", "Clay"],
        selectedOptions: [3],
        correctOption: "(d)",
        correctAnswer: "Clay",
        verificationStatus: "verified",
      }),
    ).toEqual({ isGradable: true, isCorrect: true, verificationStatus: "correct" });

    // Incorrect MCQ
    expect(
      gradePracticeAnswerClient({
        mode: "mcq",
        options: ["Water", "Glass", "Plastic", "Clay"],
        selectedOptions: [1],
        correctOption: "(d)",
        verificationStatus: "verified",
      }).isCorrect,
    ).toBe(false);

    // Multi-select exact set vs partial
    expect(
      gradePracticeAnswerClient({
        mode: "mcq_multi",
        options: ["2", "3", "4", "6"],
        selectedOptions: [2, 0],
        correctOptions: ["(a)", "(c)"],
        verificationStatus: "verified",
      }).isCorrect,
    ).toBe(true);
    expect(
      gradePracticeAnswerClient({
        mode: "mcq_multi",
        options: ["2", "3", "4", "6"],
        selectedOptions: [0],
        correctOptions: ["(a)", "(c)"],
        verificationStatus: "verified",
      }).isCorrect,
    ).toBe(false);

    // True/False
    expect(
      gradePracticeAnswerClient({
        mode: "true_false",
        options: ["True", "False"],
        selectedOptions: [1],
        correctAnswer: "False",
        verificationStatus: "verified",
      }).isCorrect,
    ).toBe(true);

    // Missing key
    expect(
      gradePracticeAnswerClient({
        mode: "mcq",
        options: ["A", "B"],
        selectedOptions: [0],
        correctAnswer: null,
        verificationStatus: "unverified",
      }),
    ).toEqual({ isGradable: false, isCorrect: null, verificationStatus: "unverified" });

    // Review-required must never grade as correct/incorrect
    expect(
      gradePracticeAnswerClient({
        mode: "numerical",
        options: [],
        submittedText: "8.57 cm",
        correctAnswer: "8.57 cm",
        reviewRequired: true,
        verificationStatus: "review_required",
      }),
    ).toEqual({ isGradable: false, isCorrect: null, verificationStatus: "review_required" });
  });
});

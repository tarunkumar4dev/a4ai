import { describe, expect, it } from "vitest";
import {
  checkShortAnswerClient,
  decodeOptions,
  getCleanQuestionPrompt,
  inferAnswerMode,
  isQuestionVerifiable,
  matchOptionIndex,
  matchOptionIndices,
  parseAssertionReason,
} from "./practiceOptions";

describe("decodeOptions & NCERT malformed formats", () => {
  it("handles JSON arrays, double-encoded JSON, object maps, and duplicate prefixes", () => {
    expect(decodeOptions('["(A) (A) 2", "B) 4", "(C) 6", "D. 8"]')).toEqual(["2", "4", "6", "8"]);
    expect(decodeOptions(JSON.stringify('["10", "20"]'))).toEqual(["10", "20"]);
    expect(decodeOptions({ options: ["Red", "Blue"] })).toEqual(["Red", "Blue"]);
    expect(decodeOptions({ B: "Second", A: "First" })).toEqual(["First", "Second"]);
  });

  it("splits slash-separated 1-element NCERT options without breaking fractions or URLs", () => {
    expect(decodeOptions(["5 / 4 / 3"])).toEqual(["5", "4", "3"]);
    expect(decodeOptions(["Mesophyll/Bundle sheath/both"])).toEqual(["Mesophyll", "Bundle sheath", "both"]);
    expect(decodeOptions(["Yes / No"])).toEqual(["Yes", "No"]);
    expect(decodeOptions(["3/4"])).toEqual(["3/4"]);
  });

  it("extracts inline (a)-(d) options when options column is empty on MCQs, skipping roman (i)-(ii)", () => {
    const prompt = "Choose the right prime:\n(a) 4\n(b) 7\n(c) 9\n(d) 15";
    const opts = decodeOptions("[]", prompt, "mcq");
    expect(opts).toEqual(["4", "7", "9", "15"]);
    expect(getCleanQuestionPrompt(prompt, opts, "[]")).toBe("Choose the right prime:");

    const romanPrompt = "Answer all sub-parts:\n(i) Find x\n(ii) Find y";
    expect(decodeOptions("[]", romanPrompt, "exercise")).toEqual([]);
  });

  it("detects True/False single-statement questions", () => {
    expect(decodeOptions(null, "State true or false: Zero is a natural number.", "exercise")).toEqual([
      "True",
      "False",
    ]);
    expect(decodeOptions(null, "State whether True or False: Light travels in a straight line.", "fillblank")).toEqual([
      "True",
      "False",
    ]);
  });
});

describe("inferAnswerMode, isQuestionVerifiable, and option matching", () => {
  it("keeps MCQs interactive even when answer key is NULL (honestly marked unverifiable)", () => {
    const mode = inferAnswerMode(["2", "4", "6", "8"], null, "mcq");
    expect(mode).toBe("mcq");
    expect(isQuestionVerifiable(["2", "4", "6", "8"], null, "mcq")).toBe(false);
  });

  it("handles single-choice, multi-correct, and true_false matching without matching letters inside 'and'", () => {
    const opts = ["Alpha", "Beta", "Gamma", "Delta"];
    expect(matchOptionIndices("(a) and (c)", opts)).toEqual([0, 2]);
    expect(matchOptionIndices("both (b) and (d)", opts)).toEqual([1, 3]);
    expect(inferAnswerMode(opts, "(a) and (c)", "mcq")).toBe("mcq_multi");
    expect(inferAnswerMode(["True", "False"], "False", "exercise")).toBe("true_false");
    expect(matchOptionIndex("False", ["True", "False"])).toBe(1);
  });

  it("prefers literal option text match over bare single letter when ambiguous ('a' in ['an','a','the'])", () => {
    expect(matchOptionIndex("a", ["an", "a", "the"])).toBe(1);
    expect(matchOptionIndex("A", ["12", "24", "36", "48"])).toBe(0);
  });

  it("parses Assertion (A) / Reason (R) questions cleanly", () => {
    const parsed = parseAssertionReason(
      "Assertion (A): Metals conduct electricity. Reason (R): Metals have free electrons.",
    );
    expect(parsed).toEqual({
      bodyPrompt: undefined,
      assertion: "Metals conduct electricity.",
      reason: "Metals have free electrons.",
    });
  });

  it("checks fractions, unit spacing, commas, and decimals in short answers", () => {
    expect(checkShortAnswerClient("1/2", "0.5")).toBe(true);
    expect(checkShortAnswerClient("2cm", "2 cm")).toBe(true);
    expect(checkShortAnswerClient("1,000", "1000")).toBe(true);
    expect(checkShortAnswerClient("Answer: 3.14", "3.14")).toBe(true);
    expect(checkShortAnswerClient("2/3", "0.5")).toBe(false);
  });
});

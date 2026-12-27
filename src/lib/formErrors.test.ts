import { zodResolver } from "@hookform/resolvers/zod";
import { describe, expect, it } from "vitest";
import { describeFormErrors } from "./formErrors";
import { formSchema } from "./schema";

const row = (over: Record<string, unknown> = {}) => ({
  id: "r", topic: "Light", quantity: 5, marks: 2, difficulty: "Medium", format: "Short", ...over,
});
const base = { examTitle: "Unit test 1", board: "CBSE", classGrade: "Class 10", subject: "Science", mode: "Simple",
  useNCERT: true, ncertChapters: [], simpleData: [row()] };

/** The errors object react-hook-form really builds for these values. */
async function errorsFor(values: Record<string, unknown>) {
  const res = await zodResolver(formSchema)(values as never, undefined, { fields: {}, shouldUseNativeValidation: false } as never);
  return res.errors;
}

describe("describeFormErrors", () => {
  it("a valid form has nothing to fix", async () => {
    expect(describeFormErrors(await errorsFor(base))).toEqual([]);
  });

  it("a missing chapter names its row instead of a bare 'Required'", async () => {
    const e = await errorsFor({ ...base, simpleData: [row(), row({ marks: 1 }), row({ topic: undefined })] });
    expect(describeFormErrors(e)).toEqual(["Row 3: choose a chapter"]);
  });

  it("an empty chapter says the same", async () => {
    expect(describeFormErrors(await errorsFor({ ...base, simpleData: [row({ topic: "" })] }))).toEqual(["Row 1: choose a chapter"]);
  });

  it("every problem is listed once, in form order", async () => {
    const e = await errorsFor({ ...base, examTitle: undefined, simpleData: [row({ topic: undefined }), row({ topic: "" }), row({ quantity: null })] });
    expect(describeFormErrors(e)).toEqual([
      "Enter an exam title (at least 3 letters)",
      "Row 1: choose a chapter",
      "Row 2: choose a chapter",
      "Row 3: choose how many questions (1-50)",
    ]);
  });

  it("marks out of range and a row without an id are named too", async () => {
    const e = await errorsFor({ ...base, simpleData: [row({ marks: 11 }), row({ id: undefined })] });
    expect(describeFormErrors(e)).toEqual([
      "Row 1: choose the marks each question carries (1-10)",
      "Row 2: remove this row and add it again",
    ]);
  });

  it("never returns a bare 'Required'", () => {
    const out = describeFormErrors({ somethingNew: { message: "Required", type: "invalid_type" }, board: { message: "Required" } });
    expect(out).toEqual(["somethingNew: required", "Choose a board"]);
    expect(out.some((m) => /^required$/i.test(m))).toBe(false);
  });

  it("ignores empty or odd input", () => {
    expect(describeFormErrors(undefined)).toEqual([]);
    expect(describeFormErrors({})).toEqual([]);
    expect(describeFormErrors({ simpleData: [undefined, null] })).toEqual([]);
  });
});

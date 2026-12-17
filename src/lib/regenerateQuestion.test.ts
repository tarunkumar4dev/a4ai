import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { buildRegenerateBody, regenerateErrorMessage } from "./regenerateQuestion";

const q = (over: Record<string, unknown> = {}) => ({
  text: "Old question?", chapter: "Light - Reflection and Refraction", format: "short_answer", marks: 3, difficulty: "hard", ...over,
}) as Parameters<typeof buildRegenerateBody>[0];

const paper = { testId: "t1", meta: { board: "CBSE", classGrade: "Class 10", subject: "Science", customInstructions: "Simple language." } };

describe("buildRegenerateBody", () => {
  it("asks for the same slot: chapter, type, marks, difficulty, and the paper's instructions", () => {
    expect(buildRegenerateBody(q(), paper, "test")).toEqual({
      board: "CBSE", classGrade: "Class 10", subject: "Science", documentType: "test",
      chapter: "Light - Reflection and Refraction", format: "short_answer", marks: 3, difficulty: "hard",
      customInstructions: "Simple language.", testId: "t1", previousText: "Old question?",
    });
  });

  it("sends no instructions for a paper that had none, and keeps the course and formative flag", () => {
    const b = buildRegenerateBody(q(), { testId: "t1", meta: { subject: "Maths", course: "241", includeFormative: true } }, "assignment");
    expect("customInstructions" in b).toBe(false);
    expect(b).toMatchObject({ documentType: "assignment", course: "241", includeFormative: true, subject: "Maths" });
  });

  it("ignores a course value the backend would not accept", () => {
    expect("course" in buildRegenerateBody(q(), { testId: "t", meta: { course: "999" } }, "test")).toBe(false);
  });

  it("keeps marks inside what the backend accepts, cuts a very long question and an over-long note", () => {
    expect(buildRegenerateBody(q({ marks: 0 }), paper, "test").marks).toBe(1);
    expect(buildRegenerateBody(q({ marks: 25 }), paper, "test").marks).toBe(10);
    expect(buildRegenerateBody(q({ text: "x".repeat(9000) }), paper, "test").previousText).toHaveLength(4000);
    expect(buildRegenerateBody(q(), { testId: "t", meta: { customInstructions: "y".repeat(900) } }, "test").customInstructions).toHaveLength(500);
  });

  it("works for a paper without meta or id", () => {
    const b = buildRegenerateBody(q(), { testId: "", meta: undefined as never }, "test");
    expect(b).toMatchObject({ board: "CBSE", classGrade: "Class 10", subject: "Science" });
    expect("testId" in b).toBe(false);
  });
});

describe("regenerateErrorMessage", () => {
  it("shows the server's own plain sentence for a limit or a busy AI", () => {
    expect(regenerateErrorMessage(new ApiError(429, "You have regenerated 30 questions of this paper."))).toContain("30 questions");
    expect(regenerateErrorMessage(new ApiError(502, "Got the same question again. Please try once more."))).toContain("same question");
  });
  it("never shows raw JSON or internals", () => {
    expect(regenerateErrorMessage(new ApiError(429, '{"detail":"x"}'))).toBe("Too many tries. Wait a minute and try again.");
    expect(regenerateErrorMessage(new ApiError(500, "Traceback ..."))).toBe("Could not regenerate this question. Your paper is unchanged.");
    expect(regenerateErrorMessage(new ApiError(401, "no"))).toContain("sign in");
    expect(regenerateErrorMessage(new Error("network"))).toContain("unchanged");
  });
});

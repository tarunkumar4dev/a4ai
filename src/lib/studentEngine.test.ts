import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { showAskA4ai } from "@/components/agent/AskA4aiLauncher";
import { studentNavItems } from "@/components/student/StudentNav";
import { parseQuestions } from "@/lib/practiceApi";

describe("Student Engine hardening", () => {
  it("exposes Home, Practice, Progress, Revisit navigation items for students only", () => {
    const stuLabels = studentNavItems("/student/dashboard", true).map((i) => i.label);
    expect(stuLabels).toContain("Dashboard");
    expect(stuLabels).toContain("Practice");
    expect(stuLabels).toContain("Progress");
    expect(stuLabels).toContain("Revisit");

    const tchLabels = studentNavItems("/dashboard", false).map((i) => i.label);
    expect(tchLabels).not.toContain("Revisit");
    expect(tchLabels).not.toContain("Progress");
  });

  it("blocks voice/agent launcher from student role and unresolved sessions while preserving staff routes", () => {
    expect(showAskA4ai("/student/dashboard", "student")).toBe(false);
    expect(showAskA4ai("/practice", "student")).toBe(false);
    expect(showAskA4ai("/progress", "student")).toBe(false);
    expect(showAskA4ai("/revisit", "student")).toBe(false);
    expect(showAskA4ai("/dashboard", "student")).toBe(false);
    expect(showAskA4ai("/dashboard", null)).toBe(false);
    expect(showAskA4ai("/dashboard", undefined)).toBe(false);
    expect(showAskA4ai("/dashboard", "none")).toBe(false);

    // Staff voice/agent launcher MUST remain enabled on staff routes.
    expect(showAskA4ai("/dashboard", "teacher")).toBe(true);
    expect(showAskA4ai("/institute", "admin")).toBe(true);
    expect(showAskA4ai("/hod", "hod")).toBe(true);
  });

  it("parses shuffled, timed-mode, and server deadline fields cleanly without fabricating answers", () => {
    const page = parseQuestions({
      total: 1,
      hasMore: false,
      timed_mode: true,
      per_question_seconds: 90,
      server_now: "2026-12-21T15:59:00Z",
      questions: [
        {
          id: 42,
          question_text: "Find sin 30°.",
          question_type: "mcq",
          options: ["1", "1/2", "0", "√3/2"],
          option_shuffled: true,
          question_deadline_at: "2026-12-21T16:00:30Z",
          answer_mode: "mcq",
          is_verifiable: true,
          has_answer_key: true,
          answer: null,
        },
      ],
    });
    expect(page.timedMode).toBe(true);
    expect(page.perQuestionSeconds).toBe(90);
    expect(page.serverNow).toBe("2026-12-21T15:59:00Z");
    expect(page.questions[0].optionShuffled).toBe(true);
    expect(page.questions[0].questionDeadlineAt).toBe("2026-12-21T16:00:30Z");
    expect(page.questions[0].answer).toBeNull();
  });

  it("does not select answer column directly inside questionsFromDb fallback", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/practiceApi.ts"), "utf-8");
    const fnStart = src.indexOf("export async function questionsFromDb");
    expect(fnStart).toBeGreaterThan(-1);
    const fnChunk = src.slice(fnStart, fnStart + 1200);
    const selectMatch = fnChunk.match(/\.select\("([^"]+)"/);
    expect(selectMatch).not.toBeNull();
    const cols = selectMatch![1].split(",").map((s) => s.trim());
    expect(cols).not.toContain("answer");
    expect(cols).not.toContain("explanation");
  });

  it("renders answer input and Submit Answer for unkeyed Class 10 Maths word problems (mode === 'none')", () => {
    const page = parseQuestions({
      total: 1,
      hasMore: false,
      questions: [
        {
          id: 901,
          question_text: "The length of the minute hand of a clock is 14 cm. Find the area swept by the minute hand in 5 minutes.",
          question_type: "exercise",
          options: [],
          answer: null,
        },
      ],
    });
    expect(page.questions[0].answerMode).toBe("none");
    expect(page.questions[0].answer).toBeNull();
    expect(page.questions[0].isVerifiable).toBe(false);

    const src = readFileSync(resolve(process.cwd(), "src/pages/practice/PracticeSession.tsx"), "utf-8");
    expect(src).toContain('(mode === "self_study" || mode === "none") && !showCheckedState');
    expect(src).toContain("MAX_TEXT_ANSWER_LEN = 4000");
    expect(src).toContain("Answer submitted — evaluation unavailable");
    expect(src).toContain("DRAFT_STORAGE_PREFIX");
  });
});

// src/lib/regenerateQuestion.ts
// The ↻ button on a question card: one new question for the same slot of the paper (same chapter, type, marks and
// difficulty, and the paper's instructions). Served by POST /regenerate-question: one small AI call, no paper quota.
// Pure helpers, so they can be tested.

import type { GeneratedQuestion, GenerateTestResponse } from "@/lib/api";

export interface RegenerateBody {
  board: string;
  classGrade: string;
  subject: string;
  documentType: "test" | "assignment";
  chapter: string;
  format: string;
  marks: number;
  difficulty: string;
  course?: string;
  includeFormative?: boolean;
  customInstructions?: string;
  testId?: string;
  previousText: string;
}

/** What to ask the backend for, from the question being replaced and the paper it belongs to. */
export function buildRegenerateBody(
  q: Pick<GeneratedQuestion, "chapter" | "format" | "marks" | "difficulty" | "text">,
  result: Pick<GenerateTestResponse, "testId" | "meta">,
  documentType: "test" | "assignment",
): RegenerateBody {
  const meta = result.meta ?? {};
  const course = meta.course === "041" || meta.course === "241" ? meta.course : undefined;
  const note = typeof meta.customInstructions === "string" ? meta.customInstructions.trim().slice(0, 500) : "";
  return {
    board: meta.board || "CBSE",
    classGrade: meta.classGrade || "Class 10",
    subject: meta.subject || "Science",
    documentType,
    chapter: q.chapter,
    format: q.format || "mcq",
    marks: Math.min(10, Math.max(1, Math.round(Number(q.marks)) || 1)),
    difficulty: q.difficulty || "medium",
    ...(course ? { course } : {}),
    ...(meta.includeFormative ? { includeFormative: true } : {}),
    ...(note ? { customInstructions: note } : {}),
    ...(result.testId ? { testId: result.testId } : {}),
    previousText: (q.text || "").slice(0, 4000),
  };
}

/** A short message for the teacher from a failed call; never raw JSON or server internals. */
export function regenerateErrorMessage(err: unknown): string {
  const e = err as { status?: number; detail?: unknown } | null;
  if (e?.status === 429 || e?.status === 502 || e?.status === 503) {
    if (typeof e.detail === "string" && e.detail.trim() && !e.detail.trim().startsWith("{")) return e.detail;
    return e.status === 429 ? "Too many tries. Wait a minute and try again." : "The AI could not make a new question. Try again.";
  }
  if (e?.status === 401) return "Please sign in to regenerate a question.";
  return "Could not regenerate this question. Your paper is unchanged.";
}

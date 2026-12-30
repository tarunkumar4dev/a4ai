// src/lib/savedTestToResult.ts
// GET /api/v1/test-generator/test/{id} returns the saved rows as they sit in the database (snake_case: a `tests`
// row plus `questions`). The paper view takes the shape the generator returns (GenerateTestResponse), so this turns
// one into the other. Pure, so it can be tested.

import type { GeneratedQuestion, GenerateTestResponse } from "@/lib/api";

type Row = Record<string, any>;

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : v == null ? fallback : String(v));
const orNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Options are a JSON array in the database; tolerate a JSON string or nothing. */
function toOptions(v: unknown): string[] {
  let raw = v;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = []; }
  }
  return Array.isArray(raw) ? raw.map((o) => str(o)) : [];
}

/** "10" -> "Class 10"; anything already worded ("Class 10", "XII") is kept. */
function toClassLabel(v: unknown): string {
  const s = str(v).trim();
  if (!s) return "";
  return /^\d+$/.test(s) ? `Class ${s}` : s;
}

export function savedQuestionToGenerated(q: Row, index: number): GeneratedQuestion {
  const isManual = Boolean(q.is_manual ?? q.isManual);
  const out: GeneratedQuestion = {
    id: str(q.id, `q-${index + 1}`),
    text: str(q.text ?? q.question_text),
    options: toOptions(q.options),
    correctAnswer: str(q.correct_answer ?? q.correctAnswer),
    explanation: str(q.explanation),
    marks: Number(q.marks) || 1,
    difficulty: str(q.difficulty, "medium"),
    bloomLevel: orNull(q.bloom_level ?? q.bloomLevel),
    chapter: str(q.chapter),
    topic: orNull(q.topic),
    format: str(q.format, "mcq"),
    validationStatus: str(q.validation_status ?? q.validationStatus, "needs_review"),
    section: orNull(q.section),
  };
  if (isManual) out.isManual = true;
  const imageUrl = orNull(q.image_url ?? q.imageUrl);
  if (imageUrl) out.imageUrl = imageUrl;
  if (q.answer_table ?? q.answerTable) out.answerTable = q.answer_table ?? q.answerTable;
  const questionTable = q.question_table ?? q.questionTable;
  if (questionTable) (out as any).questionTable = questionTable;
  if (q.model_answer ?? q.modelAnswer) out.modelAnswer = q.model_answer ?? q.modelAnswer;
  if (q.marking_scheme ?? q.markingScheme) out.markingScheme = q.marking_scheme ?? q.markingScheme;
  if (q.common_mistakes ?? q.commonMistakes) out.commonMistakes = q.common_mistakes ?? q.commonMistakes;
  if (q.sub_parts ?? q.subParts) out.subParts = q.sub_parts ?? q.subParts;
  if (q.is_or ?? q.isOr ?? q._is_or) out._is_or = true;
  // the question-bank link survives edit and re-save (the backend reads bankQuestionId); only a safe positive integer
  const bankId = q.bank_question_id ?? q.bankQuestionId;
  if (typeof bankId === "number" && Number.isSafeInteger(bankId) && bankId > 0) (out as any).bankQuestionId = bankId;
  return out;
}

/** The saved paper in the shape <GeneratedTestView> takes. testId is kept, so edits and exports save back to it. */
export function savedTestToResult(saved: Row): GenerateTestResponse {
  const rows: Row[] = Array.isArray(saved?.questions) ? [...saved.questions] : [];
  // The endpoint already orders by position; sort again so a different order from the server cannot scramble the paper.
  rows.sort((a, b) => (Number(a?.position) || 0) - (Number(b?.position) || 0));
  const questions = rows.map(savedQuestionToGenerated);
  const rp: Row = saved?.request_payload && typeof saved.request_payload === "object" ? saved.request_payload : {};
  const totalMarks = questions.reduce((s, q) => s + (Number(q.marks) || 0), 0);
  return {
    ok: true,
    testId: str(saved?.id),
    examTitle: str(saved?.exam_title ?? saved?.examTitle, "Test Paper"),
    questions,
    totalMarks: totalMarks || Number(saved?.total_marks) || 0,
    totalQuestions: questions.length,
    generationTime: 0,
    status: str(saved?.status, "saved"),
    meta: {
      board: str(saved?.board, "CBSE"),
      classGrade: toClassLabel(saved?.class_grade),
      subject: str(saved?.subject),
      paperDate: orNull(saved?.paper_date) ?? undefined,
      cbsePattern: Boolean(saved?.cbse_pattern),
      documentType: str(rp.document_type ?? rp.documentType, "test"),
      openedFromSaved: true,
    },
  };
}

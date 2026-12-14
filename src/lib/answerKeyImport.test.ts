import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRejectedRecordsReport,
  parseAnswerKeyFileJson,
  validateAndBuildImportPreview,
  type DbQuestionPreviewRow,
  type ExistingAnswerKeyRow,
} from "./answerKeyImport";

function makeDbQuestion(id: number, overrides: Partial<DbQuestionPreviewRow> = {}): DbQuestionPreviewRow {
  return {
    id,
    class_grade: "10",
    subject: "Science",
    chapter: "Light Reflection and Refraction",
    question_number: `Q${id}`,
    question_text: `Sample question ${id}`,
    question_type: "exercise",
    difficulty: "medium",
    options: [],
    existing_bank_answer: null,
    quality_status: null,
    ...overrides,
  };
}

describe("answerKeyImport validation & preview builder", () => {
  it("validates malformed JSON, missing metadata, and missing answers array", () => {
    expect(parseAnswerKeyFileJson("{bad json").ok).toBe(false);
    expect(parseAnswerKeyFileJson("[]").ok).toBe(false);
    expect(parseAnswerKeyFileJson('{"answers": []}').error).toContain("metadata");
    expect(parseAnswerKeyFileJson('{"metadata": {"class":"10"}}').error).toContain("answers");

    const countMismatch = parseAnswerKeyFileJson(
      JSON.stringify({
        metadata: { class: "10", subject: "Science", chapter: "Light", questions_processed: 5 },
        answers: [{ question_id: 1, answer_type: "short_answer", correct_answer: "Yes" }],
      }),
    );
    expect(countMismatch.ok).toBe(true);
    expect(countMismatch.metadataWarnings.some((w) => w.includes("questions_processed"))).toBe(true);
  });

  it("detects duplicate IDs, unknown IDs, bad MCQ options, invalid types, empty answers, bad confidence & review_required", () => {
    const dbMap = new Map<number, DbQuestionPreviewRow>([
      [1, makeDbQuestion(1, { question_type: "mcq", options: ["Water", "Glass", "Plastic", "Clay"] })],
      [2, makeDbQuestion(2, { question_type: "mcq", options: ["A1", "B1", "C1", "D1"] })],
      [3, makeDbQuestion(3, { question_type: "short_answer" })],
      [4, makeDbQuestion(4, { question_type: "short_answer" })],
      [5, makeDbQuestion(5, { question_type: "short_answer" })],
      [6, makeDbQuestion(6, { question_type: "mcq", options: ["X", "Y"] })],
    ]);

    const existingMap = new Map<number, ExistingAnswerKeyRow>([
      [
        4,
        {
          id: "k-4",
          question_id: 4,
          answer_type: "short_answer",
          correct_option: null,
          correct_options: [],
          correct_answer: "Existing stored key",
          verification_status: "verified",
          review_required: false,
          review_reason: null,
          confidence: 0.99,
          import_batch_id: "b-1",
          updated_at: "2026-11-28T00:00:00Z",
        },
      ],
    ]);

    const records = [
      // Valid importable MCQ
      { question_id: 1, answer_type: "mcq", correct_option: "(d)", correct_answer: "Clay", confidence: 0.98, verification_status: "model_generated", review_required: false },
      // Duplicate question_id 1
      { question_id: 1, answer_type: "mcq", correct_option: "(d)", correct_answer: "Clay", confidence: 0.98, verification_status: "model_generated", review_required: false },
      // Unknown question_id 999
      { question_id: 999, answer_type: "short_answer", correct_answer: "Valid text", confidence: 0.9 },
      // Invalid MCQ option (e) on 4-option question
      { question_id: 2, answer_type: "mcq", correct_option: "(e)", correct_answer: "Impossible", confidence: 0.9 },
      // Invalid answer type & empty answer & confidence > 1
      { question_id: 3, answer_type: "bad_type", correct_answer: "   ", confidence: 1.4 },
      // Existing conflict (valid, conflict status)
      { question_id: 4, answer_type: "short_answer", correct_answer: "Updated proposal", confidence: 0.91 },
      // Valid review_required item (importable for admin review, never auto-coins)
      { question_id: 5, answer_type: "short_answer", correct_answer: "Truncated prompt draft", confidence: 0.3, verification_status: "review_required", review_required: true, review_reason: "Truncated question" },
      // Invalid mcq_multi out-of-range option
      { question_id: 6, answer_type: "mcq_multi", correct_options: ["(a)", "(d)"], correct_answer: "X, D" },
      // Missing question_id
      { question_id: null, answer_type: "short_answer", correct_answer: "Missing id" },
    ];

    const preview = validateAndBuildImportPreview(records, dbMap, existingMap, { class: "10", subject: "Science" });
    expect(preview.summary.totalRecords).toBe(9);
    expect(preview.summary.duplicateIds).toBe(1);
    expect(preview.summary.unknownIds).toBe(1);
    expect(preview.summary.existingKeys).toBe(1);
    expect(preview.summary.reviewRequiredRecords).toBe(1);
    expect(preview.summary.validRecords).toBe(3); // ids 1, 4, 5
    expect(preview.summary.invalidRecords).toBe(6);
    expect(preview.summary.importableRecords).toBe(2); // ids 1 & 5 (id 4 is conflict)

    expect(preview.rows[0].importStatus).toBe("importable");
    expect(preview.rows[1].importStatus).toBe("duplicate");
    expect(preview.rows[2].importStatus).toBe("unknown");
    expect(preview.rows[3].errors.some((e) => e.includes("option"))).toBe(true);
    expect(preview.rows[4].errors.length).toBeGreaterThanOrEqual(3);
    expect(preview.rows[5].importStatus).toBe("conflict");
    expect(preview.rows[6].reviewRequired).toBe(true);
    expect(preview.rows[6].importStatus).toBe("importable");

    const rejectedJson = JSON.parse(buildRejectedRecordsReport(preview.rows));
    expect(rejectedJson.total_rejected).toBe(6);
  });

  it("validates the real answers/answers_batch1.json file cleanly", () => {
    const filePath = path.resolve(process.cwd(), "answers/answers_batch1.json");
    const raw = readFileSync(filePath, "utf-8");
    const parsed = parseAnswerKeyFileJson(raw);
    expect(parsed.ok).toBe(true);
    expect(parsed.records).toHaveLength(100);
    expect(parsed.metadata?.class).toBe("10");
    expect(parsed.metadata?.subject).toBe("Science");
    expect(parsed.metadata?.chapter).toBe("Light Reflection and Refraction");

    // Simulate matching all 100 DB rows with MCQ options for 32..37 & 82..87
    const mcqIds = new Set([32, 33, 34, 35, 36, 37, 82, 83, 84, 85, 86, 87]);
    const dbMap = new Map<number, DbQuestionPreviewRow>();
    for (let id = 1; id <= 100; id++) {
      dbMap.set(
        id,
        makeDbQuestion(id, {
          question_type: mcqIds.has(id) ? "mcq" : "exercise",
          options: mcqIds.has(id) ? ["Opt A", "Opt B", "Opt C", "Opt D"] : [],
        }),
      );
    }

    const preview = validateAndBuildImportPreview(parsed.records, dbMap, new Map(), parsed.metadata);
    expect(preview.summary.totalRecords).toBe(100);
    expect(preview.summary.validRecords).toBe(100);
    expect(preview.summary.invalidRecords).toBe(0);
    expect(preview.summary.duplicateIds).toBe(0);
    expect(preview.summary.unknownIds).toBe(0);
    expect(preview.summary.reviewRequiredRecords).toBe(1);
    expect(preview.summary.importableRecords).toBe(100);
    expect(preview.rows.find((r) => r.questionId === 97)?.reviewRequired).toBe(true);
  });
});

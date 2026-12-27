import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanAnswerText, decodeOptions, matchOptionIndex } from "@/lib/practiceOptions";

export const ALLOWED_ANSWER_TYPES = [
  "mcq",
  "mcq_multi",
  "true_false",
  "numerical",
  "fill_in_blank",
  "short_answer",
  "long_answer",
  "assertion_reason",
  "equation",
  "diagram",
] as const;

export type AnswerKeyType = (typeof ALLOWED_ANSWER_TYPES)[number];

export const ALLOWED_VERIFICATION_STATUSES = [
  "model_generated",
  "review_required",
  "unverified",
  "verified",
  "human_verified",
  "ncert_verified",
  "rejected",
] as const;

export type AnswerKeyVerificationStatus = (typeof ALLOWED_VERIFICATION_STATUSES)[number];

const ANSWER_TYPE_SET = new Set<string>(ALLOWED_ANSWER_TYPES);
const VERIFICATION_SET = new Set<string>(ALLOWED_VERIFICATION_STATUSES);

export interface AnswerKeyBatchMetadata {
  class?: string;
  subject?: string;
  chapter?: string;
  batch_id?: string;
  questions_processed?: number;
  [key: string]: unknown;
}

export interface RawAnswerKeyRecord {
  question_id: unknown;
  answer_type?: unknown;
  correct_option?: unknown;
  correct_options?: unknown;
  correct_answer?: unknown;
  accepted_answers?: unknown;
  unit?: unknown;
  tolerance?: unknown;
  explanation?: unknown;
  solution_steps?: unknown;
  marking_points?: unknown;
  confidence?: unknown;
  verification_status?: unknown;
  review_required?: unknown;
  review_reason?: unknown;
  source_basis?: unknown;
}

export interface NormalizedAnswerKeyRecord {
  question_id: number;
  answer_type: AnswerKeyType;
  correct_option: string | null;
  correct_options: string[];
  correct_answer: string;
  accepted_answers: string[];
  unit: string | null;
  tolerance: number | null;
  explanation: string | null;
  solution_steps: string[];
  marking_points: string[];
  confidence: number | null;
  verification_status: AnswerKeyVerificationStatus;
  review_required: boolean;
  review_reason: string | null;
  source_basis: string | null;
}

export interface DbQuestionPreviewRow {
  id: number;
  class_grade: string | null;
  subject: string | null;
  chapter: string | null;
  question_number: string | null;
  question_text: string;
  question_type: string | null;
  difficulty: string | null;
  options: string[];
  raw_options?: unknown;
  existing_bank_answer: string | null;
  quality_status: string | null;
}

export interface ExistingAnswerKeyRow {
  id: string;
  question_id: number;
  answer_type: string;
  correct_option: string | null;
  correct_options: string[];
  correct_answer: string;
  verification_status: string;
  review_required: boolean;
  review_reason: string | null;
  confidence: number | null;
  import_batch_id: string | null;
  updated_at: string;
}

export type PreviewImportStatus =
  | "importable"
  | "conflict"
  | "invalid"
  | "duplicate"
  | "unknown";

export interface AnswerKeyPreviewRow {
  index: number;
  questionId: number | null;
  raw: RawAnswerKeyRecord;
  normalized: NormalizedAnswerKeyRecord | null;
  dbQuestion: DbQuestionPreviewRow | null;
  existingKey: ExistingAnswerKeyRow | null;
  isValid: boolean;
  isMatched: boolean;
  isDuplicate: boolean;
  hasConflict: boolean;
  reviewRequired: boolean;
  errors: string[];
  warnings: string[];
  importStatus: PreviewImportStatus;
}

export interface AnswerKeyImportSummary {
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  matchedQuestions: number;
  unknownIds: number;
  duplicateIds: number;
  existingKeys: number;
  reviewRequiredRecords: number;
  importableRecords: number;
}

export interface ParsedAnswerKeyJsonResult {
  ok: boolean;
  error?: string;
  metadata?: AnswerKeyBatchMetadata;
  metadataWarnings: string[];
  records: RawAnswerKeyRecord[];
}

export interface ImportExecutionResult {
  ok: boolean;
  batchIds: string[];
  totalSubmitted: number;
  insertedCount: number;
  overwrittenCount: number;
  skippedCount: number;
  rejectedCount: number;
  rejectedRecords: Array<{ index?: number; question_id?: number | null; reason: string; raw?: RawAnswerKeyRecord }>;
  errorMessage?: string;
}

/** Parses and validates the outer JSON envelope `{ metadata, answers }`. */
export function parseAnswerKeyFileJson(rawText: string): ParsedAnswerKeyJsonResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Malformed JSON: ${err.message}` : "Malformed JSON file",
      metadataWarnings: [],
      records: [],
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "Root JSON value must be an object with { metadata, answers }.",
      metadataWarnings: [],
      records: [],
    };
  }

  const root = parsed as Record<string, unknown>;
  if (!root.metadata || typeof root.metadata !== "object" || Array.isArray(root.metadata)) {
    return {
      ok: false,
      error: "Missing or invalid 'metadata' object in JSON.",
      metadataWarnings: [],
      records: [],
    };
  }

  if (!Array.isArray(root.answers)) {
    return {
      ok: false,
      error: "Missing or invalid 'answers' array in JSON.",
      metadataWarnings: [],
      records: [],
    };
  }

  const meta = root.metadata as AnswerKeyBatchMetadata;
  const warnings: string[] = [];
  if (!String(meta.class ?? "").trim()) warnings.push("metadata.class is blank");
  if (!String(meta.subject ?? "").trim()) warnings.push("metadata.subject is blank");
  if (!String(meta.chapter ?? "").trim()) warnings.push("metadata.chapter is blank");
  if (
    typeof meta.questions_processed === "number" &&
    meta.questions_processed !== root.answers.length
  ) {
    warnings.push(
      `metadata.questions_processed (${meta.questions_processed}) differs from answers.length (${root.answers.length})`,
    );
  }

  return {
    ok: true,
    metadata: meta,
    metadataWarnings: warnings,
    records: root.answers as RawAnswerKeyRecord[],
  };
}

function parsePositiveIntId(val: unknown): number | null {
  if (typeof val === "number") {
    return Number.isSafeInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === "string" && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x ?? "").trim()).filter(Boolean);
}

/** Validates every incoming record against schema rules, DB questions, MCQ option bounds, and existing keys. */
export function validateAndBuildImportPreview(
  records: RawAnswerKeyRecord[],
  dbQuestionsById: Map<number, DbQuestionPreviewRow>,
  existingKeysById: Map<number, ExistingAnswerKeyRow>,
  metadata?: AnswerKeyBatchMetadata,
): { rows: AnswerKeyPreviewRow[]; summary: AnswerKeyImportSummary } {
  const seenIds = new Set<number>();
  const rows: AnswerKeyPreviewRow[] = [];

  let validRecords = 0;
  let invalidRecords = 0;
  let matchedQuestions = 0;
  let unknownIds = 0;
  let duplicateIds = 0;
  let existingKeys = 0;
  let reviewRequiredRecords = 0;
  let importableRecords = 0;

  for (let i = 0; i < records.length; i++) {
    const raw = records[i];
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push("Record must be a JSON object");
      invalidRecords++;
      rows.push({
        index: i,
        questionId: null,
        raw: (raw ?? {}) as RawAnswerKeyRecord,
        normalized: null,
        dbQuestion: null,
        existingKey: null,
        isValid: false,
        isMatched: false,
        isDuplicate: false,
        hasConflict: false,
        reviewRequired: false,
        errors,
        warnings,
        importStatus: "invalid",
      });
      continue;
    }

    const qid = parsePositiveIntId(raw.question_id);
    if (qid === null) {
      errors.push("Missing or invalid integer question_id");
    }

    let isDuplicate = false;
    if (qid !== null) {
      if (seenIds.has(qid)) {
        isDuplicate = true;
        duplicateIds++;
        errors.push(`Duplicate question_id ${qid} inside file`);
      } else {
        seenIds.add(qid);
      }
    }

    const dbQuestion = qid !== null ? dbQuestionsById.get(qid) ?? null : null;
    const isMatched = dbQuestion !== null;
    if (qid !== null && !isDuplicate) {
      if (isMatched) {
        matchedQuestions++;
        if (metadata?.class && dbQuestion.class_grade && String(metadata.class).trim() !== dbQuestion.class_grade.trim()) {
          warnings.push(`Class mismatch (JSON: ${metadata.class}, DB: ${dbQuestion.class_grade})`);
        }
        if (metadata?.subject && dbQuestion.subject && String(metadata.subject).trim().toLowerCase() !== dbQuestion.subject.trim().toLowerCase()) {
          warnings.push(`Subject mismatch (JSON: ${metadata.subject}, DB: ${dbQuestion.subject})`);
        }
        if (dbQuestion.quality_status === "duplicate" || dbQuestion.quality_status === "junk") {
          warnings.push(`DB question quality_status is '${dbQuestion.quality_status}'`);
        }
      } else {
        unknownIds++;
        errors.push(`Unknown question_id ${qid} not found in ncert_questions`);
      }
    }

    const rawType = String(raw.answer_type ?? "").trim().toLowerCase();
    if (!rawType || !ANSWER_TYPE_SET.has(rawType)) {
      errors.push(`Invalid answer_type '${String(raw.answer_type ?? "")}'`);
    }

    const correctAnswer = cleanAnswerText(typeof raw.correct_answer === "string" ? raw.correct_answer : raw.correct_answer == null ? "" : String(raw.correct_answer));
    if (!correctAnswer) {
      errors.push("Missing or empty correct_answer");
    }

    let confidence: number | null = null;
    if (raw.confidence !== undefined && raw.confidence !== null && raw.confidence !== "") {
      const c = Number(raw.confidence);
      if (!Number.isFinite(c) || c < 0 || c > 1) {
        errors.push(`Confidence out of range [0, 1]: ${String(raw.confidence)}`);
      } else {
        confidence = c;
      }
    }

    let tolerance: number | null = null;
    if (raw.tolerance !== undefined && raw.tolerance !== null && raw.tolerance !== "") {
      const t = Number(raw.tolerance);
      if (!Number.isFinite(t) || t < 0) {
        errors.push(`Invalid tolerance (must be >= 0): ${String(raw.tolerance)}`);
      } else {
        tolerance = t;
      }
    }

    const verRaw = String(raw.verification_status ?? "model_generated").trim().toLowerCase();
    if (!VERIFICATION_SET.has(verRaw)) {
      errors.push(`Invalid verification_status '${verRaw}'`);
    }

    const correctOption = raw.correct_option != null && String(raw.correct_option).trim()
      ? String(raw.correct_option).trim()
      : null;
    const correctOptions = toStringArray(raw.correct_options);

    // MCQ option bounds check against DB question options
    if (dbQuestion && (rawType === "mcq" || rawType === "mcq_multi")) {
      const opts = decodeOptions(dbQuestion.options, dbQuestion.question_text, dbQuestion.question_type);
      if (rawType === "mcq") {
        if (opts.length >= 2) {
          const idx = correctOption
            ? matchOptionIndex(correctOption, opts)
            : matchOptionIndex(correctAnswer, opts);
          if (idx === null) {
            errors.push(
              `MCQ option '${correctOption ?? correctAnswer ?? ""}' does not match DB options (${opts.length} choices)`,
            );
          }
        } else if (!correctOption) {
          errors.push("MCQ record missing correct_option");
        }
      } else if (rawType === "mcq_multi" && opts.length >= 2) {
        if (correctOptions.length === 0) {
          errors.push("Multi-select MCQ missing correct_options array");
        } else {
          const bad = correctOptions.find((c) => matchOptionIndex(c, opts) === null);
          if (bad) {
            errors.push(`Invalid multi-select option ID '${bad}' for ${opts.length} options`);
          }
        }
      }
    } else if (rawType === "mcq" && !correctOption && !correctAnswer) {
      errors.push("MCQ missing correct_option");
    }

    const reviewRequired = raw.review_required === true || verRaw === "review_required" || verRaw === "rejected";
    if (reviewRequired) reviewRequiredRecords++;
    if (dbQuestion?.existing_bank_answer && cleanAnswerText(dbQuestion.existing_bank_answer)) {
      warnings.push("Original ncert_questions row has non-empty answer column (will remain untouched)");
    }

    const existingKey = qid !== null && !isDuplicate ? existingKeysById.get(qid) ?? null : null;
    const hasConflict = existingKey !== null;
    if (hasConflict) existingKeys++;

    const isValid = errors.length === 0;
    if (isValid) {
      validRecords++;
      if (!hasConflict) importableRecords++;
    } else {
      invalidRecords++;
    }

    const normalized: NormalizedAnswerKeyRecord | null = isValid && qid !== null && correctAnswer
      ? {
          question_id: qid,
          answer_type: rawType as AnswerKeyType,
          correct_option: correctOption,
          correct_options: correctOptions,
          correct_answer: correctAnswer,
          accepted_answers: toStringArray(raw.accepted_answers),
          unit: raw.unit != null && String(raw.unit).trim() ? String(raw.unit).trim() : null,
          tolerance,
          explanation: raw.explanation != null && String(raw.explanation).trim() ? String(raw.explanation).trim() : null,
          solution_steps: toStringArray(raw.solution_steps),
          marking_points: toStringArray(raw.marking_points),
          confidence,
          verification_status: verRaw as AnswerKeyVerificationStatus,
          review_required: reviewRequired,
          review_reason: raw.review_reason != null && String(raw.review_reason).trim() ? String(raw.review_reason).trim() : null,
          source_basis: raw.source_basis != null && String(raw.source_basis).trim() ? String(raw.source_basis).trim() : null,
        }
      : null;

    const importStatus: PreviewImportStatus = isDuplicate
      ? "duplicate"
      : qid !== null && !isMatched
        ? "unknown"
        : !isValid
          ? "invalid"
          : hasConflict
            ? "conflict"
            : "importable";

    rows.push({
      index: i,
      questionId: qid,
      raw,
      normalized,
      dbQuestion,
      existingKey,
      isValid,
      isMatched,
      isDuplicate,
      hasConflict,
      reviewRequired,
      errors,
      warnings,
      importStatus,
    });
  }

  return {
    rows,
    summary: {
      totalRecords: records.length,
      validRecords,
      invalidRecords,
      matchedQuestions,
      unknownIds,
      duplicateIds,
      existingKeys,
      reviewRequiredRecords,
      importableRecords,
    },
  };
}

/** Batch-fetches matching ncert_questions + existing answer keys via privileged admin RPC in <=500 ID chunks. */
export async function previewAnswerKeysAgainstDb(
  client: SupabaseClient,
  questionIds: number[],
): Promise<{
  dbQuestionsById: Map<number, DbQuestionPreviewRow>;
  existingKeysById: Map<number, ExistingAnswerKeyRow>;
}> {
  const uniqueIds = Array.from(new Set(questionIds.filter((x) => Number.isSafeInteger(x) && x > 0)));
  const dbQuestionsById = new Map<number, DbQuestionPreviewRow>();
  const existingKeysById = new Map<number, ExistingAnswerKeyRow>();

  for (let offset = 0; offset < uniqueIds.length; offset += 250) {
    const chunk = uniqueIds.slice(offset, offset + 250);
    const { data, error } = await client.rpc("admin_preview_ncert_answer_keys", {
      p_question_ids: chunk,
    });
    if (error) throw error;
    const payload = (data ?? {}) as { questions?: unknown[]; existing_keys?: unknown[] };
    for (const q of payload.questions ?? []) {
      const row = q as Record<string, unknown>;
      const id = Number(row.id);
      if (!Number.isSafeInteger(id)) continue;
      dbQuestionsById.set(id, {
        id,
        class_grade: typeof row.class_grade === "string" ? row.class_grade : null,
        subject: typeof row.subject === "string" ? row.subject : null,
        chapter: typeof row.chapter === "string" ? row.chapter : null,
        question_number: typeof row.question_number === "string" ? row.question_number : null,
        question_text: String(row.question_text ?? ""),
        question_type: typeof row.question_type === "string" ? row.question_type : null,
        difficulty: typeof row.difficulty === "string" ? row.difficulty : null,
        options: Array.isArray(row.options) ? row.options.map(String) : [],
        raw_options: row.raw_options,
        existing_bank_answer: typeof row.existing_bank_answer === "string" ? row.existing_bank_answer : null,
        quality_status: typeof row.quality_status === "string" ? row.quality_status : null,
      });
    }
    for (const k of payload.existing_keys ?? []) {
      const row = k as Record<string, unknown>;
      const qid = Number(row.question_id);
      if (!Number.isSafeInteger(qid)) continue;
      existingKeysById.set(qid, {
        id: String(row.id),
        question_id: qid,
        answer_type: String(row.answer_type ?? ""),
        correct_option: typeof row.correct_option === "string" ? row.correct_option : null,
        correct_options: Array.isArray(row.correct_options) ? row.correct_options.map(String) : [],
        correct_answer: String(row.correct_answer ?? ""),
        verification_status: String(row.verification_status ?? ""),
        review_required: row.review_required === true,
        review_reason: typeof row.review_reason === "string" ? row.review_reason : null,
        confidence: typeof row.confidence === "number" ? row.confidence : null,
        import_batch_id: typeof row.import_batch_id === "string" ? row.import_batch_id : null,
        updated_at: String(row.updated_at ?? ""),
      });
    }
  }

  return { dbQuestionsById, existingKeysById };
}

/** Chunks validated records through admin_import_ncert_answer_keys with progress reporting & idempotency. */
export async function executeAnswerKeyBatchImport(
  client: SupabaseClient,
  metadata: AnswerKeyBatchMetadata,
  validRecords: NormalizedAnswerKeyRecord[],
  options: {
    overwrite: boolean;
    chunkSize?: number;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<ImportExecutionResult> {
  const chunkSize = Math.min(Math.max(options.chunkSize ?? 50, 1), 250);
  const total = validRecords.length;
  const batchIds: string[] = [];
  let insertedCount = 0;
  let overwrittenCount = 0;
  let skippedCount = 0;
  let rejectedCount = 0;
  const rejectedRecords: ImportExecutionResult["rejectedRecords"] = [];

  options.onProgress?.(0, total);

  for (let offset = 0; offset < total; offset += chunkSize) {
    const chunk = validRecords.slice(offset, offset + chunkSize);
    const { data, error } = await client.rpc("admin_import_ncert_answer_keys", {
      p_batch_metadata: metadata,
      p_records: chunk,
      p_overwrite: options.overwrite,
      p_fail_on_error: false,
    });
    if (error || !data || typeof data !== "object") {
      return {
        ok: false,
        batchIds,
        totalSubmitted: offset,
        insertedCount,
        overwrittenCount,
        skippedCount,
        rejectedCount,
        rejectedRecords,
        errorMessage: error?.message ?? "Server batch import RPC failed",
      };
    }

    const r = data as Record<string, unknown>;
    if (r.ok !== true) {
      return {
        ok: false,
        batchIds,
        totalSubmitted: offset,
        insertedCount,
        overwrittenCount,
        skippedCount,
        rejectedCount,
        rejectedRecords,
        errorMessage: typeof r.code === "string" ? r.code : "Batch import rejected",
      };
    }

    if (typeof r.batch_id === "string") batchIds.push(r.batch_id);
    insertedCount += Number(r.inserted_count ?? 0);
    overwrittenCount += Number(r.overwritten_count ?? 0);
    skippedCount += Number(r.skipped_count ?? 0);
    rejectedCount += Number(r.rejected_count ?? 0);

    if (Array.isArray(r.rejected_records)) {
      for (const item of r.rejected_records as Array<Record<string, unknown>>) {
        rejectedRecords.push({
          index: typeof item.index === "number" ? item.index : undefined,
          question_id: typeof item.question_id === "number" ? item.question_id : null,
          reason: String(item.reason ?? "rejected"),
        });
      }
    }

    options.onProgress?.(Math.min(offset + chunk.length, total), total);
  }

  return {
    ok: true,
    batchIds,
    totalSubmitted: total,
    insertedCount,
    overwrittenCount,
    skippedCount,
    rejectedCount,
    rejectedRecords,
  };
}

/** Builds downloadable JSON report combining client-rejected preview rows and server-rejected records. */
export function buildRejectedRecordsReport(
  previewRows: AnswerKeyPreviewRow[],
  serverRejected: ImportExecutionResult["rejectedRecords"] = [],
) {
  const clientInvalid = previewRows
    .filter((r) => !r.isValid)
    .map((r) => ({
      stage: "validation_preview",
      index: r.index,
      question_id: r.questionId,
      reasons: r.errors,
      raw: r.raw,
    }));

  const serverItems = serverRejected.map((r) => ({
    stage: "server_import",
    index: r.index ?? null,
    question_id: r.question_id ?? null,
    reasons: [r.reason],
    raw: r.raw ?? null,
  }));

  return JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      total_rejected: clientInvalid.length + serverItems.length,
      rejected: [...clientInvalid, ...serverItems],
    },
    null,
    2,
  );
}

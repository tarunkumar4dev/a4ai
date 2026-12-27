export type DocumentType = "test" | "assignment";

/** Single toggle controlling plain type subheadings when an assignment has >1 question type. */
export const ASSIGNMENT_TYPE_SUBHEADINGS_ENABLED = true;

export const ASSIGNMENT_FORMAT_ORDER = [
  "mcq",
  "short_answer",
  "long_answer",
  "assertion_reason",
  "case_based",
] as const;

export const ASSIGNMENT_TYPE_LABELS: Record<string, string> = {
  mcq: "Multiple Choice Questions",
  short_answer: "Short Answer Questions",
  short: "Short Answer Questions",
  long_answer: "Long Answer Questions",
  long: "Long Answer Questions",
  assertion_reason: "Assertion-Reason Questions",
  case_based: "Case-Study Based Questions",
  case_study: "Case-Study Based Questions",
  true_false: "True / False Questions",
  fill_in_blank: "Fill in the Blanks",
  numerical: "Numerical Questions",
  very_short: "Very Short Answer Questions",
};

export interface DocumentPresentationConfig {
  documentType: DocumentType;
  titleLabel: string;
  showMarks: boolean;
  showTimeAllowed: boolean;
  showGeneralInstructions: boolean;
  showSectionHeadings: boolean;
  showTypeSubheadings: boolean;
  continuousNumbering: boolean;
  showMarkingScheme: boolean;
}

export function normalizeDocumentType(value?: string | null): DocumentType {
  return String(value || "").trim().toLowerCase() === "assignment" ? "assignment" : "test";
}

export function getDocumentPresentationConfig(
  documentType?: string | null,
  distinctTypeCount = 1,
): DocumentPresentationConfig {
  const normalized = normalizeDocumentType(documentType);
  if (normalized === "assignment") {
    return {
      documentType: "assignment",
      titleLabel: "Assignment",
      // marks and the instructions line print only when the paper carries them; assignments have no time
      showMarks: true,
      showTimeAllowed: false,
      showGeneralInstructions: true,
      showSectionHeadings: false,
      showTypeSubheadings: ASSIGNMENT_TYPE_SUBHEADINGS_ENABLED && distinctTypeCount > 1,
      continuousNumbering: true,
      showMarkingScheme: false,
    };
  }
  return {
    documentType: "test",
    titleLabel: "Question Paper",
    showMarks: true,
    showTimeAllowed: true,
    showGeneralInstructions: true,
    showSectionHeadings: true,
    showTypeSubheadings: false,
    continuousNumbering: true,
    showMarkingScheme: true,
  };
}

export function normalizeQuestionFormatKey(raw?: string | null): string {
  const f = String(raw || "mcq").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (f === "assertion_reason" || f === "assertion_reasoning") return "assertion_reason";
  if (f === "case_based" || f === "case_study" || f === "case_study_based") return "case_based";
  if (f === "short" || f === "short_answer" || f === "sa" || f === "vsa" || f === "very_short") return "short_answer";
  if (f === "long" || f === "long_answer" || f === "la" || f === "essay") return "long_answer";
  if (f === "mcq" || f === "multiple_choice") return "mcq";
  return f || "mcq";
}

export function formatTypeLabel(fmtKey: string): string {
  return ASSIGNMENT_TYPE_LABELS[fmtKey] || fmtKey.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface OrganizedAssignmentGroup<T> {
  format: string;
  label: string;
  items: { question: T; displayNumber: number }[];
}

export function organizeAssignmentQuestions<T extends { format?: string; question_type?: string; section?: string }>(
  questions: T[],
  options?: { showTypeSubheadings?: boolean },
): {
  ordered: T[];
  groups: OrganizedAssignmentGroup<T>[];
  showSubheadings: boolean;
} {
  if (!questions.length) {
    return { ordered: [], groups: [], showSubheadings: false };
  }

  const orderIndex = new Map<string, number>();
  ASSIGNMENT_FORMAT_ORDER.forEach((f, idx) => orderIndex.set(f, idx));

  const bucketed = new Map<string, T[]>();
  const extraOrder: string[] = [];

  for (const q of questions) {
    const key = normalizeQuestionFormatKey(q.format || q.question_type);
    if (!bucketed.has(key)) {
      bucketed.set(key, []);
      if (!orderIndex.has(key)) extraOrder.push(key);
    }
    bucketed.get(key)!.push(q);
  }

  const orderedKeys = [
    ...ASSIGNMENT_FORMAT_ORDER.filter((k) => bucketed.has(k)),
    ...extraOrder,
  ];

  const showSubheadings =
    options?.showTypeSubheadings ?? (ASSIGNMENT_TYPE_SUBHEADINGS_ENABLED && orderedKeys.length > 1);

  const ordered: T[] = [];
  const groups: OrganizedAssignmentGroup<T>[] = [];
  let displayNumber = 1;

  for (const key of orderedKeys) {
    const groupQs = bucketed.get(key) || [];
    const items = groupQs.map((question) => {
      ordered.push(question);
      return { question, displayNumber: displayNumber++ };
    });
    groups.push({
      format: key,
      label: formatTypeLabel(key),
      items,
    });
  }

  return { ordered, groups, showSubheadings };
}

/**
 * Strip characters unsafe for downloads across Windows/macOS/Linux; allow only letters, digits, space, `.`, `_`, `-`.
 */
export function sanitizeExportFilename(raw: string, fallback = "Paper"): string {
  const cleaned = String(raw || "")
    .normalize("NFKD")
    .replace(/[^\w\s.\-]/g, " ")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._\-]+|[._\-]+$/g, "");
  return (cleaned || fallback).slice(0, 96);
}

export function buildExportFilename(opts: {
  documentType?: string | null;
  subject?: string | null;
  title?: string | null;
  suffix?: string;
}): string {
  const prefix = normalizeDocumentType(opts.documentType) === "assignment" ? "Assignment" : "Test";
  const parts = [prefix];
  const subjectClean = sanitizeExportFilename(opts.subject || "", "");
  const titleClean = sanitizeExportFilename(opts.title || "", "");
  if (titleClean) parts.push(titleClean);
  else if (subjectClean) parts.push(subjectClean);
  if (opts.suffix) {
    const sClean = sanitizeExportFilename(opts.suffix, "");
    if (sClean) parts.push(sClean);
  }
  return parts.join("_");
}

export function isAssignmentDocument(obj?: {
  document_type?: string | null;
  request_payload?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
  rubric?: { document_type?: string | null } | null;
} | null): boolean {
  if (!obj) return false;
  const candidate =
    obj.document_type ??
    (obj.request_payload && typeof obj.request_payload === "object"
      ? (obj.request_payload.document_type as string | undefined) ?? (obj.request_payload.documentType as string | undefined)
      : undefined) ??
    (obj.settings && typeof obj.settings === "object"
      ? (obj.settings.document_type as string | undefined) ?? (obj.settings.documentType as string | undefined)
      : undefined) ??
    obj.rubric?.document_type;
  return normalizeDocumentType(candidate) === "assignment";
}

/** True on student views/links created from an Assignment-mode paper (graded internally, no student marks shown). */
export function isStudentAssignmentMode(obj?: {
  document_type?: string | null;
  instructions?: string | null;
  description?: string | null;
} | null): boolean {
  if (!obj) return false;
  if (normalizeDocumentType(obj.document_type) === "assignment") return true;
  const text = String(obj.instructions || obj.description || "").trim();
  return text.startsWith("Assignment —") || text.startsWith("Assignment -");
}

// src/lib/api.ts

import { backendUrl } from "@/lib/apiBase";
import { detailText, parsePlanLimit, planLimitText, type PlanLimit } from "@/lib/quota";
import type { MathsSyllabusPayload } from "./syllabus";
import type { RegenerateBody } from "./regenerateQuestion";

// ── Types ──────────────────────────────────────────────────────────────

export interface SubPart {
  label: string;
  text: string;
  marks?: number;
  answer?: string;
  correctAnswer?: string;
  correct_answer?: string;
  options?: string[];
}

export interface MarkingStep {
  step: string;
  marks: number;
  description?: string;
}

export interface GeneratedQuestion {
  id: string;
  text: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  marks: number;
  difficulty: string;
  bloomLevel: string | null;
  chapter: string;
  topic: string | null;
  format: string;
  validationStatus: string;
  section: string | null;
  // Rich answer fields from backend RAG pipeline
  modelAnswer?: string | null;
  model_answer?: string | null;
  markingScheme?: MarkingStep[] | null;
  marking_scheme?: MarkingStep[] | null;
  commonMistakes?: string[] | null;
  common_mistakes?: string[] | null;
  acceptableAlternatives?: string[] | null;
  acceptable_alternatives?: string[] | null;
  subParts?: SubPart[] | null;
  sub_parts?: SubPart[] | null;
  _is_or?: boolean;
  // Manual question fields
  isManual?: boolean;
  imageUrl?: string | null;
  answerTable?: any;
}

export interface AnswerVerdict {
  id: string;
  verdict: "ok" | "fix" | "reject";
  issue?: string;
  correctAnswer?: string;
  correct_answer?: string;
  explanation?: string;
}

export interface VerifyAnswersResponse {
  /** false: the checker could not run. The paper is still usable; nothing was checked. */
  available?: boolean;
  /** false: the checker is the same model family that wrote the paper. */
  checker_independent?: boolean;
  results: AnswerVerdict[];
  checked: number;
  unchecked: number;
  fixed: number;
  flagged: number;
  model?: string;
}

export interface GenerateTestResponse {
  ok: boolean;
  testId: string;
  examTitle: string;
  questions: GeneratedQuestion[];
  totalMarks: number;
  totalQuestions: number;
  generationTime: number;
  status: string;
  meta: Record<string, any>;
}

export interface ChaptersResponse {
  ok: boolean;
  subject: string;
  classGrade: string;
  chapters: string[];
  count: number;
}

export interface HealthResponse {
  ok: boolean;
  services: {
    postgresql: boolean;
    supabase: boolean;
    gemini: boolean;
    ncertChunks: number;
  };
  version: string;
}

// Manual question payload type (used when sending to add-manual-question endpoint)
export interface ManualQuestionApiPayload {
  id: string;
  text: string;
  options?: string[];
  correctAnswer: string;
  explanation?: string;
  marks: number;
  difficulty: "easy" | "medium" | "hard";
  chapter?: string;
  format: string; // "mcq" | "short_answer" | "long_answer" | "image" | "manual"
  type?: string;
  imageUrl?: string;
  section?: string;
  isManual: true;
}

// ── Error Class ────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  /** Always a readable string, whatever shape the backend sent. */
  detail: string;
  /** Set when the plan refused the request (403): show <LimitCard>. */
  limit: PlanLimit | null;

  constructor(status: number, detail: unknown) {
    const limit = parsePlanLimit(detail);
    const text = limit ? planLimitText(limit).body
      : typeof detail === "string" ? detail : detailText(detail, JSON.stringify(detail));
    super(text);
    this.name = "ApiError";
    this.status = status;
    this.detail = text;
    this.limit = limit;
  }
}

// ── Core Fetch Helper ──────────────────────────────────────────────────

/** Content-Type + Bearer token for calls that use fetch directly (exports return a Blob, not JSON). */
export async function authJsonHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { supabase } = await import("@/lib/supabaseClient");
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) headers["Authorization"] = `Bearer ${session.access_token}`;
  } catch {
    // No auth — the backend answers 401
  }
  return headers;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = backendUrl(path);

  const defaultHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };

  try {
    // Login stores the session in the "@/lib/supabaseClient" client (storageKey a4ai.auth.token);
    // the integrations client never has a session, so it sent no token.
    const { supabase } = await import("@/lib/supabaseClient");
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      defaultHeaders["Authorization"] = `Bearer ${session.access_token}`;
    }
  } catch {
    // No auth — continue
  }

  const res = await fetch(url, {
    ...options,
    headers: { ...defaultHeaders, ...options.headers },
  });

  if (!res.ok) {
    let detail = "Unknown error";
    try {
      const errBody = await res.json();
      detail = errBody.detail || errBody.error || JSON.stringify(errBody);
    } catch {
      detail = await res.text();
    }
    throw new ApiError(res.status, detail);
  }

  return res.json();
}

// ── API Methods ────────────────────────────────────────────────────────

export const api = {
  /**
   * Generate a test from React form data.
   * POST /api/v1/test-generator/generate-frontend
   */
  async generateTest(payload: {
    examTitle: string;
    paperDate?: string;
    board: string;
    classGrade: string;
    subject: string;
    documentType?: "test" | "assignment";
    document_type?: "test" | "assignment";
    instituteName?: string;
    institute_name?: string;
    teacherName?: string;
    teacher_name?: string;
    simpleData: {
      topic: string;
      subtopic?: string;
      quantity: number;
      marks?: number;
      difficulty: string;
      format: string;
    }[];
    mode?: string;
    enableWatermark?: boolean;
    watermarkText?: string;
    watermarkLogo?: boolean;
    logoBase64?: string;
    questionTypes?: string[];
    questionTypeCounts?: Record<string, number>;
    shuffleQuestions?: boolean;
    useNCERT?: boolean;
    ncertChapters?: string[];
    userId?: string;
    cbsePattern?: boolean;
    course?: "041" | "241";
    includeFormative?: boolean;
    includeOutOfSyllabus?: boolean;
    /** Teacher's free-text instructions / advice for the AI (optional). */
    customInstructions?: string;
  }, requestId?: string): Promise<GenerateTestResponse> {
    // Idempotency-Key: the backend reserves one quota unit under it, so a resend of the same attempt (lost
    // response on a weak network) answers 409 instead of generating and charging a second paper.
    return apiFetch<GenerateTestResponse>(
      "/api/v1/test-generator/generate-frontend",
      { method: "POST", body: JSON.stringify(payload), headers: requestId ? { "Idempotency-Key": requestId } : {} }
    );
  },

  /**
   * One new question for the same slot of a paper (the ↻ button on a question card): one small AI call, no paper
   * quota. Nothing is saved by the call: the page swaps the question in and the normal save stores it.
   * POST /api/v1/test-generator/regenerate-question
   */
  async regenerateQuestion(payload: RegenerateBody): Promise<GeneratedQuestion> {
    return apiFetch<GeneratedQuestion>("/api/v1/test-generator/regenerate-question", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Fetch canonical CBSE 2026-27 Mathematics syllabus (units, chapters, subtopics).
   * GET /api/v1/syllabus/maths
   */
  async getMathsSyllabus(params?: {
    classGrade?: string;
    course?: string | null;
    includeFormative?: boolean;
    includeOutOfSyllabus?: boolean;
    signal?: AbortSignal;
  }): Promise<MathsSyllabusPayload> {
    const qs = new URLSearchParams();
    if (params?.classGrade) {
      const classNum = params.classGrade.replace(/\D/g, "") || params.classGrade;
      qs.set("class", classNum);
    }
    if (params?.course) qs.set("course", params.course);
    if (params?.includeFormative) qs.set("include_formative", "true");
    if (params?.includeOutOfSyllabus) qs.set("include_out_of_syllabus", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<MathsSyllabusPayload>(`/api/v1/syllabus/maths${suffix}`, {
      signal: params?.signal,
    });
  },

  /**
   * Get NCERT chapters for a subject/class.
   */
  async getChapters(subject: string, classGrade: string): Promise<ChaptersResponse> {
    const classNum = classGrade.replace(/\D/g, "") || "10";
    return apiFetch<ChaptersResponse>(
      `/api/v1/test-generator/chapters?subject=${encodeURIComponent(subject)}&class_grade=${classNum}`
    );
  },

  /**
   * Get a saved test by ID.
   */
  async getTest(testId: string, teacherId: string): Promise<any> {
    return apiFetch(
      `/api/v1/test-generator/test/${testId}?teacher_id=${encodeURIComponent(teacherId)}`
    );
  },

  /**
   * Submit teacher feedback.
   */
  async submitFeedback(payload: {
    testId: string;
    teacherId: string;
    feedbacks: { questionId: string; action: "approve" | "reject" | "edit"; comment?: string }[];
    globalComment?: string;
  }): Promise<any> {
    return apiFetch("/api/v1/test-generator/feedback", {
      method: "POST",
      body: JSON.stringify({
        test_id: payload.testId,
        teacher_id: payload.teacherId,
        feedbacks: payload.feedbacks.map((f) => ({
          question_id: f.questionId,
          action: f.action,
          comment: f.comment,
        })),
        global_comment: payload.globalComment,
      }),
    });
  },

  /**
   * Second-model check of a generated paper's answer key (runs after the paper is shown).
   * POST /api/v1/test-generator/verify-answers
   */
  async verifyAnswers(payload: { subject: string; classGrade: string; testId?: string; questions: any[] }): Promise<VerifyAnswersResponse> {
    // testId: the backend runs one checker pass per paper and answers a repeat from its cache. (No
    // Idempotency-Key header here: the backend's CORS allow-list does not include it.)
    return apiFetch<VerifyAnswersResponse>("/api/v1/test-generator/verify-answers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Save a test with the final question list (includes manual questions).
   * POST /api/v1/test-generator/save
   */
  async saveTest(
    testId: string,
    teacherId: string,
    questions?: any[]
  ): Promise<any> {
    return apiFetch("/api/v1/test-generator/save", {
      method: "POST",
      body: JSON.stringify({
        test_id: testId,
        teacher_id: teacherId,
        questions: questions,  // include final list (manual + AI questions)
      }),
    });
  },

  /**
   * Permanently delete one of the caller's own tests (and its questions) from Test History.
   * DELETE /api/v1/test-generator/test/{test_id}
   * 409 = blocked (shared as an online quiz / a copy check still needs its answers), detail says why.
   */
  async deleteTest(testId: string): Promise<{ success: boolean; test_id: string; message: string }> {
    return apiFetch(`/api/v1/test-generator/test/${encodeURIComponent(testId)}`, { method: "DELETE" });
  },

  /**
   * Add a single manual question to an existing test (immediate persist).
   * POST /api/v1/test-generator/tests/{test_id}/add-manual-question
   * This is optional — /save also handles manual questions in bulk.
   */
  async addManualQuestion(
    testId: string,
    teacherId: string,
    question: ManualQuestionApiPayload
  ): Promise<{ ok: boolean; question: any }> {
    return apiFetch(
      `/api/v1/test-generator/tests/${encodeURIComponent(testId)}/add-manual-question`,
      {
        method: "POST",
        body: JSON.stringify({
          teacher_id: teacherId,
          question: question,
        }),
      }
    );
  },

  /**
   * Export test as PDF or DOCX.
   * Now supports paperDate and manual questions.
   */
  async exportTest(payload: {
    examTitle: string;
    paperDate?: string;
    board: string;
    classGrade: string;
    subject: string;
    questions: any[];
    includeAnswers: boolean;
    includeExplanations: boolean;
    format: "pdf" | "docx";
    template?: string;
    logoBase64?: string | null;
    watermarkText?: string | null;
    watermarkLogo?: boolean;
    documentType?: "test" | "assignment";
    document_type?: "test" | "assignment";
    teacher_name?: string | null;
    institute_name?: string | null;
    duration?: string | null;
    topic?: string | null;
    teacherName?: string | null;
    instituteName?: string | null;
    templateTier?: "standard" | "premium";
    compactLayout?: boolean;
    compact_layout?: boolean;
    pdfFont?: "arial" | "times_new_roman";
    pdf_font?: "arial" | "times_new_roman";
  }): Promise<Blob> {
    const url = backendUrl("/api/v1/test-generator/export");
    const res = await fetch(url, {
      method: "POST",
      headers: await authJsonHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let detail = "Export failed";
      try {
        const errBody = await res.json();
        detail = errBody.detail || detail;
      } catch {}
      throw new ApiError(res.status, detail);
    }
    return res.blob();
  },

  /**
   * Export standalone Answer Key as PDF or DOCX.
   * POST /api/v1/test-generator/export-answer-key
   */
  async exportAnswerKey(payload: {
    examTitle: string;
    paperDate?: string;
    board: string;
    classGrade: string;
    subject: string;
    questions: any[];
    includeExplanations: boolean;
    format: "pdf" | "docx";
    template?: string;
    logoBase64?: string | null;
    watermarkText?: string | null;
    watermarkLogo?: boolean;
    documentType?: "test" | "assignment";
    document_type?: "test" | "assignment";
    teacher_name?: string | null;
    institute_name?: string | null;
    duration?: string | null;
    topic?: string | null;
    teacherName?: string | null;
    instituteName?: string | null;
    templateTier?: "standard" | "premium";
    compactLayout?: boolean;
    compact_layout?: boolean;
    pdfFont?: "arial" | "times_new_roman";
    pdf_font?: "arial" | "times_new_roman";
  }): Promise<Blob> {
    const url = backendUrl("/api/v1/test-generator/export-answer-key");
    const res = await fetch(url, {
      method: "POST",
      headers: await authJsonHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let detail = "Answer key export failed";
      try {
        const errBody = await res.json();
        detail = errBody.detail || detail;
      } catch {}
      throw new ApiError(res.status, detail);
    }
    return res.blob();
  },

  /**
   * High-performance PDF preview (paper or answer key).
   * POST /api/v1/test-generator/preview
   */
  async previewPdf(
    payload: {
      mode?: "paper" | "answer_key";
      examTitle: string;
      paperDate?: string;
      board: string;
      classGrade: string;
      subject: string;
      questions: any[];
      includeAnswers?: boolean;
      includeExplanations?: boolean;
      format?: "pdf";
      template?: string;
      logoBase64?: string | null;
      watermarkText?: string | null;
      watermarkLogo?: boolean;
      documentType?: "test" | "assignment";
      document_type?: "test" | "assignment";
      teacher_name?: string | null;
      institute_name?: string | null;
      duration?: string | null;
      topic?: string | null;
      compactLayout?: boolean;
      compact_layout?: boolean;
      pdfFont?: "arial" | "times_new_roman";
      pdf_font?: "arial" | "times_new_roman";
    },
    opts?: { signal?: AbortSignal; authToken?: string | null },
  ): Promise<{ blob: Blob; bytes: Uint8Array; cacheStatus: string; durationMs: number }> {
    const url = backendUrl("/api/v1/test-generator/preview");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts?.authToken) {
      headers["Authorization"] = `Bearer ${opts.authToken}`;
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...payload, format: "pdf" }),
      signal: opts?.signal,
    });
    if (!res.ok) {
      let detail = res.status === 503 ? "Preview server is busy. Please retry." : "Preview failed";
      try {
        const errBody = await res.json();
        detail = errBody.detail || detail;
      } catch {}
      throw new ApiError(res.status, detail);
    }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const blob = new Blob([bytes], { type: "application/pdf" });
    return {
      blob,
      bytes,
      cacheStatus: res.headers.get("X-Preview-Cache") || "MISS",
      durationMs: Number(res.headers.get("X-Preview-Ms") || "0"),
    };
  },

  /**
   * Health checks.
   */
  async healthDetail(): Promise<HealthResponse> {
    return apiFetch<HealthResponse>("/api/v1/test-generator/health-detail");
  },
  async health(): Promise<{ status: string }> {
    return apiFetch("/health");
  },
};

export default api;
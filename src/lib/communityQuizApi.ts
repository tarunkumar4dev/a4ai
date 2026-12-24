// src/lib/communityQuizApi.ts
// ──────────────────────────────────────────────────────────
// API wrapper for Community Quiz endpoints (v3 — with delete)
// ──────────────────────────────────────────────────────────

import { detailText, parsePlanLimit, type PlanLimit } from "@/lib/quota";
import { supabase } from "@/lib/supabaseClient";
import { backendUrl } from "@/lib/apiBase";

const API_PREFIX = backendUrl("/v1/community-quizzes");

/* ─────────── Types ─────────── */

export interface VideoPreview {
  video_id: string;
  url: string;
  title: string;
  channel: string;
  thumbnail: string;
  language: string;
  transcript_word_count: number;
  transcript_preview: string;
}

export interface ManualQuestion {
  question_text: string;
  options: string[];
  correct_option: number;
  explanation?: string;
  marks?: number;
}

export interface CreateQuizPayload {
  title: string;
  description?: string;
  subject: string;
  chapter?: string;
  class_level?: string;
  source_type: "video" | "ncert" | "manual" | "bank";
  source_url?: string;
  duration_minutes: number;
  duration_window_hours: number;
  leaderboard_reveal_mode?: "never" | "after_end" | "immediate";
  question_count?: number;
  difficulty?: "easy" | "medium" | "hard" | "mixed";
  focus?: "conceptual" | "factual" | "mixed";
  manual_questions?: ManualQuestion[];
  creator_name?: string;
  creator_logo_url?: string;
  creator_channel_url?: string;
  show_leaderboard_to_participants?: boolean;
  show_correct_answers_after_submit?: boolean;
}

export interface CreateQuizResponse {
  quiz_id: string;
  share_slug: string;
  share_link: string;
  total_questions: number;
  ends_at: string;
  generation_seconds: number;
  source_type: string;
}

export interface QuizListItem {
  id: string;
  title: string;
  subject: string;
  chapter: string | null;
  share_slug: string;
  status: string;
  starts_at: string;
  ends_at: string;
  total_questions: number;
  total_attempts: number;
  total_completions: number;
  source_type: string;
  source_metadata: any;
  created_at: string;
}

export interface PublicQuizInfo {
  id: string;
  title: string;
  description: string | null;
  subject: string;
  chapter: string | null;
  class_level: string | null;
  duration_minutes: number;
  ends_at: string;
  total_questions: number;
  total_marks: number;
  status: string;
  creator_name: string | null;
  creator_logo_url: string | null;
  creator_channel_url: string | null;
  source_metadata: any;
  leaderboard_reveal_mode?: string;
}

export interface PublicQuizQuestion {
  id: string;
  question_text: string;
  options: string[];
  marks: number;
  order_index: number;
}

export interface StartAttemptResponse {
  attempt_id: string;
  quiz: { title: string; duration_minutes: number; total_questions: number; total_marks: number; };
  questions: PublicQuizQuestion[];
  started_at: string;
}

export interface SubmitAnswer {
  question_id: string;
  selected_option: number | null;
  time_taken_ms?: number;
}

export interface SubmitResponse {
  total_score: number;
  total_marks: number;
  correct_count: number;
  attempted_count: number;
  total_questions: number;
  time_taken_seconds: number;
  rank: number | null;
  total_participants: number;
  show_leaderboard: boolean;
  answers_review?: Array<{
    question_id: string;
    question_text: string;
    options: string[];
    selected_option: number | null;
    correct_option: number;
    is_correct: boolean;
    explanation: string;
  }>;
  leaderboard_reveal_mode?: string;
  quiz_ends_at?: string;
}

export interface LeaderboardEntry {
  attempt_id: string;
  participant_name: string;
  participant_phone: string;
  participant_email: string | null;
  participant_class: string | null;
  total_score: number;
  correct_count: number;
  attempted_count: number;
  time_taken_seconds: number;
  submitted_at: string;
  rank: number;
}

export interface LeaderboardResponse {
  quiz: { id: string; title: string; total_questions: number; total_marks: number; };
  total_participants: number;
  leaderboard: LeaderboardEntry[];
}

export interface PublicLeaderboardEntry {
  attempt_id: string;
  participant_name: string;
  total_score: number;
  time_taken_seconds: number;
  rank: number;
  submitted_at: string;
}

export interface PublicLeaderboardResponse {
  quiz: { id: string; title: string; total_questions?: number; total_marks?: number; ends_at: string; };
  available: boolean;
  reveal_mode: string;
  quiz_ended: boolean;
  leaderboard: PublicLeaderboardEntry[];
  total_participants: number;
}

/* ─────────── Auth ─────────── */
async function authHeaders(): Promise<HeadersInit> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

class ApiError extends Error {
  code: string;
  status: number;
  limit: PlanLimit | null;
  constructor(message: string, code = "unknown", status = 500, limit: PlanLimit | null = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.limit = limit;
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail: any;
    try { detail = await res.json(); }
    catch { throw new ApiError(`Request failed (${res.status})`, "http_error", res.status); }
    const d = detail?.detail;
    if (typeof d === "object" && d !== null) {
      throw new ApiError(detailText(d, "Request failed"), d.code || "api_error", res.status, parsePlanLimit(d));
    }
    throw new ApiError(typeof d === "string" ? d : "Request failed", "api_error", res.status);
  }
  return res.json();
}

/* ─────────── TEACHER endpoints ─────────── */

export async function previewVideo(url: string): Promise<VideoPreview> {
  const res = await fetch(`${API_PREFIX}/preview-video`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ url }),
  });
  return handleResponse<VideoPreview>(res);
}

export async function createQuiz(payload: CreateQuizPayload): Promise<CreateQuizResponse> {
  const res = await fetch(`${API_PREFIX}`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse<CreateQuizResponse>(res);
}

export async function listMyQuizzes(): Promise<{ quizzes: QuizListItem[] }> {
  const res = await fetch(`${API_PREFIX}`, {
    method: "GET",
    headers: await authHeaders(),
  });
  return handleResponse<{ quizzes: QuizListItem[] }>(res);
}

export async function getLeaderboard(quizId: string): Promise<LeaderboardResponse> {
  const res = await fetch(`${API_PREFIX}/${quizId}/leaderboard`, {
    method: "GET",
    headers: await authHeaders(),
  });
  return handleResponse<LeaderboardResponse>(res);
}

export async function deleteQuiz(quizId: string): Promise<{ deleted: boolean; quiz_id: string }> {
  const res = await fetch(`${API_PREFIX}/${quizId}`, {
    method: "DELETE",
    headers: await authHeaders(),
  });
  return handleResponse<{ deleted: boolean; quiz_id: string }>(res);
}

/* ─────────── PUBLIC endpoints ─────────── */

export async function getPublicQuiz(slug: string): Promise<PublicQuizInfo> {
  const res = await fetch(`${API_PREFIX}/q/${slug}`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });
  return handleResponse<PublicQuizInfo>(res);
}

export async function startAttempt(
  slug: string,
  data: { name: string; phone: string; email?: string; class_level?: string }
): Promise<StartAttemptResponse> {
  const res = await fetch(`${API_PREFIX}/q/${slug}/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return handleResponse<StartAttemptResponse>(res);
}

export async function submitAttempt(
  slug: string,
  data: { attempt_id: string; answers: SubmitAnswer[]; tab_switch_count?: number }
): Promise<SubmitResponse> {
  const res = await fetch(`${API_PREFIX}/q/${slug}/submit`, {
    method: "POST",
    // X-Attempt-Id: the backend rate-limits per student attempt, not per (school) IP
    headers: { "Content-Type": "application/json", "X-Attempt-Id": data.attempt_id },
    body: JSON.stringify(data),
  });
  return handleResponse<SubmitResponse>(res);
}

export async function getPublicLeaderboard(slug: string): Promise<PublicLeaderboardResponse> {
  const res = await fetch(`${API_PREFIX}/q/${slug}/leaderboard`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });
  return handleResponse<PublicLeaderboardResponse>(res);
}

export { ApiError };
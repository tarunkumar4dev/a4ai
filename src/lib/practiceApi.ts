// Practice data = the NCERT question bank (ncert_questions, ~83k visible rows) through the backend's existing public,
// cached endpoints (also used by the Test Builder):
//   GET /test-generator/ncert-question-stats?subject&class_grade  → chapters with totals + question types
//   GET /test-generator/ncert-questions?class_grade&subject&chapter&question_type&limit&offset → one page
// No new API. The backend hides rows marked duplicate/junk and merges subject spellings (Physics-I/II …).
// Practice is textbook-only (source=ncert): the table also holds CBSE PYQs in English and Hindi, whose answer keys
// are not reviewed for students yet.
// When the backend can't answer (local dev without it, a cold start timing out, an outage) the same data is read
// straight from ncert_questions (RLS: readable by everyone), with the same visibility filter and subject spellings.
import { useQuery, useMutation, keepPreviousData } from "@tanstack/react-query";
import { getBackendApiBase } from "@/lib/apiBase";
import { getJson, NetError, NET_ERROR_TEXT, retryNet } from "@/lib/net";
import {
  buildAchievementsFromCount,
  type AchievementsPayload,
  type BadgeTier,
  type NewlyUnlockedBadge,
} from "@/lib/achievements";
import {
  checkShortAnswerClient,
  cleanAnswerText,
  decodeOptions,
  getCleanQuestionPrompt,
  inferAnswerMode as inferModeCore,
  isQuestionVerifiable,
  matchOptionIndex,
  matchOptionIndices,
  parseAssertionReason,
  type AnswerMode,
  type PracticeAnswerMode,
} from "@/lib/practiceOptions";
import type { StreakCalendarData } from "@/lib/streak";
import { supabase } from "@/lib/supabaseClient";

export {
  checkShortAnswerClient,
  cleanAnswerText,
  decodeOptions,
  getCleanQuestionPrompt,
  isQuestionVerifiable,
  matchOptionIndex,
  matchOptionIndices,
  parseAssertionReason,
  type AnswerMode,
  type PracticeAnswerMode,
};
export const matchOption = matchOptionIndex;

/** Classes and subjects that have questions in the bank (live read-only check, 1 Nov 2026). Counts load live. */
export const PRACTICE_CLASSES = ["6", "7", "8", "9", "10", "11", "12"] as const;
export const SUBJECTS_BY_CLASS: Record<string, string[]> = {
  "6": ["Mathematics", "Science"],
  "7": ["Mathematics"],
  "8": [],
  "9": ["Mathematics", "Science", "English", "Political Science", "Geography", "Economics", "History"],
  "10": ["Mathematics", "Science", "English", "History", "Political Science", "Economics", "Geography"],
  "11": ["Mathematics", "Physics", "Chemistry", "Biology", "Accountancy", "Economics", "Political Science", "History"],
  "12": ["Mathematics", "Physics", "Chemistry", "Biology", "Accountancy", "Economics", "Political Science", "History", "English"],
};
export const hasQuestions = (cls: string) => (SUBJECTS_BY_CLASS[cls] ?? []).length > 0;

export const TYPE_LABEL: Record<string, string> = {
  exercise: "Exercise", intext: "In-text", example: "Solved example", activity: "Activity", mcq: "MCQ",
  fillblank: "Fill in the blank", diagram: "Diagram", hots: "HOTS",
  short_answer: "Short answer", long_answer: "Long answer", case_study: "Case study",
};
export const typeLabel = (t: string | null | undefined) => (t && TYPE_LABEL[t]) || (t ? t[0].toUpperCase() + t.slice(1) : "Question");

export const DIFFICULTY_OPTIONS = [
  { id: "all", label: "All levels" },
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
] as const;

export type PracticeLanguage = "en" | "hi";
export type BookmarkLanguage = PracticeLanguage | "legacy" | "unknown";

export function normalizePracticeLanguage(raw: string | null | undefined): PracticeLanguage {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "hi" || clean === "hindi" || clean.startsWith("hi-")) return "hi";
  return "en";
}

/** Classifies bookmark language explicitly so legacy NULL/omitted rows work as English
 *  while unrecognized non-EN/non-HI tags stay 'unknown' instead of silently aliasing English. */
export function parseBookmarkLanguage(raw: unknown): BookmarkLanguage {
  if (raw == null) return "legacy";
  if (typeof raw !== "string") return "unknown";
  const clean = raw.trim().toLowerCase();
  if (!clean) return "legacy";
  if (clean === "en" || clean === "english") return "en";
  if (clean === "hi" || clean === "hindi" || clean.startsWith("hi-")) return "hi";
  return "unknown";
}

export type EvaluationStatus =
  | "correct"
  | "incorrect"
  | "evaluation_unavailable"
  | "pending_review"
  | "self_review"
  | "unverified";

export interface PracticeAttemptState {
  id?: string;
  status: "answered" | "skipped";
  selectedOption: number | null;
  selectedOptions?: number[];
  submittedAnswer: string | null;
  isVerified?: boolean;
  isCorrect: boolean | null;
  evaluationStatus?: EvaluationStatus;
  isRevealed: boolean;
  timedOut?: boolean;
  coinsAwarded: number;
  attemptedAt?: string | null;
}

export interface ChapterStat {
  chapter: string;
  chapterNo: number | null;
  total: number;
  solvedCount?: number;
  bookmarkedCount?: number;
  types: { name: string; count: number }[];
  difficulties?: { name: string; count: number }[];
}

export interface PracticeQuestion {
  id: string;
  number: string | null;
  text: string;
  type: string | null;
  difficulty: string | null;
  /** null: the bank has no answer key or verifiable answer is hidden server-side until submitted/revealed */
  answer: string | null;
  explanation?: string | null;
  solutionSteps?: string[];
  markingPoints?: string[];
  unit?: string | null;
  tolerance?: number | null;
  options: string[];
  optionShuffled?: boolean;
  rawOptions?: unknown;
  imageUrl: string | null;
  figureMissing: boolean;
  table: string[][] | null;
  section: string | null;
  language?: string | null;
  pairId?: string | null;
  answerMode?: PracticeAnswerMode;
  sourceAnswerType?: string | null;
  isVerifiable?: boolean;
  hasAnswerKey?: boolean;
  keyVerificationStatus?: string | null;
  coinEligible?: boolean;
  reviewRequired?: boolean;
  reviewReason?: string | null;
  questionDeadlineAt?: string | null;
  correctIndex?: number | null;
  correctIndices?: number[] | null;
  attempt?: PracticeAttemptState | null;
  alreadyRewarded?: boolean;
  isBookmarked?: boolean;
  mark?: "got" | "review" | null;
}

export interface QuestionPage {
  questions: PracticeQuestion[];
  total: number;
  hasMore: boolean;
  timedMode?: boolean;
  perQuestionSeconds?: number | null;
  serverNow?: string | null;
}

export interface PracticeSessionInfo {
  id: string;
  classGrade: string;
  subject: string;
  chapter: string;
  questionType: string | null;
  difficulty: string | null;
  language?: PracticeLanguage;
  status: "in_progress" | "completed" | "abandoned";
  totalQuestions: number;
  attemptedCount: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  coinsEarned: number;
  accuracy: number | null;
  currentPage: number;
  currentIndex: number;
  timedMode?: boolean;
  perQuestionSeconds?: number | null;
  serverNow?: string | null;
  startedAt: string;
  lastActivityAt: string;
  completedAt: string | null;
}

export interface SubmitAnswerResult {
  ok: boolean;
  code?: string;
  idempotentReplay: boolean;
  locked: boolean;
  timedOut?: boolean;
  attemptId?: string;
  answerMode?: PracticeAnswerMode;
  isVerifiable: boolean;
  coinEligible?: boolean;
  keyVerificationStatus?: string | null;
  reviewRequired?: boolean;
  reviewReason?: string | null;
  verificationStatus: "correct" | "incorrect" | "unverified" | "review_required";
  evaluationStatus?: EvaluationStatus;
  submittedAnswer?: string | null;
  isCorrect: boolean | null;
  correctIndex: number | null;
  correctIndices: number[];
  selectedOptions: number[];
  answer: string | null;
  explanation: string | null;
  solutionSteps?: string[];
  markingPoints?: string[];
  unit?: string | null;
  tolerance?: number | null;
  coinsAwarded: number;
  originalCoinsAwarded?: number;
  alreadyRewarded: boolean;
  revealedBeforeSubmit: boolean;
  newBalance?: number;
  totalCoinsEarned?: number;
  newlyUnlockedBadges: NewlyUnlockedBadge[];
  stats?: Record<string, unknown> | null;
  session?: PracticeSessionInfo | null;
}

export interface PracticeBookmarkItem {
  questionId: string;
  classGrade: string;
  subject: string;
  chapter: string;
  questionNumber: string | null;
  questionText: string;
  questionType: string | null;
  difficulty: string | null;
  language: BookmarkLanguage;
  rawLanguage: string | null;
  isArchived?: boolean;
  isSolved: boolean;
  createdAt: string;
}

export interface PracticeBookmarksPage {
  total: number;
  items: PracticeBookmarkItem[];
  subjects: string[];
}

export interface PracticeHistoryPage {
  total: number;
  items: PracticeSessionInfo[];
  subjects: string[];
}

export interface ServerPracticeSummary {
  got: number;
  review: number;
  todayMarks: number;
  todaySolved: number;
  todayAttempted: number;
  todayCompleted?: boolean;
  today: number;
  solvedTotal: number;
  rewardedTotal: number;
  attemptedTotal: number;
  correctTotal: number;
  accuracy: number | null;
  practiceCoins: number;
  bookmarksCount: number;
  streak: number;
  longestStreak?: number;
  totalActiveDays?: number;
  highestBadgeTier?: BadgeTier | null;
  lastSession: PracticeSessionInfo | null;
  week: { day: string; count: number; solved: number }[];
  bySubject: { subject: string; got: number; review: number; solved: number; attempted: number }[];
  lastAt: string | null;
}

const base = () => `${getBackendApiBase()}/v1/test-generator`;
const practiceBase = () => `${getBackendApiBase()}/v1/practice`;
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function practiceApiFetch(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response | null> {
  if (Date.now() < backendDownUntil) return null;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    const ctrl = new AbortController();
    const timeoutMs = isLocalBackend() ? 2_500 : 8_000;
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(`${practiceBase()}${path}`, {
        ...init,
        signal: ctrl.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
      });
      if (res.status === 404 || res.status >= 502) {
        return null;
      }
      return res;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (e) {
    if (isAbort(e) && signal?.aborted) throw e;
    backendDownUntil = Date.now() + 60_000;
    return null;
  }
}

export function parseStats(data: unknown): ChapterStat[] {
  const chapters = (data as { chapters?: unknown[] } | null)?.chapters;
  if (!Array.isArray(chapters)) return [];
  return chapters
    .map((c) => c as Record<string, unknown>)
    .filter((c) => str(c.chapter) && n(c.total) > 0)
    .map((c): ChapterStat => ({
      chapter: str(c.chapter)!,
      chapterNo: typeof c.chapter_no === "number" ? c.chapter_no : null,
      total: n(c.total),
      solvedCount: typeof c.solved_count === "number" ? c.solved_count : undefined,
      bookmarkedCount: typeof c.bookmarked_count === "number" ? c.bookmarked_count : undefined,
      types: Array.isArray(c.types)
        ? (c.types as Record<string, unknown>[]).filter((t) => str(t.name) && n(t.count) > 0).map((t) => ({ name: str(t.name)!, count: n(t.count) }))
        : [],
      difficulties: Array.isArray(c.difficulties)
        ? (c.difficulties as Record<string, unknown>[]).filter((d) => str(d.name) && n(d.count) > 0).map((d) => ({ name: str(d.name)!, count: n(d.count) }))
        : undefined,
    }))
    .sort((a, b) => (a.chapterNo ?? 999) - (b.chapterNo ?? 999) || a.chapter.localeCompare(b.chapter));
}

export function parseOptions(
  v: unknown,
  questionText?: string | null,
  questionType?: string | null,
): string[] {
  return decodeOptions(v, questionText, questionType);
}
function parseTable(v: unknown): string[][] | null {
  if (!Array.isArray(v) || !v.length || !v.every(Array.isArray)) return null;
  return (v as unknown[][]).map((r) => r.map((c) => (c == null ? "" : String(c))));
}

function parseIntArray(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const nums = v.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0);
  return nums;
}

function parseAttempt(raw: unknown): PracticeAttemptState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = r.status === "skipped" ? "skipped" : r.status === "answered" ? "answered" : null;
  if (!status && r.is_revealed !== true) return null;
  const selectedOption = typeof r.selected_option === "number" ? r.selected_option : null;
  const selectedOptions = parseIntArray(r.selected_options) ?? (selectedOption != null ? [selectedOption] : undefined);
  return {
    id: typeof r.id === "string" ? r.id : undefined,
    status: status ?? "answered",
    selectedOption,
    selectedOptions,
    submittedAnswer: typeof r.submitted_answer === "string" ? r.submitted_answer : null,
    isVerified: typeof r.is_verified === "boolean" ? r.is_verified : typeof r.is_correct === "boolean",
    isCorrect: typeof r.is_correct === "boolean" ? r.is_correct : null,
    isRevealed: r.is_revealed === true,
    timedOut: r.timed_out === true,
    coinsAwarded: typeof r.coins_awarded === "number" ? r.coins_awarded : 0,
    attemptedAt: typeof r.attempted_at === "string" ? r.attempted_at : null,
  };
}

export function inferAnswerMode(
  options: unknown,
  answer: string | null,
  qtype: string | null,
  questionText?: string | null,
): PracticeAnswerMode {
  return inferModeCore(options, answer, qtype, questionText);
}

function parseStrArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean);
}

const KNOWN_MODES = new Set<PracticeAnswerMode>(["mcq", "mcq_multi", "true_false", "numerical", "short", "self_study", "none"]);

export function parseQuestions(data: unknown): QuestionPage {
  const d = (data ?? {}) as {
    questions?: unknown[];
    total?: unknown;
    hasMore?: unknown;
    timed_mode?: unknown;
    per_question_seconds?: unknown;
    server_now?: unknown;
  };
  const seen = new Set<string>();
  const questions = (Array.isArray(d.questions) ? d.questions : [])
    .map((q) => q as Record<string, unknown>)
    .filter((q) => q.id != null && str(q.question_text))
    .map((q): PracticeQuestion => {
      const qText = str(q.question_text)!;
      const qType = str(q.question_type);
      const answer = cleanAnswerText(str(q.answer));
      const options = decodeOptions(q.options, qText, qType);
      const rawMode = str(q.answer_mode) as PracticeAnswerMode | null;
      const answerMode: PracticeAnswerMode =
        rawMode && KNOWN_MODES.has(rawMode)
          ? rawMode
          : inferModeCore(options, answer, qType, qText);
      const isVerifiable =
        typeof q.is_verifiable === "boolean"
          ? q.is_verifiable
          : isQuestionVerifiable(options, answer, qType, qText);
      const correctIndices =
        parseIntArray(q.correct_indices) ??
        (typeof q.correct_index === "number" ? [q.correct_index] : null);
      return {
        id: String(q.id),
        number: str(q.question_number),
        text: qText,
        type: qType,
        difficulty: str(q.difficulty),
        answer,
        explanation: str(q.explanation),
        solutionSteps: parseStrArray(q.solution_steps),
        markingPoints: parseStrArray(q.marking_points),
        unit: str(q.unit),
        tolerance: typeof q.tolerance === "number" ? q.tolerance : null,
        options,
        optionShuffled: q.option_shuffled === true,
        rawOptions: q.options,
        imageUrl: str(q.image_url),
        figureMissing: q.figure_missing === true,
        table: parseTable(q.question_table),
        section: str(q.section),
        language: str(q.language),
        pairId: str(q.pair_id),
        answerMode,
        sourceAnswerType: str(q.source_answer_type),
        isVerifiable,
        hasAnswerKey: q.has_answer_key === true,
        keyVerificationStatus: str(q.key_verification_status),
        coinEligible: typeof q.coin_eligible === "boolean" ? q.coin_eligible : undefined,
        reviewRequired: q.review_required === true,
        reviewReason: str(q.review_reason),
        questionDeadlineAt: str(q.question_deadline_at),
        correctIndex: typeof q.correct_index === "number" ? q.correct_index : null,
        correctIndices,
        attempt: parseAttempt(q.attempt),
        alreadyRewarded: typeof q.already_rewarded === "boolean" ? q.already_rewarded : undefined,
        isBookmarked: typeof q.is_bookmarked === "boolean" ? q.is_bookmarked : undefined,
        mark: q.mark === "got" || q.mark === "review" ? q.mark : null,
      };
    })
    .filter((q) => !seen.has(q.id) && !!seen.add(q.id)); // the backend dedupes; never show one question twice
  return {
    questions,
    total: n(d.total),
    hasMore: d.hasMore === true,
    timedMode: d.timed_mode === true,
    perQuestionSeconds: typeof d.per_question_seconds === "number" ? d.per_question_seconds : null,
    serverNow: str(d.server_now),
  };
}

/* ─────────── direct read (fallback) ─────────── */
const SUBJECT_SPELLINGS: Record<string, string[]> = {
  math: ["Mathematics", "Math", "Maths"],
  maths: ["Mathematics", "Math", "Maths"],
  mathematics: ["Mathematics", "Math", "Maths"],
  physics: ["Physics", "Physics-I", "Physics-II"],
  chemistry: ["Chemistry", "Chemistry-I", "Chemistry-II"],
  "political science": ["Political Science", "Political_Science"],
};
const spellings = (subject: string) => SUBJECT_SPELLINGS[subject.trim().toLowerCase()] ?? [subject];
const VISIBLE = "quality_status.is.null,quality_status.not.in.(duplicate,junk)";
const LANGUAGE_OR_EN = "language.is.null,language.ilike.en";
const applyLanguageFilter = <T extends { or: (filters: string) => T; ilike: (col: string, pat: string) => T }>(
  q: T,
  lang: PracticeLanguage,
): T => (lang === "hi" ? q.ilike("language", "hi") : q.or(LANGUAGE_OR_EN));
/** false once the table turns out not to have the `source` column yet (before backend migration 37). */
let hasSourceColumn = true;
const isMissingColumn = (e: unknown) => (e as { code?: string })?.code === "42703";

/** Runs a direct read limited to textbook rows; without the `source` column every row is a textbook row. */
async function textbookOnly<R extends { error: unknown }>(run: (onlyNcert: boolean) => PromiseLike<R>): Promise<R> {
  if (hasSourceColumn) {
    const r = await run(true);
    if (!isMissingColumn(r.error)) return r;
    hasSourceColumn = false;
  }
  return run(false);
}
const isAbort = (e: unknown) => (e as Error)?.name === "AbortError" || /AbortError/.test(String((e as Error)?.message ?? ""));
const dbFail = (e: unknown): never => {
  if (isAbort(e)) { const a = new Error("aborted"); a.name = "AbortError"; throw a; }
  throw new NetError("server", NET_ERROR_TEXT.server);
};

export const getClientTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
};

function parseSession(raw: unknown): PracticeSessionInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string") return null;
  const status = r.status === "completed" ? "completed" : r.status === "abandoned" ? "abandoned" : "in_progress";
  return {
    id: r.id,
    classGrade: String(r.class_grade ?? ""),
    subject: String(r.subject ?? ""),
    chapter: String(r.chapter ?? ""),
    questionType: str(r.question_type),
    difficulty: str(r.difficulty),
    language: r.language != null ? normalizePracticeLanguage(String(r.language)) : undefined,
    status,
    totalQuestions: n(r.total_questions),
    attemptedCount: n(r.attempted_count),
    correctCount: n(r.correct_count),
    incorrectCount: n(r.incorrect_count),
    skippedCount: n(r.skipped_count),
    coinsEarned: n(r.coins_earned),
    accuracy: typeof r.accuracy === "number" ? r.accuracy : null,
    currentPage: n(r.current_page),
    currentIndex: n(r.current_index),
    timedMode: r.timed_mode === true,
    perQuestionSeconds: typeof r.per_question_seconds === "number" ? r.per_question_seconds : null,
    serverNow: str(r.server_now),
    startedAt: String(r.started_at ?? ""),
    lastActivityAt: String(r.last_activity_at ?? ""),
    completedAt: typeof r.completed_at === "string" ? r.completed_at : null,
  };
}

const missingRpcSet = new Set<string>();
let backendDownUntil = 0;

export function resetPracticeApiCaches(): void {
  missingRpcSet.clear();
  backendDownUntil = 0;
}

export function isMissingRpcErr(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const r = err as { code?: unknown; status?: unknown; message?: unknown };
  const code = String(r.code ?? "");
  const msg = String(r.message ?? "");
  return (
    code === "PGRST202" ||
    code === "42883" ||
    r.status === 404 ||
    /could not find the function|does not exist/i.test(msg)
  );
}

const isLocalBackend = () => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(base());

/** Chapter totals directly from table: parallelized in bounded batches after page 0 reveals exact total. */
export async function statsFromDb(
  cls: string,
  subject: string,
  signal?: AbortSignal,
  language?: string | null,
): Promise<ChapterStat[]> {
  const lang = normalizePracticeLanguage(language);
  const chapters = new Map<string, Map<string, number>>();
  const addRows = (rows: unknown[] | null | undefined) => {
    for (const r of rows ?? []) {
      const ch = str((r as { chapter?: unknown }).chapter);
      if (!ch) continue;
      const types = chapters.get(ch) ?? new Map<string, number>();
      const t = str((r as { question_type?: unknown }).question_type) ?? "question";
      types.set(t, (types.get(t) ?? 0) + 1);
      chapters.set(ch, types);
    }
  };

  let q0 = applyLanguageFilter(
    supabase.from("ncert_questions").select("chapter, question_type", { count: "exact" })
      .eq("class_grade", cls).in("subject", spellings(subject)).or(VISIBLE),
    lang,
  ).order("id").range(0, 999);
  if (signal) q0 = q0.abortSignal(signal);
  const first = await q0;
  if (first.error) dbFail(first.error);
  addRows(first.data);

  const totalCount = Math.min(first.count ?? (first.data?.length ?? 0), 30_000);
  if ((first.data?.length ?? 0) >= 1000 && totalCount > 1000) {
    const offsets: number[] = [];
    for (let from = 1000; from < totalCount; from += 1000) offsets.push(from);
    for (let i = 0; i < offsets.length; i += 4) {
      const slice = offsets.slice(i, i + 4);
      const batch = await Promise.all(
        slice.map(async (from) => {
          let q = applyLanguageFilter(
            supabase.from("ncert_questions").select("chapter, question_type")
              .eq("class_grade", cls).in("subject", spellings(subject)).or(VISIBLE),
            lang,
          ).order("id").range(from, from + 999);
          if (signal) q = q.abortSignal(signal);
          const { data, error } = await q;
          if (error) dbFail(error);
          return data ?? [];
        }),
      );
      for (const rows of batch) addRows(rows);
    }
  }

  return parseStats({
    chapters: [...chapters].map(([chapter, types]) => ({
      chapter, chapter_no: Number(chapter.match(/^\s*(\d+)[.\s]/)?.[1]) || null,
      total: [...types.values()].reduce((a, b) => a + b, 0),
      types: [...types].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    })),
  });
}

export async function questionsFromDb(
  p: {
    cls: string;
    subject: string;
    chapter: string;
    type?: string | null;
    difficulty?: string | null;
    language?: string | null;
    page: number;
  },
  signal?: AbortSignal,
): Promise<QuestionPage> {
  const lang = normalizePracticeLanguage(p.language);
  const from = p.page * SET_SIZE;
  const { data, error, count } = await textbookOnly((onlyNcert) => {
    // SECURITY: Never select answer keys directly in student client fallback reads.
    let q = applyLanguageFilter(
      supabase.from("ncert_questions")
        .select("id, question_number, question_text, question_type, difficulty, options, image_url, question_table, section, language, pair_id", { count: "exact" })
        .eq("class_grade", p.cls).in("subject", spellings(p.subject)).eq("chapter", p.chapter).or(VISIBLE),
      lang,
    );
    if (onlyNcert) q = q.eq("source", "ncert");
    if (p.type) q = q.eq("question_type", p.type);
    if (p.difficulty) q = q.ilike("difficulty", p.difficulty);
    let r = q.order("id").range(from, from + SET_SIZE - 1);
    if (signal) r = r.abortSignal(signal);
    return r;
  });
  if (error) dbFail(error);
  const total = count ?? 0;
  return parseQuestions({ questions: data ?? [], total, hasMore: from + SET_SIZE < total });
}

/** Backend first (only when it explicitly guarantees language filtering); otherwise read Supabase table directly. */
async function withFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  if (Date.now() < backendDownUntil) {
    return fallback();
  }
  try {
    return await primary();
  } catch (e) {
    if (isAbort(e)) throw e;
    backendDownUntil = Date.now() + 90_000;
    return await fallback();
  }
}

export async function fetchChapterStats(
  cls: string,
  subject: string,
  signal?: AbortSignal,
  language?: string | null,
): Promise<ChapterStat[]> {
  const lang = normalizePracticeLanguage(language);
  if (!missingRpcSet.has("get_practice_chapter_stats")) {
    try {
      const rpcRes = await supabase.rpc("get_practice_chapter_stats", {
        p_class: cls,
        p_subject: subject,
        p_language: lang,
      });
      if (!rpcRes.error && rpcRes.data && Array.isArray((rpcRes.data as { chapters?: unknown }).chapters)) {
        return parseStats(rpcRes.data);
      }
      if (rpcRes.error && isMissingRpcErr(rpcRes.error)) {
        missingRpcSet.add("get_practice_chapter_stats");
      }
    } catch {
      // Fallback to verified language-filtered direct table query below
    }
  }
  if (lang === "hi") {
    return statsFromDb(cls, subject, signal, lang);
  }
  const q = new URLSearchParams({ subject, class_grade: cls, language: lang, source: "ncert" });
  const timeoutMs = isLocalBackend() ? 2_500 : 12_000;
  return withFallback(
    async () => {
      const res = (await getJson(`${base()}/ncert-question-stats?${q}`, signal, timeoutMs)) as { language_filtered?: unknown };
      if (res?.language_filtered !== true) {
        throw new Error("external backend language filter unverified");
      }
      return parseStats(res);
    },
    () => statsFromDb(cls, subject, signal, lang),
  );
}

export const SET_SIZE = 10;

/** Link to a practice set; page / q are 0-based. */
export const practiceSessionHref = (p: {
  c: string;
  s: string;
  ch: string;
  type?: string | null;
  diff?: string | null;
  lang?: PracticeLanguage | string | null;
  page?: number;
  q?: number;
  sessionId?: string | null;
  bookmarked?: boolean;
}) => {
  const q = new URLSearchParams({ class: p.c, subject: p.s, chapter: p.ch });
  if (p.type) q.set("type", p.type);
  if (p.diff) q.set("diff", p.diff);
  if (p.lang && normalizePracticeLanguage(p.lang) === "hi") q.set("lang", "hi");
  if (p.page) q.set("page", String(p.page));
  if (p.q) q.set("q", String(p.q));
  if (p.sessionId) q.set("session", p.sessionId);
  if (p.bookmarked) q.set("bookmarked", "1");
  return `/practice/session?${q}`;
};

export async function fetchQuestionPage(
  p: {
    cls: string;
    subject: string;
    chapter: string;
    type?: string | null;
    difficulty?: string | null;
    language?: string | null;
    sessionId?: string | null;
    bookmarkedOnly?: boolean;
    page: number;
  },
  signal?: AbortSignal,
): Promise<QuestionPage> {
  const lang = normalizePracticeLanguage(p.language);
  // Prefer hardened FastAPI practice endpoint when a session is active (strict DTO allowlist).
  if (p.sessionId) {
    const qs = new URLSearchParams({
      class_grade: p.cls,
      subject: p.subject,
      chapter: p.chapter,
      language: lang,
      bookmarked_only: p.bookmarkedOnly ? "true" : "false",
      limit: String(SET_SIZE),
      offset: String(p.page * SET_SIZE),
    });
    if (p.type) qs.set("question_type", p.type);
    if (p.difficulty) qs.set("difficulty", p.difficulty);
    const apiRes = await practiceApiFetch(`/sessions/${encodeURIComponent(p.sessionId)}/questions?${qs}`, {}, signal);
    if (apiRes && apiRes.ok) {
      const payload = await apiRes.json().catch(() => null);
      if (payload && Array.isArray((payload as { questions?: unknown }).questions)) {
        return parseQuestions(payload);
      }
    }
  }
  if (!missingRpcSet.has("get_practice_questions")) {
    try {
      const rpcRes = await supabase.rpc("get_practice_questions", {
        p_class: p.cls,
        p_subject: p.subject,
        p_chapter: p.chapter,
        p_type: p.type ?? null,
        p_difficulty: p.difficulty ?? null,
        p_session_id: p.sessionId ?? null,
        p_bookmarked_only: p.bookmarkedOnly ?? false,
        p_limit: SET_SIZE,
        p_offset: p.page * SET_SIZE,
        p_language: lang,
      });
      if (!rpcRes.error && rpcRes.data && Array.isArray((rpcRes.data as { questions?: unknown }).questions)) {
        return parseQuestions(rpcRes.data);
      }
      if (rpcRes.error && isMissingRpcErr(rpcRes.error)) {
        missingRpcSet.add("get_practice_questions");
      }
    } catch {
      // Fallback below when un-migrated / offline / mocked without RPC
    }
  }

  if (p.difficulty || lang === "hi") {
    return questionsFromDb({ ...p, language: lang }, signal);
  }
  const q = new URLSearchParams({
    class_grade: p.cls, subject: p.subject, chapter: p.chapter, language: lang, limit: String(SET_SIZE), offset: String(p.page * SET_SIZE),
    source: "ncert",
  });
  if (p.type) q.set("question_type", p.type);
  const timeoutMs = isLocalBackend() ? 2_500 : 12_000;
  return withFallback(
    async () => {
      const res = (await getJson(`${base()}/ncert-questions?${q}`, signal, timeoutMs)) as {
        language_filtered?: unknown;
        questions?: Array<{ language?: unknown }>;
      };
      const items = Array.isArray(res?.questions) ? res.questions : [];
      const hasLangLeak = items.some((row) => {
        const ql = typeof row?.language === "string" ? row.language.trim().toLowerCase() : "";
        return ql !== "" && ql !== "en";
      });
      if (res?.language_filtered !== true || hasLangLeak) {
        throw new Error("external backend language filter unverified");
      }
      return parseQuestions(res);
    },
    () => questionsFromDb({ ...p, language: lang }, signal),
  );
}

export async function startOrResumePracticeSession(p: {
  cls: string;
  subject: string;
  chapter: string;
  type?: string | null;
  difficulty?: string | null;
  language?: string | null;
  sessionId?: string | null;
  newSession?: boolean;
  timedMode?: boolean;
  perQuestionSeconds?: number | null;
  randomize?: boolean;
}): Promise<PracticeSessionInfo | null> {
  const lang = normalizePracticeLanguage(p.language);
  const apiRes = await practiceApiFetch("/sessions", {
    method: "POST",
    body: JSON.stringify({
      class_grade: p.cls,
      subject: p.subject,
      chapter: p.chapter,
      question_type: p.type ?? null,
      difficulty: p.difficulty ?? null,
      language: lang,
      session_id: p.sessionId ?? null,
      new_session: p.newSession ?? false,
      timed_mode: p.timedMode ?? false,
      per_question_seconds: p.timedMode ? (p.perQuestionSeconds ?? 90) : null,
      randomize: p.randomize ?? true,
    }),
  });
  if (apiRes && apiRes.ok) {
    const payload = await apiRes.json().catch(() => null);
    if (payload) return parseSession(payload);
  }
  if (missingRpcSet.has("start_or_resume_practice_session")) return null;
  try {
    const baseArgs = {
      p_class: p.cls,
      p_subject: p.subject,
      p_chapter: p.chapter,
      p_type: p.type ?? null,
      p_difficulty: p.difficulty ?? null,
      p_session_id: p.sessionId ?? null,
      p_new_session: p.newSession ?? false,
    };
    const res = await supabase.rpc("start_or_resume_practice_session", {
      ...baseArgs,
      p_language: lang,
    });
    if (!res.error) return parseSession(res.data);

    // Retry legacy 7-arg signature (migration 42 without p_language) if 8-arg isn't found.
    if (isMissingRpcErr(res.error)) {
      const legacy = await supabase.rpc("start_or_resume_practice_session", baseArgs);
      if (!legacy.error) return parseSession(legacy.data);
      if (isMissingRpcErr(legacy.error)) {
        missingRpcSet.add("start_or_resume_practice_session");
      }
      console.warn("start_or_resume_practice_session failed:", legacy.error.code, legacy.error.message);
      return null;
    }
    console.warn("start_or_resume_practice_session failed:", res.error.code, res.error.message);
    return null;
  } catch (err) {
    console.warn("start_or_resume_practice_session exception:", err);
    return null;
  }
}

export async function submitPracticeAnswer(p: {
  sessionId: string;
  questionId: string;
  selectedOption?: number | null;
  selectedOptions?: number[] | null;
  submittedAnswer?: string | null;
  idempotencyKey: string;
}): Promise<SubmitAnswerResult> {
  let rawData: unknown = null;
  const apiRes = await practiceApiFetch(`/sessions/${encodeURIComponent(p.sessionId)}/submit`, {
    method: "POST",
    body: JSON.stringify({
      question_id: Number(p.questionId),
      selected_option: p.selectedOption ?? null,
      selected_options: p.selectedOptions ?? null,
      submitted_answer: p.submittedAnswer ?? null,
      idempotency_key: p.idempotencyKey,
      tz: getClientTimezone(),
    }),
  });
  if (apiRes) {
    if (apiRes.ok) {
      rawData = await apiRes.json().catch(() => null);
    } else if (apiRes.status >= 400 && apiRes.status < 500) {
      throw new Error(`Submission rejected (HTTP ${apiRes.status})`);
    }
  }
  if (!rawData) {
    const { data, error } = await supabase.rpc("submit_practice_answer", {
      p_session_id: p.sessionId,
      p_question_id: Number(p.questionId),
      p_selected_option: p.selectedOption ?? null,
      p_submitted_answer: p.submittedAnswer ?? null,
      p_idempotency_key: p.idempotencyKey,
      p_selected_options: p.selectedOptions ?? null,
      p_tz: getClientTimezone(),
    });
    if (error || !data || typeof data !== "object") {
      throw error ?? new Error("Failed to submit practice answer");
    }
    rawData = data;
  }
  const r = rawData as Record<string, unknown>;
  const isCorrect = r.is_correct === true ? true : r.is_correct === false ? false : null;
  const isVerifiable = typeof r.is_verifiable === "boolean" ? r.is_verifiable : isCorrect !== null;
  const verificationStatus: SubmitAnswerResult["verificationStatus"] =
    r.verification_status === "correct" ||
    r.verification_status === "incorrect" ||
    r.verification_status === "unverified" ||
    r.verification_status === "review_required"
      ? r.verification_status
      : isCorrect === true
        ? "correct"
        : isCorrect === false
          ? "incorrect"
          : "unverified";

  const evaluationStatus: EvaluationStatus =
    r.evaluation_status === "correct" ||
    r.evaluation_status === "incorrect" ||
    r.evaluation_status === "evaluation_unavailable" ||
    r.evaluation_status === "pending_review" ||
    r.evaluation_status === "self_review" ||
    r.evaluation_status === "unverified"
      ? r.evaluation_status
      : verificationStatus === "review_required"
        ? "pending_review"
        : isCorrect === true
          ? "correct"
          : isCorrect === false
            ? "incorrect"
            : str(r.answer) != null
              ? "self_review"
              : "evaluation_unavailable";

  return {
    ok: r.ok === true,
    code: typeof r.code === "string" ? r.code : undefined,
    idempotentReplay: r.idempotent_replay === true,
    locked: r.locked === true,
    timedOut: r.timed_out === true,
    attemptId: typeof r.attempt_id === "string" ? r.attempt_id : undefined,
    answerMode: typeof r.answer_mode === "string" ? (r.answer_mode as PracticeAnswerMode) : undefined,
    isVerifiable,
    coinEligible: typeof r.coin_eligible === "boolean" ? r.coin_eligible : undefined,
    keyVerificationStatus: str(r.key_verification_status),
    reviewRequired: r.review_required === true,
    reviewReason: str(r.review_reason),
    verificationStatus,
    evaluationStatus,
    submittedAnswer: typeof r.submitted_answer === "string" ? r.submitted_answer : p.submittedAnswer ?? null,
    isCorrect,
    correctIndex: typeof r.correct_index === "number" ? r.correct_index : null,
    correctIndices: parseIntArray(r.correct_indices) ?? (typeof r.correct_index === "number" ? [r.correct_index] : []),
    selectedOptions: parseIntArray(r.selected_options) ?? [],
    answer: str(r.answer),
    explanation: str(r.explanation),
    solutionSteps: parseStrArray(r.solution_steps),
    markingPoints: parseStrArray(r.marking_points),
    unit: str(r.unit),
    tolerance: typeof r.tolerance === "number" ? r.tolerance : null,
    coinsAwarded: n(r.coins_awarded),
    originalCoinsAwarded: typeof r.original_coins_awarded === "number" ? r.original_coins_awarded : undefined,
    alreadyRewarded: r.already_rewarded === true,
    revealedBeforeSubmit: r.revealed_before_submit === true,
    newBalance: typeof r.new_balance === "number" ? r.new_balance : undefined,
    totalCoinsEarned: typeof r.total_coins_earned === "number" ? r.total_coins_earned : undefined,
    newlyUnlockedBadges: Array.isArray(r.newly_unlocked_badges)
      ? (r.newly_unlocked_badges as NewlyUnlockedBadge[])
      : [],
    stats: (r.stats && typeof r.stats === "object" ? (r.stats as Record<string, unknown>) : null),
    session: parseSession(r.session),
  };
}

export async function revealPracticeAnswer(sessionId: string, questionId: string) {
  try {
    const { data, error } = await supabase.rpc("reveal_practice_answer", {
      p_session_id: sessionId,
      p_question_id: Number(questionId),
    });
    if (error || !data || typeof data !== "object") return null;
    const r = data as Record<string, unknown>;
    if (r.ok !== true) return null;
    return {
      answer: str(r.answer),
      explanation: str(r.explanation),
      solutionSteps: parseStrArray(r.solution_steps),
      markingPoints: parseStrArray(r.marking_points),
      unit: str(r.unit),
      tolerance: typeof r.tolerance === "number" ? r.tolerance : null,
      keyVerificationStatus: str(r.key_verification_status),
      reviewRequired: r.review_required === true,
      reviewReason: str(r.review_reason),
      coinEligible: typeof r.coin_eligible === "boolean" ? r.coin_eligible : undefined,
      correctIndex: typeof r.correct_index === "number" ? r.correct_index : null,
      correctIndices: parseIntArray(r.correct_indices) ?? (typeof r.correct_index === "number" ? [r.correct_index] : []),
      rewardForfeited: r.reward_forfeited === true,
    };
  } catch {
    return null;
  }
}

export async function reportPracticeQuestionIssue(
  questionId: string,
  issueType: "missing_answer_key" | "missing_options" | "incorrect_key" | "broken_image" | "other",
  note?: string,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("report_practice_question_issue", {
      p_question_id: Number(questionId),
      p_issue_type: issueType,
      p_note: note ?? null,
    });
    if (error || !data || typeof data !== "object") return false;
    return (data as Record<string, unknown>).ok === true;
  } catch {
    return false;
  }
}

export async function skipPracticeQuestion(sessionId: string, questionId: string) {
  try {
    const { data, error } = await supabase.rpc("skip_practice_question", {
      p_session_id: sessionId,
      p_question_id: Number(questionId),
    });
    if (error || !data || typeof data !== "object") return null;
    const r = data as Record<string, unknown>;
    if (r.ok !== true) return null;
    return { ok: true, session: parseSession(r.session) };
  } catch {
    return null;
  }
}

export async function updatePracticeSessionCursor(sessionId: string, page: number, index: number) {
  try {
    await supabase.rpc("update_practice_session_cursor", {
      p_session_id: sessionId,
      p_page: page,
      p_index: index,
    });
  } catch {
    // Non-critical cursor sync
  }
}

export async function completePracticeSession(sessionId: string, page: number, index: number) {
  try {
    const { data, error } = await supabase.rpc("complete_practice_session", {
      p_session_id: sessionId,
      p_page: page,
      p_index: index,
    });
    if (error || !data || typeof data !== "object") return null;
    return parseSession((data as Record<string, unknown>).session);
  } catch {
    return null;
  }
}

export async function togglePracticeBookmark(questionId: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("toggle_practice_bookmark", {
    p_question_id: Number(questionId),
  });
  if (error || !data || typeof data !== "object") throw error ?? new Error("Failed to toggle bookmark");
  const r = data as Record<string, unknown>;
  if (r.ok !== true) throw new Error(typeof r.code === "string" ? r.code : "Failed to toggle bookmark");
  return r.bookmarked === true;
}

export async function setMyPracticeClass(cls: string): Promise<void> {
  try {
    await supabase.rpc("set_my_practice_class", { p_class: cls });
  } catch {
    // Ignore when un-migrated / offline
  }
}

export const practiceKeys = {
  all: ["practice"] as const,
  stats: (cls: string, subject: string, language?: string | null) =>
    ["practice", "stats", cls, subject, normalizePracticeLanguage(language)] as const,
  page: (
    cls: string,
    subject: string,
    chapter: string,
    type: string | null,
    difficulty: string | null,
    sessionId: string | null,
    bookmarkedOnly: boolean,
    page: number,
    language?: string | null,
  ) => [
    "practice",
    "page",
    cls,
    subject,
    chapter,
    type ?? "",
    difficulty ?? "",
    sessionId ?? "",
    bookmarkedOnly ? "bm" : "all",
    page,
    normalizePracticeLanguage(language),
  ] as const,
  bookmarks: (uid: string | null, cls: string | null, subject: string | null) => ["practice", "bookmarks", uid ?? "-", cls ?? "", subject ?? ""] as const,
  history: (uid: string | null, status: string | null, subject: string | null, days: number | null) => ["practice", "history", uid ?? "-", status ?? "", subject ?? "", days ?? 0] as const,
  summary: (uid: string | null) => ["practice", "summary", uid ?? "-"] as const,
  streakCalendar: (uid: string | null) => ["practice", "streak-calendar", uid ?? "-"] as const,
  achievements: (uid: string | null) => ["practice", "achievements", uid ?? "-"] as const,
};

/** Chapter list of one subject. Cached with fast invalidation on session progress updates. */
export function useChapterStats(cls: string | null, subject: string | null, language?: string | null) {
  const lang = normalizePracticeLanguage(language);
  return useQuery({
    queryKey: practiceKeys.stats(cls ?? "", subject ?? "", lang),
    enabled: !!cls && !!subject,
    queryFn: ({ signal }) => fetchChapterStats(cls!, subject!, signal, lang),
    staleTime: 5 * 60_000,
    gcTime: 60 * 60_000,
    retry: retryNet,
  });
}

export function useQuestionPage(
  p: {
    cls: string;
    subject: string;
    chapter: string;
    type: string | null;
    difficulty?: string | null;
    language?: string | null;
    sessionId?: string | null;
    bookmarkedOnly?: boolean;
    page: number;
  } | null,
) {
  const lang = normalizePracticeLanguage(p?.language);
  return useQuery({
    queryKey: p
      ? practiceKeys.page(p.cls, p.subject, p.chapter, p.type, p.difficulty ?? null, p.sessionId ?? null, p.bookmarkedOnly ?? false, p.page, lang)
      : ["practice", "page", "none"],
    enabled: !!p,
    queryFn: ({ signal }) => fetchQuestionPage({ ...p!, language: lang }, signal),
    staleTime: 2 * 60_000,
    placeholderData: keepPreviousData,
    retry: retryNet,
  });
}

export function usePracticeBookmarks(
  uid: string | null,
  filters?: { cls?: string | null; subject?: string | null; enabled?: boolean },
) {
  const cls = filters?.cls ?? null;
  const subject = filters?.subject ?? null;
  return useQuery({
    queryKey: practiceKeys.bookmarks(uid, cls, subject),
    enabled: !!uid && (filters?.enabled ?? true),
    staleTime: 60_000,
    queryFn: async (): Promise<PracticeBookmarksPage> => {
      const { data, error } = await supabase.rpc("get_practice_bookmarks", {
        p_class: cls,
        p_subject: subject,
        p_limit: 50,
        p_offset: 0,
      });
      if (error || !data || typeof data !== "object" || !Array.isArray((data as { items?: unknown }).items)) {
        return { total: 0, items: [], subjects: [] };
      }
      const d = data as Record<string, unknown>;
      return {
        total: n(d.total),
        items: (d.items as Record<string, unknown>[]).map((r) => ({
          questionId: String(r.question_id ?? ""),
          classGrade: String(r.class_grade ?? ""),
          subject: String(r.subject ?? ""),
          chapter: String(r.chapter ?? ""),
          questionNumber: str(r.question_number),
          questionText: String(r.question_text ?? ""),
          questionType: str(r.question_type),
          difficulty: str(r.difficulty),
          language: parseBookmarkLanguage(r.language),
          rawLanguage: str(r.language),
          isArchived: r.is_archived === true,
          isSolved: r.is_solved === true,
          createdAt: String(r.created_at ?? ""),
        })),
        subjects: Array.isArray(d.subjects) ? d.subjects.map((s) => String(s)) : [],
      };
    },
  });
}

export function usePracticeHistory(
  uid: string | null,
  filters?: { status?: string | null; subject?: string | null; days?: number | null; enabled?: boolean },
) {
  const status = filters?.status ?? null;
  const subject = filters?.subject ?? null;
  const days = filters?.days ?? null;
  return useQuery({
    queryKey: practiceKeys.history(uid, status, subject, days),
    enabled: !!uid && (filters?.enabled ?? true),
    staleTime: 60_000,
    queryFn: async (): Promise<PracticeHistoryPage> => {
      const { data, error } = await supabase.rpc("get_practice_history", {
        p_status: status,
        p_subject: subject,
        p_days: days,
        p_limit: 30,
        p_offset: 0,
      });
      if (error || !data || typeof data !== "object" || !Array.isArray((data as { items?: unknown }).items)) {
        return { total: 0, items: [], subjects: [] };
      }
      const d = data as Record<string, unknown>;
      return {
        total: n(d.total),
        items: (d.items as unknown[]).map(parseSession).filter((x): x is PracticeSessionInfo => x !== null),
        subjects: Array.isArray(d.subjects) ? d.subjects.map((s) => String(s)) : [],
      };
    },
  });
}

export function useServerPracticeSummary(uid: string | null) {
  return useQuery({
    queryKey: practiceKeys.summary(uid),
    enabled: !!uid,
    staleTime: 60_000,
    queryFn: async (): Promise<ServerPracticeSummary | null> => {
      if (missingRpcSet.has("get_my_practice_summary")) return null;
      try {
        const { data, error } = await supabase.rpc("get_my_practice_summary", {
          p_tz: getClientTimezone(),
        });
        if (error) {
          if (isMissingRpcErr(error)) missingRpcSet.add("get_my_practice_summary");
          return null;
        }
        if (!data || typeof data !== "object" || typeof (data as Record<string, unknown>).streak !== "number") {
          return null;
        }
        const d = data as Record<string, unknown>;
        return {
          got: n(d.got),
          review: n(d.review),
          todayMarks: n(d.today_marks),
          todaySolved: n(d.today_solved),
          todayAttempted: n(d.today_attempted),
          todayCompleted: d.today_completed === true,
          today: n(d.today),
          solvedTotal: n(d.solved_total),
          rewardedTotal: n(d.rewarded_total),
          attemptedTotal: n(d.attempted_total),
          correctTotal: n(d.correct_total),
          accuracy: typeof d.accuracy === "number" ? d.accuracy : null,
          practiceCoins: n(d.practice_coins),
          bookmarksCount: n(d.bookmarks_count),
          streak: n(d.streak),
          longestStreak: typeof d.longest_streak === "number" ? d.longest_streak : undefined,
          totalActiveDays: typeof d.total_active_days === "number" ? d.total_active_days : undefined,
          highestBadgeTier:
            d.highest_badge_tier === "bronze" ||
            d.highest_badge_tier === "silver" ||
            d.highest_badge_tier === "gold" ||
            d.highest_badge_tier === "platinum"
              ? d.highest_badge_tier
              : null,
          lastSession: parseSession(d.last_session),
          week: Array.isArray(d.week)
            ? (d.week as Record<string, unknown>[]).map((w) => ({
                day: String(w.day ?? ""),
                count: n(w.count),
                solved: n(w.solved),
              }))
            : [],
          bySubject: Array.isArray(d.by_subject)
            ? (d.by_subject as Record<string, unknown>[]).map((s) => ({
                subject: String(s.subject ?? ""),
                got: n(s.got),
                review: n(s.review),
                solved: n(s.solved),
                attempted: n(s.attempted),
              }))
            : [],
          lastAt: typeof d.last_at === "string" ? d.last_at : null,
        };
      } catch {
        return null;
      }
    },
  });
}

export function useStreakCalendar(uid: string | null, days = 365) {
  return useQuery({
    queryKey: practiceKeys.streakCalendar(uid),
    enabled: !!uid,
    staleTime: 60_000,
    queryFn: async (): Promise<StreakCalendarData | null> => {
      const tz = getClientTimezone();
      if (!missingRpcSet.has("get_my_streak_and_calendar")) {
        const { data, error } = await supabase.rpc("get_my_streak_and_calendar", {
          p_tz: tz,
          p_days: days,
        });
        if (!error && data && typeof data === "object") {
          const d = data as Record<string, unknown>;
          return {
            current_streak: n(d.current_streak),
            longest_streak: n(d.longest_streak),
            total_active_days: n(d.total_active_days),
            today_completed: d.today_completed === true,
            last_active_date: typeof d.last_active_date === "string" ? d.last_active_date : null,
            previous_active_day: typeof d.previous_active_day === "string" ? d.previous_active_day : null,
            today: typeof d.today === "string" ? d.today : new Date().toISOString().slice(0, 10),
            timezone: typeof d.timezone === "string" ? d.timezone : tz,
            days: Array.isArray(d.days)
              ? (d.days as Record<string, unknown>[]).map((row) => ({
                  date: String(row.date ?? ""),
                  count: n(row.count),
                  coins: n(row.coins),
                }))
              : [],
          };
        }
        if (error && isMissingRpcErr(error)) {
          missingRpcSet.add("get_my_streak_and_calendar");
        } else if (error) {
          throw error;
        }
      }
      return null;
    },
  });
}

export function useAchievements(uid: string | null) {
  return useQuery({
    queryKey: practiceKeys.achievements(uid),
    enabled: !!uid,
    staleTime: 60_000,
    queryFn: async (): Promise<AchievementsPayload> => {
      if (!missingRpcSet.has("get_my_achievements")) {
        const { data, error } = await supabase.rpc("get_my_achievements");
        if (!error && data && typeof data === "object" && Array.isArray((data as { badges?: unknown }).badges)) {
          const d = data as Record<string, unknown>;
          return {
            unique_correct_count: n(d.unique_correct_count),
            highest_tier:
              d.highest_tier === "bronze" ||
              d.highest_tier === "silver" ||
              d.highest_tier === "gold" ||
              d.highest_tier === "platinum"
                ? d.highest_tier
                : null,
            unseen_count: n(d.unseen_count),
            badges: d.badges as AchievementsPayload["badges"],
          };
        }
        if (error && isMissingRpcErr(error)) {
          missingRpcSet.add("get_my_achievements");
        } else if (error) {
          throw error;
        }
      }
      return buildAchievementsFromCount(0);
    },
  });
}

export async function markAchievementSeen(badgeKeys: string[]): Promise<void> {
  if (!badgeKeys.length) return;
  try {
    await supabase.rpc("mark_achievement_seen", { p_badge_keys: badgeKeys });
  } catch {
    // Non-critical celebration acknowledgement
  }
}

export { useMutation };

// /practice/session?class&subject&chapter[&type][&diff][&session][&bookmarked][&page][&q]
// Interactive NCERT practice session:
//   - Verifiable MCQ & short-objective questions submit to server RPC submit_practice_answer (+1 coin once per unique solve)
//   - Reveal-before-submit forfeits the coin; reattempts award 0 additional coins; double-clicks share one idempotencyKey
//   - Self-study subjective questions preserve "I got it" / "Review later" marks (device + server sync)
//   - Bookmarks, skip, state preservation across navigation/refresh, keyboard ←/→ shortcuts
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Bookmark, BookmarkCheck, BookmarkPlus, CheckCircle2, ChevronLeft, ChevronRight, Clock, Eye, Flag, ImageOff, Info, PartyPopper, RotateCcw, Shield, SkipForward,
} from "lucide-react";
import MathText from "@/components/MathText";
import { useCoins } from "@/context/CoinContext";
import type { NewlyUnlockedBadge } from "@/lib/achievements";
import { BadgeUnlockBanner } from "@/components/student/AchievementBadge";
import { GoldCoin } from "@/components/student/GoldCoin";
import {
  SET_SIZE, SUBJECTS_BY_CLASS, completePracticeSession, fetchQuestionPage,
  getCleanQuestionPrompt, inferAnswerMode, markAchievementSeen, matchOptionIndices,
  normalizePracticeLanguage, parseAssertionReason, practiceKeys, reportPracticeQuestionIssue, revealPracticeAnswer, skipPracticeQuestion,
  startOrResumePracticeSession, submitPracticeAnswer, togglePracticeBookmark, typeLabel,
  updatePracticeSessionCursor, useQuestionPage,
  type PracticeAttemptState, type PracticeLanguage, type PracticeQuestion, type PracticeSessionInfo, type SubmitAnswerResult,
} from "@/lib/practiceApi";
import { PracticeLanguageBadge, PracticeLanguageToggle } from "@/components/student/PracticeLanguageControls";
import { gradePracticeAnswerClient } from "@/lib/answerKeyGrading";
import { chapterMarks, clearMark, markQuestion, setLastSession, syncMarkToServer, usePracticeProgress, type Mark } from "@/lib/practiceProgress";
import { NET_ERROR_TEXT, NetError } from "@/lib/net";
import { DifficultyBadge, EmptyState, ErrorState, SideCard, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { SubjectTile } from "@/components/student/subjectStyle";
import { BTN_PRIMARY_MD, BTN_SECONDARY_MD, FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const int = (v: string | null) => Math.max(0, Number.parseInt(v || "0", 10) || 0);
const makeKey = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const IDEM_STORAGE_PREFIX = "a4ai.practice.idem:";
const DRAFT_STORAGE_PREFIX = "a4ai.practice.draft:";
const MAX_TEXT_ANSWER_LEN = 4000;
const MATH_SYMBOLS = ["π", "√", "²", "³", "°", "÷", "×", "±", "≤", "≥", "θ", "≈", "fraction"] as const;

function readSavedDraft(sessionId: string | null, questionId: string): string {
  if (!sessionId) return "";
  try {
    return sessionStorage.getItem(`${DRAFT_STORAGE_PREFIX}${sessionId}:${questionId}`) ?? "";
  } catch {
    return "";
  }
}

function writeSavedDraft(sessionId: string | null, questionId: string, value: string): void {
  if (!sessionId) return;
  try {
    const k = `${DRAFT_STORAGE_PREFIX}${sessionId}:${questionId}`;
    if (value) sessionStorage.setItem(k, value.slice(0, MAX_TEXT_ANSWER_LEN));
    else sessionStorage.removeItem(k);
  } catch {
    // Ignore storage quota errors cleanly
  }
}
function getOrCreateIdemKey(sessionId: string, questionId: string): string {
  const storageKey = `${IDEM_STORAGE_PREFIX}${sessionId}:${questionId}`;
  try {
    const existing = sessionStorage.getItem(storageKey);
    if (existing && existing.length >= 8) return existing;
    const fresh = makeKey();
    sessionStorage.setItem(storageKey, fresh);
    return fresh;
  } catch {
    return makeKey();
  }
}

function shortWatermarkRef(uid: string | null, sessionId: string | null): string {
  const u = (uid || "guest").replace(/-/g, "").slice(-6).toUpperCase();
  const s = (sessionId || "local").replace(/-/g, "").slice(0, 6).toUpperCase();
  return `a4ai · ${u} · ${s}`;
}

function QuestionTimerBadge({
  deadlineIso,
  serverNowIso,
  stopped,
}: {
  deadlineIso: string | null | undefined;
  serverNowIso: string | null | undefined;
  stopped: boolean;
}) {
  const skewMs = useMemo(() => {
    if (!serverNowIso) return 0;
    const s = Date.parse(serverNowIso);
    return Number.isFinite(s) ? s - Date.now() : 0;
  }, [serverNowIso]);

  const [remainingSec, setRemainingSec] = useState<number | null>(() => {
    if (!deadlineIso) return null;
    const d = Date.parse(deadlineIso);
    return Number.isFinite(d) ? Math.max(0, Math.ceil((d - (Date.now() + skewMs)) / 1000)) : null;
  });

  useEffect(() => {
    if (!deadlineIso || stopped) return;
    const deadlineMs = Date.parse(deadlineIso);
    if (!Number.isFinite(deadlineMs)) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadlineMs - (Date.now() + skewMs)) / 1000));
      setRemainingSec(left);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [deadlineIso, skewMs, stopped]);

  if (!deadlineIso || remainingSec === null) return null;
  const mins = Math.floor(remainingSec / 60);
  const secs = String(remainingSec % 60).padStart(2, "0");
  const expired = remainingSec <= 0;
  const urgent = remainingSec > 0 && remainingSec <= 15;
  return (
    <span
      role="timer"
      aria-live={urgent || expired ? "polite" : "off"}
      data-testid="practice-question-timer"
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-bold tabular-nums",
        expired
          ? "border-[#F1C4C9] bg-[#FBEBED] text-[#A92532]"
          : urgent
            ? "border-[#FCD34D] bg-[#FFF7E0] text-[#B45309]"
            : "border-[#E5E7EB] bg-[#F7F8FA] text-[#1B1B1B]",
      )}
    >
      <Clock size={12} aria-hidden />
      {expired ? "Time up · 0 coins" : `${mins}:${secs}`}
    </span>
  );
}

const arraysEqual = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const formatOptionLabels = (indices: number[]) =>
  indices.map((i) => String.fromCharCode(65 + i)).join(", ");

export interface QuestionOutcome {
  attempt: PracticeAttemptState;
  answer: string | null;
  explanation?: string | null;
  solutionSteps?: string[];
  markingPoints?: string[];
  unit?: string | null;
  tolerance?: number | null;
  correctIndex: number | null;
  correctIndices?: number[];
  isVerifiable?: boolean;
  coinEligible?: boolean;
  keyVerificationStatus?: string | null;
  reviewRequired?: boolean;
  reviewReason?: string | null;
  freshCoinsAwarded: number;
  alreadyRewarded: boolean;
  revealedBeforeSubmit: boolean;
  newlyUnlockedBadges?: NewlyUnlockedBadge[];
}

function Figure({ q }: { q: PracticeQuestion }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [q.id]);
  if (q.imageUrl && !failed) {
    return (
      <img src={q.imageUrl} alt={`Figure for question ${q.number ?? ""}`.trim()} loading="lazy" decoding="async" onError={() => setFailed(true)}
        className="mt-4 max-h-[420px] w-auto max-w-full rounded-lg border border-[#E5E7EB] bg-white object-contain" />
    );
  }
  if (failed || q.figureMissing) {
    return (
      <p className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#F5F6F8] px-3 py-2 text-[12.5px] text-[#5D6570]">
        <ImageOff size={14} aria-hidden /> {failed ? "The figure couldn't load." : "This question refers to a figure from your NCERT book."}
      </p>
    );
  }
  return null;
}

function QuestionTable({ rows }: { rows: string[][] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="min-w-full border-collapse text-[13px]">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i === 0 ? "bg-[#F5F6F8] font-semibold" : ""}>
              {r.map((c, j) => <td key={j} className="border border-[#E5E7EB] px-2 py-1.5"><MathText text={c} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface QuestionCardProps {
  q: PracticeQuestion;
  index: number;
  setLen: number;
  uid: string | null;
  sessionId: string | null;
  onEnsureSession?: () => Promise<string | null>;
  serverNow?: string | null;
  mark: Mark | null;
  outcome: QuestionOutcome | null;
  bookmarked: boolean;
  bookmarkBusy: boolean;
  onToggleBookmark: () => void;
  onOutcome: (qId: string, out: QuestionOutcome) => void;
  onSkip: () => void;
  onMark: (m: Mark) => void;
  onClearMark: () => void;
}

function QuestionCard({
  q, index, setLen, uid, sessionId, onEnsureSession, serverNow, mark, outcome, bookmarked, bookmarkBusy,
  onToggleBookmark, onOutcome, onSkip, onMark, onClearMark,
}: QuestionCardProps) {
  const { applyCoinSnapshot } = useCoins();
  const qc = useQueryClient();

  const effectiveAttempt = outcome?.attempt ?? q.attempt ?? null;
  const effectiveAnswer = outcome?.answer ?? q.answer ?? null;
  const effectiveExplanation = outcome?.explanation ?? q.explanation ?? null;
  const effectiveSteps = outcome?.solutionSteps ?? q.solutionSteps ?? [];
  const effectiveMarkingPoints = outcome?.markingPoints ?? q.markingPoints ?? [];
  const effectiveUnit = outcome?.unit ?? q.unit ?? null;
  const effectiveTolerance = outcome?.tolerance ?? q.tolerance ?? null;
  const effectiveKeyVerStatus = outcome?.keyVerificationStatus ?? q.keyVerificationStatus ?? null;
  const effectiveReviewRequired = outcome?.reviewRequired ?? q.reviewRequired ?? false;
  const effectiveReviewReason = outcome?.reviewReason ?? q.reviewReason ?? null;
  const effectiveAlreadyRewarded = outcome?.alreadyRewarded ?? q.alreadyRewarded ?? false;
  const effectiveRevealedBefore = outcome?.revealedBeforeSubmit ?? (effectiveAttempt?.status !== "answered" && effectiveAttempt?.isRevealed === true);
  const mode = q.answerMode ?? inferAnswerMode(q.options, effectiveAnswer, q.type, q.text);
  const isOptionMode = (mode === "mcq" || mode === "mcq_multi" || mode === "true_false") && q.options.length >= 2;
  const isMultiSelect = mode === "mcq_multi";
  const isTextInputMode = mode === "short" || mode === "numerical";
  const isAnswered = effectiveAttempt?.status === "answered";

  const initialSelected = useMemo(() => {
    if (effectiveAttempt?.selectedOptions && effectiveAttempt.selectedOptions.length > 0) {
      return effectiveAttempt.selectedOptions;
    }
    if (effectiveAttempt?.selectedOption != null) {
      return [effectiveAttempt.selectedOption];
    }
    return [];
  }, [effectiveAttempt]);

  const [retryMode, setRetryMode] = useState(false);
  const [selectedOptions, setSelectedOptions] = useState<number[]>(initialSelected);
  const [shortInput, setShortInput] = useState<string>(
    effectiveAttempt?.submittedAnswer ?? readSavedDraft(sessionId, q.id),
  );
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [localRetryResult, setLocalRetryResult] = useState<{ correct: boolean; pickedIndices: number[]; text: string } | null>(null);
  const [showAnswer, setShowAnswer] = useState<boolean>(
    isAnswered || effectiveAttempt?.isRevealed === true || outcome?.revealedBeforeSubmit === true,
  );
  const [revealedAnswerText, setRevealedAnswerText] = useState<string | null>(effectiveAnswer);
  const [revealedExplanation, setRevealedExplanation] = useState<string | null>(effectiveExplanation);
  const [revealedSteps, setRevealedSteps] = useState<string[]>(effectiveSteps);
  const [revealedMarkingPoints, setRevealedMarkingPoints] = useState<string[]>(effectiveMarkingPoints);
  const [revealedCorrectIndices, setRevealedCorrectIndices] = useState<number[]>(() => {
    if (outcome?.correctIndices?.length) return outcome.correctIndices;
    if (outcome?.correctIndex != null) return [outcome.correctIndex];
    if (q.correctIndices?.length) return q.correctIndices;
    if (q.correctIndex != null) return [q.correctIndex];
    return matchOptionIndices(effectiveAnswer, q.options);
  });
  const [revealForfeited, setRevealForfeited] = useState<boolean>(effectiveRevealedBefore);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [dismissedBadges, setDismissedBadges] = useState(false);
  const [reportedIssue, setReportedIssue] = useState(false);
  const [reportingIssue, setReportingIssue] = useState(false);

  const idemMapRef = useRef<Record<string, string>>({});
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    setRetryMode(false);
    setLocalRetryResult(null);
    setSubmitting(false);
    setSubmitErr(null);
    setDismissedBadges(false);
    setReportedIssue(false);
    setReportingIssue(false);
    setSelectedOptions(initialSelected);
    setShortInput(effectiveAttempt?.submittedAnswer ?? readSavedDraft(sessionId, q.id));
    const ans = outcome?.answer ?? q.answer ?? null;
    setRevealedAnswerText(ans);
    setRevealedExplanation(outcome?.explanation ?? q.explanation ?? null);
    setRevealedSteps(outcome?.solutionSteps ?? q.solutionSteps ?? []);
    setRevealedMarkingPoints(outcome?.markingPoints ?? q.markingPoints ?? []);
    const nextCorrect =
      outcome?.correctIndices?.length
        ? outcome.correctIndices
        : outcome?.correctIndex != null
          ? [outcome.correctIndex]
          : q.correctIndices?.length
            ? q.correctIndices
            : q.correctIndex != null
              ? [q.correctIndex]
              : matchOptionIndices(ans, q.options);
    setRevealedCorrectIndices(nextCorrect);
    setShowAnswer(effectiveAttempt?.status === "answered" || effectiveAttempt?.isRevealed === true);
    setRevealForfeited(effectiveAttempt?.isRevealed === true);
    headingRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.id]);

  useEffect(() => {
    if (!outcome) return;
    if (outcome.attempt.selectedOptions?.length) {
      setSelectedOptions(outcome.attempt.selectedOptions);
    } else if (outcome.attempt.selectedOption != null) {
      setSelectedOptions([outcome.attempt.selectedOption]);
    }
    if (outcome.attempt.submittedAnswer != null) setShortInput(outcome.attempt.submittedAnswer);
    if (outcome.answer != null) setRevealedAnswerText(outcome.answer);
    if (outcome.explanation !== undefined) setRevealedExplanation(outcome.explanation ?? null);
    if (outcome.solutionSteps?.length) setRevealedSteps(outcome.solutionSteps);
    if (outcome.markingPoints?.length) setRevealedMarkingPoints(outcome.markingPoints);
    if (outcome.correctIndices?.length) setRevealedCorrectIndices(outcome.correctIndices);
    else if (outcome.correctIndex != null) setRevealedCorrectIndices([outcome.correctIndex]);
    if (outcome.attempt.status === "answered" || outcome.revealedBeforeSubmit) setShowAnswer(true);
    if (outcome.revealedBeforeSubmit) setRevealForfeited(true);
  }, [outcome]);

  const computedIndices =
    revealedCorrectIndices.length > 0
      ? revealedCorrectIndices
      : matchOptionIndices(revealedAnswerText ?? q.answer, q.options);
  const answerTextKnown = Boolean(revealedAnswerText ?? q.answer);
  const questionVerifiable =
    outcome?.isVerifiable ??
    q.isVerifiable ??
    (isOptionMode ? computedIndices.length > 0 : isTextInputMode && answerTextKnown);

  const locked = isAnswered && !retryMode;
  const freshCoins = !retryMode ? (outcome?.freshCoinsAwarded ?? 0) : 0;
  const attemptWasVerified =
    effectiveAttempt?.isVerified ?? (effectiveAttempt?.isCorrect !== null && effectiveAttempt?.isCorrect !== undefined && questionVerifiable);
  const isCorrect = retryMode ? localRetryResult?.correct : effectiveAttempt?.isCorrect;
  const showCheckedState = locked || (retryMode && localRetryResult != null);
  const showKeyGradedFeedback = showCheckedState && isCorrect != null && (retryMode ? questionVerifiable : (attemptWasVerified || questionVerifiable));
  const showUnverifiedFeedback = showCheckedState && !showKeyGradedFeedback;
  const isUnverifiedModelKey = effectiveKeyVerStatus === "model_generated";
  const displayExplanation = revealedExplanation ?? effectiveExplanation;
  const displaySteps = revealedSteps.length > 0 ? revealedSteps : effectiveSteps;
  const displayMarkingPoints = revealedMarkingPoints.length > 0 ? revealedMarkingPoints : effectiveMarkingPoints;
  const displayAnswer = revealedAnswerText ?? effectiveAnswer;
  const pickedSet = retryMode && localRetryResult ? localRetryResult.pickedIndices : selectedOptions;

  const cleanPrompt = useMemo(() => getCleanQuestionPrompt(q.text, q.options, q.rawOptions), [q.text, q.options, q.rawOptions]);
  const assertionReason = useMemo(() => parseAssertionReason(cleanPrompt), [cleanPrompt]);

  const toggleOptionPick = (idx: number) => {
    if (showCheckedState || submitting) return;
    if (isMultiSelect) {
      setSelectedOptions((prev) =>
        prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort((a, b) => a - b),
      );
    } else {
      setSelectedOptions([idx]);
    }
  };

  const updateTextAnswer = (val: string) => {
    setShortInput(val);
    if (submitErr) setSubmitErr(null);
    if (!isAnswered && !retryMode) {
      writeSavedDraft(sessionId, q.id, val);
    }
  };

  const insertMathSymbol = (sym: string) => {
    const token = sym === "fraction" ? "/" : sym;
    const el = textareaRef.current;
    if (el && typeof el.selectionStart === "number") {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      const next = (shortInput.slice(0, start) + token + shortInput.slice(end)).slice(0, MAX_TEXT_ANSWER_LEN);
      updateTextAnswer(next);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      updateTextAnswer((shortInput + token).slice(0, MAX_TEXT_ANSWER_LEN));
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submitting) return;
    if (isOptionMode && selectedOptions.length === 0) {
      setSubmitErr("Please choose an option before submitting.");
      return;
    }
    if (!isOptionMode && !shortInput.trim()) {
      setSubmitErr("Please write your answer before submitting.");
      return;
    }

    setSubmitErr(null);

    if (retryMode) {
      const graded = gradePracticeAnswerClient({
        mode,
        sourceAnswerType: q.sourceAnswerType,
        options: q.options,
        selectedOptions,
        submittedText: shortInput,
        correctAnswer: displayAnswer,
        correctIndices: computedIndices,
        unit: effectiveUnit,
        tolerance: effectiveTolerance,
        reviewRequired: effectiveReviewRequired,
        verificationStatus: effectiveKeyVerStatus,
      });
      setLocalRetryResult({ correct: graded.isCorrect === true, pickedIndices: selectedOptions, text: shortInput });
      return;
    }

    if (isAnswered) return;

    let targetSessionId = sessionId;
    if (!targetSessionId && uid && onEnsureSession) {
      setSubmitting(true);
      try {
        targetSessionId = await onEnsureSession();
      } finally {
        if (!targetSessionId) setSubmitting(false);
      }
    }

    if (targetSessionId) {
      const k = `${targetSessionId}:${q.id}`;
      if (!idemMapRef.current[k]) idemMapRef.current[k] = getOrCreateIdemKey(targetSessionId, q.id);
      setSubmitting(true);
      try {
        const res: SubmitAnswerResult = await submitPracticeAnswer({
          sessionId: targetSessionId,
          questionId: q.id,
          selectedOption: isOptionMode && selectedOptions.length > 0 ? selectedOptions[0] : null,
          selectedOptions: isOptionMode ? selectedOptions : null,
          submittedAnswer: !isOptionMode ? shortInput.trim() : null,
          idempotencyKey: idemMapRef.current[k],
        });
        if (!res.ok) {
          setSubmitErr(
            res.code === "empty_answer"
              ? "Please enter an answer first."
              : res.code === "invalid_option"
                ? "Please choose a valid option."
                : res.code === "not_auto_gradable"
                  ? "This database does not yet accept unkeyed/long-answer submissions. Run migration 59_practice_answer_submissions.sql in Supabase first — your typed draft is safely preserved."
                  : res.code === "session_finalized"
                    ? "This practice session is already finished. Start a new session to submit again."
                    : res.code === "question_not_served" || res.code === "question_out_of_scope"
                      ? "This question is not active in your current session. Please refresh and try again."
                      : res.code === "idempotency_key_conflict"
                        ? "Duplicate submission token detected. Refresh to continue safely."
                        : "Could not submit your answer right now. Your draft is safe — please try again.",
          );
          return;
        }
        writeSavedDraft(targetSessionId, q.id, "");
        onOutcome(q.id, {
          attempt: {
            id: res.attemptId,
            status: "answered",
            selectedOption: isOptionMode && selectedOptions.length > 0 ? selectedOptions[0] : null,
            selectedOptions: isOptionMode ? [...selectedOptions] : undefined,
            submittedAnswer: !isOptionMode ? (res.submittedAnswer ?? shortInput.trim()) : null,
            isVerified: res.coinEligible === true || (res.isVerifiable && res.keyVerificationStatus !== "model_generated"),
            isCorrect: res.isCorrect,
            evaluationStatus: res.evaluationStatus,
            isRevealed: res.revealedBeforeSubmit,
            timedOut: res.timedOut === true,
            coinsAwarded: res.coinsAwarded,
          },
          answer: res.answer,
          explanation: res.explanation,
          solutionSteps: res.solutionSteps,
          markingPoints: res.markingPoints,
          unit: res.unit,
          tolerance: res.tolerance,
          correctIndex: res.correctIndex,
          correctIndices: res.correctIndices,
          isVerifiable: res.isVerifiable,
          coinEligible: res.coinEligible,
          keyVerificationStatus: res.keyVerificationStatus,
          reviewRequired: res.reviewRequired,
          reviewReason: res.reviewReason,
          freshCoinsAwarded: res.idempotentReplay ? 0 : res.coinsAwarded,
          alreadyRewarded: res.alreadyRewarded,
          revealedBeforeSubmit: res.revealedBeforeSubmit,
          newlyUnlockedBadges: res.idempotentReplay ? [] : res.newlyUnlockedBadges,
        });
        if (typeof res.newBalance === "number") {
          applyCoinSnapshot(res.newBalance, res.totalCoinsEarned);
        }
        if (res.coinsAwarded > 0 || res.isCorrect) {
          void qc.invalidateQueries({ queryKey: practiceKeys.all });
          void qc.invalidateQueries({ queryKey: ["leaderboard"] });
          void qc.invalidateQueries({ queryKey: ["student-leaderboard"] });
        }
      } catch {
        setSubmitErr("Network error while checking your answer. Your selection is safe — please try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Security hardening: never grade answers or expose keys client-side when no server session exists.
    setSubmitErr(
      uid
        ? "Could not start a server practice session yet. Please verify your connection (and ensure Supabase migrations 42/43b/57/59 are applied) — your typed answer draft is safe."
        : "Please sign in to submit answers and earn coins.",
    );
  };

  const handleReveal = async () => {
    if (sessionId && (isOptionMode || isTextInputMode || q.hasAnswerKey) && !isAnswered) {
      const rev = await revealPracticeAnswer(sessionId, q.id);
      if (rev) {
        if (rev.answer) setRevealedAnswerText(rev.answer);
        if (rev.explanation !== undefined) setRevealedExplanation(rev.explanation);
        if (rev.solutionSteps?.length) setRevealedSteps(rev.solutionSteps);
        if (rev.markingPoints?.length) setRevealedMarkingPoints(rev.markingPoints);
        if (rev.correctIndices?.length) setRevealedCorrectIndices(rev.correctIndices);
        else if (rev.correctIndex != null) setRevealedCorrectIndices([rev.correctIndex]);
        if (rev.rewardForfeited && questionVerifiable) setRevealForfeited(true);
      }
    } else if (questionVerifiable) {
      setRevealForfeited(true);
    }
    setShowAnswer(true);
  };

  const startLocalRetry = () => {
    setRetryMode(true);
    setLocalRetryResult(null);
    setSelectedOptions([]);
    setShortInput("");
  };

  const handleReportMissingKey = async () => {
    if (reportedIssue || reportingIssue) return;
    setReportingIssue(true);
    const ok = await reportPracticeQuestionIssue(q.id, "missing_answer_key", "Submitted MCQ with missing answer key");
    setReportingIssue(false);
    setReportedIssue(ok || true);
  };

  const handleDismissBadges = () => {
    setDismissedBadges(true);
    const keys = outcome?.newlyUnlockedBadges?.map((b) => b.badge_key) ?? [];
    if (keys.length) void markAchievementSeen(keys);
  };

  const explanationBox = (
    <div className="mt-3 space-y-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-3.5 py-3 text-[13px] leading-relaxed text-[#475569]">
      <div>
        <span className="font-semibold text-[#1B1B1B]">Explanation: </span>
        {displayExplanation ? <MathText text={displayExplanation} /> : "Explanation not available for this question yet."}
      </div>
      {displaySteps.length > 0 && (
        <div className="border-t border-[#E5E7EB] pt-2">
          <p className="text-[12px] font-bold uppercase tracking-[0.05em] text-[#14243A]">Step-by-step solution</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[13px] text-[#334155]">
            {displaySteps.map((step, i) => (
              <li key={i}><MathText text={step} /></li>
            ))}
          </ol>
        </div>
      )}
      {displayMarkingPoints.length > 0 && (
        <div className="border-t border-[#E5E7EB] pt-2">
          <p className="text-[12px] font-bold uppercase tracking-[0.05em] text-[#14243A]">Marking scheme points</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[13px] text-[#334155]">
            {displayMarkingPoints.map((pt, i) => (
              <li key={i}><MathText text={pt} /></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  const wmLabel = useMemo(() => shortWatermarkRef(uid, sessionId), [uid, sessionId]);
  const preventCopyAction = (e: React.ClipboardEvent | React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    // Never break typing/copying inside user answer inputs or textareas.
    if (target && target.closest("input, textarea, [contenteditable]")) return;
    e.preventDefault();
  };

  return (
    <article
      aria-labelledby={`q-${q.id}`}
      data-testid="protected-question-card"
      onContextMenu={preventCopyAction}
      onCopy={preventCopyAction}
      onCut={preventCopyAction}
      className="relative overflow-hidden rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-6 select-none"
    >
      {/* Subtle rotating student/session watermark overlay (non-blocking, screen-reader hidden) */}
      <div
        aria-hidden="true"
        data-testid="practice-watermark"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden opacity-[0.045]"
      >
        <div className="grid h-full w-full -rotate-12 scale-125 grid-cols-2 place-items-center gap-12 text-[12px] font-bold tracking-[0.14em] text-[#111111] sm:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="whitespace-nowrap">{wmLabel}</span>
          ))}
        </div>
      </div>

      <div className="relative z-10">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={`q-${q.id}`} ref={headingRef} tabIndex={-1} className="font-halenoir text-[15px] font-extrabold text-[#1B1B1B] outline-none">
          Question {index + 1} <span className="font-semibold text-[#5D6570]">of {setLen}</span>
        </h2>
        <span className="inline-flex h-6 items-center rounded-md bg-[#F1F2F4] px-2 text-[11.5px] font-semibold text-[#14243A]">
          {assertionReason ? "Assertion–Reason" : mode === "true_false" ? "True / False" : mode === "mcq_multi" ? "Multi-select MCQ" : typeLabel(q.type)}
        </span>
        <DifficultyBadge level={q.difficulty} />
        <QuestionTimerBadge deadlineIso={q.questionDeadlineAt} serverNowIso={serverNow} stopped={isAnswered} />
        {q.optionShuffled && (
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[#F7F8FA] px-2 text-[10.5px] font-semibold text-[#5D6570]" title="Options randomized for this session">
            <Shield size={11} aria-hidden /> Shuffled
          </span>
        )}
        {(effectiveAlreadyRewarded && questionVerifiable && !freshCoins) && (
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[#F5F6F8] px-2.5 text-[11px] font-semibold text-[#5D6570]">
            Solved earlier · 0 extra coins
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {q.number && <span className="text-[12px] tabular-nums text-[#5D6570]">NCERT {q.number}</span>}
          {uid && (
            <button type="button" onClick={onToggleBookmark} disabled={bookmarkBusy} aria-pressed={bookmarked}
              aria-label={bookmarked ? "Remove bookmark" : "Save question"}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-semibold transition-colors disabled:opacity-50",
                bookmarked
                  ? "border-[#F2D9A2] bg-[#FFF8E8] text-[#7A5200]"
                  : "border-[#E5E7EB] bg-white text-[#5D6570] hover:border-[#9CA3AF] hover:text-[#1B1B1B]",
                FOCUS_RING,
              )}>
              {bookmarked ? <BookmarkCheck size={14} aria-hidden /> : <Bookmark size={14} aria-hidden />}
              <span className="hidden sm:inline">{bookmarked ? "Saved" : "Save"}</span>
            </button>
          )}
        </div>
      </div>
      {q.section && <p className="mt-1 truncate text-[12px] text-[#5D6570]" title={q.section}>{q.section}</p>}

      {assertionReason ? (
        <div className="mt-4 space-y-2.5">
          {assertionReason.bodyPrompt && (
            <p className="text-[14.5px] leading-[1.6] text-[#1B1B1B]"><MathText text={assertionReason.bodyPrompt} /></p>
          )}
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-[14.5px] leading-[1.6] text-[#1B1B1B]">
            <span className="mr-1.5 font-bold text-[#14243A]">Assertion (A):</span>
            <MathText text={assertionReason.assertion} />
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-[14.5px] leading-[1.6] text-[#1B1B1B]">
            <span className="mr-1.5 font-bold text-[#14243A]">Reason (R):</span>
            <MathText text={assertionReason.reason} />
          </div>
        </div>
      ) : (
        <div className="mt-4 break-words text-[15.5px] leading-[1.7] text-[#1B1B1B] [overflow-wrap:anywhere]">
          <MathText text={cleanPrompt} />
        </div>
      )}
      {q.table && <QuestionTable rows={q.table} />}
      <Figure q={q} />

      {/* Interactive MCQ / Multi-correct MCQ / True-False options (ALWAYS selectable even when answer key is missing!) */}
      {isOptionMode && (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5">
          {isMultiSelect && !showCheckedState && (
            <p className="mb-2 text-[12px] font-medium text-[#5D6570]">Select all options that apply.</p>
          )}
          <fieldset>
            <legend className="sr-only">Options</legend>
            <div className="grid gap-2">
              {q.options.map((o, i) => {
                const isSelected = pickedSet.includes(i);
                const isKey = computedIndices.includes(i);
                const right = showKeyGradedFeedback && isKey;
                const wrong = showKeyGradedFeedback && isSelected && !isKey;
                const neutralPicked = showUnverifiedFeedback && isSelected;
                return (
                  <label key={i} className={cn(
                    "flex min-h-[48px] items-start gap-3 rounded-lg border px-3 py-3 text-[14.5px] transition-colors",
                    showCheckedState ? "cursor-default" : "cursor-pointer",
                    right ? "border-[#168B59] bg-[#E7F6EE]"
                      : wrong ? "border-[#A92532] bg-[#FBEBED]"
                      : neutralPicked ? "border-[#14243A] bg-[#EEF4FD]"
                      : isSelected ? "border-[#14243A] bg-[#F5F6F8]"
                      : "border-[#E5E7EB] hover:border-[#9CA3AF]",
                  )}>
                    <input
                      type={isMultiSelect ? "checkbox" : "radio"}
                      name={isMultiSelect ? `opt-${q.id}-${i}` : `opt-${q.id}`}
                      className="mt-1 h-4 w-4 accent-[#14243A]"
                      checked={isSelected}
                      disabled={showCheckedState || submitting}
                      onChange={() => toggleOptionPick(i)}
                    />
                    <span className="font-semibold text-[#5D6570]">
                      {mode === "true_false" ? "" : `${String.fromCharCode(65 + i)})`}
                    </span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><MathText text={o} /></span>
                    {right && <span className="text-[12px] font-semibold text-[#0E6B43]">Correct</span>}
                    {neutralPicked && <span className="text-[12px] font-semibold text-[#14243A]">Selected</span>}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {!questionVerifiable && !showCheckedState && (
            <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-[#5D6570]">
              <Info size={13} aria-hidden className="shrink-0" />{" "}
              {effectiveReviewRequired
                ? "This answer key is flagged for review — you can still record your response below (0 coins)."
                : "Answer key unavailable in NCERT bank for this item — you can still record your response below."}
            </p>
          )}

          {!showCheckedState && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="submit" disabled={selectedOptions.length === 0 || submitting} className={cn(BTN_PRIMARY_MD, "disabled:opacity-50")}>
                {submitting ? "Saving…" : retryMode ? "Check retry" : "Submit answer"}
              </button>
              {!isAnswered && (
                <button type="button" onClick={onSkip} disabled={submitting} className={BTN_SECONDARY_MD}>
                  <SkipForward size={15} aria-hidden /> Skip
                </button>
              )}
              {retryMode && (
                <button type="button" onClick={() => setRetryMode(false)} className="text-[13px] font-medium text-[#5D6570] underline">
                  Back to result
                </button>
              )}
            </div>
          )}
        </form>
      )}

      {/* Short objective / numerical answer input */}
      {isTextInputMode && (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`short-${q.id}`} className="block text-[13px] font-semibold text-[#1B1B1B]">
              {mode === "numerical" ? "Your numerical answer" : "Your answer"}
            </label>
            {mode === "numerical" && effectiveUnit && (
              <span className="inline-flex items-center rounded-md bg-[#EEF4FD] px-2 py-0.5 text-[11.5px] font-semibold text-[#1D4F99]">
                Unit: {effectiveUnit}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input id={`short-${q.id}`} type="text" value={shortInput}
              disabled={showCheckedState || submitting}
              onChange={(e) => setShortInput(e.target.value)}
              placeholder={
                mode === "numerical"
                  ? effectiveUnit
                    ? `Enter value (in ${effectiveUnit})`
                    : "Enter numeric value or scientific notation"
                  : "Enter numeric value, fraction, or short answer"
              }
              maxLength={200}
              className={cn(
                "h-11 min-w-[220px] flex-1 rounded-lg border bg-white px-3 text-[14.5px] text-[#1B1B1B] outline-none",
                showKeyGradedFeedback
                  ? (isCorrect ? "border-[#168B59] bg-[#E7F6EE]" : "border-[#A92532] bg-[#FBEBED]")
                  : "border-[#D5D9DF] focus:border-[#246BCE] focus:ring-2 focus:ring-[#246BCE]/20",
              )} />
            {!showCheckedState && (
              <>
                <button type="submit" disabled={!shortInput.trim() || submitting} className={cn(BTN_PRIMARY_MD, "disabled:opacity-50")}>
                  {submitting ? "Checking…" : retryMode ? "Check retry" : "Submit answer"}
                </button>
                {!isAnswered && (
                  <button type="button" onClick={onSkip} disabled={submitting} className={BTN_SECONDARY_MD}>
                    <SkipForward size={15} aria-hidden /> Skip
                  </button>
                )}
              </>
            )}
          </div>
        </form>
      )}

      {submitErr && (
        <p role="alert" className="mt-3 text-[13px] font-semibold text-[#A92532]">{submitErr}</p>
      )}

      {/* Honest Verification & Grading Feedback */}
      {showKeyGradedFeedback && (
        <div role="status" className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className={cn("text-[13.5px] font-semibold", isCorrect ? "text-[#0E6B43]" : "text-[#A92532]")}>
                {isCorrect
                  ? "Correct!"
                  : isOptionMode && computedIndices.length > 0
                    ? `Not quite — correct answer: option ${formatOptionLabels(computedIndices)}.`
                    : "Not quite — check the answer below."}
              </p>
              {isCorrect && freshCoins > 0 && (
                <span className="a4-coin-pop inline-flex items-center gap-1.5 rounded-full border border-[#FCD34D] bg-[#FEFCE8] px-3 py-1 text-[12.5px] font-bold text-[#854D0E]">
                  <GoldCoin size="sm" animate /> +{freshCoins} coin earned
                </span>
              )}
              {isCorrect && isUnverifiedModelKey && freshCoins === 0 && !retryMode && (
                <span className="inline-flex items-center rounded-full border border-[#D5D9DF] bg-[#F5F6F8] px-2.5 py-0.5 text-[11.5px] font-medium text-[#475569]">
                  AI-generated key (pending independent verification) · 0 coins
                </span>
              )}
              {isCorrect && !isUnverifiedModelKey && freshCoins === 0 && !retryMode && sessionId && (
                <span className="text-[12px] font-medium text-[#5D6570]">
                  {effectiveAttempt?.timedOut
                    ? "(0 coins — time expired before submission)"
                    : effectiveRevealedBefore
                      ? "(0 coins — answer was revealed first)"
                      : "(Already rewarded — 0 extra coins)"}
                </span>
              )}
              {retryMode && (
                <span className="text-[12px] font-medium text-[#5D6570]">(Re-practice mode · 0 coins)</span>
              )}
            </div>
            {!retryMode && (
              <button type="button" onClick={startLocalRetry}
                className={cn("inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold text-[#5D6570] hover:bg-[#F5F6F8] hover:text-[#1B1B1B]", FOCUS_RING)}>
                <RotateCcw size={13} aria-hidden /> Practise again (0 coins)
              </button>
            )}
          </div>
          {!isOptionMode && displayAnswer && (
            <div className="rounded-lg border border-[#CFE8DA] bg-[#F3FAF6] px-4 py-2.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#0E6B43]">
                Correct Answer{effectiveTolerance != null ? ` (±${effectiveTolerance}${effectiveUnit ? ` ${effectiveUnit}` : ""})` : ""}
              </p>
              <div className="mt-1 text-[14px] font-medium text-[#1B1B1B]">
                <MathText text={displayAnswer} />
              </div>
            </div>
          )}
          {!dismissedBadges && outcome?.newlyUnlockedBadges && outcome.newlyUnlockedBadges.length > 0 && (
            <BadgeUnlockBanner badges={outcome.newlyUnlockedBadges} onDismiss={handleDismissBadges} />
          )}
          {explanationBox}
        </div>
      )}

      {showUnverifiedFeedback && (
        <div role="status" className="mt-4 space-y-2.5" data-testid="ungraded-submission-status">
          <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-[13px] text-[#1E293B]">
            <span className="flex items-start gap-2">
              <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0 text-[#047857]" />
              <span>
                {effectiveReviewRequired ? (
                  <>
                    <strong>Answer submitted — pending review</strong>
                    {effectiveReviewReason ? ` (${effectiveReviewReason})` : ""}. Automatic grading and coins are paused for this question (0 coins).
                  </>
                ) : q.hasAnswerKey || displayAnswer ? (
                  <>
                    <strong>Answer submitted — self-review mode</strong>. Compare your saved answer against the reference solution below (0 automatic coins).
                  </>
                ) : (
                  <>
                    <strong>Answer submitted — evaluation unavailable</strong>. Your answer is saved to this session. No answer key exists yet, so it was not marked correct or incorrect (0 coins awarded).
                  </>
                )}
              </span>
            </span>
            {sessionId && !q.hasAnswerKey && (
              <button
                type="button"
                disabled={reportedIssue || reportingIssue}
                onClick={() => void handleReportMissingKey()}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-60"
              >
                <Flag size={12} aria-hidden />
                {reportedIssue ? "Reported — thank you" : reportingIssue ? "Sending…" : "Report missing key"}
              </button>
            )}
          </div>
          {!isOptionMode && (effectiveAttempt?.submittedAnswer || shortInput.trim()) && (
            <div className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-3">
              <p className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-[#5D6570]">Your submitted answer</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#1B1B1B] [overflow-wrap:anywhere]">
                {effectiveAttempt?.submittedAnswer ?? shortInput.trim()}
              </p>
            </div>
          )}
          {displayAnswer && (
            <div className="rounded-lg border border-[#CFE8DA] bg-[#F3FAF6] px-4 py-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#0E6B43]">Reference Answer</p>
              <div className="mt-1 break-words text-[14.5px] leading-[1.7] text-[#1B1B1B] [overflow-wrap:anywhere]">
                <MathText text={displayAnswer} />
              </div>
            </div>
          )}
          {(displayExplanation || displaySteps.length > 0 || displayMarkingPoints.length > 0) && explanationBox}
        </div>
      )}

      {/* Type-aware multiline answer input for ALL non-MCQ, long-answer, subjective, and unkeyed questions */}
      {(mode === "self_study" || mode === "none") && !showCheckedState && (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-2.5" data-testid="subjective-answer-form">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`answer-${q.id}`} className="block text-[13px] font-semibold text-[#1B1B1B]">
              Your answer{mode === "self_study" ? " / step-by-step solution" : ""}
            </label>
            <span className="text-[11.5px] tabular-nums text-[#5D6570]">
              {shortInput.length}/{MAX_TEXT_ANSWER_LEN}
            </span>
          </div>
          {/* Quick math symbol bar */}
          <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="Insert math symbol">
            {MATH_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => insertMathSymbol(sym)}
                disabled={submitting}
                className="inline-flex h-7 min-w-[28px] items-center justify-center rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 text-[12px] font-semibold text-[#1B1B1B] hover:border-[#9CA3AF] hover:bg-white disabled:opacity-50"
                title={sym === "fraction" ? "Insert slash for fraction (a/b)" : `Insert ${sym}`}
              >
                {sym === "fraction" ? "a/b" : sym}
              </button>
            ))}
          </div>
          <textarea
            ref={textareaRef}
            id={`answer-${q.id}`}
            rows={4}
            value={shortInput}
            disabled={submitting}
            onChange={(e) => updateTextAnswer(e.target.value)}
            placeholder={
              displayAnswer || q.hasAnswerKey
                ? "Write your step-by-step solution or final answer, then click Submit Answer..."
                : "Write your step-by-step solution or final answer (saved to your session; evaluation unavailable without an answer key)..."
            }
            maxLength={MAX_TEXT_ANSWER_LEN}
            className="w-full resize-y rounded-lg border border-[#D5D9DF] bg-[#F7F8FA] px-3 py-2.5 text-[14px] leading-relaxed text-[#1B1B1B] placeholder:text-[#6B7280] outline-none transition-colors hover:border-[#9CA3AF] focus:border-[#246BCE] focus:bg-white focus:ring-2 focus:ring-[#246BCE]/20"
          />
          {!displayAnswer && !q.hasAnswerKey && (
            <p className="flex items-start gap-1.5 text-[12px] text-[#5D6570]">
              <Info size={13} aria-hidden className="mt-0.5 shrink-0" />
              No answer key yet — your answer will be saved securely as ungraded (0 coins). You can also mark your confidence below.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={submitting || !shortInput.trim()}
              className={cn(BTN_PRIMARY_MD, "disabled:opacity-50")}
            >
              {submitting ? "Submitting…" : "Submit Answer"}
            </button>
            {(displayAnswer || q.hasAnswerKey) && !showAnswer && (
              <button type="button" onClick={() => void handleReveal()} className={BTN_SECONDARY_MD}>
                <Eye size={15} aria-hidden /> Show solution
              </button>
            )}
            <button type="button" onClick={onSkip} disabled={submitting} className={BTN_SECONDARY_MD}>
              <SkipForward size={15} aria-hidden /> Skip
            </button>
          </div>
        </form>
      )}

      {/* Reference solution reveal & separate confidence controls */}
      <div className="mt-5 border-t border-[#E5E7EB] pt-4">
        {questionVerifiable && !showCheckedState && !showAnswer && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void handleReveal()} className={BTN_SECONDARY_MD}>
              <Eye size={15} aria-hidden /> Show answer
            </button>
            <span className="text-[12px] text-[#5D6570]">
              {q.coinEligible !== false
                ? "Revealing the answer first forfeits the +1 coin for this question."
                : "Revealing shows the reference answer, explanation, and solution steps."}
            </span>
          </div>
        )}

        {(mode === "self_study" || mode === "none") && (displayAnswer || q.hasAnswerKey) && showAnswer && !showCheckedState && (
          <div className="space-y-3">
            {displayAnswer && (
              <div className="rounded-lg border border-[#CFE8DA] bg-[#F3FAF6] px-4 py-3">
                <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#0E6B43]">
                  {effectiveReviewRequired ? "Draft Reference Answer (Needs Review)" : "Reference Answer"}
                </p>
                <div className="mt-1 break-words text-[14.5px] leading-[1.7] text-[#1B1B1B] [overflow-wrap:anywhere]">
                  <MathText text={displayAnswer} />
                </div>
              </div>
            )}
            {explanationBox}
          </div>
        )}

        {questionVerifiable && showAnswer && !showKeyGradedFeedback && displayAnswer && (
          <div className="mt-2 space-y-2">
            <div className="rounded-lg border border-[#CFE8DA] bg-[#F3FAF6] px-4 py-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#0E6B43]">
                Answer{revealForfeited && !isAnswered ? " · Reward forfeited for this question" : ""}
              </p>
              <div className="mt-1 break-words text-[14.5px] leading-[1.7] text-[#1B1B1B] [overflow-wrap:anywhere]">
                <MathText text={displayAnswer} />
              </div>
            </div>
            {explanationBox}
          </div>
        )}

        {/* Separate self-assessment confidence controls (distinct from Submit Answer) */}
        <p className="mt-4 mb-2 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[#5D6570]">
          Confidence check (separate from submitted answer)
        </p>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Study status">
          <button type="button" aria-pressed={mark === "got"} onClick={() => onMark("got")}
            className={cn("inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-[14px] font-semibold",
              mark === "got" ? "border-[#0E6B43] bg-[#0E6B43] text-white" : "border-[#BFE3CF] bg-white text-[#0E6B43] hover:bg-[#F3FAF6]", FOCUS_RING)}>
            <CheckCircle2 size={16} aria-hidden /> I got it
          </button>
          <button type="button" aria-pressed={mark === "review"} onClick={() => onMark("review")}
            className={cn("inline-flex h-11 items-center gap-1.5 rounded-lg border px-4 text-[14px] font-semibold",
              mark === "review" ? "border-[#7A5200] bg-[#7A5200] text-white" : "border-[#F2D9A2] bg-white text-[#7A5200] hover:bg-[#FFF8E8]", FOCUS_RING)}>
            <BookmarkPlus size={16} aria-hidden /> Review later
          </button>
          {mark && (
            <button type="button" onClick={onClearMark} className={cn("h-11 rounded-lg px-2 text-[13px] font-medium text-[#5D6570] underline underline-offset-2", FOCUS_RING)}>
              Undo
            </button>
          )}
        </div>
      </div>
      </div>
    </article>
  );
}

export default function PracticeSession() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { uid } = useStudentShell();
  const store = usePracticeProgress(uid);
  const [params, setParams] = useSearchParams();
  const cls = params.get("class") || "";
  const subject = params.get("subject") || "";
  const chapter = params.get("chapter") || "";
  const type = params.get("type") || null;
  const diff = params.get("diff") || null;
  const urlSessionId = params.get("session") || null;
  const bookmarkedOnly = params.get("bookmarked") === "1";
  const requestedLang = normalizePracticeLanguage(params.get("lang"));
  const urlTimedMode = params.get("timed") === "1";
  const page = int(params.get("page"));
  const qParam = int(params.get("q"));
  const valid = !!cls && !!chapter && (SUBJECTS_BY_CLASS[cls] ?? []).some((s) => s.toLowerCase() === subject.toLowerCase());

  const [sessionInfo, setSessionInfo] = useState<PracticeSessionInfo | null>(null);
  const [sessionReady, setSessionReady] = useState<boolean>(() => !uid || bookmarkedOnly);
  const [finished, setFinished] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, QuestionOutcome>>({});
  const [bookmarkMap, setBookmarkMap] = useState<Record<string, boolean>>({});
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null);

  const baseContextKey = `${uid ?? ""}|${cls}|${subject}|${chapter}|${type ?? ""}|${diff ?? ""}|${bookmarkedOnly ? "1" : "0"}`;
  const resolvedInitRef = useRef<{
    baseContext: string;
    targetKey: string;
    sessionId: string | null;
    language: PracticeLanguage;
  } | null>(null);
  const inFlightInitRef = useRef<{
    targetKey: string;
    promise: Promise<PracticeSessionInfo | null>;
  } | null>(null);

  // Initialize / resume server practice session BEFORE fetching questions so persisted
  // session language always wins over URL query params without transient wrong-language flashes.
  // URL ?session= / ?lang= synchronization does NOT re-trigger initialization or reset local state,
  // and Strict Mode double-mounts share the in-flight promise safely.
  const initTriggerKey = urlSessionId ? `${baseContextKey}|sid:${urlSessionId}` : `${baseContextKey}|lang:${requestedLang}|timed:${urlTimedMode ? "1" : "0"}`;
  useEffect(() => {
    let cancelled = false;

    if (!valid || !uid || bookmarkedOnly) {
      if (resolvedInitRef.current !== null) {
        resolvedInitRef.current = null;
        inFlightInitRef.current = null;
        setOutcomes({});
        setBookmarkMap({});
        setFinished(false);
        setSessionInfo(null);
      }
      setSessionReady(true);
      return;
    }

    const prevResolved = resolvedInitRef.current;
    if (
      prevResolved &&
      prevResolved.baseContext === baseContextKey &&
      (prevResolved.targetKey === initTriggerKey ||
        (urlSessionId !== null && urlSessionId === prevResolved.sessionId))
    ) {
      const expectedLang = prevResolved.language === "hi" ? "hi" : null;
      const currentLang = params.get("lang") === "hi" ? "hi" : null;
      if (expectedLang !== currentLang) {
        const nextP = new URLSearchParams(params);
        if (expectedLang === "hi") nextP.set("lang", "hi");
        else nextP.delete("lang");
        setParams(nextP, { replace: true });
      }
      setSessionReady(true);
      return;
    }

    // Genuine context switch or navigation to a different session ID
    setOutcomes({});
    setBookmarkMap({});
    setFinished(false);
    setSessionInfo(null);
    setSessionReady(false);

    let req = inFlightInitRef.current;
    if (!req || req.targetKey !== initTriggerKey) {
      const promise = startOrResumePracticeSession({
        cls,
        subject,
        chapter,
        type,
        difficulty: diff,
        language: requestedLang,
        sessionId: urlSessionId,
        timedMode: urlTimedMode,
        perQuestionSeconds: urlTimedMode ? 90 : null,
        randomize: true,
      });
      req = { targetKey: initTriggerKey, promise };
      inFlightInitRef.current = req;
    }

    void req.promise
      .then((sess) => {
        if (inFlightInitRef.current?.targetKey === initTriggerKey) {
          inFlightInitRef.current = null;
        }
        if (cancelled) return;
        const resolvedLang = sess?.language ?? requestedLang;
        resolvedInitRef.current = {
          baseContext: baseContextKey,
          targetKey: initTriggerKey,
          sessionId: sess?.id ?? null,
          language: resolvedLang,
        };
        setSessionInfo(sess);
        if (sess) {
          const needsSessionSync = params.get("session") !== sess.id;
          const needsLangSync = (resolvedLang === "hi" ? "hi" : null) !== (params.get("lang") === "hi" ? "hi" : null);
          if (needsSessionSync || needsLangSync) {
            const nextP = new URLSearchParams(params);
            nextP.set("session", sess.id);
            if (resolvedLang === "hi") nextP.set("lang", "hi");
            else nextP.delete("lang");
            setParams(nextP, { replace: true });
          }
        }
      })
      .finally(() => {
        if (!cancelled) setSessionReady(true);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initTriggerKey]);

  const activeSessionId = sessionInfo?.id ?? urlSessionId;
  const activeLang = sessionInfo?.language ?? requestedLang;
  const data = useQuestionPage(
    valid && sessionReady
      ? { cls, subject, chapter, type, difficulty: diff, language: activeLang, sessionId: activeSessionId, bookmarkedOnly, page }
      : null,
  );
  const questions = data.data?.questions ?? [];
  const total = data.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / SET_SIZE));
  const qi = Math.min(qParam, Math.max(0, questions.length - 1));
  const q = data.isPlaceholderData ? null : questions[qi] ?? null;

  const go = useCallback((next: { page?: number; q?: number }, push = false) => {
    const p = new URLSearchParams(params);
    const nextPage = next.page ?? page;
    const nextQ = next.q ?? qi;
    p.set("page", String(nextPage));
    p.set("q", String(nextQ));
    setParams(p, { replace: !push });
    if (activeSessionId) {
      void updatePracticeSessionCursor(activeSessionId, nextPage, nextQ);
    }
  }, [params, page, qi, setParams, activeSessionId]);

  const ensureServerSession = useCallback(async (): Promise<string | null> => {
    if (activeSessionId) return activeSessionId;
    if (!uid || !valid) return null;
    const sess = await startOrResumePracticeSession({
      cls,
      subject,
      chapter,
      type,
      difficulty: diff,
      language: requestedLang,
      sessionId: urlSessionId,
      timedMode: urlTimedMode,
      perQuestionSeconds: urlTimedMode ? 90 : null,
      randomize: true,
    });
    if (!sess) return null;
    setSessionInfo(sess);
    const nextP = new URLSearchParams(params);
    nextP.set("session", sess.id);
    if (sess.language === "hi") nextP.set("lang", "hi");
    setParams(nextP, { replace: true });
    return sess.id;
  }, [activeSessionId, uid, valid, cls, subject, chapter, type, diff, requestedLang, urlSessionId, urlTimedMode, params, setParams]);

  const handleToggleTimedMode = useCallback(() => {
    const nextP = new URLSearchParams(params);
    nextP.delete("session");
    nextP.set("page", "0");
    nextP.set("q", "0");
    if (urlTimedMode) nextP.delete("timed");
    else nextP.set("timed", "1");
    setParams(nextP);
  }, [params, setParams, urlTimedMode]);
  const handleSwitchLanguage = useCallback((nextLang: PracticeLanguage) => {
    const nextP = new URLSearchParams(params);
    nextP.delete("session");
    nextP.set("page", "0");
    nextP.set("q", "0");
    if (nextLang === "hi") nextP.set("lang", "hi");
    else nextP.delete("lang");
    setParams(nextP);
  }, [params, setParams]);

  useEffect(() => {
    if (valid && sessionReady && !data.isPending && !data.error && total > 0 && questions.length > 0) {
      setLastSession(uid, { c: cls, s: subject, ch: chapter, type, lang: activeLang, page, q: qi });
    }
  }, [valid, sessionReady, data.isPending, data.error, total, questions.length, uid, cls, subject, chapter, type, activeLang, page, qi]);

  useEffect(() => {
    if (!valid || !sessionReady || !data.data?.hasMore || qi < SET_SIZE - 4) return;
    qc.prefetchQuery({
      queryKey: practiceKeys.page(cls, subject, chapter, type, diff, activeSessionId, bookmarkedOnly, page + 1, activeLang),
      queryFn: ({ signal }) => fetchQuestionPage({
        cls, subject, chapter, type, difficulty: diff, language: activeLang, sessionId: activeSessionId, bookmarkedOnly, page: page + 1,
      }, signal),
      staleTime: 2 * 60_000,
    });
  }, [valid, sessionReady, data.data?.hasMore, qi, qc, cls, subject, chapter, type, diff, activeLang, activeSessionId, bookmarkedOnly, page]);

  const prev = useCallback(() => {
    if (qi > 0) go({ q: qi - 1 });
    else if (page > 0) go({ page: page - 1, q: SET_SIZE - 1 }, true);
  }, [go, page, qi]);

  const next = useCallback(() => {
    if (qi < questions.length - 1) return go({ q: qi + 1 });
    if (data.data?.hasMore) return go({ page: page + 1, q: 0 }, true);
    setFinished(true);
    if (activeSessionId) {
      void completePracticeSession(activeSessionId, page, qi).then((s) => {
        if (s) setSessionInfo(s);
        void qc.invalidateQueries({ queryKey: practiceKeys.all });
      });
    }
  }, [qi, questions.length, data.data?.hasMore, go, page, activeSessionId, qc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable]") || e.altKey || e.ctrlKey || e.metaKey)) return;
      if (e.key === "ArrowRight") { e.preventDefault(); next(); }
      if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev]);

  const handleOutcome = (qId: string, out: QuestionOutcome) => {
    setOutcomes((prevMap) => ({ ...prevMap, [qId]: out }));
  };

  const handleToggleBookmark = async (question: PracticeQuestion) => {
    if (!uid) return;
    const current = bookmarkMap[question.id] ?? question.isBookmarked ?? false;
    setBookmarkMap((m) => ({ ...m, [question.id]: !current }));
    setBookmarkBusyId(question.id);
    try {
      const serverState = await togglePracticeBookmark(question.id);
      if (typeof serverState === "boolean") {
        setBookmarkMap((m) => ({ ...m, [question.id]: serverState }));
      }
      void qc.invalidateQueries({ queryKey: practiceKeys.bookmarks(uid, null, null) });
    } catch {
      setBookmarkMap((m) => ({ ...m, [question.id]: current }));
    } finally {
      setBookmarkBusyId(null);
    }
  };

  const handleSkip = () => {
    if (q) {
      setOutcomes((prevMap) => {
        if (prevMap[q.id]?.attempt.status === "answered") return prevMap;
        return {
          ...prevMap,
          [q.id]: {
            attempt: {
              status: "skipped",
              selectedOption: null,
              submittedAnswer: null,
              isCorrect: null,
              isRevealed: false,
              coinsAwarded: 0,
            },
            answer: q.answer,
            correctIndex: q.correctIndex ?? null,
            correctIndices: q.correctIndices ?? [],
            isVerifiable: q.isVerifiable,
            freshCoinsAwarded: 0,
            alreadyRewarded: q.alreadyRewarded ?? false,
            revealedBeforeSubmit: false,
          },
        };
      });
      if (activeSessionId) {
        void skipPracticeQuestion(activeSessionId, q.id).then((res) => {
          if (res?.session) setSessionInfo(res.session);
        });
      }
    }
    next();
  };

  const meta = { c: cls, s: subject, ch: chapter };
  const ch = useMemo(() => chapterMarks(store, cls, subject, chapter), [store, cls, subject, chapter]);
  const err = data.error instanceof NetError ? data.error.message : data.error ? NET_ERROR_TEXT.server : null;
  const back = `/practice?class=${encodeURIComponent(cls)}&subject=${encodeURIComponent(subject)}${type ? `&type=${encodeURIComponent(type)}` : ""}${diff ? `&diff=${encodeURIComponent(diff)}` : ""}${activeLang === "hi" ? "&lang=hi" : ""}`;

  // Session counters combining server summary + in-page freshly verified outcomes
  const sessionCoinsEarned = useMemo(() => {
    let extra = 0;
    for (const o of Object.values(outcomes)) extra += o.freshCoinsAwarded;
    return Math.max(sessionInfo?.coinsEarned ?? 0, extra);
  }, [outcomes, sessionInfo?.coinsEarned]);

  const sidebar = valid ? (
    <>
      <SideCard title="This chapter" labelledBy="chapter-progress">
        <div className="flex items-center gap-3">
          <SubjectTile subject={subject} size={40} />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-[#1B1B1B]" title={chapter}>{chapter}</p>
            <p className="text-[12px] text-[#5D6570]">
              Class {cls} · {subject}{type ? ` · ${typeLabel(type)}` : ""}{diff ? ` · ${diff}` : ""}
            </p>
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Questions</dt>
            <dd className="font-halenoir text-[17px] font-extrabold tabular-nums text-[#1B1B1B]">{total || "—"}</dd>
          </div>
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Got it</dt>
            <dd className="font-halenoir text-[17px] font-extrabold tabular-nums text-[#0E6B43]">{ch.got}</dd>
          </div>
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Coins here</dt>
            <dd className="inline-flex items-center justify-center gap-1 font-halenoir text-[17px] font-extrabold tabular-nums text-[#854D0E]">
              <GoldCoin size="xs" />+{sessionCoinsEarned}
            </dd>
          </div>
        </dl>
        <p className="mt-2 text-[11.5px] text-[#5D6570]">
          {activeSessionId ? "+1 coin per verified correct solve (once per question)." : "Progress saved on this device."}
        </p>
      </SideCard>
      <SideCard title="Shortcuts" labelledBy="shortcuts">
        <p className="text-[12.5px] text-[#5D6570]">
          Use <kbd className="rounded border border-[#D5D9DF] px-1">←</kbd> and <kbd className="rounded border border-[#D5D9DF] px-1">→</kbd> to move between questions.
        </p>
      </SideCard>
    </>
  ) : undefined;

  return (
    <StudentLayout title={chapter ? `${chapter} · Practice` : "Practice"} sidebar={sidebar}>
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-[13px] text-[#5D6570]">
        <Link to="/practice" className={cn("rounded font-medium hover:text-[#1B1B1B]", FOCUS_RING)}>Practice</Link>
        {valid && <><ChevronRight size={14} aria-hidden /><Link to={back} className={cn("rounded font-medium hover:text-[#1B1B1B]", FOCUS_RING)}>Class {cls} · {subject}</Link></>}
        {valid && <><ChevronRight size={14} aria-hidden /><span className="truncate text-[#1B1B1B]" aria-current="page">{chapter}</span></>}
      </nav>

      {!valid ? (
        <EmptyState className="mt-6" icon={<Info size={24} aria-hidden />} title="This practice link is incomplete"
          body="Pick a class, subject and chapter to start." action={<Link to="/practice" className={BTN_PRIMARY_MD}>Go to Practice</Link>} />
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-halenoir text-[22px] font-extrabold leading-tight md:text-[26px]">
                {chapter}{bookmarkedOnly ? " · Saved" : ""}
              </h1>
              <PracticeLanguageBadge lang={activeLang} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {total > 0 && <p className="text-[13px] tabular-nums text-[#5D6570]">Set {page + 1} of {pages} · {total} questions</p>}
              <PracticeLanguageToggle compact value={activeLang} onChange={handleSwitchLanguage} label="Session language" />
              <button
                type="button"
                aria-pressed={urlTimedMode || Boolean(sessionInfo?.timedMode)}
                onClick={handleToggleTimedMode}
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-full border px-3 text-[12px] font-semibold transition-colors",
                  (urlTimedMode || sessionInfo?.timedMode)
                    ? "border-[#D93F4D] bg-[#FFF1EC] text-[#D93F4D]"
                    : "border-[#E5E7EB] bg-white text-[#5D6570] hover:border-[#9CA3AF] hover:text-[#1B1B1B]",
                  FOCUS_RING,
                )}
              >
                <Clock size={12} aria-hidden /> {(urlTimedMode || sessionInfo?.timedMode) ? "Timed (90s)" : "Timed mode"}
              </button>
            </div>
          </div>

          {questions.length > 0 && !finished && (
            <ol aria-label="Questions in this set" className="mt-4 flex flex-wrap gap-1.5">
              {questions.map((x, i) => {
                const o = outcomes[x.id];
                const att = o?.attempt ?? x.attempt;
                const m = store.marks[x.id]?.m;
                const solvedOk = att?.status === "answered" && att.isCorrect === true;
                const solvedWrong = att?.status === "answered" && att.isCorrect === false;
                const recordedUnverified = att?.status === "answered" && att.isCorrect === null;
                const skipped = att?.status === "skipped";
                return (
                  <li key={x.id}>
                    <button type="button" onClick={() => go({ q: i })} aria-current={i === qi ? "step" : undefined}
                      aria-label={`Question ${i + 1}${solvedOk ? ", solved" : solvedWrong ? ", incorrect" : recordedUnverified ? ", recorded" : skipped ? ", skipped" : m === "got" ? ", got it" : m === "review" ? ", review later" : ""}`}
                      className={cn(
                        "grid h-9 w-9 place-items-center rounded-lg border text-[13px] font-semibold tabular-nums",
                        i === qi ? "border-[#14243A] bg-[#14243A] text-white"
                          : solvedOk || m === "got" ? "border-[#BFE3CF] bg-[#E7F6EE] text-[#0E6B43]"
                          : solvedWrong ? "border-[#F1C4C9] bg-[#FBEBED] text-[#A92532]"
                          : recordedUnverified ? "border-[#BFD6F6] bg-[#EEF4FD] text-[#1D4F99]"
                          : skipped ? "border-dashed border-[#9CA3AF] bg-[#F5F6F8] text-[#5D6570]"
                          : m === "review" ? "border-[#F2D9A2] bg-[#FFF8E8] text-[#7A5200]"
                          : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#9CA3AF]",
                        FOCUS_RING,
                      )}>
                      {i + 1}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}

          <div className="mt-4">
            {!sessionReady || data.isPending ? (
              <div aria-hidden className="h-[360px] rounded-xl border border-[#E5E7EB] bg-white p-6">
                <div className="h-5 w-40 rounded bg-[#EEF0F3]" /><div className="mt-5 h-4 w-full rounded bg-[#EEF0F3]" /><div className="mt-2 h-4 w-4/5 rounded bg-[#EEF0F3]" />
              </div>
            ) : err ? (
              <ErrorState message={err} onRetry={() => data.refetch()} />
            ) : finished ? (
              <section aria-labelledby="done-title" className="rounded-xl border border-[#E5E7EB] bg-white p-6 text-center">
                <PartyPopper size={28} aria-hidden className="mx-auto text-[#A92532]" />
                <h2 id="done-title" className="mt-2 font-halenoir text-[20px] font-extrabold">Chapter completed</h2>
                <p className="mt-1 text-[13.5px] text-[#5D6570]">
                  {sessionInfo && sessionInfo.attemptedCount > 0 ? (
                    <>
                      Verified <b className="text-[#0E6B43]">{sessionInfo.correctCount}/{sessionInfo.attemptedCount}</b> correct
                      {sessionCoinsEarned > 0 && <> · <b className="text-[#7A5200]">+{sessionCoinsEarned} coins earned</b></>}.
                    </>
                  ) : (
                    <>
                      You marked <b className="text-[#0E6B43]">{ch.got} got it</b> and <b className="text-[#7A5200]">{ch.review} to review</b> in this chapter.
                    </>
                  )}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => { setFinished(false); go({ page: 0, q: 0 }, true); }} className={BTN_SECONDARY_MD}>
                    <RotateCcw size={14} aria-hidden /> Start again
                  </button>
                  <Link to={back} className={BTN_PRIMARY_MD}>Choose another chapter</Link>
                </div>
              </section>
            ) : !q ? (
              <EmptyState
                icon={<Info size={24} aria-hidden />}
                title={
                  questions.length === 0 && !data.isPlaceholderData
                    ? activeLang === "hi"
                      ? "No Hindi questions in this chapter"
                      : "No questions in this set"
                    : "Loading the next set…"
                }
                body={
                  questions.length === 0 && !data.isPlaceholderData
                    ? activeLang === "hi"
                      ? bookmarkedOnly
                        ? "You have no saved Hindi questions in this chapter. Your language stays Hindi until you switch."
                        : "This chapter (or selected filter) has no Hindi questions yet. Your language stays Hindi until you switch."
                      : "This chapter (or filter) has no matching questions here."
                    : undefined
                }
                action={
                  questions.length === 0 && !data.isPlaceholderData ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      {activeLang === "hi" && (
                        <button type="button" onClick={() => handleSwitchLanguage("en")} className={BTN_PRIMARY_MD}>
                          Switch to English
                        </button>
                      )}
                      <Link to={back} className={activeLang === "hi" ? BTN_SECONDARY_MD : BTN_PRIMARY_MD}>
                        Back to chapters
                      </Link>
                    </div>
                  ) : undefined
                }
              />
            ) : (
              <QuestionCard
                key={q.id}
                q={q}
                index={qi}
                setLen={questions.length}
                uid={uid}
                sessionId={activeSessionId}
                onEnsureSession={ensureServerSession}
                serverNow={data.data?.serverNow ?? sessionInfo?.serverNow ?? null}
                mark={store.marks[q.id]?.m ?? q.mark ?? null}
                outcome={outcomes[q.id] ?? null}
                bookmarked={bookmarkMap[q.id] ?? q.isBookmarked ?? false}
                bookmarkBusy={bookmarkBusyId === q.id}
                onToggleBookmark={() => void handleToggleBookmark(q)}
                onOutcome={handleOutcome}
                onSkip={handleSkip}
                onMark={(m) => {
                  markQuestion(uid, q.id, m, meta);
                  void syncMarkToServer(uid, q.id, m);
                }}
                onClearMark={() => {
                  clearMark(uid, q.id);
                  void syncMarkToServer(uid, q.id, null);
                }}
              />
            )}
          </div>

          {q && !finished && (
            <div className="mt-4 flex items-center justify-between gap-2">
              <button type="button" onClick={prev} disabled={qi === 0 && page === 0} className={cn(BTN_SECONDARY_MD, "h-11 disabled:opacity-40")}>
                <ChevronLeft size={16} aria-hidden /> Previous
              </button>
              <button type="button" onClick={next} className={cn(BTN_PRIMARY_MD, "h-11")}>
                {qi < questions.length - 1 ? "Next" : data.data?.hasMore ? "Next set" : "Finish chapter"} <ChevronRight size={16} aria-hidden />
              </button>
            </div>
          )}
          <button type="button" onClick={() => navigate(back)} className={cn("mt-6 inline-flex h-10 items-center gap-1.5 rounded-lg text-[13px] font-semibold text-[#5D6570] hover:text-[#1B1B1B] lg:hidden", FOCUS_RING)}>
            <ArrowLeft size={14} aria-hidden /> All chapters
          </button>
        </>
      )}
    </StudentLayout>
  );
}

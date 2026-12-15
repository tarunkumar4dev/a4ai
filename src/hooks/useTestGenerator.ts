// src/hooks/useTestGenerator.ts

import { useState, useCallback, useRef } from "react";
import { api, GenerateTestResponse, ApiError } from "@/lib/api";
import type { FormSchema } from "@/lib/schema";
import { FORMAT_MAP } from "@/components/TestRowEditor";
import { validateAssignmentQuestionTypes } from "@/lib/schema";
import { resolveActiveWatermark } from "@/lib/paperBranding";

/** Stable per-attempt idempotency key from teacher_id + minute-bucketed timestamp + serialized config. */
export function buildIdempotencyKey(teacherId: string | undefined, timestampMs: number, configHash: string): string {
  const input = `${teacherId || "anon"}|${Math.floor(timestampMs / 1000)}|${configHash}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `a4ai-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

export interface UseTestGeneratorReturn {
  generate: (formData: FormSchema) => Promise<void>;
  isLoading: boolean;
  result: GenerateTestResponse | null;
  error: string | null;
  reset: () => void;
  progress: string;
}

export function useTestGenerator(): UseTestGeneratorReturn {
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<GenerateTestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState("");

  const reset = useCallback(() => {
    setResult(null);
    setError(null);
    setProgress("");
  }, []);

  // One Idempotency-Key per attempt; the same key is reused when the identical form is resent after a failure
  // that may have reached the server (network error / timeout), so a lost response never costs a second paper.
  const attemptRef = useRef<{ hash: string; key: string } | null>(null);
  const inFlightRef = useRef(false);

  const generate = useCallback(async (formData: FormSchema) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setIsLoading(true);
    setError(null);
    setResult(null);

    try {
      // Step 1: Validate form
      setProgress("Validating form data...");

      const documentType = formData.documentType === "assignment" ? "assignment" : "test";
      const isAssignment = documentType === "assignment";
      const isCbse = !isAssignment && (formData.cbsePattern ?? false);
      const validRows = formData.simpleData.filter((row) => row.topic && row.topic.trim());

      if (validRows.length === 0) {
        throw new Error("Please select at least one chapter.");
      }

      const totalQuestions = isCbse
        ? 38
        : validRows.reduce((sum, row) => sum + (row.quantity || 0), 0);

      if (!isCbse) {
        if (totalQuestions === 0) {
          throw new Error("Add at least one chapter with questions");
        }

        if (totalQuestions > 50) {
          throw new Error(
            `Too many questions (${totalQuestions}). Maximum 50 per ${isAssignment ? "assignment" : "test"} for best quality.`
          );
        }
      }

      if (isAssignment) {
        const typeErr = validateAssignmentQuestionTypes(
          formData.questionTypes,
          formData.questionTypeCounts,
          totalQuestions,
        );
        if (typeErr) {
          throw new Error(typeErr);
        }
      }

      // Step 2: Transform form data → API payload
      setProgress("Preparing request...");

      const watermarkResolved = resolveActiveWatermark({
        watermarkEnabled: formData.enableWatermark,
        watermarkText: formData.watermarkText,
        watermarkLogo: formData.watermarkLogo,
        logoBase64: formData.logoBase64,
        instituteName: formData.instituteName,
      });

      const payload = {
        examTitle: formData.examTitle || (isAssignment ? "Untitled Assignment" : "Untitled Test"),
        board: formData.board || "CBSE",
        classGrade: formData.classGrade || "Class 10",
        subject: formData.subject || "Science",
        documentType,
        document_type: documentType,
        instituteName: formData.instituteName?.trim() || undefined,
        institute_name: formData.instituteName?.trim() || undefined,
        teacherName: formData.teacherName?.trim() || undefined,
        teacher_name: formData.teacherName?.trim() || undefined,
        simpleData: formData.simpleData
          .filter((row) => row.topic)
          .map((row) => {
            const frontendFormat = row.format || "MCQ";
            const backendFormat = FORMAT_MAP[frontendFormat] || frontendFormat.toLowerCase().replace(/[\s-]+/g, "_") || "mcq";

            // Auto-set marks based on format if user left default (1m) — kept internally even for Assignments
            const defaultMarks: Record<string, number> = {
              mcq: 1,
              short_answer: 2,
              long_answer: 5,
              assertion_reason: 1,
              case_based: 4,
              journal_entry: 4,
              ledger: 6,
              trial_balance: 6,
            };

            const marks = row.marks || defaultMarks[backendFormat] || 1;

            return {
              topic: row.topic,
              subtopic: row.subtopic || undefined,
              quantity: row.quantity || 5,
              marks: marks,
              difficulty: row.difficulty || "Medium",
              format: backendFormat,
            };
          }),
        mode: formData.mode || "Simple",
        enableWatermark: formData.enableWatermark ?? false,
        watermarkText: watermarkResolved.watermarkText,
        watermarkLogo: watermarkResolved.watermarkLogo,
        logoBase64: watermarkResolved.logoBase64,
        questionTypes: isAssignment ? (formData.questionTypes || []) : undefined,
        questionTypeCounts: isAssignment ? (formData.questionTypeCounts || undefined) : undefined,
        shuffleQuestions: formData.shuffleQuestions ?? false,
        useNCERT: true,
        ncertChapters: formData.ncertChapters || [],
        userId: formData.userId || undefined,
        cbsePattern: isCbse,
        ...(formData.course ? { course: formData.course } : {}),
        ...(formData.includeFormative ? { includeFormative: true } : {}),
        // Teacher's own advice to the AI (optional free text) — shaped into the generation prompt server-side.
        ...(formData.customInstructions?.trim() ? { customInstructions: formData.customInstructions.trim() } : {}),
      };

      // Step 3: Call backend
      const formatSummary = payload.simpleData
        .map((r) => `${r.quantity}× ${r.format}`)
        .join(", ");

      setProgress(
        payload.cbsePattern
          ? `Generating CBSE Pattern paper (38 questions, 80 marks)... This may take 60-120 seconds.`
          : `Generating ${totalQuestions} questions (${formatSummary}) with NCERT RAG... This may take 30-90 seconds.`
      );

      console.log("[useTestGenerator] Payload formats:", payload.simpleData.map(r => ({
        topic: r.topic,
        format: r.format,
        marks: r.marks,
        quantity: r.quantity,
      })));

      const hash = JSON.stringify({
        examTitle: payload.examTitle,
        classGrade: payload.classGrade,
        subject: payload.subject,
        documentType: payload.documentType,
        simpleData: payload.simpleData,
        questionTypes: payload.questionTypes,
        questionTypeCounts: payload.questionTypeCounts,
        cbsePattern: payload.cbsePattern,
      });
      const attempt = attemptRef.current?.hash === hash
        ? attemptRef.current
        : { hash, key: buildIdempotencyKey(formData.userId, Date.now(), hash) };
      attemptRef.current = attempt;
      const response = await api.generateTest(payload, attempt.key);
      attemptRef.current = null;

      if (!response.ok) {
        throw new Error("Generation failed — please try again");
      }

      setResult(response);
      setProgress(
        `Done! ${response.totalQuestions} questions generated in ${response.generationTime}s`
      );
    } catch (err: any) {
      console.error("Generation error:", err);

      if (err instanceof ApiError) {
        if (err.status === 401) {
          const detail = typeof err.detail === "object" ? err.detail : {};
          setError(
            detail.message ||
              "Please sign in to generate test papers."
          );
        } else if (err.status === 403) {
          // Usage limit reached
          const detail = typeof err.detail === "object" ? err.detail : {};
          setError(
            detail.message ||
              "Monthly limit reached. Upgrade your plan to generate more tests."
          );
        } else if (err.status === 422) {
          setError(`Invalid input: ${typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail)}`);
        } else if (err.status === 409) {
          // already generated under this key: the paper is in History; next click is a fresh attempt
          attemptRef.current = null;
          const detail = (typeof err.detail === "object" ? err.detail : {}) as { message?: string };
          setError(detail.message || "This paper was already generated. Open it from History.");
        } else if (err.status === 429) {
          setError(
            "Rate limit reached. Please wait a minute and try again."
          );
        } else if (err.status === 503) {
          setError(typeof err.detail === "string" ? err.detail : "AI is busy right now. Please try again in a few minutes.");
        } else if (err.status === 500) {
          setError(
            "The generator hit a server error. Your settings are still filled in; try again."
          );
        } else {
          setError(typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail));
        }
      } else {
        setError(err.message || "Unexpected error occurred");
      }

      setProgress("");
    } finally {
      setIsLoading(false);
    }
  }, []);

  return { generate, isLoading, result, error, reset, progress };
}
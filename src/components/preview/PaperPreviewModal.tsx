import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileKey,
  FileText,
  Loader2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { buildExportFilename, normalizeDocumentType } from "@/lib/documentContract";
import {
  PDF_FONT_OPTIONS,
  normalizePdfFont,
  type PdfFontOption,
} from "@/lib/paperBranding";
import {
  buildPreviewClientKey,
  getCachedPreview,
  getOrLoadPreview,
  type CachedPreviewEntry,
  type PreviewPayloadSpec,
} from "@/lib/previewCache";
import MathText from "@/components/MathText";

export interface PaperPreviewPaper {
  id?: string;
  examTitle: string;
  board: string;
  classGrade: string;
  subject: string;
  paperDate?: string;
  documentType: "test" | "assignment";
  template?: string;
  teacherName?: string | null;
  instituteName?: string | null;
  duration?: string | null;
  topic?: string | null;
  logoBase64?: string | null;
  watermarkText?: string | null;
  watermarkLogo?: boolean;
  compactLayout: boolean;
  pdfFont: PdfFontOption;
  questions: any[];
  initialMode?: "paper" | "answer_key";
}

interface PaperPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  paper: PaperPreviewPaper | null;
  loadingQuestions?: boolean;
  questionsError?: string | null;
  onRetryQuestions?: () => void;
  onCompactLayoutChange?: (val: boolean) => void;
  onPdfFontChange?: (font: PdfFontOption) => void;
}

let cachedPdfjsPromise: Promise<any> | null = null;
async function loadPdfjsLib() {
  if (!cachedPdfjsPromise) {
    cachedPdfjsPromise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjs;
    })().catch((err) => {
      cachedPdfjsPromise = null;
      throw err;
    });
  }
  return cachedPdfjsPromise;
}

interface PageSlotProps {
  pdfDoc: any;
  pageNumber: number;
  zoom: number;
  eager: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onBecomeVisible: (pageNumber: number) => void;
  onRendered?: (pageNumber: number) => void;
}

const PdfPageCanvas: React.FC<PageSlotProps> = React.memo(function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom,
  eager,
  containerRef,
  onBecomeVisible,
  onRendered,
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shouldRender, setShouldRender] = useState(eager);
  const [rendering, setRendering] = useState(false);
  const [renderedOnce, setRenderedOnce] = useState(false);

  useEffect(() => {
    if (eager) setShouldRender(true);
  }, [eager]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setShouldRender(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShouldRender(true);
            if (entry.intersectionRatio >= 0.45) {
              onBecomeVisible(pageNumber);
            }
          }
        }
      },
      {
        root: containerRef.current,
        rootMargin: "350px 0px",
        threshold: [0.05, 0.45],
      },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [containerRef, onBecomeVisible, pageNumber]);

  useEffect(() => {
    if (!shouldRender || !pdfDoc) return;
    let cancelled = false;
    let renderTask: any = null;

    (async () => {
      try {
        setRendering(true);
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const baseVp = page.getViewport({ scale: 1 });
        const availWidth = Math.max(280, Math.min(760, (containerRef.current?.clientWidth || 720) - 40));
        const fitScale = availWidth / baseVp.width;
        const displayScale = fitScale * zoom;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const viewport = page.getViewport({ scale: displayScale });
        const renderViewport = page.getViewport({ scale: displayScale * dpr });

        canvas.width = Math.ceil(renderViewport.width);
        canvas.height = Math.ceil(renderViewport.height);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;

        renderTask = page.render({ canvasContext: ctx, viewport: renderViewport });
        await renderTask.promise;
        if (!cancelled) {
          setRenderedOnce(true);
          onRendered?.(pageNumber);
        }
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException") {
          console.warn(`[PaperPreview] page ${pageNumber} render:`, err);
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {}
    };
  }, [shouldRender, pdfDoc, pageNumber, zoom, containerRef, onRendered]);

  return (
    <div
      ref={hostRef}
      data-preview-page={pageNumber}
      className="relative mx-auto flex flex-col items-center bg-white rounded-xl shadow-[0_6px_28px_rgba(15,23,42,0.12)] border border-slate-200/80 overflow-hidden transition-opacity"
      style={{ minHeight: renderedOnce ? undefined : Math.round(520 * zoom), width: "fit-content", maxWidth: "100%" }}
    >
      <canvas ref={canvasRef} className="block max-w-full h-auto" />
      {!renderedOnce && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/95 text-slate-400 gap-2 p-8">
          {rendering ? (
            <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
          ) : (
            <div className="w-48 h-3 rounded bg-slate-100 animate-pulse" />
          )}
          <span className="text-[11px] font-semibold">Page {pageNumber}</span>
        </div>
      )}
    </div>
  );
});

const HtmlPreviewFallback: React.FC<{ paper: PaperPreviewPaper; mode: "paper" | "answer_key" }> = ({
  paper,
  mode,
}) => {
  const isAsg = normalizeDocumentType(paper.documentType) === "assignment";
  return (
    <div className="mx-auto max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-8 space-y-4">
      <div className="text-center border-b border-slate-200 pb-4">
        {paper.instituteName && (
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-700">{paper.instituteName}</p>
        )}
        <h3 className="text-lg font-black text-slate-900 mt-1">
          {paper.examTitle || (isAsg ? "Assignment" : "Question Paper")}
        </h3>
        <p className="text-xs font-semibold text-slate-500 mt-1">
          {paper.board} · {paper.classGrade} · {paper.subject}
          {!isAsg && paper.duration ? ` · ${paper.duration}` : ""}
        </p>
      </div>

      <div className="space-y-3">
        {(paper.questions || []).map((q: any, idx: number) => {
          const text = q?.text || q?.question_text || q?.questionText || "";
          const opts: string[] = Array.isArray(q?.options) ? q.options : [];
          const ans = q?.correct_answer || q?.correctAnswer || "";
          const exp = q?.explanation || q?.solution || "";
          return (
            <div key={q?.id || idx} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-black text-indigo-700">Q{idx + 1}.</span>
                {!isAsg && q?.marks && (
                  <span className="text-[11px] font-bold text-slate-500 shrink-0">[{q.marks}M]</span>
                )}
              </div>
              {mode === "paper" ? (
                <>
                  <div className="text-sm text-slate-800 leading-relaxed">
                    <MathText text={text} />
                  </div>
                  {opts.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-700 pt-1">
                      {opts.map((opt, oi) => (
                        <div key={oi} className="px-2.5 py-1.5 bg-white rounded-lg border border-slate-200">
                          <span className="font-bold mr-1">({String.fromCharCode(97 + oi)})</span>
                          <MathText text={String(opt)} />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1 text-xs text-slate-700">
                  <p className="font-bold text-emerald-700">
                    Answer: <MathText text={String(ans || "See marking scheme")} />
                  </p>
                  {exp && (
                    <p className="text-slate-600">
                      <MathText text={String(exp)} />
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export function PaperPreviewModal({
  isOpen,
  onClose,
  paper,
  loadingQuestions = false,
  questionsError = null,
  onRetryQuestions,
  onCompactLayoutChange,
  onPdfFontChange,
}: PaperPreviewModalProps) {
  const { user } = useAuth();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<"paper" | "answer_key">(paper?.initialMode || "paper");
  const [compactLayout, setCompactLayout] = useState<boolean>(Boolean(paper?.compactLayout));
  const [pdfFont, setPdfFont] = useState<PdfFontOption>(normalizePdfFont(paper?.pdfFont));
  const [zoom, setZoom] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [numPages, setNumPages] = useState<number>(0);

  const [entry, setEntry] = useState<CachedPreviewEntry | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "fallback" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const prevOpenRef = useRef(false);

  // Sync local preview controls whenever modal transitions from closed to open
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;
    if (!isOpen || !paper || wasOpen) return;
    setMode(paper.initialMode || "paper");
    setCompactLayout(Boolean(paper.compactLayout));
    setPdfFont(normalizePdfFont(paper.pdfFont));
    setCurrentPage(1);
    setZoom(1);
  }, [isOpen, paper]);

  // Keep synced when caller changes parent controls while modal is closed
  useEffect(() => {
    if (!paper) return;
    setCompactLayout(Boolean(paper.compactLayout));
    setPdfFont(normalizePdfFont(paper.pdfFont));
  }, [paper?.compactLayout, paper?.pdfFont]);

  // Escape key close & body scroll guard
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const spec: PreviewPayloadSpec | null = useMemo(() => {
    if (!paper) return null;
    const docType = normalizeDocumentType(paper.documentType);
    const tpl = mode === "answer_key"
      ? (paper.template || "teal")
      : (paper.template || "modern");
    return {
      mode,
      examTitle: paper.examTitle || (docType === "assignment" ? "Assignment" : "Test Paper"),
      paperDate: paper.paperDate || new Date().toLocaleDateString("en-GB"),
      board: paper.board || "CBSE",
      classGrade: paper.classGrade?.startsWith("Class")
        ? paper.classGrade
        : `Class ${paper.classGrade || "10"}`,
      subject: paper.subject || "Science",
      questions: paper.questions || [],
      includeAnswers: mode === "answer_key",
      includeExplanations: mode === "answer_key",
      template: tpl,
      documentType: docType,
      compactLayout: mode === "paper" ? compactLayout : false,
      pdfFont,
      teacherName: paper.teacherName || null,
      instituteName: paper.instituteName || null,
      duration: docType === "assignment" ? null : (paper.duration || null),
      topic: paper.topic || null,
      logoBase64: paper.logoBase64 || null,
      watermarkText: paper.watermarkText || null,
      watermarkLogo: Boolean(paper.watermarkLogo && paper.logoBase64),
    };
  }, [paper, mode, compactLayout, pdfFont]);

  const cacheKey = useMemo(() => {
    if (!spec) return "";
    return buildPreviewClientKey(user?.id, spec);
  }, [user?.id, spec]);

  // Fetch / hit cache -> open in pdfjs-dist worker
  useEffect(() => {
    if (!isOpen || !spec || loadingQuestions || questionsError || spec.questions.length === 0) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let activeDoc: any = null;

    const loadPreview = async () => {
      setErrorMsg(null);
      const cached = getCachedPreview(cacheKey);
      if (!cached) {
        setStatus("loading");
      }

      try {
        const loaded = await getOrLoadPreview(cacheKey, async () => {
          let authToken: string | null = null;
          try {
            const { data } = await supabase.auth.getSession();
            authToken = data?.session?.access_token || null;
          } catch {}

          try {
            const res = await api.previewPdf(
              {
                mode: spec.mode,
                examTitle: spec.examTitle,
                paperDate: spec.paperDate,
                board: spec.board,
                classGrade: spec.classGrade,
                subject: spec.subject,
                questions: spec.questions,
                includeAnswers: spec.includeAnswers,
                includeExplanations: spec.includeExplanations,
                template: spec.template,
                documentType: spec.documentType,
                document_type: spec.documentType,
                compactLayout: spec.compactLayout,
                compact_layout: spec.compactLayout,
                pdfFont: spec.pdfFont,
                pdf_font: spec.pdfFont,
                teacher_name: spec.teacherName || undefined,
                institute_name: spec.instituteName || undefined,
                duration: spec.duration || undefined,
                topic: spec.topic || undefined,
                logoBase64: spec.logoBase64 || undefined,
                watermarkText: spec.watermarkText || undefined,
                watermarkLogo: spec.watermarkLogo,
              },
              { signal: controller.signal, authToken },
            );
            return {
              bytes: res.bytes,
              blob: res.blob,
              source: "server" as const,
              cacheStatus: res.cacheStatus,
              durationMs: res.durationMs,
            };
          } catch (err: any) {
            if (err?.name === "AbortError") throw err;
            // For busy/503/429 errors, surface retry; for network outage try offline jsPDF generator
            if (err instanceof ApiError && (err.status === 429 || err.status === 503 || err.status < 500)) {
              throw err;
            }
            const exporter = await import("@/utils/testPdfExporter");
            const meta = {
              id: paper?.id || "preview",
              exam_title: spec.examTitle,
              board: spec.board,
              class_grade: spec.classGrade,
              subject: spec.subject,
              document_type: spec.documentType,
              teacher_name: spec.teacherName || undefined,
              institute_name: spec.instituteName || undefined,
              duration: spec.duration || undefined,
              topic: spec.topic || undefined,
              logoBase64: spec.logoBase64,
              watermarkText: spec.watermarkText,
              watermarkLogo: spec.watermarkLogo,
              compactLayout: spec.compactLayout,
              pdfFont: spec.pdfFont,
            };
            const fallbackBlob = spec.mode === "answer_key"
              ? ((await exporter.generateAnswerKeyPdf(meta, spec.questions, false)) as Blob)
              : ((await exporter.generateTestPaperPdf(meta, spec.questions, false)) as Blob);
            const buf = await fallbackBlob.arrayBuffer();
            return {
              bytes: new Uint8Array(buf),
              blob: fallbackBlob,
              source: "fallback" as const,
              cacheStatus: "OFFLINE",
            };
          }
        });

        if (cancelled) return;
        setEntry(loaded);

        try {
          const pdfjs = await loadPdfjsLib();
          if (cancelled) return;
          // Clone buffer so pdf.js worker transfer never detaches cached entry.bytes
          const bytesCopy = new Uint8Array(loaded.bytes);
          const loadingTask = pdfjs.getDocument({ data: bytesCopy });
          activeDoc = await loadingTask.promise;
          if (cancelled) {
            try {
              activeDoc.destroy();
            } catch {}
            return;
          }
          setPdfDoc((prev: any) => {
            if (prev && prev !== activeDoc) {
              try {
                prev.destroy();
              } catch {}
            }
            return activeDoc;
          });
          setNumPages(activeDoc.numPages || 1);
          setCurrentPage(1);
          setStatus("ready");
        } catch (pdfErr) {
          console.warn("[PaperPreview] pdfjs fallback to HTML view:", pdfErr);
          if (!cancelled) {
            setPdfDoc(null);
            setStatus("fallback");
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError" || cancelled) return;
        setErrorMsg(err?.detail || err?.message || "Failed to load preview.");
        setStatus("error");
      }
    };

    const timer = cachedPdfjsPromise ? 0 : 0;
    const handle = window.setTimeout(loadPreview, timer);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
      controller.abort();
      if (activeDoc) {
        try {
          activeDoc.destroy();
        } catch {}
      }
    };
  }, [isOpen, cacheKey, loadingQuestions, questionsError, retryTick]);

  // Cleanup doc when modal closes
  useEffect(() => {
    if (!isOpen && pdfDoc) {
      try {
        pdfDoc.destroy();
      } catch {}
      setPdfDoc(null);
    }
  }, [isOpen, pdfDoc]);

  const jumpToPage = useCallback((pageNum: number) => {
    const clamped = Math.max(1, Math.min(numPages || 1, pageNum));
    setCurrentPage(clamped);
    const el = scrollContainerRef.current?.querySelector(`[data-preview-page="${clamped}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [numPages]);

  const handleVisiblePage = useCallback((pageNum: number) => {
    setCurrentPage(pageNum);
  }, []);

  const handleDownloadCached = useCallback(() => {
    if (!entry || !spec) return;
    const url = URL.createObjectURL(entry.blob);
    const a = document.createElement("a");
    a.href = url;
    const baseName = buildExportFilename({
      documentType: spec.documentType,
      subject: spec.subject,
      title: spec.examTitle,
      suffix: mode === "answer_key" ? "AnswerKey" : undefined,
    });
    a.download = `${baseName}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [entry, spec, mode]);

  if (!isOpen || !paper) return null;

  const isAsg = normalizeDocumentType(paper.documentType) === "assignment";

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Paper Preview"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl w-full max-w-5xl h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Eye className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate max-w-[260px] sm:max-w-[380px]">
                  {paper.examTitle || (isAsg ? "Assignment Preview" : "Paper Preview")}
                </h3>
                {isAsg && (
                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 border border-teal-300">
                    Assignment
                  </span>
                )}
                {entry?.cacheStatus && status === "ready" && (
                  <span className="hidden md:inline-flex text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {entry.source === "fallback" ? "Offline Draft" : entry.cacheStatus === "HIT" ? "Cached" : "PDF Live"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {paper.board || "CBSE"} · {paper.classGrade} · {paper.subject}
                {numPages > 0 ? ` · ${numPages} page${numPages > 1 ? "s" : ""}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {entry && (
              <button
                type="button"
                onClick={handleDownloadCached}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-Toolbar: Mode tabs + Quick Layout / Font + Zoom & Page Nav */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          {/* Paper vs Answer Key tabs */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMode("paper")}
              className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                mode === "paper"
                  ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Question Paper</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("answer_key")}
              className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                mode === "answer_key"
                  ? "bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <FileKey className="w-3.5 h-3.5" />
              <span>Answer Key</span>
            </button>
          </div>

          {/* Inline PDF Controls: Compact toggle + Font select */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {mode === "paper" && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer select-none font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={compactLayout}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setCompactLayout(next);
                    onCompactLayoutChange?.(next);
                  }}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Compact Layout</span>
              </label>
            )}

            <select
              aria-label="Preview font"
              value={pdfFont}
              onChange={(e) => {
                const next = normalizePdfFont(e.target.value);
                setPdfFont(next);
                onPdfFontChange?.(next);
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            >
              {PDF_FONT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            {numPages > 0 && status === "ready" && (
              <div className="flex items-center gap-1 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={currentPage <= 1}
                  onClick={() => jumpToPage(currentPage - 1)}
                  className="p-1 rounded hover:bg-slate-200/70 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-bold tabular-nums px-1 text-slate-700 dark:text-slate-200">
                  {currentPage}/{numPages}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={currentPage >= numPages}
                  onClick={() => jumpToPage(currentPage + 1)}
                  className="p-1 rounded hover:bg-slate-200/70 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {status === "ready" && (
              <div className="hidden sm:flex items-center gap-1 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                  className="p-1 rounded hover:bg-slate-200/70"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="font-bold tabular-nums w-10 text-center text-slate-700 dark:text-slate-200">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(1.75, Number((z + 0.15).toFixed(2))))}
                  className="p-1 rounded hover:bg-slate-200/70"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Viewport Body */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto bg-slate-100/90 dark:bg-slate-950 p-3 sm:p-6 space-y-5"
        >
          {loadingQuestions ? (
            <div className="mx-auto max-w-2xl bg-white rounded-2xl p-6 sm:p-10 shadow-sm space-y-4">
              <div className="h-6 w-1/2 mx-auto rounded bg-slate-200 animate-pulse" />
              <div className="h-4 w-1/3 mx-auto rounded bg-slate-100 animate-pulse" />
              <div className="pt-4 space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            </div>
          ) : questionsError ? (
            <div className="mx-auto max-w-md bg-white rounded-2xl p-8 text-center shadow-sm border border-red-100">
              <p className="text-sm font-bold text-slate-800">Couldn&apos;t load paper questions</p>
              <p className="text-xs text-slate-500 mt-1">{questionsError}</p>
              {onRetryQuestions && (
                <button
                  type="button"
                  onClick={onRetryQuestions}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry
                </button>
              )}
            </div>
          ) : (paper.questions || []).length === 0 ? (
            <div className="mx-auto max-w-md bg-white rounded-2xl p-8 text-center shadow-sm">
              <p className="text-sm font-bold text-slate-700">No questions found for preview.</p>
            </div>
          ) : status === "error" ? (
            <div className="space-y-4">
              <div className="mx-auto max-w-2xl bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-900">
                  {errorMsg || "Live PDF preview temporarily unavailable."}
                </span>
                <button
                  type="button"
                  onClick={() => setRetryTick((t) => t + 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold bg-amber-600 text-white hover:bg-amber-700"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry PDF
                </button>
              </div>
              <HtmlPreviewFallback paper={paper} mode={mode} />
            </div>
          ) : status === "loading" && !pdfDoc ? (
            <div className="mx-auto max-w-2xl bg-white rounded-2xl p-6 sm:p-10 shadow-sm space-y-4">
              <div className="flex items-center justify-center gap-2 text-xs font-bold text-indigo-600">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Preparing page 1 preview...</span>
              </div>
              <div className="h-7 w-2/3 mx-auto rounded bg-slate-100 animate-pulse" />
              <div className="h-4 w-1/2 mx-auto rounded bg-slate-100 animate-pulse" />
              <div className="space-y-3 pt-4">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            </div>
          ) : status === "fallback" ? (
            <HtmlPreviewFallback paper={paper} mode={mode} />
          ) : pdfDoc && numPages > 0 ? (
            <div className="space-y-5">
              {entry?.source === "fallback" && (
                <div className="mx-auto max-w-2xl bg-amber-50 border border-amber-200 rounded-xl px-4 py-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-amber-800">
                    Showing fast offline preview — server layout may differ slightly for complex equations/Hindi.
                  </span>
                  <button
                    type="button"
                    onClick={() => setRetryTick((t) => t + 1)}
                    className="font-bold text-amber-900 underline ml-2 shrink-0"
                  >
                    Retry server
                  </button>
                </div>
              )}
              {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNumber) => (
                <PdfPageCanvas
                  key={`${cacheKey}-p${pageNumber}`}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNumber}
                  zoom={zoom}
                  eager={pageNumber <= 2}
                  containerRef={scrollContainerRef}
                  onBecomeVisible={handleVisiblePage}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default PaperPreviewModal;

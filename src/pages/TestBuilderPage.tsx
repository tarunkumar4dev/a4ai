/**
 * TestBuilderPage.tsx — Modernized a4ai NCERT Test Builder
 * 
 * Performance & Design Upgrades:
 *   - Fast load: Zero CSS keyframe animations, in-memory stats cache, instant rendering
 *   - Modern a4ai native design: Clean surfaces, crisp typography, Lucide icons, dark CTAs
 *   - Desktop 2-panel live workspace + Mobile responsive bottom sheet & drawer
 *   - Drag & drop reordering with quick-nudge up/down arrows
 *   - PDF & DOCX export with browser-side fallback + auto-save to history
 *   - KaTeX math, tables, diagrams, and responsive options
 */

import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from "react";
import {
  DndContext,
  closestCenter,
  DragOverlay,
  useSensor,
  useSensors,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useDroppable,
  defaultDropAnimation,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import MathText from "@/components/MathText";
import { supabase } from "@/lib/supabaseClient";
import { isoDate } from "@/lib/localDate";
import { generateTestPaperPdf, generateAnswerKeyPdf } from "@/utils/testPdfExporter";
import { getQuestionSegments, hasTable, type AccSegment } from "@/utils/accountancyTables";
import { AccountancySegments } from "@/components/AccountancyTableView";
import { toast } from "sonner";
import {
  BookOpen,
  FileText,
  Search,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Check,
  CheckCircle2,
  SlidersHorizontal,
  Download,
  Image as ImageIcon,
  Sparkles,
  Clock,
  Layers,
  ChevronRight,
  RotateCcw,
  X,
  FileKey,
  Shield,
  Loader2,
  ArrowUpDown,
  Eye,
} from "lucide-react";

const LazyPaperPreviewModal = lazy(() => import("@/components/preview/PaperPreviewModal"));
import { getBackendApiBase } from "@/lib/apiBase";
import { bankLinkField, insertWithBankLink } from "@/lib/ncert/bankLink";
import { contentHash } from "@/lib/ncert/contentHash";
import { parseOptions } from "@/lib/ncert/optionLabel";
import {
  DEFAULT_LANGUAGE,
  DEFAULT_SORT,
  DEFAULT_SOURCE,
  DIFFICULTY_OPTIONS,
  facetCount,
  groupByChapter,
  isPyq,
  listHasMore,
  loadLanguagePref,
  marksLabel,
  paperMixesLanguages,
  parseFacets,
  pyqBadgeText,
  pyqNumberLabel,
  pyqPapersTitle,
  questionQueryString,
  rowLanguage,
  saveLanguagePref,
  sortOptions,
  statsQueryString,
  typeLabel,
  typeOptions,
  type DifficultyFilter,
  type FigureFilter,
  type LanguageFilter,
  type PyqRowFields,
  type QuestionListResponse,
  type QuestionQuery,
  type SortKey,
  type SourceFilter,
  type StatsFacets,
} from "@/lib/ncert/builderQuery";
import { CheckingLinkButton } from "@/components/teacher/copySubmissions/CheckingLink";
import PaperBrandingControls from "@/components/PaperBrandingControls";
import PdfCustomisationControls from "@/components/PdfCustomisationControls";
import {
  fetchTeacherBrandingProfile,
  loadBrandingPrefs,
  resolveActiveWatermark,
  saveBrandingPrefs,
  type PdfFontOption,
} from "@/lib/paperBranding";
import { buildExportFilename, type DocumentType } from "@/lib/documentContract";
import {
  bilingualHistoryFields,
  blockAsRow,
  isBilingualItem,
  isSamePaperQuestion,
  itemRowIds,
  paperQuestionPayload,
  regroupSavedRows,
  sanitizeSavedSelection,
  savedSelectionIds,
  savedSelectionItem,
  type SavedSelectionItem,
} from "@/lib/ncert/bilingualPaper";

// ── Config ──────────────────────────────────────────────────────
const API_BASE = `${getBackendApiBase()}/v1`;

const PAGE_SIZE = 30;
const MOBILE_BREAKPOINT = 1024;
// The paper on this device: [{id, content_hash, marks}] only — the questions are fetched again on load.
const SELECTION_STORAGE_KEY = "ncert_builder_selection_v2";
const MAX_PAPER_QUESTIONS = 200;

// ── Types ───────────────────────────────────────────────────────
/** PYQ rows live in the same table: source / language / pyq_* come from PyqRowFields (absent on an older backend). */
interface NCERTQuestion extends PyqRowFields {
  id: number;
  class_grade: string;
  subject: string;
  chapter: string;
  section: string | null;
  question_number: string | null;
  question_text: string;
  question_type: string;
  answer: string | null;
  options: string[] | string;
  marks: number;
  difficulty: string;
  figure_ref?: string | null;
  question_table?: QuestionTable | null;
  image_url?: string | null;
  /** Accountancy only: text/table segments rebuilt by the backend (same as the exported PDF). */
  structured_segments?: AccSegment[] | null;
  /** Diagram question / names a figure, but there is no image (backend; computed here for older responses). */
  figure_missing?: boolean;
  /** SHA-256 of the normalized text (backend, audited rows only) — same as @/lib/ncert/contentHash. */
  content_hash?: string | null;
}

interface QuestionTable {
  headers: string[];
  rows: string[][];
}

interface TestQuestion extends NCERTQuestion {
  paperId: string;
  options: string[];
  content_hash?: string;
}

interface ChapterStat {
  chapter: string;
  total: number;
  /** From the chapter's numbered sections ("EXERCISE 5.2" → 5); null when the book has none. */
  chapter_no?: number | null;
  sections: { name: string; count: number }[];
  types: { name: string; count: number }[];
  /** PYQ rows in this chapter, chosen language (newer backend only). */
  pyq?: number;
}

interface StatsResponse {
  ok?: boolean;
  chapters?: ChapterStat[];
  facets?: unknown;
}

interface StatsResult {
  chapters: ChapterStat[];
  /** null = the backend sent no facets (older backend): every PYQ / language / difficulty / marks / sort control stays hidden */
  facets: StatsFacets | null;
}

/** What the backend has for a class + subject (whole subject, any slice). Only grows, so the controls never flicker. */
interface SubjectAvailability {
  pyq: number;
  hi: number;
}

/** "All chapters" in the chapter list: the request goes without a chapter param. */
const ALL_CHAPTERS = "\u0000all-chapters";

// ── Constants ───────────────────────────────────────────────────
const CLASS_OPTIONS = ["6", "7", "8", "9", "10", "11", "12"];

const SUBJECTS_BY_CLASS: Record<string, string[]> = {
  "6":  ["Science", "Mathematics"],
  "7":  ["Mathematics"],
  "8":  ["Science", "Mathematics"],
  "9":  ["Science", "Mathematics", "English", "Economics", "Geography", "History", "Political Science"],
  "10": ["Science", "Mathematics", "English", "Economics", "Geography", "History", "Political Science"],
  "11": ["Accountancy", "Physics", "Chemistry", "Biology", "Mathematics", "Economics", "History", "Political Science"],
  "12": ["Accountancy", "Physics", "Chemistry", "Biology", "Mathematics", "Economics", "English", "History", "Political Science"],
};

// ── In-Memory Cache for Instant Loads ────────────────────────────
/** By class + subject + source + language. */
const statsCache: Record<string, StatsResult> = {};
/** By class + subject; kept for the session so a revisit shows the new controls at once. */
const subjectAvailabilityCache: Record<string, SubjectAvailability> = {};

interface QuestionPage {
  questions: NCERTQuestion[];
  hasMore: boolean;
}
/** Question pages by request URL; in-flight requests are shared so prefetch + click never double-fetch. */
const questionPageCache = new Map<string, QuestionPage>();
const questionPageInflight = new Map<string, Promise<QuestionPage>>();

/** New params only when they differ from the backend default (see @/lib/ncert/builderQuery). */
function questionsUrl(query: QuestionQuery, offset: number): string {
  return `${API_BASE}/test-generator/ncert-questions?${questionQueryString(query, offset, PAGE_SIZE)}`;
}

function loadQuestionPage(url: string): Promise<QuestionPage> {
  const cached = questionPageCache.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = questionPageInflight.get(url);
  if (pending) return pending;
  const req = fetch(url, { headers: getAuthHeaders() })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: QuestionListResponse<NCERTQuestion> = await res.json();
      if (!data.ok) throw new Error("NCERT fetch failed");
      const page: QuestionPage = {
        questions: (data.questions || []).map((q: NCERTQuestion) => ({ ...q, options: parseOptions(q.options) })),
        // "Both": a page counts questions (pairs) and `total` is pairs (the next offset = + this page's length)
        hasMore: listHasMore(data, Number(data.offset) || 0),
      };
      if (questionPageCache.size > 300) questionPageCache.clear();
      questionPageCache.set(url, page);
      return page;
    })
    .finally(() => questionPageInflight.delete(url));
  questionPageInflight.set(url, req);
  return req;
}

// ── Helpers ─────────────────────────────────────────────────────
function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  try {
    const raw = localStorage.getItem("sb-dcmnzvjftmdbywrjkust-auth-token");
    if (raw) {
      const parsed = JSON.parse(raw);
      const token = parsed?.access_token;
      if (token) headers["Authorization"] = `Bearer ${token}`;
    }
  } catch {
    /* no auth token */
  }
  return headers;
}

function isFigureMissing(q: NCERTQuestion): boolean {
  if (typeof q.figure_missing === "boolean") return q.figure_missing;
  return !q.image_url && (q.question_type === "diagram" || !!q.figure_ref);
}

function questionWhat(q: NCERTQuestion): string {
  // PYQs keep the paper's own numbering: "Q7(a)"
  if (isPyq(q)) return pyqNumberLabel(q.question_number) || typeLabel(q.question_type);
  return q.question_number || typeLabel(q.question_type);
}

/** "PYQ · CBSE 2026"; the Q.P. codes it appeared in are the tooltip. */
function PyqBadge({ q }: { q: NCERTQuestion }) {
  if (!isPyq(q)) return null;
  const papers = pyqPapersTitle(q);
  const text = pyqBadgeText(q);
  return (
    <span
      title={papers}
      aria-label={papers ? `${text}, ${papers}` : text}
      className="inline-flex items-center whitespace-nowrap text-[10px] font-bold text-violet-700 bg-violet-50 border border-violet-200/80 px-2 py-0.5 rounded-md"
    >
      {text}
    </span>
  );
}

/** Two or three options as one pill row (class chips style). */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: React.ReactNode; lang?: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200/70">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          lang={o.lang}
          className={`text-xs font-semibold px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${
            o.lang === "hi" ? "a4-deva " : ""
          }${value === o.value ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "Circles · Example 1" — a bare "Example 1" repeats in every chapter. A long chapter name ends in "…" (CSS). */
function QuestionLabel({ q }: { q: NCERTQuestion }) {
  const what = questionWhat(q);
  if (!q.chapter) return <>{what}</>;
  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline gap-1">
      <span className="truncate max-w-[11rem] sm:max-w-[16rem]" title={q.chapter}>
        {q.chapter}
      </span>
      <span className="flex-shrink-0">· {what}</span>
    </span>
  );
}

function loadSavedSelection(): SavedSelectionItem[] {
  try {
    // older saves (one id per question) load as before; a bilingual item also has ids [en, hi] + pair_key
    return sanitizeSavedSelection(JSON.parse(localStorage.getItem(SELECTION_STORAGE_KEY) || "[]"), MAX_PAPER_QUESTIONS);
  } catch {
    return [];
  }
}

function useDebounce<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function useIsMobile(breakpoint = MOBILE_BREAKPOINT): boolean {
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth < breakpoint : false
  );
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < breakpoint);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [breakpoint]);
  return isMobile;
}

// ── Safe LaTeX Math Renderer ────────────────────────────────────
function renderMathText(text: string): React.ReactNode {
  return <MathText text={text} />;
}

// ── Question Table View ─────────────────────────────────────────
function QuestionTableView({ table }: { table: QuestionTable }) {
  if (!table?.headers?.length) return null;
  return (
    <div className="overflow-x-auto my-2.5 rounded-lg border border-gray-200">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="bg-gray-50 border-b border-gray-200 text-gray-700 font-semibold">
            {table.headers.map((h, i) => (
              <th key={i} className="px-3 py-2 text-center border-r border-gray-200 last:border-r-0">
                {renderMathText(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 bg-white">
          {table.rows.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 0 ? "bg-white" : "bg-gray-50/50"}>
              {row.map((cell, ci) => (
                <td key={ci} className="px-3 py-1.5 text-center text-gray-600 border-r border-gray-100 last:border-r-0">
                  {renderMathText(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Diagram Badge ───────────────────────────────────────────────
function DiagramBadge({ figRef, hasImage }: { figRef?: string | null; hasImage?: boolean }) {
  if (hasImage) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-md">
        <ImageIcon className="w-3 h-3 text-emerald-600" />
        {figRef ? `${figRef}` : "Diagram Included"}
      </span>
    );
  }
  // The question needs a figure we don't have — the teacher has to add it to the paper themselves.
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-md"
      title={figRef ? `${figRef} is not available — add it to the paper yourself` : "The figure is not available"}
    >
      <Sparkles className="w-3 h-3 text-amber-600" />
      {figRef ? `${figRef} missing` : "Figure missing"}
    </span>
  );
}

// ── Difficulty Badge ────────────────────────────────────────────
function DifficultyBadge({ difficulty }: { difficulty: string }) {
  const d = (difficulty || "medium").toLowerCase();
  if (d === "easy") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
        Easy
      </span>
    );
  }
  if (d === "hard") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
        Hard
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-100">
      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
      Medium
    </span>
  );
}

// ── Question Content Component ──────────────────────────────────
function QuestionContent({ question, truncateAt }: { question: NCERTQuestion; truncateAt?: number }) {
  const text = question.question_text || "";
  const displayText = truncateAt && text.length > truncateAt ? text.slice(0, truncateAt) + "…" : text;

  const table = question.question_table;
  const parsedTable = useMemo(() => {
    if (!table) return null;
    if (typeof table === "string") {
      try {
        return JSON.parse(table);
      } catch {
        return null;
      }
    }
    return table;
  }, [table]);

  const opts = parseOptions(question.options);

  // Accountancy: ledgers, balance sheets, cash books and trial balances as real tables.
  const isAccountancy = /account/i.test(question.subject || "");
  const accSegments = useMemo(
    () => (isAccountancy ? getQuestionSegments(question) : null),
    [isAccountancy, question.question_text, question.question_table, question.structured_segments]
  );
  const showAccTables = !!accSegments && hasTable(accSegments);
  // Hindi rows: lang="hi" (screen readers, hyphenation) + the self-hosted Devanagari face (.a4-deva, index.css)
  const isHindi = rowLanguage(question) === "hi";

  return (
    <div className={isHindi ? "space-y-2 a4-deva" : "space-y-2"} lang={isHindi ? "hi" : undefined}>
      {showAccTables ? (
        <AccountancySegments
          segments={accSegments!}
          renderText={renderMathText}
          truncateAt={truncateAt}
          maxRows={truncateAt ? 6 : undefined}
        />
      ) : (
        <div className="text-gray-900 text-sm leading-relaxed font-normal">
          {renderMathText(isAccountancy ? displayText.replace(/`/g, "₹") : displayText)}
        </div>
      )}

      {!showAccTables && parsedTable?.headers && <QuestionTableView table={parsedTable} />}

      {question.image_url && (
        <div className="mt-2 rounded-lg overflow-hidden border border-gray-200 inline-block bg-white p-1">
          <img
            src={question.image_url}
            alt="Question diagram"
            className="max-h-48 max-w-full object-contain"
            loading="lazy"
          />
        </div>
      )}

      {opts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-2 pt-1">
          {opts.map((opt, idx) => {
            const letter = String.fromCharCode(65 + idx);
            return (
              <div
                key={idx}
                className="flex items-start gap-2 p-2 rounded-lg bg-gray-50 border border-gray-200/60 text-xs text-gray-700 font-medium"
              >
                <span className="w-5 h-5 flex-shrink-0 rounded bg-white border border-gray-200 text-gray-700 font-bold flex items-center justify-center text-[10px]">
                  {letter}
                </span>
                <span className="leading-snug">{renderMathText(opt)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Memoised: KaTeX + table rendering is the expensive part of the library list.
const MemoQuestionContent = React.memo(QuestionContent);

/**
 * A question in any mode. "Both" pair (en + hi blocks): English, then Hindi below it (lang="hi" + .a4-deva come
 * from QuestionContent for the Hindi block), each with its own options. A PYQ with one version: a small note.
 * Everything else: exactly the QuestionContent it always was.
 */
function QuestionBody({ question, truncateAt }: { question: NCERTQuestion; truncateAt?: number }) {
  const enRow = useMemo(() => (isBilingualItem(question) ? blockAsRow(question, "en") : null), [question]);
  const hiRow = useMemo(() => (isBilingualItem(question) ? blockAsRow(question, "hi") : null), [question]);
  if (enRow && hiRow) {
    return (
      <div className="space-y-2.5">
        <MemoQuestionContent question={enRow} truncateAt={truncateAt} />
        <div className="border-t border-dashed border-gray-200 pt-2.5">
          <MemoQuestionContent question={hiRow} truncateAt={truncateAt} />
        </div>
      </div>
    );
  }
  const missing =
    question.single_language && isPyq(question)
      ? question.single_language === "en"
        ? "Hindi version not available"
        : "English version not available"
      : null;
  return (
    <>
      <MemoQuestionContent question={question} truncateAt={truncateAt} />
      {missing && <p className="mt-2 text-[11px] font-medium text-gray-500">{missing}</p>}
    </>
  );
}
const MemoQuestionBody = React.memo(QuestionBody);

// ── Draggable Question Card (Library Stream) ────────────────────
function DraggableQuestion({
  question,
  onAdd,
  isAdded,
  isMobile,
  isAssignment = false,
}: {
  question: NCERTQuestion;
  onAdd: (q: NCERTQuestion) => void;
  isAdded: boolean;
  isMobile: boolean;
  isAssignment?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useSortable({ id: `lib-${question.id}` });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className={`relative p-4 rounded-xl border transition-colors bg-white mb-2.5 ${
        isDragging
          ? "opacity-30 border-blue-500 shadow-md ring-2 ring-blue-500/20"
          : isAdded
          ? "bg-gray-50/60 border-gray-200/80"
          : "border-gray-200/80 hover:border-gray-300 shadow-[0_2px_8px_rgba(0,0,0,0.02)]"
      }`}
    >
      <div className="flex items-start gap-3 justify-between">
        {!isAdded && !isMobile && (
          <div
            {...listeners}
            className="cursor-grab active:cursor-grabbing p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 flex-shrink-0 mt-0.5"
            title="Drag to test paper"
          >
            <GripVertical className="w-4 h-4" />
          </div>
        )}

        <div className="flex-1 min-w-0">
          {/* Header Badges */}
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <span className="max-w-full min-w-0 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-md">
              <QuestionLabel q={question} />
            </span>

            <PyqBadge q={question} />

            {question.section && (
              <span className="text-[10px] font-medium text-gray-600 bg-gray-100 px-2 py-0.5 rounded-md">
                {question.section}
              </span>
            )}

            {(!!question.image_url || isFigureMissing(question)) && (
              <DiagramBadge figRef={question.figure_ref} hasImage={!!question.image_url} />
            )}

            <DifficultyBadge difficulty={question.difficulty} />

            {!isAssignment && (
              <span className="text-[10px] font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md ml-auto">
                {question.marks}m
              </span>
            )}
          </div>

          <MemoQuestionBody question={question} truncateAt={isMobile ? 180 : 300} />
        </div>

        {/* Action Button */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (!isAdded) onAdd(question);
          }}
          disabled={isAdded}
          className={`flex-shrink-0 ml-2 rounded-xl text-xs font-semibold px-3 py-1.5 flex items-center gap-1 transition-all ${
            isAdded
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default"
              : "bg-gray-900 hover:bg-black text-white shadow-sm active:scale-95 cursor-pointer"
          }`}
        >
          {isAdded ? (
            <>
              <Check className="w-3.5 h-3.5" /> Added
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" /> Add
            </>
          )}
        </button>
      </div>
    </div>
  );
}

// ── Sortable Question (Test Paper Panel) ────────────────────────
const MemoDraggableQuestion = React.memo(DraggableQuestion);

function SortableTestQuestion({
  question,
  index,
  totalCount,
  onRemove,
  onEditMarks,
  onMoveUp,
  onMoveDown,
  isMobile,
  isAssignment = false,
}: {
  question: TestQuestion;
  index: number;
  totalCount: number;
  onRemove: (paperId: string) => void;
  onEditMarks: (paperId: string, marks: number) => void;
  onMoveUp: (paperId: string) => void;
  onMoveDown: (paperId: string) => void;
  isMobile: boolean;
  isAssignment?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useSortable({ id: question.paperId });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className={`p-3.5 mb-2.5 rounded-xl border bg-white transition-colors ${
        isDragging
          ? "opacity-40 border-blue-500 shadow-lg ring-2 ring-blue-500/20"
          : "border-gray-200/80 hover:border-gray-300 shadow-sm"
      }`}
    >
      {/* Phone: tools go under the question so the question (and its tables) gets the full card width. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-2.5 sm:justify-between">
        <div className="flex items-start gap-2 flex-1 min-w-0">
          {/* Touch/Mouse Drag handle */}
          <div
            {...listeners}
            className="cursor-grab active:cursor-grabbing p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 flex-shrink-0 mt-0.5"
            title="Drag to reorder"
          >
            <GripVertical className="w-4 h-4" />
          </div>

          <div className="w-6 h-6 rounded-lg bg-gray-900 text-white font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5">
            {index + 1}
          </div>

          <div className="flex-1 min-w-0">
            <MemoQuestionBody question={question} truncateAt={isMobile ? 160 : 250} />

            <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-gray-400">
              <span className="min-w-0 max-w-full font-medium text-gray-600">
                <QuestionLabel q={question} />
              </span>
              <span>•</span>
              <PyqBadge q={question} />
              <DifficultyBadge difficulty={question.difficulty} />
              {!question.image_url && isFigureMissing(question) && (
                <DiagramBadge figRef={question.figure_ref} hasImage={false} />
              )}
            </div>
          </div>
        </div>

        {/* Right Action Tools */}
        <div className="flex items-center justify-end gap-1.5 flex-shrink-0 border-t border-gray-100 pt-2 sm:ml-2 sm:border-0 sm:pt-0">
          {/* Quick Nudge Buttons */}
          <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg p-0.5">
            <button
              onClick={() => onMoveUp(question.paperId)}
              disabled={index === 0}
              className="p-1 rounded text-gray-500 hover:text-gray-900 hover:bg-white disabled:opacity-30 disabled:pointer-events-none"
              title="Move Up"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onMoveDown(question.paperId)}
              disabled={index === totalCount - 1}
              className="p-1 rounded text-gray-500 hover:text-gray-900 hover:bg-white disabled:opacity-30 disabled:pointer-events-none"
              title="Move Down"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Marks Picker (hidden in Assignment mode; state preserved) */}
          {!isAssignment && (
            <select
              value={question.marks}
              onChange={(e) => onEditMarks(question.paperId, Number(e.target.value))}
              className="bg-white border border-gray-200 text-gray-700 text-xs font-bold rounded-lg px-2 py-1 focus:ring-1 focus:ring-gray-900 outline-none cursor-pointer"
            >
              {[1, 2, 3, 4, 5, 6].map((m) => (
                <option key={m} value={m}>
                  {m}m
                </option>
              ))}
            </select>
          )}

          {/* Delete Button */}
          <button
            onClick={() => onRemove(question.paperId)}
            className="p-1.5 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
            title="Remove Question"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Droppable Paper Dropzone ────────────────────────────────────
function PaperDropZone({
  children,
  isDragging,
  isMobile,
}: {
  children: React.ReactNode;
  isDragging: boolean;
  isMobile: boolean;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: "paper-dropzone" });

  return (
    <div
      ref={setNodeRef}
      className={`p-3 rounded-xl transition-colors ${
        isOver
          ? "bg-blue-50/70 border-2 border-dashed border-blue-500"
          : isDragging
          ? "bg-gray-50 border-2 border-dashed border-gray-300"
          : "border-2 border-dashed border-transparent"
      } ${isMobile ? "min-h-[200px]" : "min-h-[500px]"}`}
    >
      {children}
    </div>
  );
}

// ── Chapter Bottom Sheet (Mobile) ───────────────────────────────
function ChapterBottomSheet({
  open,
  onClose,
  chapterStats,
  selectedChapter,
  onSelect,
  statsLoading,
  subject,
  classGrade,
  showAllChapters,
  showPyqChips,
}: {
  open: boolean;
  onClose: () => void;
  chapterStats: ChapterStat[];
  selectedChapter: string | null;
  /** a chapter name, or ALL_CHAPTERS */
  onSelect: (chapter: string) => void;
  statsLoading: boolean;
  subject: string;
  classGrade: string;
  /** the "All chapters" row (newer backend only) */
  showAllChapters: boolean;
  /** "PYQ n" on chapters that have PYQs (source = All) */
  showPyqChips: boolean;
}) {
  const [search, setSearch] = useState("");
  const filtered = useMemo(
    () =>
      chapterStats.filter((c) =>
        c.chapter.toLowerCase().includes(search.toLowerCase())
      ),
    [chapterStats, search]
  );

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[85vh] bg-white rounded-t-2xl flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="w-12 h-1.5 rounded-full bg-gray-300" />
        </div>

        <div className="p-4 border-b border-gray-100">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-base font-bold text-gray-900">Select Chapter</h2>
              <p className="text-xs text-gray-500">
                {subject} • Class {classGrade} ({chapterStats.length} Chapters)
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg bg-gray-100 text-gray-500 hover:text-gray-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chapters..."
              autoFocus
              className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 divide-y divide-gray-50">
          {statsLoading ? (
            <div className="p-8 text-center text-gray-400 text-xs">Loading chapters...</div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-xs">No chapters found.</div>
          ) : (
            <>
              {showAllChapters && !search && (
                <button
                  onClick={() => {
                    onSelect(ALL_CHAPTERS);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between p-3.5 text-left rounded-xl transition-colors ${
                    selectedChapter === ALL_CHAPTERS
                      ? "bg-blue-50/80 text-blue-700 font-semibold"
                      : "hover:bg-gray-50 text-gray-800"
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium leading-snug">All chapters</div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      {chapterStats.reduce((sum, c) => sum + (Number(c.total) || 0), 0)} questions
                    </div>
                  </div>
                  {selectedChapter === ALL_CHAPTERS && <Check className="w-4 h-4 text-blue-600 ml-2" />}
                </button>
              )}
              {filtered.map((ch) => {
                const isSelected = selectedChapter === ch.chapter;
                return (
                  <button
                    key={ch.chapter}
                    onClick={() => {
                      onSelect(ch.chapter);
                      onClose();
                    }}
                    className={`w-full flex items-center justify-between p-3.5 text-left rounded-xl transition-colors ${
                      isSelected ? "bg-blue-50/80 text-blue-700 font-semibold" : "hover:bg-gray-50 text-gray-800"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-medium leading-snug">{ch.chapter}</div>
                      <div className="text-xs text-gray-400 mt-0.5 flex items-center gap-1.5">
                        {ch.total} questions
                        {showPyqChips && (ch.pyq ?? 0) > 0 && (
                          <span className="text-[10px] font-bold text-violet-700 bg-violet-50 border border-violet-200/80 px-1.5 py-px rounded">
                            PYQ {ch.pyq}
                          </span>
                        )}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-blue-600 ml-2" />}
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Mobile Bottom Floating Bar ──────────────────────────────────
function MobileBottomBar({
  questionCount,
  totalMarks,
  onViewPaper,
  onOpenLibrary,
  activeScreen,
  isAssignment = false,
}: {
  questionCount: number;
  totalMarks: number;
  onViewPaper: () => void;
  onOpenLibrary: () => void;
  activeScreen: "library" | "paper";
  isAssignment?: boolean;
}) {
  const isPaper = activeScreen === "paper";

  return (
    <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-gray-200 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-lg flex items-center justify-between gap-3">
      <div>
        <div className="text-xs font-bold text-gray-900">
          {isAssignment ? `${questionCount} Questions` : `${questionCount} Questions • ${totalMarks} Marks`}
        </div>
        <div className="text-[11px] text-gray-500">
          {isPaper ? "Review & Export" : "Tap View Paper to review"}
        </div>
      </div>

      {isPaper ? (
        <button
          onClick={onOpenLibrary}
          className="bg-gray-900 hover:bg-black text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-sm flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" /> Add Questions
        </button>
      ) : (
        <button
          onClick={onViewPaper}
          disabled={questionCount === 0}
          className={`text-xs font-semibold px-4 py-2.5 rounded-xl shadow-sm flex items-center gap-1.5 ${
            questionCount === 0
              ? "bg-gray-200 text-gray-400 cursor-not-allowed"
              : "bg-gray-900 hover:bg-black text-white cursor-pointer active:scale-95"
          }`}
        >
          View Paper ({questionCount}) <ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

// ── Main Page Component ─────────────────────────────────────────
export default function TestBuilderPage() {
  // Filters
  const [classGrade, setClassGrade] = useState("10");
  const [subject, setSubject] = useState("Science");

  const availableSubjects = useMemo(() => {
    return SUBJECTS_BY_CLASS[classGrade] || ["Science", "Mathematics"];
  }, [classGrade]);

  useEffect(() => {
    const valid = SUBJECTS_BY_CLASS[classGrade] || [];
    if (valid.length > 0 && !valid.includes(subject)) {
      setSubject(valid[0]);
    }
  }, [classGrade, subject]);

  const [selectedChapter, setSelectedChapter] = useState<string | null>(null);
  const [questionType, setQuestionType] = useState("all");
  const [figureFilter, setFigureFilter] = useState<FigureFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery, 250);

  // PYQ / language / difficulty / marks / sort. What is actually sent is the "effective" value further down: a
  // control the backend gives no reason to show (no facets, no PYQs, no Hindi) counts as its default.
  const [source, setSource] = useState<SourceFilter>(DEFAULT_SOURCE);
  const [language, setLanguageState] = useState<LanguageFilter>(loadLanguagePref);
  const setLanguage = useCallback((value: LanguageFilter) => {
    setLanguageState(value);
    saveLanguagePref(value);
  }, []);
  const [year, setYear] = useState<number | null>(null);
  const [difficulty, setDifficulty] = useState<DifficultyFilter>("all");
  const [marksFilter, setMarksFilter] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>(DEFAULT_SORT);
  /** Filters that depend on what one class + subject has; cleared when the class or subject changes. */
  const resetSubjectFilters = () => {
    setSource(DEFAULT_SOURCE);
    setYear(null);
    setMarksFilter(null);
  };

  // Mobile state
  const [mobileScreen, setMobileScreen] = useState<"library" | "paper">("library");
  const [showChapterSheet, setShowChapterSheet] = useState(false);

  // Data
  const [chapterStats, setChapterStats] = useState<ChapterStat[]>([]);
  /** The stats response currently shown: its cache key and facets (null = older backend). */
  const [statsMeta, setStatsMeta] = useState<{ key: string; subjectKey: string; facets: StatsFacets | null } | null>(
    null
  );
  const [availability, setAvailability] = useState<Record<string, SubjectAvailability>>(() => ({
    ...subjectAvailabilityCache,
  }));
  const [libraryQuestions, setLibraryQuestions] = useState<NCERTQuestion[]>([]);
  const [testQuestions, setTestQuestions] = useState<TestQuestion[]>([]);
  // The paper survives a reload on this device: ids are restored through /ncert-questions/by-ids, so a question
  // hidden since (duplicate / junk) or deleted drops out instead of coming back from a stale copy.
  const [restoreState, setRestoreState] = useState<"loading" | "done" | "failed">(() =>
    loadSavedSelection().length ? "loading" : "done"
  );
  const [documentType, setDocumentType] = useState<DocumentType>("test");
  const isAssignment = documentType === "assignment";
  const [examTitle, setExamTitle] = useState("");
  const [savedPaper, setSavedPaper] = useState<{ id: string; sig: string } | null>(null);
  const [templateTier, setTemplateTier] = useState<"standard" | "premium">("standard");
  const [colorTheme, setColorTheme] = useState<"teal" | "navy" | "dark_green" | "orange">("teal");
  const initialBranding = useMemo(() => loadBrandingPrefs(), []);
  const [instituteName, setInstituteName] = useState(initialBranding.instituteName);
  const [teacherName, setTeacherName] = useState(initialBranding.teacherName);
  const [duration, setDuration] = useState("");
  const [topic, setTopic] = useState("");
  const [logoBase64, setLogoBase64] = useState<string | null>(initialBranding.logoBase64 || null);
  const [watermarkOn, setWatermarkOn] = useState(initialBranding.watermarkEnabled);
  const [watermarkText, setWatermarkText] = useState(initialBranding.watermarkText);
  const [watermarkLogo, setWatermarkLogo] = useState(initialBranding.watermarkLogo);
  const [compactLayout, setCompactLayout] = useState<boolean>(initialBranding.compactLayout);
  const [pdfFont, setPdfFont] = useState<PdfFontOption>(initialBranding.pdfFont);
  const [showPaperPreview, setShowPaperPreview] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!active || !user?.id) return;
      fetchTeacherBrandingProfile(user.id).then((prof) => {
        if (!active || !prof) return;
        setInstituteName((cur) => {
          if (cur || !prof.instituteName) return cur;
          saveBrandingPrefs({ instituteName: prof.instituteName });
          return prof.instituteName;
        });
        setTeacherName((cur) => {
          if (cur || !prof.teacherName) return cur;
          saveBrandingPrefs({ teacherName: prof.teacherName });
          return prof.teacherName;
        });
      });
    });
    return () => { active = false; };
  }, []);

  const brandingPayload = () =>
    resolveActiveWatermark({
      watermarkEnabled: watermarkOn,
      watermarkText,
      watermarkLogo,
      logoBase64: logoBase64 || "",
      instituteName,
    });
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);

  // UI state
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const isMobile = useIsMobile();

  // every row id on the paper (both versions of a bilingual item), so a library card shows "Added" in any mode
  const addedIds = useMemo(
    () => new Set(testQuestions.flatMap((q) => itemRowIds(q))),
    [testQuestions]
  );

  useEffect(() => {
    const saved = loadSavedSelection();
    if (!saved.length) return;
    let cancelled = false;
    fetch(`${API_BASE}/test-generator/ncert-questions/by-ids?ids=${savedSelectionIds(saved).join(",")}`, {
      headers: getAuthHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data.ok) throw new Error("NCERT fetch failed");
        if (cancelled) return;
        // /by-ids returns one row per language: a bilingual save becomes one item again (pure helper, unit tested)
        const { items, gone } = regroupSavedRows<NCERTQuestion>(saved, data.questions || []);
        const restored: TestQuestion[] = items.map(({ saved: s, row: q }) => ({
          ...q,
          options: parseOptions(q.options),
          paperId: `paper-${q.id}-restored`,
          content_hash: s.content_hash || q.content_hash || undefined,
          marks: typeof s.marks === "number" ? s.marks : q.marks,
        }));
        // anything added while this was loading goes after the restored paper
        setTestQuestions((prev) =>
          [...restored, ...prev.filter((p) => !restored.some((r) => isSamePaperQuestion(r, p)))].slice(
            0,
            MAX_PAPER_QUESTIONS
          )
        );
        if (gone > 0) {
          toast.info(
            `${gone} question${gone === 1 ? "" : "s"} in your saved selection ${gone === 1 ? "is" : "are"} no longer available`
          );
        }
        setRestoreState("done");
      })
      .catch(() => {
        if (cancelled) return;
        setRestoreState("failed");
        toast.error("Could not load your saved paper. It is kept for your next visit.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Not while restoring (the empty paper would overwrite the saved one); after a failed restore, keep the
    // saved selection until the teacher starts a new paper.
    if (restoreState === "loading" || (restoreState === "failed" && testQuestions.length === 0)) return;
    try {
      // a bilingual item also stores both ids + pair_key; every other item exactly what was stored before
      const items: SavedSelectionItem[] = testQuestions.map(savedSelectionItem);
      localStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* storage full / private mode — the paper still works for this session */
    }
  }, [testQuestions, restoreState]);

  const totalMarks = useMemo(
    () => testQuestions.reduce((sum, q) => sum + (Number(q.marks) || 1), 0),
    [testQuestions]
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  );

  // ── Effective filters (what the requests carry) ───────────────
  // An older backend sends no facets → no availability → every new value is its default and every request is the
  // one the builder sent before PYQs. Source / language only count when the subject has PYQs / Hindi rows.
  const subjectKey = `${subject}_${classGrade}`;
  const avail = availability[subjectKey];
  const newControls = !!avail;
  const showSource = (avail?.pyq ?? 0) > 0;
  const showLanguage = (avail?.hi ?? 0) > 0;
  const effSource: SourceFilter = showSource ? source : DEFAULT_SOURCE;
  const effLanguage: LanguageFilter = showLanguage ? language : DEFAULT_LANGUAGE;
  const statsKey = `${subjectKey}_${effSource}_${effLanguage}`;
  /** Years / marks of the current source + language slice (the last response for this subject while one loads). */
  const listFacets: StatsFacets | null = statsMeta?.subjectKey === subjectKey ? statsMeta.facets : null;
  const pyqInView = showSource && effSource !== "ncert";
  const yearFacets = listFacets?.years ?? [];
  const showYear = pyqInView && (yearFacets.length > 0 || year !== null);
  const effYear = pyqInView ? year : null;
  const effDifficulty: DifficultyFilter = newControls ? difficulty : "all";
  const marksFacets = listFacets?.marks ?? [];
  const effMarks = newControls ? marksFilter : null;
  const effSort: SortKey = !newControls || (sort === "year_desc" && !pyqInView) ? DEFAULT_SORT : sort;
  const isAllChapters = selectedChapter === ALL_CHAPTERS;
  /** The chapter's name for labels and exports (null for "All chapters"). */
  const chapterName = isAllChapters ? null : selectedChapter;
  const statsReady = statsMeta?.key === statsKey;

  // ── Fetch Chapter Stats with In-Memory Cache ──────────────────
  useEffect(() => {
    let cancelled = false;
    const cacheKey = statsKey;

    const apply = (result: StatsResult) => {
      setChapterStats(result.chapters);
      setStatsMeta({ key: cacheKey, subjectKey, facets: result.facets });
      if (result.facets) {
        // Whole-subject counts; only ever raised, so source / language can't flip between two cached slices.
        const prev = subjectAvailabilityCache[subjectKey];
        const next: SubjectAvailability = {
          pyq: Math.max(prev?.pyq ?? 0, facetCount(result.facets.sources, "pyq")),
          hi: Math.max(prev?.hi ?? 0, facetCount(result.facets.languages, "hi")),
        };
        if (!prev || prev.pyq !== next.pyq || prev.hi !== next.hi) {
          subjectAvailabilityCache[subjectKey] = next;
          setAvailability((all) => ({ ...all, [subjectKey]: next }));
        }
      }
      setSelectedChapter((prev) => {
        if (prev === ALL_CHAPTERS && result.facets) return prev;
        if (prev && result.chapters.some((c) => c.chapter === prev)) return prev;
        return result.chapters.length > 0 ? result.chapters[0].chapter : null;
      });
    };

    if (statsCache[cacheKey]) {
      apply(statsCache[cacheKey]);
      return;
    }

    async function fetchStats() {
      setStatsLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `${API_BASE}/test-generator/ncert-question-stats?${statsQueryString(subject, classGrade, effSource, effLanguage)}`,
          { headers: getAuthHeaders() }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as StatsResponse;
        if (!cancelled && data.ok) {
          const result: StatsResult = {
            chapters: Array.isArray(data.chapters) ? data.chapters : [],
            facets: parseFacets(data.facets),
          };
          statsCache[cacheKey] = result;
          apply(result);
          setLibraryQuestions([]);
          setOffset(0);
        }
      } catch (err) {
        if (!cancelled) setError("Could not load chapters. Please check your connection.");
      }
      if (!cancelled) setStatsLoading(false);
    }

    fetchStats();
    return () => {
      cancelled = true;
    };
  }, [statsKey, subjectKey, classGrade, subject, effSource, effLanguage]);

  // ── Fetch Questions (cached + prefetched) ─────────────────────
  const latestRequest = useRef(0);

  /** Everything the list request carries; null until a chapter (or "All chapters") is picked. */
  const query = useMemo<QuestionQuery | null>(
    () =>
      selectedChapter
        ? {
            subject,
            classGrade,
            chapter: selectedChapter === ALL_CHAPTERS ? null : selectedChapter,
            questionType,
            search: debouncedSearch,
            figure: figureFilter,
            source: effSource,
            language: effLanguage,
            year: effYear,
            difficulty: effDifficulty,
            marks: effMarks,
            sort: effSort,
          }
        : null,
    [
      selectedChapter,
      subject,
      classGrade,
      questionType,
      debouncedSearch,
      figureFilter,
      effSource,
      effLanguage,
      effYear,
      effDifficulty,
      effMarks,
      effSort,
    ]
  );
  /** The first page's query string: any filter / sort / chapter change → a new key → page 0 again. */
  const queryKey = query ? questionQueryString(query, 0, PAGE_SIZE) : "";

  const fetchQuestions = useCallback(
    async (append = false) => {
      if (!query) return;
      const currentOffset = append ? offset : 0;
      const url = questionsUrl(query, currentOffset);
      const requestId = ++latestRequest.current;

      // Instant render from cache (chapter revisits, prefetched chapters).
      const cached = questionPageCache.get(url);
      if (cached) {
        if (append) setLibraryQuestions((prev) => [...prev, ...cached.questions]);
        else setLibraryQuestions(cached.questions);
        setHasMore(cached.hasMore);
        setOffset(currentOffset + cached.questions.length);
        setLoading(false);
        setLoadingMore(false);
        return;
      }

      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const page = await loadQuestionPage(url);
        // Ignore responses that arrive after the user has already moved on.
        if (requestId !== latestRequest.current) return;
        if (append) setLibraryQuestions((prev) => [...prev, ...page.questions]);
        else setLibraryQuestions(page.questions);
        setHasMore(page.hasMore);
        setOffset(currentOffset + page.questions.length);
      } catch (err) {
        if (requestId === latestRequest.current) setError("Failed to fetch questions from NCERT repository.");
      }
      if (requestId === latestRequest.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [query, offset]
  );

  /**
   * Warms the cache for a chapter's first page (hover / idle), so opening it is instant. Same request a click sends
   * (type / search / figure reset, the PYQ filters kept).
   */
  const prefetchChapter = useCallback(
    (chapter: string) => {
      const all = chapter === ALL_CHAPTERS;
      const url = questionsUrl(
        {
          subject,
          classGrade,
          chapter: all ? null : chapter,
          questionType: "all",
          search: "",
          figure: "all",
          source: effSource,
          language: effLanguage,
          year: effYear,
          difficulty: effDifficulty,
          marks: effMarks,
          sort: all ? (newControls ? "chapter" : DEFAULT_SORT) : effSort === "chapter" ? DEFAULT_SORT : effSort,
        },
        0
      );
      if (!questionPageCache.has(url)) loadQuestionPage(url).catch(() => undefined);
    },
    [subject, classGrade, effSource, effLanguage, effYear, effDifficulty, effMarks, effSort, newControls]
  );

  // Idle prefetch of the first chapters: once per chapter list (a ref, so a filter change doesn't prefetch again).
  const prefetchRef = useRef(prefetchChapter);
  prefetchRef.current = prefetchChapter;
  useEffect(() => {
    if (!chapterStats.length) return;
    const timer = setTimeout(() => chapterStats.slice(0, 3).forEach((c) => prefetchRef.current(c.chapter)), 300);
    return () => clearTimeout(timer);
  }, [chapterStats]);

  // Waits for the stats of the current source + language, so a chapter that slice doesn't have is never requested.
  useEffect(() => {
    if (!queryKey || !statsReady) return;
    setOffset(0);
    setLibraryQuestions([]);
    fetchQuestions(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when the query itself (or stats) changes
  }, [queryKey, statsReady]);

  /** A chapter from the list: type / search reset as before; "Chapter" order means nothing inside one chapter. */
  const selectChapter = (chapter: string) => {
    if (chapter === ALL_CHAPTERS) {
      setSelectedChapter(ALL_CHAPTERS);
      setSort("chapter");
    } else {
      setSelectedChapter(chapter);
      if (sort === "chapter") setSort(DEFAULT_SORT);
    }
    setQuestionType("all");
    setSearchQuery("");
    setOffset(0);
  };

  // Type dropdown: the usual list + types the backend reports for this chapter (PYQ types: assertion_reason, …).
  const extraTypes = useMemo(() => {
    if (!newControls) return [];
    const names = new Set<string>();
    for (const c of chapterStats) {
      if (!isAllChapters && c.chapter !== selectedChapter) continue;
      for (const t of c.types ?? []) if (t?.name && t.count > 0) names.add(t.name);
    }
    return [...names];
  }, [newControls, chapterStats, isAllChapters, selectedChapter]);
  const typeOpts = useMemo(() => typeOptions(extraTypes, questionType), [extraTypes, questionType]);
  const mixesLanguages = useMemo(() => paperMixesLanguages(testQuestions), [testQuestions]);

  // ── Paper Mutation Callbacks ──────────────────────────────────
  // Stable callback (reads the latest paper from refs) so memoised cards don't all re-render on add.
  const addedIdsRef = useRef(addedIds);
  addedIdsRef.current = addedIds;
  const paperRef = useRef(testQuestions);
  paperRef.current = testQuestions;
  const addToTest = useCallback(
    async (q: NCERTQuestion) => {
      if (addedIdsRef.current.has(q.id)) return;
      if (paperRef.current.length >= MAX_PAPER_QUESTIONS) {
        toast.error(`Max ${MAX_PAPER_QUESTIONS} questions per test. Remove some to add more.`);
        return;
      }
      // Dedupe: same id always. Same content_hash = a copy the quality pass has not merged (yet). The hash is the
      // backend's (audited rows: Class 10 Maths today) or computed here with the same v2 normalize
      // (@/lib/ncert/contentHash), so both sides of the comparison always have one. Only text is compared, not
      // class/subject — cross-class near-duplicates are future work.
      // A "Both" item (pair_key): same pair_key or a shared row id (its English row added in English mode, say).
      const hash = q.content_hash || (await contentHash(q.question_text));
      const isDuplicate = (p: TestQuestion) => isSamePaperQuestion(p, q) || p.content_hash === hash;
      if (paperRef.current.some(isDuplicate)) {
        toast.info("This question is already in your paper.");
        return;
      }
      const testQ: TestQuestion = {
        ...q,
        options: parseOptions(q.options),
        paperId: `paper-${q.id}-${Date.now()}`,
        content_hash: hash,
      };
      setTestQuestions((prev) =>
        prev.some(isDuplicate) || prev.length >= MAX_PAPER_QUESTIONS ? prev : [...prev, testQ]
      );
      toast.success(`Added ${q.chapter ? `${q.chapter} · ` : ""}${questionWhat(q)}`);
    },
    []
  );

  const removeFromTest = useCallback((paperId: string) => {
    setTestQuestions((prev) => prev.filter((q) => q.paperId !== paperId));
  }, []);

  const editMarks = useCallback((paperId: string, marks: number) => {
    setTestQuestions((prev) =>
      prev.map((q) => (q.paperId === paperId ? { ...q, marks } : q))
    );
  }, []);

  const moveQuestion = useCallback((paperId: string, direction: -1 | 1) => {
    setTestQuestions((prev) => {
      const idx = prev.findIndex((q) => q.paperId === paperId);
      if (idx === -1) return prev;
      const target = idx + direction;
      if (target < 0 || target >= prev.length) return prev;
      return arrayMove(prev, idx, target);
    });
  }, []);

  // ── Drag & Drop Handlers ──────────────────────────────────────
  const handleDragStart = (event: DragStartEvent) => setActiveId(event.active.id as string);

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over) return;

    const activeStr = String(active.id);
    const overStr = String(over.id);

    if (
      activeStr.startsWith("lib-") &&
      (overStr === "paper-dropzone" || overStr.startsWith("paper-"))
    ) {
      const libId = Number(activeStr.replace("lib-", ""));
      const q = libraryQuestions.find((q) => q.id === libId);
      if (q) addToTest(q);
      return;
    }

    if (activeStr.startsWith("paper-") && overStr.startsWith("paper-")) {
      const oldIndex = testQuestions.findIndex((q) => q.paperId === activeStr);
      const newIndex = testQuestions.findIndex((q) => q.paperId === overStr);
      if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
        setTestQuestions(arrayMove(testQuestions, oldIndex, newIndex));
      }
    }
  };

  // ── Export Flow & Auto-save ───────────────────────────────────
  // One Test History row per paper: exporting the same paper again (or opening its Checking Link) reuses it.
  const paperSignature = () => `${documentType}|${examTitle}|${testQuestions.map((q) => q.paperId ?? q.id).join(",")}`;
  const autoSaveTestToHistory = async (): Promise<string | null> => {
    try {
      const sig = paperSignature();
      if (savedPaper && savedPaper.sig === sig) return savedPaper.id;
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.id) return null;

      const defaultDocTitle = `${subject} Class ${classGrade} ${isAssignment ? "Assignment" : "Test"}`;
      const testId = crypto.randomUUID();
      const { error: testErr } = await supabase.from("tests").insert({
        id: testId,
        teacher_id: user.id,
        exam_title: examTitle || defaultDocTitle,
        board: "CBSE",
        class_grade: `Class ${classGrade}`,
        subject: subject,
        status: "saved",
        total_questions: testQuestions.length,
        total_marks: totalMarks,
        created_at: new Date().toISOString(),
        paper_date: isoDate(),   // `date` column, DateStyle MDY: "25/10/2026" was rejected
        cbse_pattern: false,
        request_payload: {
          source: "ncert_builder",
          document_type: documentType,
          institute_name: instituteName || undefined,
          teacher_name: teacherName || undefined,
        },
      });

      if (!testErr) {
        const qRows = testQuestions.map((q, idx) => {
          // "Both" pair: English + Hindi kept in one row (Test History, Checking Link); others unchanged
          const bi = bilingualHistoryFields(q);
          return {
            test_id: testId,
            text: bi ? bi.text : q.question_text || (q as any).text || "",
            options: bi ? bi.options : Array.isArray(q.options) ? q.options : [],
            correct_answer: bi ? bi.correct_answer : q.answer || (q as any).correctAnswer || (q as any).solution || "",
            explanation: (q as any).solution || (q as any).explanation || "",
            marks: q.marks || 1,
            difficulty: q.difficulty || "medium",
            chapter: q.chapter || chapterName || "",
            topic: (q as any).topic || "",
            format: (q as any).format || (q as any).question_type || (q.options && q.options.length > 0 ? "mcq" : "short_answer"),
            position: idx + 1,
            image_url: q.image_url || undefined,
            ...bankLinkField(q),   // questions.bank_question_id (74): lets real results find this question again
          };
        });
        const { error: qErr } = await insertWithBankLink((rows) => supabase.from("questions").insert(rows), qRows);
        if (!qErr) {
          setSavedPaper({ id: testId, sig });
          return testId;
        }
      }
      return null;
    } catch {
      // silently proceed
      return null;
    }
  };

  const linkTestRef = (id: string) => ({
    id,
    title: examTitle || `${subject} Class ${classGrade} ${isAssignment ? "Assignment" : "Test"}`,
    subject,
    class_grade: `Class ${classGrade}`,
    board: "CBSE",
    total_marks: totalMarks,
    document_type: documentType,
  });
  const ensureSavedForLink = async () => {
    if (testQuestions.length === 0) {
      toast.error(`Please add at least 1 question to the ${isAssignment ? "assignment" : "test paper"}!`);
      return null;
    }
    const id = await autoSaveTestToHistory();
    if (!id) { toast.error("Couldn't save. Check that you're logged in and try again."); return null; }
    return linkTestRef(id);
  };
  const linkTest = savedPaper && savedPaper.sig === paperSignature() ? linkTestRef(savedPaper.id) : null;

  // A "Both" pair adds en / hi blocks (the backend prints English, then Hindi, under one number); every other
  // question is the exact object sent before (paperQuestionPayload, unit tested against the old mapping).
  const buildQuestionsPayload = (includeAnswers: boolean) =>
    testQuestions.map((q) => paperQuestionPayload(q, includeAnswers));

  /** The browser PDF (jsPDF) has no Devanagari font: a paper with a Hindi version must come from the server. */
  const needsServerPdf = () => testQuestions.some((q) => !!q.hi);

  const handleExport = async (format: "pdf" | "docx") => {
    if (testQuestions.length === 0) {
      toast.error(`Please add at least 1 question to the ${isAssignment ? "assignment" : "test paper"}!`);
      return;
    }
    setExporting(true);
    autoSaveTestToHistory();
    const bp = brandingPayload();
    const resolvedTitle = examTitle || `${subject} Class ${classGrade} ${isAssignment ? "Assignment" : "Test"}`;

    try {
      const payload = {
        examTitle,
        board: "CBSE",
        classGrade: `Class ${classGrade}`,
        subject,
        documentType,
        document_type: documentType,
        format,
        includeAnswers: false,
        includeExplanations: false,
        template: templateTier === "premium" ? `${colorTheme}_premium` : colorTheme,
        teacher_name: teacherName || undefined,
        institute_name: instituteName || undefined,
        duration: isAssignment ? undefined : (duration || undefined),
        topic: topic || chapterName || testQuestions[0]?.chapter || undefined,
        paperDate: new Date().toLocaleDateString("en-GB"),
        questions: buildQuestionsPayload(false),
        compactLayout,
        compact_layout: compactLayout,
        pdfFont,
        pdf_font: pdfFont,
        ...bp,
      };

      const res = await fetch(`${API_BASE}/test-generator/export`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error("Backend export failed");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = buildExportFilename({ documentType, subject, title: resolvedTitle });
      a.download = `${baseName}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${isAssignment ? "Assignment" : "Test Paper"} downloaded successfully!`);
    } catch {
      if (format === "pdf" && needsServerPdf()) {
        toast.error("PDF export needs the server. Please try again.");
      } else if (format === "pdf") {
        try {
          await generateTestPaperPdf(
            {
              id: "temp",
              exam_title: resolvedTitle,
              board: "CBSE",
              class_grade: `Class ${classGrade}`,
              subject,
              document_type: documentType,
              total_questions: testQuestions.length,
              total_marks: totalMarks,
              teacher_name: teacherName,
              institute_name: instituteName,
              duration: isAssignment ? undefined : duration,
              logoBase64: bp.logoBase64,
              watermarkText: bp.watermarkText,
              watermarkLogo: bp.watermarkLogo,
              compactLayout,
              pdfFont,
            },
            testQuestions.map((q, idx) => ({
              position: idx + 1,
              text: q.question_text || (q as any).text || "",
              marks: q.marks,
              format: (q as any).format || (q as any).question_type,
              options: q.options,
              correct_answer: q.answer || (q as any).correctAnswer || "",
              explanation: "",
              image_url: q.image_url || undefined,
              imageUrl: q.image_url || undefined,
            }))
          );
          toast.success("Generated PDF via browser engine!");
          return;
        } catch {
          toast.error("Export failed. Please try again.");
        }
      } else {
        toast.error("Export failed. Please try again.");
      }
    } finally {
      setExporting(false);
    }
  };

  const handleExportAnswerKey = async (format: "pdf" | "docx") => {
    if (testQuestions.length === 0) {
      toast.error("Please add questions first!");
      return;
    }
    setExporting(true);
    autoSaveTestToHistory();
    const bp = brandingPayload();
    const resolvedTitle = examTitle || `${subject} Class ${classGrade} ${isAssignment ? "Assignment" : "Test"}`;

    try {
      const payload = {
        examTitle,
        board: "CBSE",
        classGrade: `Class ${classGrade}`,
        subject,
        documentType,
        document_type: documentType,
        format,
        // TODO: explanation column needed before re-enabling — ncert_questions has no explanation/solution
        // column, so the builder can only send explanation: "" (the "With Explanations" box printed nothing).
        includeExplanations: false,
        template: templateTier === "premium" ? `${colorTheme}_premium` : colorTheme,
        teacher_name: teacherName || undefined,
        institute_name: instituteName || undefined,
        duration: isAssignment ? undefined : (duration || undefined),
        topic: topic || chapterName || testQuestions[0]?.chapter || undefined,
        paperDate: new Date().toLocaleDateString("en-GB"),
        questions: buildQuestionsPayload(true),
        compactLayout,
        compact_layout: compactLayout,
        pdfFont,
        pdf_font: pdfFont,
        ...bp,
      };

      const res = await fetch(`${API_BASE}/test-generator/export-answer-key`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error("Answer key export failed");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = buildExportFilename({ documentType, subject, title: resolvedTitle, suffix: "AnswerKey" });
      a.download = `${baseName}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Answer Key downloaded successfully!");
    } catch {
      if (format === "pdf" && needsServerPdf()) {
        toast.error("PDF export needs the server. Please try again.");
      } else if (format === "pdf") {
        try {
          await generateAnswerKeyPdf(
            {
              id: "temp",
              exam_title: resolvedTitle,
              board: "CBSE",
              class_grade: `Class ${classGrade}`,
              subject,
              document_type: documentType,
              total_questions: testQuestions.length,
              total_marks: totalMarks,
              teacher_name: teacherName,
              institute_name: instituteName,
              duration: isAssignment ? undefined : duration,
              logoBase64: bp.logoBase64,
              watermarkText: bp.watermarkText,
              watermarkLogo: bp.watermarkLogo,
              compactLayout,
              pdfFont,
            },
            testQuestions.map((q, idx) => ({
              position: idx + 1,
              text: q.question_text || (q as any).text || "",
              marks: q.marks,
              format: (q as any).format || (q as any).question_type,
              options: q.options,
              correct_answer: q.answer || (q as any).correctAnswer || (q as any).solution || "",
              explanation: (q as any).solution || (q as any).explanation || "",
              image_url: q.image_url || undefined,
              imageUrl: q.image_url || undefined,
            }))
          );
          toast.success("Generated Answer Key PDF in browser!");
          return;
        } catch {
          toast.error("Could not export answer key.");
        }
      } else {
        toast.error("Could not export answer key.");
      }
    } finally {
      setExporting(false);
    }
  };

  const draggedQuestion: NCERTQuestion | undefined = activeId
    ? activeId.startsWith("lib-")
      ? libraryQuestions.find((q) => `lib-${q.id}` === activeId)
      : testQuestions.find((q) => q.paperId === activeId)
    : undefined;

  const renderFigureFilter = (className: string) => (
    <select
      value={figureFilter}
      onChange={(e) => setFigureFilter(e.target.value as FigureFilter)}
      className={className}
      title="Questions whose figure is not available"
    >
      <option value="all">All figures</option>
      <option value="hide">Hide figure missing</option>
      <option value="missing">Only figure missing</option>
    </select>
  );

  const renderTypeOptions = () =>
    typeOpts.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ));

  // Source (All · NCERT · PYQ), language and year: shown only when this class + subject has PYQs / Hindi rows.
  const renderSourceControls = (className: string) =>
    showSource || showLanguage ? (
      <div className={className}>
        {showSource && (
          <Segmented
            label="Question source"
            value={effSource}
            onChange={(v) => {
              setSource(v);
              if (v === "ncert") setYear(null);
            }}
            options={[
              { value: "all", label: "All" },
              { value: "ncert", label: "NCERT" },
              { value: "pyq", label: "PYQ" },
            ]}
          />
        )}
        {showLanguage && (
          <Segmented
            label="Question language"
            value={effLanguage}
            onChange={setLanguage}
            options={[
              { value: "en", label: "English" },
              { value: "hi", label: "हिंदी", lang: "hi" },
              { value: "all", label: "Both" },
            ]}
          />
        )}
        {showYear && (
          <select
            value={year ?? ""}
            onChange={(e) => setYear(e.target.value ? Number(e.target.value) : null)}
            aria-label="PYQ year"
            className="bg-white border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-gray-700 outline-none focus:ring-1 focus:ring-gray-900 cursor-pointer shadow-sm"
          >
            <option value="">All years</option>
            {yearFacets.map((y) => (
              <option key={y.name} value={y.name}>
                {y.name}
              </option>
            ))}
            {year !== null && !yearFacets.some((y) => y.name === year) && <option value={year}>{year}</option>}
          </select>
        )}
      </div>
    ) : null;

  // Difficulty, marks and sort (next to type / figures): newer backend only.
  const renderExtraFilters = (selectClass: string) =>
    newControls ? (
      <>
        <select
          value={difficulty}
          onChange={(e) => setDifficulty(e.target.value as DifficultyFilter)}
          aria-label="Difficulty"
          className={selectClass}
        >
          {DIFFICULTY_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        {!isAssignment && (marksFacets.length > 0 || marksFilter !== null) && (
          <select
            value={marksFilter ?? ""}
            onChange={(e) => setMarksFilter(e.target.value ? Number(e.target.value) : null)}
            aria-label="Marks"
            className={selectClass}
          >
            <option value="">All marks</option>
            {marksFacets.map((m) => (
              <option key={m.name} value={m.name}>
                {marksLabel(m.name)}
              </option>
            ))}
            {marksFilter !== null && !marksFacets.some((m) => m.name === marksFilter) && (
              <option value={marksFilter}>{marksLabel(marksFilter)}</option>
            )}
          </select>
        )}

        <label className="flex items-center gap-1 text-gray-400" title="Sort">
          <ArrowUpDown className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
          <select
            value={effSort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Sort"
            className={selectClass}
          >
            {sortOptions(pyqInView).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </>
    ) : null;

  const renderLibraryCard = (q: NCERTQuestion) => (
    <MemoDraggableQuestion
      key={q.id}
      question={q}
      onAdd={addToTest}
      isAdded={addedIds.has(q.id)}
      isMobile={isMobile}
      isAssignment={isAssignment}
    />
  );

  const mixedLanguageNote = mixesLanguages ? (
    <p className="mt-1.5 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-1 rounded-lg">
      This paper mixes English and Hindi questions
    </p>
  ) : null;

  // ── Render Library Question Stream ────────────────────────────
  const renderLibraryList = () => (
    <div>
      {loading ? (
        <div className="py-16 text-center text-gray-400 flex flex-col items-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-gray-500" />
          <span className="text-xs">Loading questions...</span>
        </div>
      ) : libraryQuestions.length === 0 ? (
        <div className="py-16 text-center text-gray-400 flex flex-col items-center gap-2">
          <BookOpen className="w-8 h-8 text-gray-300 stroke-[1.5]" />
          <p className="text-xs font-medium text-gray-600">No questions match this filter.</p>
        </div>
      ) : (
        <>
          <SortableContext
            items={libraryQuestions.map((q) => `lib-${q.id}`)}
            strategy={verticalListSortingStrategy}
          >
            {isAllChapters && effSort === "chapter"
              ? groupByChapter(libraryQuestions).map((g, gi) => (
                  <section key={`${gi}-${g.chapter}`} aria-label={g.chapter}>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mt-3 mb-1.5 first:mt-0 truncate">
                      {g.chapter}
                    </h3>
                    {g.rows.map(renderLibraryCard)}
                  </section>
                ))
              : libraryQuestions.map(renderLibraryCard)}
          </SortableContext>

          {hasMore && (
            <button
              onClick={() => fetchQuestions(true)}
              disabled={loadingMore}
              className="w-full py-3 my-2 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 transition-colors flex items-center justify-center gap-2"
            >
              {loadingMore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              {loadingMore ? "Loading more..." : "Load More Questions"}
            </button>
          )}
        </>
      )}
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="min-h-screen bg-[#F8F9FB] text-gray-900 pb-24">
        {/* Top Header Navbar */}
        <div className="bg-white border-b border-gray-200/80 sticky top-0 z-30 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
          <div className="max-w-7xl mx-auto px-4 py-3 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Left Brand & Title */}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-md">
                    {effSource === "pyq" ? "CBSE PYQ" : "NCERT Repository"}
                  </span>
                  <span className="text-xs text-gray-400 font-medium">• 1,00,000+ Questions</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight mt-0.5">
                  {isAssignment ? "Assignment Builder" : "Test Paper Builder"}
                </h1>
              </div>

              {/* Right Primary Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Test | Assignment Toggle (state-preserving) */}
                <div
                  role="radiogroup"
                  aria-label="Builder document mode"
                  data-testid="builder-doc-type-toggle"
                  className="flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200/70"
                >
                  {(["test", "assignment"] as const).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      role="radio"
                      aria-checked={documentType === dt}
                      data-testid={`builder-doc-type-${dt}`}
                      onClick={() => setDocumentType(dt)}
                      className={`text-xs font-bold px-2.5 py-1 rounded-lg transition-all ${
                        documentType === dt
                          ? "bg-gray-900 text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      {dt === "test" ? "Test" : "Assignment"}
                    </button>
                  ))}
                </div>
                {/* Class Chips */}
                <div className="flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200/70">
                  {CLASS_OPTIONS.map((c) => (
                    <button
                      key={c}
                      onClick={() => {
                        if (c !== classGrade) resetSubjectFilters();
                        setClassGrade(c);
                      }}
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg transition-all ${
                        classGrade === c
                          ? "bg-white text-gray-900 shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>

                {/* Subject Dropdown */}
                <select
                  value={subject}
                  onChange={(e) => {
                    resetSubjectFilters();
                    setSubject(e.target.value);
                  }}
                  className="bg-white border border-gray-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-gray-800 outline-none focus:ring-1 focus:ring-gray-900 cursor-pointer shadow-sm"
                >
                  {availableSubjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                {/* Settings Toggle */}
                <button
                  onClick={() => setShowSettings(!showSettings)}
                  className={`p-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm ${
                    showSettings
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                  title="Configure test details & template"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Settings</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Collapsible Paper Settings Card */}
        {showSettings && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-gray-700" />
                  <h3 className="text-sm font-bold text-gray-900">Paper Details & Template</h3>
                </div>
                <button
                  onClick={() => setShowSettings(false)}
                  className="text-gray-400 hover:text-gray-600 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                    Institute / Coaching Name
                  </label>
                  <input
                    value={instituteName}
                    onChange={(e) => {
                      setInstituteName(e.target.value);
                      saveBrandingPrefs({ instituteName: e.target.value });
                    }}
                    placeholder="e.g. Apex Academy"
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                    Teacher Name
                  </label>
                  <input
                    value={teacherName}
                    onChange={(e) => {
                      setTeacherName(e.target.value);
                      saveBrandingPrefs({ teacherName: e.target.value });
                    }}
                    placeholder="e.g. Prof. Sharma"
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
                  />
                </div>
                {!isAssignment && (
                  <div>
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                      Duration
                    </label>
                    <input
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      placeholder="e.g. 1.5 Hours"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
                    />
                  </div>
                )}
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                    Subtitle / Topic
                  </label>
                  <input
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder={chapterName || "Chapter or Topic name"}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
                  />
                </div>
              </div>

              {/* Template & Color */}
              <div className="flex flex-wrap items-center gap-6 pt-2 border-t border-gray-100">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700">Template:</span>
                  <div className="flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200">
                    <button
                      onClick={() => setTemplateTier("standard")}
                      className={`text-xs font-semibold px-3 py-1 rounded-lg ${
                        templateTier === "standard" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      onClick={() => setTemplateTier("premium")}
                      className={`text-xs font-semibold px-3 py-1 rounded-lg ${
                        templateTier === "premium" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"
                      }`}
                    >
                      ✨ Premium
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700">Accent Color:</span>
                  <div className="flex items-center gap-1.5">
                    {[
                      { id: "teal" as const, label: "Teal", color: "bg-teal-600" },
                      { id: "navy" as const, label: "Navy", color: "bg-blue-800" },
                      { id: "dark_green" as const, label: "Green", color: "bg-emerald-700" },
                      { id: "orange" as const, label: "Orange", color: "bg-orange-600" },
                    ].map((theme) => (
                      <button
                        key={theme.id}
                        onClick={() => setColorTheme(theme.id)}
                        className={`w-6 h-6 rounded-full ${theme.color} transition-all ${
                          colorTheme === theme.id ? "ring-2 ring-offset-2 ring-gray-900 scale-110" : "opacity-80"
                        }`}
                        title={theme.label}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* PDF Layout & Font Settings */}
              <PdfCustomisationControls
                instanceId="builder"
                compactLayout={compactLayout}
                onCompactLayoutChange={(val) => {
                  setCompactLayout(val);
                  saveBrandingPrefs({ compactLayout: val });
                }}
                pdfFont={pdfFont}
                onPdfFontChange={(val) => {
                  setPdfFont(val);
                  saveBrandingPrefs({ pdfFont: val });
                }}
              />

              {/* Shared Branding: logo + watermark */}
              <div className="pt-3 border-t border-gray-100">
                <PaperBrandingControls
                  compact
                  instanceId="builder"
                  showIdentityFields={false}
                  instituteName={instituteName}
                  onInstituteNameChange={(v) => {
                    setInstituteName(v);
                    saveBrandingPrefs({ instituteName: v });
                  }}
                  teacherName={teacherName}
                  onTeacherNameChange={(v) => {
                    setTeacherName(v);
                    saveBrandingPrefs({ teacherName: v });
                  }}
                  logoBase64={logoBase64 || ""}
                  onLogoChange={(b64) => {
                    setLogoBase64(b64 || null);
                    saveBrandingPrefs({ logoBase64: b64 });
                  }}
                  watermarkEnabled={watermarkOn}
                  onWatermarkEnabledChange={(en) => {
                    setWatermarkOn(en);
                    saveBrandingPrefs({ watermarkEnabled: en });
                  }}
                  watermarkText={watermarkText}
                  onWatermarkTextChange={(txt) => {
                    setWatermarkText(txt);
                    saveBrandingPrefs({ watermarkText: txt });
                  }}
                  watermarkLogo={watermarkLogo}
                  onWatermarkLogoChange={(en) => {
                    setWatermarkLogo(en);
                    saveBrandingPrefs({ watermarkLogo: en });
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Error notification */}
        {error && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-xs font-medium flex items-center justify-between">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Tab Switcher */}
        {isMobile && (
          <div className="px-4 pt-3 pb-1">
            <div className="flex items-center bg-gray-200/80 p-1 rounded-xl">
              <button
                onClick={() => setMobileScreen("library")}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  mobileScreen === "library"
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-600"
                }`}
              >
                Question Bank
              </button>
              <button
                onClick={() => setMobileScreen("paper")}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  mobileScreen === "paper"
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-600"
                }`}
              >
                Test Paper ({testQuestions.length})
              </button>
            </div>
          </div>
        )}

        {/* Main Content Workspace */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4">
          {/* DESKTOP 2-COLUMN VIEW */}
          {!isMobile && (
            <div className="grid grid-cols-12 gap-5 items-start">
              {/* LEFT: NCERT Question Library (7 cols) */}
              <div className="col-span-7 bg-white rounded-2xl border border-gray-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.02)] overflow-hidden">
                {/* Library Header */}
                <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-gray-700" />
                    <h2 className="text-sm font-bold text-gray-900">NCERT Question Library</h2>
                  </div>
                  <span className="text-xs text-gray-400 font-medium">
                    {chapterStats.length} Chapters
                  </span>
                </div>
                {renderSourceControls("px-4 py-2.5 border-b border-gray-100 flex flex-wrap items-center gap-2")}

                {/* Chapter Split Pane */}
                <div className="grid grid-cols-12 min-h-[580px]">
                  {/* Chapter Sidebar (4 cols) */}
                  <div className="col-span-4 border-r border-gray-100 bg-[#FAFAFC] p-2 space-y-1 max-h-[650px] overflow-y-auto">
                    {statsLoading ? (
                      <div className="p-4 text-center text-xs text-gray-400">Loading chapters...</div>
                    ) : chapterStats.length === 0 ? (
                      <div className="p-4 text-center text-xs text-gray-400">No chapters found.</div>
                    ) : (
                      <>
                        {newControls && (
                          <button
                            onMouseEnter={() => prefetchChapter(ALL_CHAPTERS)}
                            onClick={() => selectChapter(ALL_CHAPTERS)}
                            className={`w-full text-left p-2.5 rounded-xl text-xs transition-colors flex items-center justify-between gap-1 ${
                              isAllChapters
                                ? "bg-gray-900 text-white font-semibold shadow-sm"
                                : "text-gray-700 hover:bg-gray-100/80 font-semibold"
                            }`}
                          >
                            <span className="truncate leading-tight">All chapters</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md flex-shrink-0 ${
                                isAllChapters ? "bg-white/20 text-white" : "bg-gray-200/70 text-gray-600"
                              }`}
                            >
                              {chapterStats.reduce((sum, c) => sum + (Number(c.total) || 0), 0)}
                            </span>
                          </button>
                        )}
                        {chapterStats.map((ch) => {
                          const isSelected = selectedChapter === ch.chapter;
                          const pyqCount = effSource === "all" ? ch.pyq ?? 0 : 0;
                          return (
                            <button
                              key={ch.chapter}
                              onMouseEnter={() => prefetchChapter(ch.chapter)}
                              onClick={() => selectChapter(ch.chapter)}
                              className={`w-full text-left p-2.5 rounded-xl text-xs transition-colors flex items-center justify-between gap-1 ${
                                isSelected
                                  ? "bg-gray-900 text-white font-semibold shadow-sm"
                                  : "text-gray-700 hover:bg-gray-100/80"
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="block truncate leading-tight">{ch.chapter}</span>
                                {pyqCount > 0 && (
                                  <span
                                    className={`mt-1 inline-block text-[9px] font-bold px-1.5 py-px rounded ${
                                      isSelected ? "bg-white/20 text-white" : "bg-violet-50 text-violet-700 border border-violet-200/80"
                                    }`}
                                  >
                                    PYQ {pyqCount}
                                  </span>
                                )}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md flex-shrink-0 ${
                                  isSelected ? "bg-white/20 text-white" : "bg-gray-200/70 text-gray-600"
                                }`}
                              >
                                {ch.total}
                              </span>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>

                  {/* Question Stream (8 cols) */}
                  <div className="col-span-8 p-3.5 max-h-[650px] overflow-y-auto">
                    {/* Filters */}
                    <div className="flex items-center gap-2 mb-3">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={isAllChapters ? "Search questions in all chapters..." : "Search questions in chapter..."}
                          className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900"
                        />
                      </div>

                      <select
                        value={questionType}
                        onChange={(e) => setQuestionType(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-gray-700 outline-none focus:ring-1 focus:ring-gray-900 cursor-pointer"
                      >
                        {renderTypeOptions()}
                      </select>

                      {renderFigureFilter("bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-gray-700 outline-none focus:ring-1 focus:ring-gray-900 cursor-pointer")}
                    </div>
                    {newControls && (
                      <div className="flex flex-wrap items-center justify-end gap-2 mb-3 -mt-1">
                        {renderExtraFilters(
                          "bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-gray-700 outline-none focus:ring-1 focus:ring-gray-900 cursor-pointer"
                        )}
                      </div>
                    )}

                    {renderLibraryList()}
                  </div>
                </div>
              </div>

              {/* RIGHT: Test Paper Live Workspace (5 cols) */}
              <div className="col-span-5 bg-white rounded-2xl border border-gray-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.02)] overflow-hidden flex flex-col">
                {/* Paper Summary Header */}
                <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-gray-900">
                      {isAssignment ? "Your Assignment" : "Your Test Paper"}
                    </h2>
                    <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                      <span className="font-semibold text-gray-800">{testQuestions.length} Questions</span>
                      {!isAssignment && (
                        <>
                          <span>•</span>
                          <span className="font-semibold text-emerald-600">{totalMarks} Marks</span>
                          <span>•</span>
                          <span className="text-gray-400">~{Math.max(15, totalMarks * 1.5)} mins</span>
                        </>
                      )}
                    </div>
                    {mixedLanguageNote}
                  </div>

                  {testQuestions.length > 0 && (
                    <button
                      onClick={() => {
                        if (confirm("Reset and clear all questions from test paper?")) {
                          setTestQuestions([]);
                        }
                      }}
                      className="text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100/70 border border-rose-100 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset
                    </button>
                  )}
                </div>

                {/* Paper Droppable List */}
                <div className="p-3.5 flex-1 max-h-[500px] overflow-y-auto">
                  <PaperDropZone isDragging={Boolean(activeId)} isMobile={false}>
                    {testQuestions.length === 0 ? (
                      <div className="py-20 text-center text-gray-400 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-xl">
                        <FileText className="w-8 h-8 text-gray-300 stroke-[1.5]" />
                        <p className="text-xs font-semibold text-gray-700">Test Paper is Empty</p>
                        <p className="text-[11px] text-gray-400 max-w-[200px]">
                          Click "+ Add" on any question from the library to include it in this test.
                        </p>
                      </div>
                    ) : (
                      <SortableContext
                        items={testQuestions.map((q) => q.paperId)}
                        strategy={verticalListSortingStrategy}
                      >
                        {testQuestions.map((q, i) => (
                          <SortableTestQuestion
                            key={q.paperId}
                            question={q}
                            index={i}
                            totalCount={testQuestions.length}
                            onRemove={removeFromTest}
                            onEditMarks={editMarks}
                            onMoveUp={(id) => moveQuestion(id, -1)}
                            onMoveDown={(id) => moveQuestion(id, 1)}
                            isMobile={false}
                            isAssignment={isAssignment}
                          />
                        ))}
                      </SortableContext>
                    )}
                  </PaperDropZone>
                </div>

                {/* Export Control Deck */}
                {testQuestions.length > 0 && (
                  <div className="p-4 border-t border-gray-100 bg-[#FAFAFC] space-y-3">
                    <button
                      type="button"
                      onClick={() => setShowPaperPreview(true)}
                      className="w-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-semibold py-2.5 px-3 rounded-xl text-xs shadow-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview Paper
                    </button>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-2">
                        {isAssignment ? "Download Assignment" : "Download Test Paper"}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => handleExport("pdf")}
                          disabled={exporting}
                          className="bg-gray-900 hover:bg-black text-white font-semibold py-2.5 px-3 rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          {isAssignment ? "Assignment (PDF)" : "Question Paper (PDF)"}
                        </button>

                        <button
                          onClick={() => handleExport("docx")}
                          disabled={exporting}
                          className="bg-white hover:bg-gray-50 border border-gray-200 text-gray-800 font-semibold py-2.5 px-3 rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          <FileText className="w-3.5 h-3.5 text-blue-600" />
                          Word (DOCX)
                        </button>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-200/60">
                      <div className="flex items-center justify-between mb-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Answer Key & Solutions
                        </div>
                        {/* "With Explanations" hidden for NCERT library papers.
                            TODO: explanation column needed before re-enabling. */}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => handleExportAnswerKey("pdf")}
                          disabled={exporting}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2 px-3 rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          <FileKey className="w-3.5 h-3.5" /> Answer Key (PDF)
                        </button>
                        <button
                          onClick={() => handleExportAnswerKey("docx")}
                          disabled={exporting}
                          className="bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 font-semibold py-2 px-3 rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          Answer Key (DOCX)
                        </button>
                      </div>
                    </div>

                    <CheckingLinkButton test={linkTest} ensureSaved={ensureSavedForLink}
                      className="w-full bg-gray-900 hover:bg-gray-800 active:scale-95 border border-gray-900 text-white font-semibold py-2.5 px-3 rounded-xl text-xs shadow-sm flex items-center justify-center gap-1.5 transition-all disabled:opacity-50" />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MOBILE VIEW */}
          {isMobile && (
            <div>
              {mobileScreen === "library" ? (
                <div>
                  {renderSourceControls("flex flex-wrap items-center gap-2 mb-3")}

                  {/* Chapter Select Button */}
                  <button
                    onClick={() => setShowChapterSheet(true)}
                    className="w-full p-3.5 bg-white border border-gray-200/80 rounded-2xl mb-3 flex items-center justify-between gap-2 text-left shadow-sm active:bg-gray-50"
                  >
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">
                        Chapter
                      </span>
                      <span className="text-sm font-semibold text-gray-900 block truncate mt-0.5">
                        {isAllChapters ? "All chapters" : selectedChapter || "Select a chapter..."}
                      </span>
                    </div>
                    <span className="flex-shrink-0 text-xs font-semibold text-blue-600 bg-blue-50 border border-blue-100 px-2.5 py-1 rounded-lg">
                      Change ▾
                    </span>
                  </button>

                  {/* Filter Bar */}
                  <div className="flex items-center gap-2 mb-3">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search questions..."
                        className="w-full pl-8 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs outline-none focus:ring-1 focus:ring-gray-900 shadow-sm"
                      />
                    </div>

                    <select
                      value={questionType}
                      onChange={(e) => setQuestionType(e.target.value)}
                      className="bg-white border border-gray-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-gray-700 outline-none shadow-sm max-w-[9.5rem]"
                    >
                      {renderTypeOptions()}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 mb-3 -mt-1">
                    {renderFigureFilter("bg-white border border-gray-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-gray-700 outline-none shadow-sm")}
                    {renderExtraFilters(
                      "bg-white border border-gray-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-gray-700 outline-none shadow-sm"
                    )}
                  </div>

                  {renderLibraryList()}
                </div>
              ) : (
                /* Mobile Test Paper Review */
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-gray-900">
                        {isAssignment ? `${testQuestions.length} Questions` : `${testQuestions.length} Questions • ${totalMarks} Marks`}
                      </h2>
                      {mixedLanguageNote}
                    </div>
                    {testQuestions.length > 0 && (
                      <button
                        onClick={() => {
                          if (confirm("Reset and clear all questions?")) setTestQuestions([]);
                        }}
                        className="text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-100 px-2.5 py-1 rounded-lg"
                      >
                        Reset All
                      </button>
                    )}
                  </div>

                  <PaperDropZone isDragging={Boolean(activeId)} isMobile>
                    {testQuestions.length === 0 ? (
                      <div className="py-16 text-center text-gray-400 border-2 border-dashed border-gray-200 rounded-xl bg-white p-6">
                        <FileText className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                        <p className="text-xs font-semibold text-gray-700">Test Paper is Empty</p>
                        <p className="text-[11px] text-gray-400 mt-1">
                          Switch to Question Bank tab and tap "+ Add" on questions.
                        </p>
                      </div>
                    ) : (
                      <SortableContext
                        items={testQuestions.map((q) => q.paperId)}
                        strategy={verticalListSortingStrategy}
                      >
                        {testQuestions.map((q, i) => (
                          <SortableTestQuestion
                            key={q.paperId}
                            question={q}
                            index={i}
                            totalCount={testQuestions.length}
                            onRemove={removeFromTest}
                            onEditMarks={editMarks}
                            onMoveUp={(id) => moveQuestion(id, -1)}
                            onMoveDown={(id) => moveQuestion(id, 1)}
                            isMobile
                            isAssignment={isAssignment}
                          />
                        ))}
                      </SortableContext>
                    )}
                  </PaperDropZone>

                  {/* Export Controls for Mobile */}
                  {testQuestions.length > 0 && (
                    <div className="bg-white rounded-2xl border border-gray-200/80 p-4 space-y-3 shadow-sm">
                      <button
                        type="button"
                        onClick={() => setShowPaperPreview(true)}
                        className="w-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2"
                      >
                        <Eye className="w-4 h-4" /> Preview Paper
                      </button>
                      <button
                        onClick={() => handleExport("pdf")}
                        disabled={exporting}
                        className="w-full bg-gray-900 hover:bg-black text-white font-semibold py-3 px-4 rounded-xl text-xs shadow-sm flex items-center justify-center gap-2"
                      >
                        {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                        Download Question Paper (PDF)
                      </button>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => handleExport("docx")}
                          disabled={exporting}
                          className="bg-white border border-gray-200 text-gray-800 font-semibold py-2.5 px-3 rounded-xl text-xs"
                        >
                          DOCX Paper
                        </button>
                        <button
                          onClick={() => handleExportAnswerKey("pdf")}
                          disabled={exporting}
                          className="bg-emerald-600 text-white font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5"
                        >
                          <FileKey className="w-3.5 h-3.5" /> Answer Key
                        </button>
                      </div>
                      <CheckingLinkButton test={linkTest} ensureSaved={ensureSavedForLink}
                        className="w-full bg-gray-900 active:scale-95 border border-gray-900 text-white font-semibold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition-all disabled:opacity-50" />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Mobile Floating Sticky Bar */}
        {isMobile && (
          <MobileBottomBar
            questionCount={testQuestions.length}
            totalMarks={totalMarks}
            onViewPaper={() => setMobileScreen("paper")}
            onOpenLibrary={() => setMobileScreen("library")}
            activeScreen={mobileScreen}
            isAssignment={isAssignment}
          />
        )}

        {/* Mobile Chapter Bottom Sheet Drawer */}
        <ChapterBottomSheet
          open={showChapterSheet}
          onClose={() => setShowChapterSheet(false)}
          chapterStats={chapterStats}
          selectedChapter={selectedChapter}
          onSelect={selectChapter}
          statsLoading={statsLoading}
          subject={subject}
          classGrade={classGrade}
          showAllChapters={newControls}
          showPyqChips={effSource === "all"}
        />

        {/* Drag Overlay (Smooth Ghost Preview) */}
        <DragOverlay dropAnimation={defaultDropAnimation}>
          {draggedQuestion ? (
            // Same QuestionContent as the cards (math, options, figure) — not the raw text of the row
            // No truncateAt and no small fixed height: the whole question, options and math (G5 #6).
            // pointer-events-none so the ghost never blocks the drop target under it.
            <div className="p-3 bg-white border-2 border-gray-900 rounded-xl shadow-2xl w-[min(90vw,420px)] max-h-[70vh] overflow-hidden pointer-events-none">
              <MemoQuestionBody question={draggedQuestion} />
            </div>
          ) : null}
        </DragOverlay>

        {showPaperPreview && (
          <Suspense fallback={null}>
            <LazyPaperPreviewModal
              isOpen={showPaperPreview}
              onClose={() => setShowPaperPreview(false)}
              paper={{
                id: savedPaper?.id || `builder-${classGrade}-${subject}`,
                examTitle: examTitle || `${subject} Class ${classGrade} ${isAssignment ? "Assignment" : "Test"}`,
                board: "CBSE",
                classGrade: `Class ${classGrade}`,
                subject,
                paperDate: new Date().toLocaleDateString("en-GB"),
                documentType,
                template: templateTier === "premium" ? `${colorTheme}_premium` : colorTheme,
                teacherName: teacherName || null,
                instituteName: instituteName || null,
                duration: isAssignment ? null : (duration || null),
                topic: topic || chapterName || testQuestions[0]?.chapter || null,
                logoBase64: brandingPayload().logoBase64,
                watermarkText: brandingPayload().watermarkText,
                watermarkLogo: brandingPayload().watermarkLogo,
                compactLayout,
                pdfFont,
                questions: buildQuestionsPayload(false),
              }}
              onCompactLayoutChange={(val) => {
                setCompactLayout(val);
                saveBrandingPrefs({ compactLayout: val });
              }}
              onPdfFontChange={(val) => {
                setPdfFont(val);
                saveBrandingPrefs({ pdfFont: val });
              }}
            />
          </Suspense>
        )}
      </div>
    </DndContext>
  );
}
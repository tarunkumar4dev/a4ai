import React, { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  FileKey,
  FileText,
  History,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { ApiError } from "@/lib/api";
import { insertWithBankLink } from "@/lib/ncert/bankLink";
import { downloadTestDocument, fetchQuestionsForTest, type TestQuestionData } from "@/utils/testPdfExporter";
import { type TestLinkInfo, testLinks } from "@/lib/uploadLink/testLink";
import { saveDraft } from "@/lib/testGenDraft";
import { loadBrandingPrefs } from "@/lib/paperBranding";
import {
  deleteMyTestRecord,
  fetchMyTestsPage,
  renameMyCheckerSession,
  type MyTestRecord,
  type MyTestSourceFilter,
} from "@/lib/myTestsApi";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { PaperPreviewPaper } from "@/components/preview/PaperPreviewModal";

const LazyPaperPreviewModal = lazy(() => import("@/components/preview/PaperPreviewModal"));
const CheckingLinkModal = lazy(() =>
  import("@/components/teacher/copySubmissions/CheckingLink").then((m) => ({ default: m.CheckingLinkModal })),
);

const PAGE_SIZE = 20;

const SOURCE_TABS: { id: MyTestSourceFilter; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "all", label: "All Tests", Icon: History },
  { id: "ai_generator", label: "AI Test Generator", Icon: Wand2 },
  { id: "ncert_builder", label: "NCERT Builder", Icon: BookOpen },
  { id: "test_checker", label: "Test Checker", Icon: ClipboardCheck },
];

function sourceMetaBadge(source: MyTestRecord["source"]) {
  if (source === "ncert_builder") {
    return {
      label: "NCERT Builder",
      cls: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60",
    };
  }
  if (source === "test_checker") {
    return {
      label: "Test Checker",
      cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60",
    };
  }
  return {
    label: "AI Generator",
    cls: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60",
  };
}

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export interface MyTestsViewProps {
  user: any;
  onCreateNew: () => void;
  onRecordDeleted?: (id: string) => void;
  onRecordCreated?: (row: {
    id: string;
    exam_title: string;
    board: string;
    class_grade: string;
    subject: string;
    status: string;
    total_questions: number;
    total_marks: number;
    created_at: string;
    document_type?: string;
    request_payload?: Record<string, unknown> | null;
  }) => void;
}

export default function MyTestsView({
  user,
  onCreateNew,
  onRecordDeleted,
  onRecordCreated,
}: MyTestsViewProps) {
  const navigateTo = useNavigate();
  const userId: string | undefined = user?.id;

  const [sourceFilter, setSourceFilter] = useState<MyTestSourceFilter>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "saved" | "draft">("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [datePreset, setDatePreset] = useState<"all" | "7d" | "30d" | "custom">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [items, setItems] = useState<MyTestRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingType, setDownloadingType] = useState<"paper" | "key" | "docx" | null>(null);

  // Lazy Paper Preview Modal State
  const [previewPaper, setPreviewPaper] = useState<PaperPreviewPaper | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewQuestionsLoading, setPreviewQuestionsLoading] = useState(false);
  const [previewQuestionsError, setPreviewQuestionsError] = useState<string | null>(null);
  const [previewRecord, setPreviewRecord] = useState<MyTestRecord | null>(null);

  // Checking Links for saved tests
  const [linkTest, setLinkTest] = useState<MyTestRecord | null>(null);
  const [links, setLinks] = useState<Record<string, TestLinkInfo[]>>({});

  // Two-step Delete dialog
  const [deleteTarget, setDeleteTarget] = useState<MyTestRecord | null>(null);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleting, setDeleting] = useState(false);

  // Rename dialog for Test Checker sessions
  const [renameTarget, setRenameTarget] = useState<MyTestRecord | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);

  // Debounce search input
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Apply quick date presets
  const effectiveDateFrom =
    datePreset === "7d" ? isoDateDaysAgo(7) : datePreset === "30d" ? isoDateDaysAgo(30) : datePreset === "custom" ? dateFrom : "";
  const effectiveDateTo = datePreset === "custom" ? dateTo : "";

  const loadPage = useCallback(
    async (offset: number, append: boolean) => {
      if (!userId) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setFetchError(null);
      try {
        const res = await fetchMyTestsPage({
          userId,
          source: sourceFilter,
          status: sourceFilter === "test_checker" ? "all" : statusFilter,
          search: debouncedSearch,
          dateFrom: effectiveDateFrom,
          dateTo: effectiveDateTo,
          limit: PAGE_SIZE,
          offset,
        });
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setHasMore(res.hasMore);
      } catch (err: any) {
        console.error("[a4ai] my tests load error:", err);
        setFetchError(err?.message || "Couldn't load your tests.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [userId, sourceFilter, statusFilter, debouncedSearch, effectiveDateFrom, effectiveDateTo],
  );

  useEffect(() => {
    void loadPage(0, false);
  }, [loadPage]);

  // Fetch Checking Links for visible saved tests
  useEffect(() => {
    const savedIds = items
      .filter((t) => t.source !== "test_checker" && t.status === "saved")
      .map((t) => t.id);
    if (savedIds.length === 0) return;
    testLinks(savedIds).then(setLinks).catch(() => {});
  }, [items]);

  const loadQuestionsIntoPreview = useCallback(
    async (t: MyTestRecord) => {
      const rp = (t.requestPayload && typeof t.requestPayload === "object" ? t.requestPayload : {}) as Record<string, any>;
      const prefs = loadBrandingPrefs();
      const basePaper: PaperPreviewPaper = {
        id: t.id,
        examTitle: t.title,
        board: t.board || "CBSE",
        classGrade: t.classGrade ? `Class ${t.classGrade}` : "Class 10",
        subject: t.subject || "Science",
        documentType: t.documentType,
        teacherName: rp.teacher_name || rp.teacherName || prefs.teacherName || null,
        instituteName: rp.institute_name || rp.instituteName || prefs.instituteName || null,
        compactLayout: Boolean(prefs.compactLayout),
        pdfFont: prefs.pdfFont,
        questions: [],
      };
      setPreviewRecord(t);
      setPreviewPaper(basePaper);
      setPreviewOpen(true);
      setPreviewQuestionsLoading(true);
      setPreviewQuestionsError(null);
      try {
        const qs: TestQuestionData[] = await fetchQuestionsForTest(t.id, userId);
        setPreviewPaper({ ...basePaper, questions: qs });
      } catch (err: any) {
        setPreviewQuestionsError(err?.message || "Failed to load paper questions.");
      } finally {
        setPreviewQuestionsLoading(false);
      }
    },
    [userId],
  );

  const handleDownload = async (t: MyTestRecord, format: "pdf" | "docx", isAnswerKey: boolean) => {
    setDownloadingId(t.id);
    setDownloadingType(isAnswerKey ? "key" : format === "docx" ? "docx" : "paper");
    const rp = (t.requestPayload && typeof t.requestPayload === "object" ? t.requestPayload : {}) as Record<string, any>;
    const prefs = loadBrandingPrefs();
    try {
      await downloadTestDocument({
        test: {
          id: t.id,
          exam_title: t.title,
          board: t.board,
          class_grade: t.classGrade,
          subject: t.subject,
          status: t.status,
          total_questions: t.totalQuestions,
          total_marks: t.totalMarks,
          created_at: t.createdAt,
          document_type: t.documentType,
          institute_name: rp.institute_name || rp.instituteName || prefs.instituteName || undefined,
          teacher_name:
            rp.teacher_name ||
            rp.teacherName ||
            user?.user_metadata?.full_name ||
            user?.email?.split("@")[0] ||
            "Teacher",
          compactLayout: prefs.compactLayout,
          pdfFont: prefs.pdfFont,
        },
        format,
        isAnswerKey,
        teacherId: userId,
      });
    } catch (err) {
      console.error("Download failed:", err);
      toast.error("Failed to download document. Please try again.");
    } finally {
      setDownloadingId(null);
      setDownloadingType(null);
    }
  };

  const handleDuplicate = async (t: MyTestRecord) => {
    if (!userId) {
      toast.error("Please log in to duplicate.");
      return;
    }
    const isAsg = t.documentType === "assignment";
    const copyTitle = `${t.title || (isAsg ? "Untitled Assignment" : "Untitled Test Paper")} (Copy)`;
    try {
      const qs = await fetchQuestionsForTest(t.id, userId);
      const newId = crypto.randomUUID();
      const rp = {
        ...(t.requestPayload && typeof t.requestPayload === "object" ? t.requestPayload : {}),
        source: t.source === "ncert_builder" ? "ncert_builder" : "ai_generator",
        document_type: isAsg ? "assignment" : "test",
      };
      const newRow = {
        id: newId,
        teacher_id: userId,
        exam_title: copyTitle,
        board: t.board || "CBSE",
        class_grade: t.classGrade,
        subject: t.subject,
        status: t.status === "draft" ? "draft" : "saved",
        total_questions: qs.length || t.totalQuestions || 0,
        total_marks: t.totalMarks || 0,
        request_payload: rp,
      };
      const { error: insErr } = await supabase.from("tests").insert(newRow);
      if (insErr) throw insErr;
      if (qs.length > 0) {
        const qRows = qs.map((q: any, idx: number) => ({
          test_id: newId,
          text: q.text || q.question_text || "",
          options: Array.isArray(q.options) ? q.options : [],
          correct_answer: q.correct_answer || q.correctAnswer || "",
          explanation: q.explanation || "",
          marks: q.marks || 1,
          difficulty: q.difficulty || "medium",
          chapter: q.chapter || "",
          topic: q.topic || "",
          format: q.format || "mcq",
          position: q.position || idx + 1,
          image_url: q.image_url || undefined,
          // keeps the question-bank link (migration 74) so the copy still counts for real-result difficulty
          ...(Number.isSafeInteger(q.bank_question_id) && q.bank_question_id > 0 ? { bank_question_id: q.bank_question_id } : {}),
        }));
        await insertWithBankLink((rows) => supabase.from("questions").insert(rows), qRows);
      }
      const createdAt = new Date().toISOString();
      const clonedRecord: MyTestRecord = {
        ...t,
        id: newId,
        title: copyTitle,
        createdAt,
        totalQuestions: newRow.total_questions,
        requestPayload: rp,
      };
      setItems((prev) => [clonedRecord, ...prev]);
      onRecordCreated?.({ ...newRow, created_at: createdAt, document_type: rp.document_type });
      toast.success(`Duplicated as "${copyTitle}"`);
    } catch (err) {
      console.error("Duplicate failed:", err);
      toast.error("Couldn't duplicate this paper.");
    }
  };

  const handleReopenInGenerator = async (t: MyTestRecord) => {
    if (!userId) {
      void loadQuestionsIntoPreview(t);
      return;
    }
    try {
      const qs = await fetchQuestionsForTest(t.id, userId);
      const rp = (t.requestPayload && typeof t.requestPayload === "object" ? t.requestPayload : {}) as Record<string, any>;
      const grouped = new Map<string, { topic: string; quantity: number; marks: number; difficulty: string; format: string }>();
      for (const q of qs) {
        const fmtRaw = String((q as any).format || "mcq").toLowerCase();
        const uiFmt =
          fmtRaw === "short_answer"
            ? "Short"
            : fmtRaw === "long_answer"
              ? "Long"
              : fmtRaw === "assertion_reason"
                ? "Assertion-Reason"
                : fmtRaw === "case_based"
                  ? "Case-Study"
                  : "MCQ";
        const ch = (q as any).chapter || t.subject || "General";
        const key = `${ch}::${uiFmt}`;
        const prev = grouped.get(key);
        if (prev) prev.quantity += 1;
        else grouped.set(key, { topic: ch, quantity: 1, marks: Number(q.marks) || 1, difficulty: "Medium", format: uiFmt });
      }
      const simpleData =
        grouped.size > 0
          ? Array.from(grouped.values()).map((g, i) => ({
              id: `reopen-${i + 1}`,
              topic: g.topic,
              quantity: Math.min(20, g.quantity),
              marks: Math.min(10, Math.max(1, g.marks)),
              difficulty: "Medium" as const,
              format: g.format,
            }))
          : [{ id: "reopen-1", topic: "", quantity: 5, marks: 1, difficulty: "Medium" as const, format: "MCQ" }];

      saveDraft(userId, {
        examTitle: t.title || "",
        board: t.board || "CBSE",
        classGrade: String(t.classGrade || "").startsWith("Class") ? t.classGrade : `Class ${t.classGrade}`,
        subject: t.subject || "Science",
        documentType: t.documentType,
        instituteName: rp.institute_name || rp.instituteName || "",
        teacherName: rp.teacher_name || rp.teacherName || "",
        simpleData,
      });
      navigateTo("/dashboard/test-generator?tab=ai");
    } catch {
      void loadQuestionsIntoPreview(t);
    }
  };

  const confirmDelete = async () => {
    const t = deleteTarget;
    if (!t || deleting) return;
    setDeleting(true);
    try {
      await deleteMyTestRecord(t);
      setItems((prev) => prev.filter((x) => x.id !== t.id));
      if (t.source !== "test_checker") onRecordDeleted?.(t.id);
      if (previewRecord?.id === t.id) setPreviewOpen(false);
      toast.success(`"${t.title}" deleted.`);
      setDeleteTarget(null);
      setDeleteStep(1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setItems((prev) => prev.filter((x) => x.id !== t.id));
        if (t.source !== "test_checker") onRecordDeleted?.(t.id);
        toast.info("This record was already deleted.");
        setDeleteTarget(null);
        setDeleteStep(1);
      } else if (err instanceof ApiError && err.status === 409) {
        toast.error(err.detail);
        setDeleteTarget(null);
        setDeleteStep(1);
      } else {
        toast.error(err instanceof ApiError && err.detail ? err.detail : "Delete failed. Please try again.");
      }
    } finally {
      setDeleting(false);
    }
  };

  const confirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim() || renaming) return;
    setRenaming(true);
    try {
      await renameMyCheckerSession(renameTarget.id, renameValue.trim());
      setItems((prev) => prev.map((x) => (x.id === renameTarget.id ? { ...x, title: renameValue.trim() } : x)));
      setRenameTarget(null);
      toast.success("Renamed.");
    } catch (err: any) {
      toast.error(err?.message || "Rename failed.");
    } finally {
      setRenaming(false);
    }
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "Recent";
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  };

  const hasActiveFilters =
    sourceFilter !== "all" || statusFilter !== "all" || Boolean(debouncedSearch.trim()) || datePreset !== "all";

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="glass-panel rounded-[32px] sm:rounded-[44px] p-5 sm:p-8 lg:p-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-2xl sm:text-4xl font-black text-slate-900 dark:text-white tracking-tight">
                My Tests
              </h2>
              <span className="px-3 py-1 rounded-full text-xs font-black bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                {items.length}{hasMore ? "+" : ""}
              </span>
            </div>
            <p className="text-sm text-slate-500 font-medium mt-1">
              All your AI generated papers, NCERT Builder papers, assignments, and AI Test Checker sessions in one place.
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl text-sm font-bold text-white bg-slate-900 hover:bg-indigo-600 dark:bg-white dark:text-slate-900 dark:hover:bg-indigo-500 dark:hover:text-white transition-colors shadow-sm shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Test</span>
          </button>
        </div>

        {/* Source Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-4" role="tablist" aria-label="Test sources">
          {SOURCE_TABS.map(({ id, label, Icon }) => {
            const active = sourceFilter === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSourceFilter(id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
                  active
                    ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white shadow-xs"
                    : "bg-white/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Search + Date + Status Filters */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 mb-6 p-2.5 rounded-2xl bg-slate-50/85 dark:bg-slate-900/50 border border-black/5 dark:border-white/5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by title, subject, or class..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Date range selector */}
            <div className="inline-flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Date range"
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as any)}
                className="bg-transparent focus:outline-none cursor-pointer"
              >
                <option value="all">All dates</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="custom">Custom range</option>
              </select>
            </div>

            {datePreset === "custom" && (
              <div className="flex items-center gap-1.5 text-xs">
                <input
                  type="date"
                  aria-label="From date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="To date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            )}

            {/* Saved / Draft filter (tests only) */}
            {sourceFilter !== "test_checker" && (
              <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
                {(["all", "saved", "draft"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatusFilter(s)}
                    className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${
                      statusFilter === s
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {s === "all" ? "All Status" : s === "saved" ? "PDF Ready" : "Drafts"}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* List Body */}
        {loading ? (
          <div className="space-y-3" aria-label="Loading tests" aria-busy="true">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-black/5 dark:bg-white/5 rounded-3xl animate-pulse" />
            ))}
          </div>
        ) : fetchError ? (
          <div className="text-center py-14">
            <p className="text-slate-700 dark:text-slate-300 font-bold">{fetchError}</p>
            <button
              type="button"
              onClick={() => void loadPage(0, false)}
              className="mt-3 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              Try again
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-14">
            <div className="w-16 h-16 inset-pill border-none text-slate-400 rounded-3xl flex items-center justify-center mx-auto mb-4">
              <FileText className="w-7 h-7" />
            </div>
            <p className="text-slate-600 dark:text-slate-300 font-bold text-lg">
              {hasActiveFilters ? "No matching records found" : "No tests or check sessions yet"}
            </p>
            <p className="text-slate-400 text-sm mt-1">
              {hasActiveFilters
                ? "Try clearing your filters or changing the source tab."
                : "Create an AI test, assemble one from NCERT Builder, or check answer sheets to see them here."}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSourceFilter("all");
                  setStatusFilter("all");
                  setSearchInput("");
                  setDatePreset("all");
                }}
                className="mt-4 px-4 py-2 text-xs font-bold text-indigo-600 hover:underline"
              >
                Reset filters
              </button>
            ) : (
              <button
                type="button"
                onClick={onCreateNew}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
              >
                <Sparkles className="w-3.5 h-3.5" /> Create First Test
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3 sm:space-y-4">
            {items.map((t) => {
              const badge = sourceMetaBadge(t.source);
              const isChecker = t.source === "test_checker";
              const isAsg = t.documentType === "assignment";

              return (
                <div
                  key={`${t.source}-${t.id}`}
                  data-testid="my-test-row"
                  className="flex flex-col gap-3.5 p-4 sm:p-5 rounded-3xl bg-white/65 dark:bg-slate-800/50 border border-black/5 dark:border-white/10 hover:bg-white dark:hover:bg-slate-800/80 transition-all shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                      <div
                        className="p-3 rounded-2xl inset-pill border-none shrink-0"
                        style={{ color: "var(--theme-start)" }}
                      >
                        {isChecker ? <ClipboardCheck className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <h4 className="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg break-words">
                            {t.title}
                          </h4>
                          <span className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {isAsg && (
                            <span
                              data-testid="assignment-badge"
                              className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-300/80"
                            >
                              Assignment
                            </span>
                          )}
                          {!isChecker && t.status === "saved" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300/60">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              PDF Ready
                            </span>
                          )}
                          {!isChecker && t.status !== "saved" && (
                            <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              {t.status}
                            </span>
                          )}
                          {isChecker && t.rubricStatus === "failed" && (
                            <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                              Scheme Failed
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium">
                          {isChecker
                            ? [
                                t.classGrade ? `Class ${t.classGrade}` : null,
                                t.subject || null,
                                `${t.checkedCount ?? 0}/${t.sheetTotal ?? 0} checked`,
                                t.totalMarks ? `${t.totalMarks} marks` : null,
                                formatDate(t.createdAt),
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : [
                                t.classGrade ? `Class ${t.classGrade}` : null,
                                t.subject,
                                t.board,
                                formatDate(t.createdAt),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                        </p>
                      </div>
                    </div>

                    {!isChecker && t.totalQuestions > 0 && (
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300 inset-pill border-none px-3 py-1.5 rounded-2xl shrink-0">
                        {isAsg ? `${t.totalQuestions}Q` : `${t.totalQuestions}Q · ${t.totalMarks}M`}
                      </span>
                    )}
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap pt-2.5 border-t border-slate-100 dark:border-slate-700/50">
                    {isChecker ? (
                      <>
                        <button
                          type="button"
                          onClick={() => navigateTo(`/dashboard/test-generator?tab=check&session=${t.id}`)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-indigo-600 transition-colors"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          <span>Open Check Session</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(t);
                            setRenameValue(t.title);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-200"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Rename</span>
                        </button>
                        {!t.assignmentId && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteStep(1);
                              setDeleteTarget(t);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200/70"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void loadQuestionsIntoPreview(t)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-200"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          disabled={downloadingId === t.id}
                          onClick={() => void handleDownload(t, "pdf", false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60 hover:bg-indigo-100 disabled:opacity-50"
                        >
                          {downloadingId === t.id && downloadingType === "paper" ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>Paper PDF</span>
                        </button>
                        <button
                          type="button"
                          disabled={downloadingId === t.id}
                          onClick={() => void handleDownload(t, "pdf", true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          {downloadingId === t.id && downloadingType === "key" ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileKey className="w-3.5 h-3.5" />
                          )}
                          <span>Answer Key</span>
                        </button>
                        <button
                          type="button"
                          disabled={downloadingId === t.id}
                          onClick={() => void handleDownload(t, "docx", false)}
                          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/60 hover:bg-blue-100 disabled:opacity-50"
                        >
                          {downloadingId === t.id && downloadingType === "docx" ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileText className="w-3.5 h-3.5" />
                          )}
                          <span>DOCX</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateTo(`/dashboard/test-generator?tab=check&test=${t.id}`)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-gray-900 text-white hover:bg-gray-800"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Check copies</span>
                        </button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label="More actions"
                              data-testid="test-more"
                              className="inline-flex items-center justify-center min-w-[40px] px-3 py-2 rounded-xl text-sm font-black bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:bg-slate-200"
                            >
                              ⋯
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => void handleReopenInGenerator(t)}>
                              <Pencil className="w-3.5 h-3.5 mr-2" /> Reopen in Generator
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => void handleDuplicate(t)}>
                              <Copy className="w-3.5 h-3.5 mr-2" /> Duplicate / Clone
                            </DropdownMenuItem>
                            {t.status === "saved" && (
                              <DropdownMenuItem onSelect={() => setLinkTest(t)}>
                                <Link2 className="w-3.5 h-3.5 mr-2" />{" "}
                                {links[t.id]?.length ? "Checking Link ✓" : "Checking Link"}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              data-testid="test-delete"
                              onSelect={() => {
                                setDeleteStep(1);
                                setDeleteTarget(t);
                              }}
                              className="text-red-600 focus:text-red-700 focus:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5 mr-2" /> Delete test
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {hasMore && (
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadPage(items.length, true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-50 shadow-xs"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loadingMore ? "Loading more..." : "Load more tests"}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* High-Performance Progressive Paper Preview */}
      {previewOpen && (
        <Suspense fallback={null}>
          <LazyPaperPreviewModal
            isOpen={previewOpen}
            onClose={() => setPreviewOpen(false)}
            paper={previewPaper}
            loadingQuestions={previewQuestionsLoading}
            questionsError={previewQuestionsError}
            onRetryQuestions={previewRecord ? () => void loadQuestionsIntoPreview(previewRecord) : undefined}
          />
        </Suspense>
      )}

      {/* Checking Link Modal */}
      {linkTest && (
        <Suspense fallback={null}>
          <CheckingLinkModal
            open={!!linkTest}
            onOpenChange={(o) => {
              if (!o) setLinkTest(null);
            }}
            test={{
              id: linkTest.id,
              title: linkTest.title,
              subject: linkTest.subject,
              class_grade: linkTest.classGrade,
              board: linkTest.board,
              total_marks: linkTest.totalMarks,
              document_type: linkTest.documentType,
            }}
            links={links[linkTest.id] || []}
            onLinked={(l) =>
              setLinks((m) => ({
                ...m,
                [linkTest.id]: [l, ...(m[linkTest.id] || []).filter((x) => x.assignmentId !== l.assignmentId)],
              }))
            }
          />
        </Suspense>
      )}

      {/* Rename Check Session Modal */}
      <AlertDialog
        open={!!renameTarget}
        onOpenChange={(o) => {
          if (!o && !renaming) setRenameTarget(null);
        }}
      >
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Rename check session</AlertDialogTitle>
          </AlertDialogHeader>
          <form onSubmit={confirmRename} className="space-y-4">
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={200}
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium"
            />
            <AlertDialogFooter>
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
                className="min-h-[40px] px-4 rounded-xl text-sm font-bold bg-slate-100 text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renaming || !renameValue.trim()}
                className="min-h-[40px] px-4 rounded-xl text-sm font-bold bg-slate-900 text-white disabled:opacity-50"
              >
                {renaming ? "Saving..." : "Save"}
              </button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      {/* Two-step Delete Confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(o) => {
          if (!o && !deleting) {
            setDeleteTarget(null);
            setDeleteStep(1);
          }
        }}
      >
        <AlertDialogContent data-testid="delete-test-dialog" className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteStep === 1 ? "Delete this record?" : "Are you sure?"}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {deleteStep === 1 ? (
                <>“{deleteTarget?.title}” will be removed from My Tests.</>
              ) : (
                <>
                  “{deleteTarget?.title}” will be <b>permanently deleted</b>. This cannot be undone.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <button
              type="button"
              onClick={() => {
                if (!deleting) {
                  setDeleteTarget(null);
                  setDeleteStep(1);
                }
              }}
              disabled={deleting}
              className="min-h-[44px] px-5 rounded-xl text-sm font-bold bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 disabled:opacity-50"
            >
              {deleteStep === 1 ? "Cancel" : "No, keep it"}
            </button>
            {deleteStep === 1 ? (
              <button
                type="button"
                data-testid="delete-test-next"
                onClick={() => setDeleteStep(2)}
                className="min-h-[44px] px-5 rounded-xl text-sm font-bold text-white bg-red-600 hover:bg-red-700"
              >
                Delete
              </button>
            ) : (
              <button
                type="button"
                data-testid="delete-test-confirm"
                onClick={() => void confirmDelete()}
                disabled={deleting}
                className="min-h-[44px] px-5 rounded-xl text-sm font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 inline-flex items-center gap-2"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deleting ? "Deleting..." : "Yes, delete permanently"}</span>
              </button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

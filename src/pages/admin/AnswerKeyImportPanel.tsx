import { Fragment, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileJson,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  buildRejectedRecordsReport,
  executeAnswerKeyBatchImport,
  parseAnswerKeyFileJson,
  previewAnswerKeysAgainstDb,
  validateAndBuildImportPreview,
  type AnswerKeyBatchMetadata,
  type AnswerKeyImportSummary,
  type AnswerKeyPreviewRow,
  type ImportExecutionResult,
  type NormalizedAnswerKeyRecord,
} from "@/lib/answerKeyImport";

type StatusFilter = "all" | "importable" | "conflict" | "review" | "invalid";

interface DbAnswerKeyOverview {
  total_keys: number;
  verified_keys: number;
  model_generated_keys: number;
  review_required_keys: number;
  recent_batches: Array<{
    id: string;
    source_batch_id: string | null;
    class_grade: string | null;
    subject: string | null;
    chapter: string | null;
    total_records: number;
    inserted_count: number;
    overwritten_count: number;
    skipped_count: number;
    rejected_count: number;
    overwrite_mode: boolean;
    created_at: string;
  }>;
}

function StatusBadge({ status, reviewRequired }: { status: AnswerKeyPreviewRow["importStatus"]; reviewRequired: boolean }) {
  if (status === "importable") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
        {reviewRequired ? "Importable (Review)" : "Importable"}
      </Badge>
    );
  }
  if (status === "conflict") {
    return <Badge className="bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-100">Existing key</Badge>;
  }
  if (status === "duplicate") {
    return <Badge variant="destructive">Duplicate ID</Badge>;
  }
  if (status === "unknown") {
    return <Badge variant="destructive">Unknown ID</Badge>;
  }
  return <Badge variant="destructive">Invalid</Badge>;
}

function SummaryCard({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "green" | "amber" | "red" | "blue";
}) {
  const palette: Record<string, string> = {
    default: "border-slate-200 bg-white text-slate-900",
    green: "border-emerald-200 bg-emerald-50/70 text-emerald-900",
    amber: "border-amber-200 bg-amber-50/70 text-amber-900",
    red: "border-rose-200 bg-rose-50/70 text-rose-900",
    blue: "border-sky-200 bg-sky-50/70 text-sky-900",
  };
  return (
    <div className={`rounded-xl border px-3.5 py-2.5 ${palette[tone]}`}>
      <p className="text-[11.5px] font-semibold uppercase tracking-[0.04em] opacity-75">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

export default function AnswerKeyImportPanel() {
  const [adminChecked, setAdminChecked] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<string>("none");
  const [statsLoading, setStatsLoading] = useState(false);
  const [dbStats, setDbStats] = useState<DbAnswerKeyOverview | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<AnswerKeyBatchMetadata | null>(null);
  const [metaWarnings, setMetaWarnings] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<AnswerKeyPreviewRow[]>([]);
  const [summary, setSummary] = useState<AnswerKeyImportSummary | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [filterStatus, setFilterStatus] = useState<StatusFilter>("all");
  const [searchText, setSearchText] = useState("");
  const [expandedRowIdx, setExpandedRowIdx] = useState<number | null>(null);

  const [skipInvalid, setSkipInvalid] = useState(true);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [importResult, setImportResult] = useState<ImportExecutionResult | null>(null);
  const [verifyingBatchIds, setVerifyingBatchIds] = useState(false);

  const loadAdminOverview = async () => {
    setStatsLoading(true);
    try {
      const { data, error } = await supabase.rpc("get_my_answer_key_admin_status");
      if (error || !data || typeof data !== "object") {
        setIsPlatformAdmin(false);
        setAdminChecked(true);
        return;
      }
      const st = data as { authorized?: boolean; role?: string };
      const authorized = st.authorized === true;
      setIsPlatformAdmin(authorized);
      setAdminRole(st.role ?? "none");
      setAdminChecked(true);

      if (authorized) {
        const statsRes = await supabase.rpc("admin_get_ncert_answer_key_stats");
        if (!statsRes.error && statsRes.data && typeof statsRes.data === "object") {
          setDbStats(statsRes.data as DbAnswerKeyOverview);
        }
      }
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    void loadAdminOverview();
  }, []);

  const handleJsonFile = async (file: File | undefined | null) => {
    if (!file) return;
    setFileName(file.name);
    setParseError(null);
    setImportResult(null);
    setConfirmOpen(false);
    setExpandedRowIdx(null);

    try {
      const text = await file.text();
      const parsed = parseAnswerKeyFileJson(text);
      if (!parsed.ok || !parsed.metadata) {
        setParseError(parsed.error ?? "Invalid JSON file.");
        setMetadata(null);
        setPreviewRows([]);
        setSummary(null);
        return;
      }

      setMetadata(parsed.metadata);
      setMetaWarnings(parsed.metadataWarnings);
      setPreviewLoading(true);

      const candidateIds = parsed.records
        .map((r) => Number(r?.question_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0);

      const { dbQuestionsById, existingKeysById } = await previewAnswerKeysAgainstDb(supabase, candidateIds);
      const preview = validateAndBuildImportPreview(parsed.records, dbQuestionsById, existingKeysById, parsed.metadata);
      setPreviewRows(preview.rows);
      setSummary(preview.summary);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Failed to inspect JSON against database.");
      setPreviewRows([]);
      setSummary(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return previewRows.filter((row) => {
      if (filterStatus === "importable" && row.importStatus !== "importable") return false;
      if (filterStatus === "conflict" && row.importStatus !== "conflict") return false;
      if (filterStatus === "review" && !row.reviewRequired) return false;
      if (filterStatus === "invalid" && row.isValid) return false;
      if (!q) return true;
      const hay = [
        row.questionId ?? "",
        row.dbQuestion?.question_text ?? "",
        row.normalized?.correct_answer ?? String(row.raw?.correct_answer ?? ""),
        row.normalized?.answer_type ?? String(row.raw?.answer_type ?? ""),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [previewRows, filterStatus, searchText]);

  const recordsToCommit: NormalizedAnswerKeyRecord[] = useMemo(() => {
    return previewRows
      .filter((r) => r.isValid && r.normalized && (overwriteExisting || !r.hasConflict))
      .map((r) => r.normalized!);
  }, [previewRows, overwriteExisting]);

  const plannedCounts = useMemo(() => {
    let toInsert = 0;
    let toOverwrite = 0;
    let toSkipExisting = 0;
    let toReject = 0;
    for (const r of previewRows) {
      if (!r.isValid) {
        toReject++;
      } else if (r.hasConflict) {
        if (overwriteExisting) toOverwrite++;
        else toSkipExisting++;
      } else {
        toInsert++;
      }
    }
    return { toInsert, toOverwrite, toSkipExisting, toReject };
  }, [previewRows, overwriteExisting]);

  const handleConfirmImport = async () => {
    if (!metadata || recordsToCommit.length === 0) return;
    if (!skipInvalid && plannedCounts.toReject > 0) {
      setParseError(
        `${plannedCounts.toReject} invalid record(s) found and "Skip invalid records" is unchecked. Fix or enable skipping invalid records first.`,
      );
      setConfirmOpen(false);
      return;
    }

    setConfirmOpen(false);
    setImporting(true);
    setProgressDone(0);
    setProgressTotal(recordsToCommit.length);
    setImportResult(null);

    try {
      const result = await executeAnswerKeyBatchImport(supabase, metadata, recordsToCommit, {
        overwrite: overwriteExisting,
        chunkSize: 50,
        onProgress: (done, total) => {
          setProgressDone(done);
          setProgressTotal(total);
        },
      });
      setImportResult(result);

      // Re-fetch DB preview & overview stats immediately so UI reflects exact live DB state
      const candidateIds = previewRows
        .map((r) => r.questionId)
        .filter((x): x is number => typeof x === "number");
      const [{ dbQuestionsById, existingKeysById }] = await Promise.all([
        previewAnswerKeysAgainstDb(supabase, candidateIds),
        loadAdminOverview(),
      ]);
      const refreshed = validateAndBuildImportPreview(
        previewRows.map((r) => r.raw),
        dbQuestionsById,
        existingKeysById,
        metadata,
      );
      setPreviewRows(refreshed.rows);
      setSummary(refreshed.summary);
    } catch (err) {
      setImportResult({
        ok: false,
        batchIds: [],
        totalSubmitted: 0,
        insertedCount: 0,
        overwrittenCount: 0,
        skippedCount: 0,
        rejectedCount: recordsToCommit.length,
        rejectedRecords: [],
        errorMessage: err instanceof Error ? err.message : "Unexpected import error",
      });
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadRejected = () => {
    const json = buildRejectedRecordsReport(previewRows, importResult?.rejectedRecords ?? []);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rejected_answer_keys_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyNonReviewImported = async () => {
    const eligibleIds = previewRows
      .filter((r) => r.existingKey && !r.existingKey.review_required && r.existingKey.verification_status === "model_generated")
      .map((r) => r.existingKey!.question_id);
    if (eligibleIds.length === 0) return;

    setVerifyingBatchIds(true);
    try {
      const { error } = await supabase.rpc("admin_set_ncert_answer_key_verification", {
        p_question_ids: eligibleIds,
        p_verification_status: "verified",
        p_review_required: false,
        p_review_reason: null,
      });
      if (!error && metadata) {
        const candidateIds = previewRows.map((r) => r.questionId).filter((x): x is number => typeof x === "number");
        const [{ dbQuestionsById, existingKeysById }] = await Promise.all([
          previewAnswerKeysAgainstDb(supabase, candidateIds),
          loadAdminOverview(),
        ]);
        const refreshed = validateAndBuildImportPreview(
          previewRows.map((r) => r.raw),
          dbQuestionsById,
          existingKeysById,
          metadata,
        );
        setPreviewRows(refreshed.rows);
        setSummary(refreshed.summary);
      }
    } finally {
      setVerifyingBatchIds(false);
    }
  };

  if (!adminChecked || statsLoading) {
    return (
      <Card className="border-2">
        <CardContent className="flex items-center gap-3 py-10 text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin" />
          Checking platform administrator permissions…
        </CardContent>
      </Card>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <Card className="border-2 border-amber-200 bg-amber-50/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-amber-950">
            <ShieldAlert className="h-5 w-5 text-amber-700" />
            Platform Administrator Access Required
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-amber-900">
          <p>
            Importing or modifying global NCERT answer keys requires a platform administrator profile (
            <code>profiles.role = 'admin'</code>). Your current profile role is <code>{adminRole}</code>.
          </p>
          <p className="text-xs text-amber-800">
            Students, teachers, and institute admins cannot read unsubmitted keys directly or modify the shared NCERT key bank.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Live DB Overview Header */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Stored Answer Keys" value={dbStats?.total_keys ?? 0} tone="blue" />
        <SummaryCard label="Verified (Coin Eligible)" value={dbStats?.verified_keys ?? 0} tone="green" />
        <SummaryCard label="AI Model Generated" value={dbStats?.model_generated_keys ?? 0} tone="default" />
        <SummaryCard label="Flagged Review Required" value={dbStats?.review_required_keys ?? 0} tone="amber" />
      </div>

      {/* Upload & File Metadata Card */}
      <Card className="border-2">
        <CardHeader className="flex flex-row items-center justify-between gap-4 bg-slate-50/80">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileJson className="h-5 w-5 text-indigo-700" />
              NCERT Answer-Key JSON Importer
            </CardTitle>
            <p className="mt-1 text-xs text-slate-600">
              Validates externally generated answer-key batches against live <code>ncert_questions</code> without modifying original questions.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadAdminOverview()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh DB stats
          </Button>
        </CardHeader>
        <CardContent className="space-y-4 pt-5">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 px-6 py-8 text-center transition hover:border-indigo-400 hover:bg-indigo-50/30">
            <Upload className="h-8 w-8 text-indigo-600" />
            <p className="mt-2 text-sm font-semibold text-slate-800">
              {fileName ? `Selected: ${fileName}` : "Select or drop answers_batch*.json"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Zero LLM calls · Preview diff runs before any database write · Existing keys are skipped by default
            </p>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                void handleJsonFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>

          {previewLoading && (
            <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
              <Loader2 className="h-4 w-4 animate-spin" />
              Matching JSON records against live NCERT database and checking existing answer keys…
            </div>
          )}

          {parseError && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <span>{parseError}</span>
            </div>
          )}

          {metadata && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <span><strong>Class:</strong> {String(metadata.class ?? "—")}</span>
                <span><strong>Subject:</strong> {String(metadata.subject ?? "—")}</span>
                <span><strong>Chapter:</strong> {String(metadata.chapter ?? "—")}</span>
                <span><strong>Batch ID:</strong> {String(metadata.batch_id ?? "—")}</span>
                <span><strong>Declared count:</strong> {String(metadata.questions_processed ?? "—")}</span>
              </div>
              {metaWarnings.length > 0 && (
                <p className="mt-1.5 text-amber-800">
                  <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                  {metaWarnings.join(" · ")}
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 9 Required Summary Cards + Controls + Preview Table */}
      {summary && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
            <SummaryCard label="Total records in file" value={summary.totalRecords} />
            <SummaryCard label="Valid records" value={summary.validRecords} tone="green" />
            <SummaryCard label="Invalid records" value={summary.invalidRecords} tone={summary.invalidRecords > 0 ? "red" : "default"} />
            <SummaryCard label="Matched questions" value={summary.matchedQuestions} tone="blue" />
            <SummaryCard label="Unknown IDs" value={summary.unknownIds} tone={summary.unknownIds > 0 ? "red" : "default"} />
            <SummaryCard label="Duplicate IDs" value={summary.duplicateIds} tone={summary.duplicateIds > 0 ? "red" : "default"} />
            <SummaryCard label="Existing answer keys" value={summary.existingKeys} tone={summary.existingKeys > 0 ? "amber" : "default"} />
            <SummaryCard label="Review-required" value={summary.reviewRequiredRecords} tone={summary.reviewRequiredRecords > 0 ? "amber" : "default"} />
            <SummaryCard label="Importable records" value={overwriteExisting ? summary.importableRecords + summary.existingKeys : summary.importableRecords} tone="green" />
          </div>

          {/* Import Safety Controls */}
          <Card className="border-2">
            <CardContent className="space-y-4 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-2 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={skipInvalid}
                      onChange={(e) => setSkipInvalid(e.target.checked)}
                      className="h-4 w-4 rounded accent-indigo-700"
                    />
                    <span>Skip invalid / unknown / duplicate records during batch import</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={overwriteExisting}
                      onChange={(e) => setOverwriteExisting(e.target.checked)}
                      className="h-4 w-4 rounded accent-amber-700"
                    />
                    <span className="font-medium text-amber-900">
                      Explicit overwrite mode (OFF by default — when disabled, {summary.existingKeys} existing key(s) will be safely skipped)
                    </span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(plannedCounts.toReject > 0 || (importResult?.rejectedCount ?? 0) > 0) && (
                    <Button variant="outline" size="sm" onClick={handleDownloadRejected}>
                      <Download className="mr-1.5 h-4 w-4" />
                      Download Rejected JSON
                    </Button>
                  )}
                  <Button
                    disabled={importing || recordsToCommit.length === 0 || (!skipInvalid && plannedCounts.toReject > 0)}
                    onClick={() => setConfirmOpen(true)}
                  >
                    <Database className="mr-1.5 h-4 w-4" />
                    Import {recordsToCommit.length} Record(s)
                  </Button>
                </div>
              </div>

              {confirmOpen && (
                <div role="dialog" aria-label="Confirm database import" className="rounded-xl border-2 border-indigo-200 bg-indigo-50/70 p-4">
                  <p className="text-sm font-bold text-indigo-950">Confirm NCERT Answer-Key Import</p>
                  <p className="mt-1 text-xs text-indigo-900">
                    This will write to <code>public.ncert_question_answer_keys</code> and log a batch row in <code>ncert_answer_key_batches</code>.
                    <strong> Original <code>ncert_questions</code> rows will NOT be modified.</strong>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4 text-xs font-semibold text-indigo-950">
                    <span>New inserts: {plannedCounts.toInsert}</span>
                    <span>Overwrites: {plannedCounts.toOverwrite}</span>
                    <span>Existing skipped: {plannedCounts.toSkipExisting}</span>
                    <span>Invalid skipped/rejected: {plannedCounts.toReject}</span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" onClick={() => void handleConfirmImport()}>
                      Confirm & Commit Batch
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirmOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {importing && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium text-slate-700">
                    <span>Uploading batch chunks to database…</span>
                    <span>{progressDone} / {progressTotal}</span>
                  </div>
                  <Progress value={progressTotal > 0 ? Math.round((progressDone / progressTotal) * 100) : 0} className="h-2" />
                </div>
              )}

              {importResult && (
                <div
                  role="status"
                  className={`rounded-xl border px-4 py-3 text-sm ${
                    importResult.ok ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-rose-200 bg-rose-50 text-rose-950"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold">
                      {importResult.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <XCircle className="h-4 w-4 text-rose-700" />}
                      {importResult.ok
                        ? `Import complete (${importResult.insertedCount} inserted, ${importResult.overwrittenCount} overwritten, ${importResult.skippedCount} skipped, ${importResult.rejectedCount} rejected)`
                        : `Import halted: ${importResult.errorMessage ?? "Unknown error"}`}
                    </span>
                    {previewRows.some(
                      (r) => r.existingKey && !r.existingKey.review_required && r.existingKey.verification_status === "model_generated",
                    ) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={verifyingBatchIds}
                        onClick={() => void handleVerifyNonReviewImported()}
                      >
                        <ShieldCheck className="mr-1.5 h-4 w-4 text-emerald-700" />
                        {verifyingBatchIds ? "Verifying…" : "Mark Non-Review Keys Verified"}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Filter Bar + Preview Table */}
          <Card className="border-2">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">Preview Table ({filteredRows.length} shown)</CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ["all", `All (${previewRows.length})`],
                    ["importable", `Importable (${summary.importableRecords})`],
                    ["conflict", `Existing (${summary.existingKeys})`],
                    ["review", `Review (${summary.reviewRequiredRecords})`],
                    ["invalid", `Invalid (${summary.invalidRecords})`],
                  ] as const
                ).map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={filterStatus === key ? "default" : "outline"}
                    onClick={() => setFilterStatus(key)}
                  >
                    {label}
                  </Button>
                ))}
                <Input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filter by ID or text…"
                  className="h-8 w-48"
                />
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="min-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-600">
                    <th className="p-2">Inspect</th>
                    <th className="p-2">Question ID</th>
                    <th className="p-2">Question Text</th>
                    <th className="p-2">Type</th>
                    <th className="p-2">Original Options</th>
                    <th className="p-2">AI Correct Answer</th>
                    <th className="p-2">Option</th>
                    <th className="p-2">Confidence</th>
                    <th className="p-2">Verification</th>
                    <th className="p-2">Review</th>
                    <th className="p-2">Import Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => {
                    const isOpen = expandedRowIdx === row.index;
                    return (
                      <Fragment key={row.index}>
                        <tr
                          className={`border-b border-slate-100 hover:bg-slate-50/80 ${isOpen ? "bg-indigo-50/40" : ""}`}
                        >
                          <td className="p-2">
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() => setExpandedRowIdx(isOpen ? null : row.index)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                              title="Inspect original question & proposed answer"
                            >
                              {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            </button>
                          </td>
                          <td className="p-2 font-mono font-semibold">{row.questionId ?? "—"}</td>
                          <td className="max-w-[240px] truncate p-2" title={row.dbQuestion?.question_text ?? ""}>
                            {row.dbQuestion?.question_text ?? <span className="italic text-rose-700">Not found in NCERT DB</span>}
                          </td>
                          <td className="p-2">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">
                              {row.normalized?.answer_type ?? String(row.raw.answer_type ?? "—")}
                            </span>
                            {row.dbQuestion?.question_type && (
                              <span className="ml-1 text-[10.5px] text-slate-500">({row.dbQuestion.question_type})</span>
                            )}
                          </td>
                          <td className="max-w-[160px] truncate p-2 text-slate-600">
                            {row.dbQuestion?.options?.length ? row.dbQuestion.options.join(" | ") : "—"}
                          </td>
                          <td className="max-w-[220px] truncate p-2" title={String(row.raw.correct_answer ?? "")}>
                            {String(row.raw.correct_answer ?? "—")}
                          </td>
                          <td className="p-2 font-mono">{row.normalized?.correct_option ?? String(row.raw.correct_option ?? "—")}</td>
                          <td className="p-2 tabular-nums">
                            {row.normalized?.confidence != null ? row.normalized.confidence.toFixed(2) : String(row.raw.confidence ?? "—")}
                          </td>
                          <td className="p-2">{row.normalized?.verification_status ?? String(row.raw.verification_status ?? "—")}</td>
                          <td className="p-2">
                            {row.reviewRequired ? (
                              <span className="font-semibold text-amber-800">Required</span>
                            ) : (
                              <span className="text-slate-500">OK</span>
                            )}
                          </td>
                          <td className="p-2">
                            <StatusBadge status={row.importStatus} reviewRequired={row.reviewRequired} />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr key={`exp-${row.index}`} className="border-b border-slate-200 bg-slate-50/70">
                            <td colSpan={11} className="p-4">
                              <div className="grid gap-4 md:grid-cols-2">
                                <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                                    Original NCERT Question (Preserved Unchanged)
                                  </p>
                                  {row.dbQuestion ? (
                                    <div className="mt-2 space-y-2 text-xs text-slate-800">
                                      <p className="text-[11px] text-slate-500">
                                        Class {row.dbQuestion.class_grade} · {row.dbQuestion.subject} · {row.dbQuestion.chapter} · #{row.dbQuestion.question_number ?? row.dbQuestion.id}
                                      </p>
                                      <p className="whitespace-pre-wrap text-sm leading-relaxed">{row.dbQuestion.question_text}</p>
                                      {row.dbQuestion.options.length > 0 && (
                                        <ul className="list-disc pl-5 text-xs">
                                          {row.dbQuestion.options.map((opt, idx) => (
                                            <li key={idx}>
                                              <strong>{String.fromCharCode(65 + idx)})</strong> {opt}
                                            </li>
                                          ))}
                                        </ul>
                                      )}
                                      <div className="rounded bg-slate-50 p-2 text-[11px] text-slate-600">
                                        <strong>Existing <code>ncert_questions.answer</code>:</strong>{" "}
                                        {row.dbQuestion.existing_bank_answer ?? "NULL"}
                                      </div>
                                    </div>
                                  ) : (
                                    <p className="mt-2 text-xs text-rose-700">Question ID {row.questionId ?? "invalid"} does not exist in <code>ncert_questions</code>.</p>
                                  )}
                                </div>

                                <div className="rounded-lg border border-indigo-200 bg-white p-3.5">
                                  <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">
                                    Proposed Imported Answer Key
                                  </p>
                                  <div className="mt-2 space-y-2 text-xs text-slate-800">
                                    <p><strong>Answer:</strong> {String(row.raw.correct_answer ?? "—")}</p>
                                    {Array.isArray(row.raw.accepted_answers) && row.raw.accepted_answers.length > 0 && (
                                      <p><strong>Accepted variants:</strong> {(row.raw.accepted_answers as string[]).join(" | ")}</p>
                                    )}
                                    {typeof row.raw.unit === "string" || row.raw.tolerance != null ? (
                                      <p>
                                        <strong>Unit / Tolerance:</strong> {String(row.raw.unit ?? "—")} / ±{String(row.raw.tolerance ?? 0)}
                                      </p>
                                    ) : null}
                                    {typeof row.raw.explanation === "string" && row.raw.explanation.trim() ? (
                                      <p><strong>Explanation:</strong> {row.raw.explanation}</p>
                                    ) : null}
                                    {Array.isArray(row.raw.solution_steps) && row.raw.solution_steps.length > 0 && (
                                      <div>
                                        <strong>Solution Steps:</strong>
                                        <ol className="mt-1 list-decimal pl-5">
                                          {(row.raw.solution_steps as string[]).map((s, i) => (
                                            <li key={i}>{s}</li>
                                          ))}
                                        </ol>
                                      </div>
                                    )}
                                    {Array.isArray(row.raw.marking_points) && row.raw.marking_points.length > 0 && (
                                      <div>
                                        <strong>Marking Points:</strong>
                                        <ul className="mt-1 list-disc pl-5">
                                          {(row.raw.marking_points as string[]).map((m, i) => (
                                            <li key={i}>{m}</li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                    {row.reviewRequired && (
                                      <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-900">
                                        <strong>Review reason:</strong> {String(row.raw.review_reason ?? "Flagged review_required (0 automatic coins)")}
                                      </div>
                                    )}
                                    {row.errors.length > 0 && (
                                      <div className="rounded border border-rose-200 bg-rose-50 p-2 text-rose-900">
                                        <strong>Validation errors:</strong> {row.errors.join("; ")}
                                      </div>
                                    )}
                                    {row.warnings.length > 0 && (
                                      <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-900">
                                        <Info className="mr-1 inline h-3.5 w-3.5" />
                                        {row.warnings.join("; ")}
                                      </div>
                                    )}
                                    {row.existingKey && (
                                      <div className="rounded border border-amber-300 bg-amber-50/70 p-2 text-amber-950">
                                        <strong>Existing Stored Key ({row.existingKey.verification_status}):</strong>{" "}
                                        {row.existingKey.correct_answer}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* Recent Import Batches Log */}
      {dbStats && dbStats.recent_batches.length > 0 && (
        <Card className="border">
          <CardHeader>
            <CardTitle className="text-base">Recent Answer-Key Import Batches</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                  <th className="p-2">When</th>
                  <th className="p-2">Scope</th>
                  <th className="p-2">Source Batch</th>
                  <th className="p-2">Inserted</th>
                  <th className="p-2">Overwritten</th>
                  <th className="p-2">Skipped</th>
                  <th className="p-2">Rejected</th>
                </tr>
              </thead>
              <tbody>
                {dbStats.recent_batches.map((b) => (
                  <tr key={b.id} className="border-b border-slate-100">
                    <td className="p-2 text-slate-600">{new Date(b.created_at).toLocaleString()}</td>
                    <td className="p-2">Class {b.class_grade ?? "?"} · {b.subject ?? "?"} · {b.chapter ?? "?"}</td>
                    <td className="p-2 font-mono text-[11px]">{b.source_batch_id ?? b.id.slice(0, 8)}</td>
                    <td className="p-2 font-semibold text-emerald-700">{b.inserted_count}</td>
                    <td className="p-2 font-semibold text-amber-700">{b.overwritten_count}</td>
                    <td className="p-2 text-slate-600">{b.skipped_count}</td>
                    <td className="p-2 text-rose-700">{b.rejected_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

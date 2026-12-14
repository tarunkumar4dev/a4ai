import { supabase } from "@/lib/supabaseClient";
import { DELIVERED_TESTS_FILTER } from "@/lib/paperQuality";
import { isAssignmentDocument } from "@/lib/documentContract";
import { api } from "@/lib/api";
import { deleteCheckSession, renameCheckSession } from "@/components/checker/copyCheckerApi";

export type MyTestSource = "ai_generator" | "ncert_builder" | "test_checker";
export type MyTestSourceFilter = "all" | MyTestSource;

export interface MyTestRecord {
  id: string;
  source: MyTestSource;
  title: string;
  board: string;
  classGrade: string;
  subject: string;
  status: string;
  totalQuestions: number;
  totalMarks: number;
  createdAt: string;
  documentType: "test" | "assignment";
  requestPayload?: Record<string, unknown> | null;
  // Test Checker fields when source === "test_checker"
  rubricStatus?: string | null;
  checkerSource?: string | null;
  assignmentId?: string | null;
  checkedCount?: number;
  sheetTotal?: number;
}

export interface FetchMyTestsParams {
  userId: string;
  source?: MyTestSourceFilter;
  status?: "all" | "saved" | "draft";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface FetchMyTestsResult {
  items: MyTestRecord[];
  hasMore: boolean;
  usedRpc: boolean;
}

/** Determine whether a `tests` table row came from NCERT Builder or AI Generator without mutating legacy rows. */
export function inferTestSource(row: {
  class_grade?: string | null;
  cbse_pattern?: boolean | null;
  request_payload?: Record<string, unknown> | null;
}): "ai_generator" | "ncert_builder" {
  const rawSource = String(row.request_payload?.source || "").trim().toLowerCase();
  if (rawSource === "ncert_builder") return "ncert_builder";
  if (rawSource === "ai_generator" || rawSource === "contest_pdf") return "ai_generator";
  // Legacy rows before explicit source tagging: TestBuilderPage writes "Class X" without ai_usage
  const cg = String(row.class_grade || "").trim();
  const hasAiUsage = Boolean(row.request_payload && "ai_usage" in row.request_payload);
  if (/^Class\s+/i.test(cg) && !hasAiUsage && row.cbse_pattern !== true) {
    return "ncert_builder";
  }
  return "ai_generator";
}

function mapTestRow(t: any): MyTestRecord {
  const rp = t.request_payload && typeof t.request_payload === "object" ? t.request_payload : null;
  const docType = isAssignmentDocument({ document_type: t.document_type, request_payload: rp })
    ? "assignment"
    : "test";
  return {
    id: String(t.id),
    source: t.source === "ncert_builder" || t.source === "ai_generator" ? t.source : inferTestSource(t),
    title: t.exam_title || (docType === "assignment" ? "Untitled Assignment" : "Untitled Test Paper"),
    board: t.board || "CBSE",
    classGrade: String(t.class_grade || "").replace(/^Class\s+/i, ""),
    subject: t.subject || "General",
    status: t.status || "saved",
    totalQuestions: Number(t.total_questions || 0),
    totalMarks: Number(t.total_marks || 0),
    createdAt: String(t.created_at || ""),
    documentType: docType,
    requestPayload: rp,
  };
}

function mapCheckerRow(s: any, sheetCount?: { total: number; checked: number }): MyTestRecord {
  const checked = Number(s.checked_count ?? sheetCount?.checked ?? 0);
  const total = Number(s.sheet_total ?? sheetCount?.total ?? 0);
  return {
    id: String(s.id),
    source: "test_checker",
    title: s.title || "Untitled Check Session",
    board: "CBSE",
    classGrade: String(s.class_grade || "").replace(/^Class\s+/i, ""),
    subject: s.subject || "General",
    status: s.rubric_status || "ready",
    totalQuestions: total,
    totalMarks: Number(s.total_marks || 0),
    createdAt: String(s.created_at || ""),
    documentType: String(s.document_type || "").toLowerCase() === "assignment" ? "assignment" : "test",
    rubricStatus: s.rubric_status || null,
    checkerSource: s.source || null,
    assignmentId: s.assignment_id || null,
    checkedCount: checked,
    sheetTotal: total,
    requestPayload: null,
  };
}

export async function fetchMyTestsPage(params: FetchMyTestsParams): Promise<FetchMyTestsResult> {
  const {
    userId,
    source = "all",
    status = "all",
    search = "",
    dateFrom = "",
    dateTo = "",
    limit = 20,
    offset = 0,
  } = params;

  const trimmedSearch = search.trim();
  const fromIso = dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : null;
  const toIso = dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : null;

  // 1. Primary path: unified Postgres RPC (1 single round trip across tests + check_sessions)
  try {
    const { data, error } = await supabase.rpc("get_my_tests_page", {
      p_source: source,
      p_status: status,
      p_search: trimmedSearch || null,
      p_date_from: fromIso,
      p_date_to: toIso,
      p_limit: limit + 1,
      p_offset: offset,
    });
    if (!error && Array.isArray(data)) {
      const hasMore = data.length > limit;
      const sliced = data.slice(0, limit).map((r: any) =>
        r.source === "test_checker" ? mapCheckerRow(r) : mapTestRow(r),
      );
      return { items: sliced, hasMore, usedRpc: true };
    }
  } catch {
    // Fallback below if migration hasn't been deployed yet
  }

  // 2. Fallback: indexed REST queries (avoid 3 unnecessary requests when source filter narrows scope)
  const needTests = source === "all" || source === "ai_generator" || source === "ncert_builder";
  const needChecker = (source === "all" || source === "test_checker") && status === "all";
  const windowSize = offset + limit + 1;

  const buildTestsQuery = () => {
    let q = supabase
      .from("tests")
      .select("id, exam_title, board, class_grade, subject, status, total_questions, total_marks, created_at, request_payload")
      .eq("teacher_id", userId)
      .or(DELIVERED_TESTS_FILTER)
      .order("created_at", { ascending: false })
      .range(0, windowSize - 1);

    if (status === "saved" || status === "draft") q = q.eq("status", status);
    if (fromIso) q = q.gte("created_at", fromIso);
    if (toIso) q = q.lte("created_at", toIso);
    if (trimmedSearch) {
      const safe = trimmedSearch.replace(/[,()%]/g, " ").trim();
      if (safe) {
        q = q.or(`exam_title.ilike.%${safe}%,subject.ilike.%${safe}%,class_grade.ilike.%${safe}%`);
      }
    }
    return q;
  };

  const buildCheckerQuery = () => {
    let q = supabase
      .from("check_sessions")
      .select("id, title, total_marks, created_at, rubric_status, source, assignment_id, subject, class_grade")
      .order("created_at", { ascending: false })
      .range(0, windowSize - 1);

    if (fromIso) q = q.gte("created_at", fromIso);
    if (toIso) q = q.lte("created_at", toIso);
    if (trimmedSearch) {
      const safe = trimmedSearch.replace(/[,()%]/g, " ").trim();
      if (safe) {
        q = q.or(`title.ilike.%${safe}%,subject.ilike.%${safe}%,class_grade.ilike.%${safe}%`);
      }
    }
    return q;
  };

  const [testsRes, checkerRes] = await Promise.all([
    needTests ? buildTestsQuery() : Promise.resolve({ data: [] as any[], error: null }),
    needChecker ? buildCheckerQuery() : Promise.resolve({ data: [] as any[], error: null }),
  ]);

  if (testsRes.error && needTests) throw testsRes.error;

  const checkerRows = (checkerRes.data || []) as any[];
  const countsMap: Record<string, { total: number; checked: number }> = {};
  if (checkerRows.length > 0) {
    const { data: sh } = await supabase
      .from("check_sheets")
      .select("session_id, status")
      .in("session_id", checkerRows.map((c) => c.id));
    (sh || []).forEach((s: any) => {
      countsMap[s.session_id] = countsMap[s.session_id] || { total: 0, checked: 0 };
      countsMap[s.session_id].total++;
      if (s.status === "approved" || s.status === "checked") countsMap[s.session_id].checked++;
    });
  }

  let mappedTests = (testsRes.data || []).map(mapTestRow);
  if (source === "ai_generator" || source === "ncert_builder") {
    mappedTests = mappedTests.filter((item) => item.source === source);
  }
  const mappedChecks = checkerRows.map((row) => mapCheckerRow(row, countsMap[row.id]));

  const combined = [...mappedTests, ...mappedChecks].sort((a, b) => {
    const ta = new Date(a.createdAt || 0).getTime();
    const tb = new Date(b.createdAt || 0).getTime();
    return tb - ta;
  });

  const paged = combined.slice(offset, offset + limit);
  const hasMore = combined.length > offset + limit;
  return { items: paged, hasMore, usedRpc: false };
}

export async function deleteMyTestRecord(record: MyTestRecord): Promise<void> {
  if (record.source === "test_checker") {
    await deleteCheckSession(record.id);
    return;
  }
  await api.deleteTest(record.id);
}

export async function renameMyCheckerSession(id: string, title: string): Promise<void> {
  await renameCheckSession(id, title);
}

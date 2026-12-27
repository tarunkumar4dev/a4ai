import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { getTeacherSidebarNavItems } from "@/lib/teacherNav";
import {
  buildPreviewClientKey,
  clearPreviewCache,
  getCachedPreview,
  getOrLoadPreview,
  type PreviewPayloadSpec,
} from "@/lib/previewCache";
import { fetchMyTestsPage, inferTestSource } from "@/lib/myTestsApi";

const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockGetPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://example.com/logo.png" } }));

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    rpc: (...args: any[]) => mockRpc(...args),
    from: (...args: any[]) => mockFrom(...args),
    storage: {
      from: () => ({ getPublicUrl: mockGetPublicUrl }),
    },
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: { id: "teacher-1" } } }),
    },
  },
}));

const mockUseMyScope = vi.fn();
vi.mock("@/hooks/useMyScope", () => ({
  useMyScope: () => mockUseMyScope(),
}));

import InstituteTeacherPanel from "@/components/institute/InstituteTeacherPanel";
import MyTestsView from "@/components/teacher/MyTestsView";

function makeChain(rows: any[]) {
  const result = { data: rows, error: null };
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    or: () => chain,
    gte: () => chain,
    lte: () => chain,
    order: () => chain,
    range: () => Promise.resolve(result),
    single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    then: (res: any, rej: any) => Promise.resolve(result).then(res, rej),
  };
  return chain;
}

describe("Sidebar navigation structure", () => {
  it("enforces required sidebar order: Dashboard, My Tests, Attendance, Students, Analytics, then remaining modules", () => {
    const items = getTeacherSidebarNavItems({
      isProctor: false,
      proctorUiEnabled: false,
      hasAgentAccess: true,
    });
    expect(items.slice(0, 5).map((i) => i.label)).toEqual([
      "Dashboard",
      "My Tests",
      "Attendance",
      "Students",
      "Analytics",
    ]);
    expect(items.map((i) => i.label)).not.toContain("Test History");
    expect(items.map((i) => i.label)).not.toContain("PDF to Contest");
    expect(items.find((i) => i.id === "tests")?.label).toBe("My Tests");
    expect(items.map((i) => i.id)).toContain("ai-tools");
  });
});

describe("Preview client cache & key isolation", () => {
  const baseSpec: PreviewPayloadSpec = {
    mode: "paper",
    examTitle: "Algebra Quiz",
    board: "CBSE",
    classGrade: "Class 10",
    subject: "Mathematics",
    questions: [{ id: "q1", text: "Solve x^2 = 9", marks: 1 }],
    includeAnswers: false,
    includeExplanations: false,
    template: "modern",
    documentType: "test",
    compactLayout: false,
    pdfFont: "arial",
    watermarkText: "Academy",
    watermarkLogo: false,
  };

  beforeEach(() => clearPreviewCache());

  it("isolates cache keys per userId and invalidates on formatting/question changes", () => {
    const k1 = buildPreviewClientKey("teacher-A", baseSpec);
    const k2 = buildPreviewClientKey("teacher-B", baseSpec);
    const kAnon = buildPreviewClientKey(undefined, baseSpec);
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(kAnon);

    expect(buildPreviewClientKey("teacher-A", { ...baseSpec, compactLayout: true })).not.toBe(k1);
    expect(buildPreviewClientKey("teacher-A", { ...baseSpec, pdfFont: "times_new_roman" })).not.toBe(k1);
    expect(buildPreviewClientKey("teacher-A", { ...baseSpec, mode: "answer_key" })).not.toBe(k1);
    expect(buildPreviewClientKey("teacher-A", { ...baseSpec, documentType: "assignment" })).not.toBe(k1);
  });

  it("coalesces concurrent identical preview loads and serves subsequent reads from cache", async () => {
    let calls = 0;
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return { bytes, blob: new Blob([bytes], { type: "application/pdf" }), source: "server" as const };
    };
    const key = buildPreviewClientKey("teacher-A", baseSpec);
    const [a, b, c] = await Promise.all([
      getOrLoadPreview(key, loader),
      getOrLoadPreview(key, loader),
      getOrLoadPreview(key, loader),
    ]);
    expect(calls).toBe(1);
    expect(a.bytes).toEqual(b.bytes);
    expect(c.bytes).toEqual(bytes);
    expect(getCachedPreview(key)).not.toBeNull();
  });
});

describe("My Tests source inference & unified RPC/fallback fetch", () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockFrom.mockReset();
  });

  it("identifies explicit sources and safely infers legacy tests without modifying rows", () => {
    expect(inferTestSource({ request_payload: { source: "ncert_builder" } })).toBe("ncert_builder");
    expect(inferTestSource({ request_payload: { source: "ai_generator" } })).toBe("ai_generator");
    expect(inferTestSource({ class_grade: "Class 10", cbse_pattern: false })).toBe("ncert_builder");
    expect(inferTestSource({ class_grade: "10", request_payload: { ai_usage: { calls: 1 } } })).toBe("ai_generator");
  });

  it("fetches consolidated tests from get_my_tests_page RPC in a single round trip", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [
        {
          id: "t-1",
          source: "ai_generator",
          title: "Quadratics Test",
          board: "CBSE",
          class_grade: "10",
          subject: "Maths",
          status: "saved",
          total_questions: 10,
          total_marks: 20,
          created_at: "2026-12-10T10:00:00Z",
          document_type: "test",
          request_payload: { source: "ai_generator" },
        },
        {
          id: "cs-1",
          source: "test_checker",
          title: "Term 1 Evaluation",
          board: "CBSE",
          class_grade: "10",
          subject: "Maths",
          status: "ready",
          total_questions: 0,
          total_marks: 80,
          created_at: "2026-12-11T10:00:00Z",
          document_type: "test",
          rubric_status: "ready",
          sheet_total: 32,
          checked_count: 28,
        },
      ],
      error: null,
    });

    const res = await fetchMyTestsPage({ userId: "u-1", source: "all", limit: 20, offset: 0 });
    expect(res.usedRpc).toBe(true);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].source).toBe("ai_generator");
    expect(res.items[1].source).toBe("test_checker");
    expect(res.items[1].checkedCount).toBe(28);
    expect(res.items[1].sheetTotal).toBe(32);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe("Responsive Dashboard Batch Grid & MyTestsView UI", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("renders InstituteTeacherPanel batches as a responsive grid with pagination and click callback", async () => {
    const fakeBatches = Array.from({ length: 14 }, (_, i) => ({
      id: `b-${i + 1}`,
      name: `Batch ${i + 1}`,
      class_level: "10",
      section_id: null,
      department_id: null,
    }));
    mockUseMyScope.mockReturnValue({
      loading: false,
      instituteId: "inst-1",
      isAdmin: false,
      batches: fakeBatches,
      proctorSectionIds: [],
    });
    mockRpc.mockResolvedValue({
      data: fakeBatches.map((b) => ({ batch_id: b.id, student_count: 25, distinct_students: 210 })),
      error: null,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === "institute_members") return makeChain([{ role: "teacher", status: "active", department_id: null }]);
      if (table === "institutes") return makeChain([{ id: "inst-1", name: "Sunrise Academy" }]);
      if (table === "teaching_assignments") return makeChain([]);
      return makeChain([]);
    });

    const onSelectBatch = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(InstituteTeacherPanel, { userId: "teacher-1", onSelectBatch }),
        ),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const grid = host.querySelector('[data-testid="teacher-batch-grid"]');
    expect(grid).not.toBeNull();
    expect(grid?.className).toContain("grid");
    expect(grid?.className).toContain("sm:grid-cols-2");
    expect(grid?.className).toContain("lg:grid-cols-3");

    const cards = host.querySelectorAll('[data-testid="teacher-batch-card"]');
    expect(cards.length).toBe(12);
    expect(host.textContent).toContain("Show more batches (2 remaining)");

    await act(async () => {
      (cards[0] as HTMLElement).click();
    });
    expect(onSelectBatch).toHaveBeenCalledWith("b-1");

    const showMoreBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Show more batches"),
    );
    await act(async () => {
      showMoreBtn?.click();
    });
    expect(host.querySelectorAll('[data-testid="teacher-batch-card"]').length).toBe(14);
    act(() => root.unmount());
  });

  it("renders MyTestsView with source filter tabs and assignment/source badges", async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: "test-ai",
          source: "ai_generator",
          title: "Probability Practice",
          board: "CBSE",
          class_grade: "10",
          subject: "Maths",
          status: "saved",
          total_questions: 10,
          total_marks: 10,
          created_at: "2026-12-10T10:00:00Z",
          document_type: "assignment",
          request_payload: { source: "ai_generator", document_type: "assignment" },
        },
        {
          id: "test-ncert",
          source: "ncert_builder",
          title: "Triangles NCERT Bank",
          board: "CBSE",
          class_grade: "Class 10",
          subject: "Maths",
          status: "saved",
          total_questions: 15,
          total_marks: 30,
          created_at: "2026-12-09T10:00:00Z",
          document_type: "test",
          request_payload: { source: "ncert_builder" },
        },
        {
          id: "chk-1",
          source: "test_checker",
          title: "Mid-Term Copies",
          board: "CBSE",
          class_grade: "10",
          subject: "Maths",
          status: "ready",
          total_questions: 0,
          total_marks: 50,
          created_at: "2026-12-08T10:00:00Z",
          document_type: "test",
          rubric_status: "ready",
          sheet_total: 20,
          checked_count: 18,
        },
      ],
      error: null,
    });
    mockFrom.mockImplementation(() => makeChain([]));

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(MyTestsView, { user: { id: "teacher-1" }, onCreateNew: vi.fn() }),
        ),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const rows = host.querySelectorAll('[data-testid="my-test-row"]');
    expect(rows.length).toBe(3);
    expect(host.textContent).toContain("AI Test Generator");
    expect(host.textContent).toContain("NCERT Builder");
    expect(host.textContent).toContain("Test Checker");
    expect(host.textContent).toContain("18/20 checked");
    expect(rows[0].textContent).toContain("Assignment");
    expect(rows[0].textContent).toContain("10Q");
    expect(rows[0].textContent).not.toContain("10M");

    act(() => root.unmount());
  });
});

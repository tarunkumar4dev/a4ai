// D6 through the real PDF builders: when a newer build is live, each builder triggers the reload and stops before
// a single page of the PDF is made (jsPDF is never constructed).

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckSession, CheckSheet } from "../copyCheckerApi";

const pdf = vi.hoisted(() => ({ made: 0, reloads: 0 }));
vi.mock("jspdf", () => ({
  jsPDF: class {
    constructor() { pdf.made += 1; }
    addPage() {} addImage() {} setFont() {} setFontSize() {} setTextColor() {} setDrawColor() {} setFillColor() {}
    text() {} line() {} rect() {} save() {} splitTextToSize() { return []; } getTextWidth() { return 0; }
    output() { return new Blob(["%PDF"]); }
  },
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { storage: { from: () => ({}) }, auth: {}, from: () => ({}), rpc: async () => ({}) } }));
vi.mock("@/lib/buildVersion", async () => {
  const real = await vi.importActual<typeof import("@/lib/buildVersion")>("@/lib/buildVersion");
  // a tab running build "old111" while "new222" is live
  return {
    ...real,
    ensureLatestBuild: () => real.ensureLatestBuild({
      current: "old111",
      fetchImpl: (async () => ({ ok: true, json: async () => ({ build: "new222" }) })) as never,
      reload: () => { pdf.reloads += 1; },
      notify: () => {},
      storage: { getItem: () => null, setItem: () => {} },
    }),
  };
});

const SHEET = {
  id: "c1", session_id: "s1", student_name: "Arjun", pages: ["t/s1/c1/norm/p0.jpg"], status: "approved",
  ai_marks: 3, max_marks: 5, final_marks: 3,
  ai_result: { graded_questions: [], total_marks_awarded: 3, max_marks: 5,
               norm_pages: [{ index: 0, source_index: 0, path: "t/s1/c1/norm/p0.jpg", blank: false, w: 10, h: 10 }] },
} as unknown as CheckSheet;
const SESSION = { id: "s1", title: "Test", rubric: { questions: [] } } as unknown as CheckSession;

beforeEach(() => { pdf.made = 0; pdf.reloads = 0; });

describe("a stale tab asks for a PDF", () => {
  it.each([
    ["marked copy (teacher download + parent copy)", async () => {
      const { buildMarkedCopyPdf } = await import("../markedCopyExport");
      return buildMarkedCopyPdf(SESSION, SHEET, { urls: {}, blind: false });
    }],
    ["advanced report", async () => {
      const { buildAdvancedReportPdf } = await import("../advancedReportExport");
      return buildAdvancedReportPdf(SESSION, SHEET, null, null, { urls: {}, blind: false });
    }],
    ["fee receipt", async () => {
      const { downloadReceiptPdf } = await import("@/lib/fees/feePdf");
      return downloadReceiptPdf({} as never);
    }],
    ["fee statement", async () => {
      const { downloadStatementPdf } = await import("@/lib/fees/feePdf");
      return downloadStatementPdf({} as never, "Inst");
    }],
    ["pricing estimate", async () => {
      const { downloadEstimatePdf } = await import("@/lib/pricing/estimatePdf");
      return downloadEstimatePdf({} as never);
    }],
    ["test paper (client fallback)", async () => {
      const { generateTestPaperPdf } = await import("@/utils/testPdfExporter");
      return generateTestPaperPdf({} as never, [], false);
    }],
    ["answer key (client fallback)", async () => {
      const { generateAnswerKeyPdf } = await import("@/utils/testPdfExporter");
      return generateAnswerKeyPdf({} as never, [], false);
    }],
  ])("%s: reloads, makes nothing", async (_name, make) => {
    const { StaleBuildError } = await import("@/lib/buildVersion");
    await expect(make()).rejects.toBeInstanceOf(StaleBuildError);
    expect(pdf.reloads).toBe(1);
    expect(pdf.made).toBe(0);
  }, 30_000);
});

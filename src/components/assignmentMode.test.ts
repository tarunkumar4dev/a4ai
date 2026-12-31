import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { FormProvider, useForm } from "react-hook-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  ASSIGNMENT_TYPE_SUBHEADINGS_ENABLED,
  buildExportFilename,
  getDocumentPresentationConfig,
  isAssignmentDocument,
  isStudentAssignmentMode,
  organizeAssignmentQuestions,
  sanitizeExportFilename,
} from "@/lib/documentContract";
import {
  MAX_WATERMARK_IMAGE_BYTES,
  MAX_WATERMARK_TEXT_LEN,
  clampWatermarkText,
  loadBrandingPrefs,
  saveBrandingPrefs,
  validateWatermarkImageFile,
} from "@/lib/paperBranding";
import { validateAssignmentQuestionTypes } from "@/lib/schema";
import { buildIdempotencyKey } from "@/hooks/useTestGenerator";
import { TabBar } from "./TabBar";
import { SummaryStats } from "./SummaryStats";
import { FORMAT_MAP } from "./TestRowEditor";
import { chipText, marksText, subpartLine, summaryRows } from "./checker/markedCopyLayout";
import { generateAnswerKeyPdf, generateTestPaperPdf } from "@/utils/testPdfExporter";

const recordedPdfTexts: { text: string; page: number; opts?: any }[] = [];

vi.mock("jspdf", () => {
  class MockJsPDF {
    private currentPage = 1;
    private pages = [1];
    GState = function (this: any, opts: any) { return opts; };
    rect() {}
    line() {}
    setDrawColor() {}
    setFillColor() {}
    setLineWidth() {}
    setFont() {}
    setFontSize() {}
    setTextColor() {}
    setGState() {}
    saveGraphicsState() {}
    restoreGraphicsState() {}
    addImage() {}
    addPage() {
      this.currentPage = this.pages.length + 1;
      this.pages.push(this.currentPage);
    }
    setPage(p: number) {
      this.currentPage = p;
    }
    getNumberOfPages() {
      return this.pages.length;
    }
    splitTextToSize(txt: string) {
      return String(txt || "").split("\n");
    }
    text(val: string | string[], _x: number, _y: number, opts?: any) {
      const joined = Array.isArray(val) ? val.join("\n") : String(val);
      recordedPdfTexts.push({ text: joined, page: this.currentPage, opts });
    }
    output() {
      return new Blob([recordedPdfTexts.map((r) => r.text).join("\n")], { type: "application/pdf" });
    }
    save() {}
  }
  return { jsPDF: MockJsPDF };
});

describe("Document presentation contract & filename sanitizer", () => {
  it("strips test fields in Assignment mode and preserves them in Test mode", () => {
    const asgMulti = getDocumentPresentationConfig("assignment", 3);
    expect(asgMulti.showMarks).toBe(true);   // printed only when the paper carries marks
    expect(asgMulti.showTimeAllowed).toBe(false);
    expect(asgMulti.showGeneralInstructions).toBe(true);   // the short Instructions line, not CBSE boilerplate
    expect(asgMulti.showSectionHeadings).toBe(false);
    expect(asgMulti.showMarkingScheme).toBe(false);
    expect(asgMulti.showTypeSubheadings).toBe(ASSIGNMENT_TYPE_SUBHEADINGS_ENABLED);

    const asgSingle = getDocumentPresentationConfig("assignment", 1);
    expect(asgSingle.showTypeSubheadings).toBe(false);

    const testCfg = getDocumentPresentationConfig("test", 3);
    expect(testCfg.showMarks).toBe(true);
    expect(testCfg.showTimeAllowed).toBe(true);
    expect(testCfg.showGeneralInstructions).toBe(true);
    expect(testCfg.showSectionHeadings).toBe(true);
  });

  it("orders assignment questions canonically with continuous 1..N numbering", () => {
    const res = organizeAssignmentQuestions([
      { id: "1", format: "case_based" },
      { id: "2", format: "mcq" },
      { id: "3", format: "assertion_reason" },
      { id: "4", format: "long_answer" },
      { id: "5", format: "short_answer" },
    ]);
    expect(res.showSubheadings).toBe(true);
    expect(res.groups.map((g) => g.format)).toEqual([
      "mcq",
      "short_answer",
      "long_answer",
      "assertion_reason",
      "case_based",
    ]);
    expect(res.groups.flatMap((g) => g.items.map((x) => x.displayNumber))).toEqual([1, 2, 3, 4, 5]);
  });

  it("sanitizes filenames safely and prefixes Assignment_", () => {
    const fn = buildExportFilename({
      documentType: "assignment",
      subject: "Mathematics",
      title: 'Ch 4 & 5: Quadratics / "AP" 🎯',
      suffix: "AnswerKey",
    });
    expect(fn.startsWith("Assignment_")).toBe(true);
    expect(fn).not.toMatch(/[&/"']/);
    expect(fn).not.toContain("🎯");
    expect(sanitizeExportFilename("")).toBe("Paper");
  });

  it("detects Assignment rows from document_type, request_payload, rubric, or link description", () => {
    expect(isAssignmentDocument({ request_payload: { document_type: "assignment" } })).toBe(true);
    expect(isAssignmentDocument({ rubric: { document_type: "assignment" } })).toBe(true);
    expect(isAssignmentDocument({ request_payload: { document_type: "test" } })).toBe(false);
    expect(isStudentAssignmentMode({ instructions: "Assignment — Upload your copy." })).toBe(true);
    expect(isStudentAssignmentMode({ instructions: "Upload your answer copy (all pages) on this link." })).toBe(false);
  });
});

describe("Question types, validation, watermark limits & idempotency", () => {
  it("supports Assertion-Reason and Case-Study in FORMAT_MAP", () => {
    expect(FORMAT_MAP["Assertion-Reason"]).toBe("assertion_reason");
    expect(FORMAT_MAP["Case-Study"]).toBe("case_based");
  });

  it("rejects zero selected question types and counts exceeding total", () => {
    expect(validateAssignmentQuestionTypes([], {}, 10)).toMatch(/Select at least one/i);
    expect(validateAssignmentQuestionTypes(["MCQ", "Short"], { MCQ: 6, Short: 6 }, 10)).toMatch(/exceed/i);
    expect(validateAssignmentQuestionTypes(["MCQ", "Case-Study"], { MCQ: 6, "Case-Study": 4 }, 10)).toBeNull();
  });

  it("clamps watermark text to 60 chars and enforces image type/2MB limit", () => {
    const clamped = clampWatermarkText("A".repeat(90));
    expect(clamped.truncated).toBe(true);
    expect(clamped.value.length).toBe(MAX_WATERMARK_TEXT_LEN);

    const okFile = new File([new Uint8Array(1024)], "logo.png", { type: "image/png" });
    expect(validateWatermarkImageFile(okFile)).toBeNull();

    const tooBig = new File([new Uint8Array(MAX_WATERMARK_IMAGE_BYTES + 10)], "big.png", { type: "image/png" });
    expect(validateWatermarkImageFile(tooBig)).toMatch(/2 MB/i);

    const badMime = new File([new Uint8Array(100)], "script.svg", { type: "image/svg+xml" });
    expect(validateWatermarkImageFile(badMime)).toMatch(/PNG, JPG, or WEBP/i);

    saveBrandingPrefs({ instituteName: "St. Xavier", watermarkText: "CONFIDENTIAL", watermarkEnabled: true });
    expect(loadBrandingPrefs().instituteName).toBe("St. Xavier");
  });

  it("builds deterministic idempotency keys per attempt", () => {
    const k1 = buildIdempotencyKey("t-1", 1_700_000_000_000, "hash-a");
    const k2 = buildIdempotencyKey("t-1", 1_700_000_000_500, "hash-a");
    const k3 = buildIdempotencyKey("t-2", 1_700_000_000_000, "hash-a");
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });
});

describe("Toggle & state retention components + student checker suppression", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("TabBar hides CBSE Standard Pattern in Assignment mode", () => {
    const onChange = vi.fn();
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);

    act(() => {
      root.render(React.createElement(TabBar, { activeMode: "custom", onModeChange: onChange, isAssignmentMode: false }));
    });
    expect(div.textContent).toMatch(/CBSE Standard Pattern/i);

    act(() => {
      root.render(React.createElement(TabBar, { activeMode: "custom", onModeChange: onChange, isAssignmentMode: true }));
    });
    expect(div.textContent).not.toMatch(/CBSE Standard Pattern/i);
    act(() => root.unmount());
  });

  it("toggling Test <-> Assignment hides Total Marks in UI while retaining marks in form state", () => {
    function Harness() {
      const methods = useForm({
        defaultValues: {
          documentType: "test" as "test" | "assignment",
          simpleData: [{ id: "1", topic: "Quadratic Equations", quantity: 5, marks: 4, format: "Short" }],
        },
      });
      const dt = methods.watch("documentType");
      return React.createElement(
        FormProvider as any,
        { ...methods },
        React.createElement(
          "button",
          {
            type: "button",
            "data-testid": "toggle-btn",
            onClick: () => methods.setValue("documentType", dt === "test" ? "assignment" : "test"),
          },
          "Toggle",
        ),
        React.createElement(SummaryStats),
      );
    }
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);
    act(() => root.render(React.createElement(Harness)));

    expect(div.textContent).toContain("Total Marks");
    expect(div.textContent).toContain("20");

    const btn = div.querySelector("[data-testid='toggle-btn']") as HTMLButtonElement;
    act(() => btn.click());
    expect(div.textContent).not.toContain("Total Marks");
    expect(div.textContent).toContain("5");

    act(() => btn.click());
    expect(div.textContent).toContain("Total Marks");
    expect(div.textContent).toContain("20");
    act(() => root.unmount());
  });

  it("markedCopyLayout hides numeric scores for students in Assignment mode", () => {
    const q = {
      q_no: "1",
      max_marks: 4,
      marks_awarded: 3,
      student_answer_summary: "Method right, final sign slipped",
      key_concepts_found: ["Formula"],
      key_concepts_missed: ["Sign"],
      feedback: "Recheck final sign",
      confidence: "high" as const,
      legibility_issue: false,
      not_attempted: false,
      has_subparts: true,
      subpart_grades: [
        { sub_id: "i", max_marks: 2, marks_awarded: 2, student_answer_summary: "ok", key_concepts_found: [], key_concepts_missed: [], feedback: "" },
        { sub_id: "ii", max_marks: 2, marks_awarded: 1, student_answer_summary: "half", key_concepts_found: [], key_concepts_missed: [], feedback: "" },
      ],
    };
    expect(chipText(q, false)).toBe("3/4");
    expect(chipText(q, true)).toBe("Part");
    expect(marksText(q, true)).toBe("Q1 ◐ Partial");
    expect(subpartLine(q, true)).toBe("(i) ✓ · (ii) ◐");
    const rows = summaryRows([q], true);
    expect(rows[0].marks).toBe("Partial");
    expect(rows[0].max).toBe("");
  });
});

describe("Client jsPDF Assignment & Watermark parity", () => {
  beforeEach(() => {
    recordedPdfTexts.length = 0;
  });

  it("generates a 10-question Assignment PDF with header, continuous Q1..Q10, watermark & zero marks", async () => {
    const questions = [
      ...Array.from({ length: 4 }, (_, i) => ({
        position: i + 1,
        format: "mcq",
        marks: 1,
        text: `MCQ ${i + 1}: Find the sum of roots of x^2 - ${i + 3}x + 2 = 0.`,
        options: [`${i + 3}`, "2", "0", "-1"],
        correct_answer: `${i + 3}`,
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        position: i + 5,
        format: "short_answer",
        marks: 2,
        text: `Short ${i + 1}: Determine discriminant of x^2 + ${i + 4}x + 1 = 0.`,
        correct_answer: "D > 0",
      })),
      {
        position: 7,
        format: "long_answer",
        marks: 5,
        text: "Long 1: Derive roots of ax^2 + bx + c = 0 by completing the square.",
        correct_answer: "x = (-b +/- sqrt(b^2-4ac))/2a",
      },
      ...Array.from({ length: 2 }, (_, i) => ({
        position: i + 8,
        format: "assertion_reason",
        marks: 1,
        text: `Assertion (A): Equation x^2 + 1 = 0 has no real roots (${i + 1}).\nReason (R): Discriminant is negative.`,
        options: [
          "(a) Both A and R are true and R is the correct explanation of A.",
          "(b) Both A and R are true but R is NOT the correct explanation of A.",
          "(c) A is true but R is false.",
          "(d) A is false but R is true.",
        ],
        correct_answer: "(a)",
      })),
      {
        position: 10,
        format: "case_based",
        marks: 4,
        text: "A rectangular park has length 5 m more than breadth with area 84 sq m.",
        sub_parts: [
          { label: "(i)", text: "Form quadratic equation.", marks: 1, answer: "x^2+5x-84=0" },
          { label: "(ii)", text: "Find breadth.", marks: 1, answer: "7 m" },
          { label: "(iii)", text: "Find perimeter.", marks: 2, answer: "38 m" },
        ],
        correct_answer: "x=7m",
      },
    ];

    const blob = await generateTestPaperPdf(
      {
        id: "asg-10",
        exam_title: "Quadratic Equations Practice",
        class_grade: "Class 10",
        subject: "Mathematics",
        document_type: "assignment",
        institute_name: "Kendriya Vidyalaya",
        teacher_name: "A. Kumar",
        watermarkText: "KV PRACTICE SHEET",
        total_marks: 21,
      },
      questions,
      false,
    );

    expect(blob).toBeInstanceOf(Blob);
    const allText = recordedPdfTexts.map((r) => r.text).join("\n");
    expect(allText).toContain("ASSIGNMENT");
    expect(allText).toContain("KENDRIYA VIDYALAYA");
    expect(allText).toContain("Teacher: A. Kumar");
    expect(allText).toContain("KV PRACTICE SHEET");
    for (let i = 1; i <= 10; i++) {
      expect(allText).toContain(`Q${i}.`);
    }
    for (const forbidden of ["Max Marks", "Time Allowed", "General Instructions", "Section A", "SECTION A"]) {
      expect(allText).not.toContain(forbidden);
    }
    // assignments now state their marks: total in the header, marks against each question
    expect(allText).toMatch(/Total Marks: \d+/);
    expect(allText).toContain("[5 Marks]");
    expect(allText).toContain("Marks are shown against each question.");

    recordedPdfTexts.length = 0;
    await generateAnswerKeyPdf(
      {
        id: "asg-10",
        exam_title: "Quadratic Equations Practice",
        class_grade: "Class 10",
        subject: "Mathematics",
        document_type: "assignment",
        teacher_name: "A. Kumar",
        total_marks: 21,
      },
      questions,
      false,
    );
    const akText = recordedPdfTexts.map((r) => r.text).join("\n");
    expect(akText).toContain("ASSIGNMENT");
    expect(akText).not.toContain("MARKING SCHEME");
    expect(akText).toMatch(/Total Marks: \d+/);
    expect(akText).not.toContain("[Marks:");
  });
});

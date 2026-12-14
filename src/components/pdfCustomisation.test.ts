import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  BRANDING_STORAGE_KEY,
  PDF_FONT_OPTIONS,
  loadBrandingPrefs,
  normalizePdfFont,
  saveBrandingPrefs,
} from "@/lib/paperBranding";
import PdfCustomisationControls from "./PdfCustomisationControls";
import { generateAnswerKeyPdf, generateTestPaperPdf } from "@/utils/testPdfExporter";

const recordedPdfFonts: string[] = [];
const recordedPdfTexts: { text: string; x: number; y: number; page: number }[] = [];
const recordedPdfLines: { x1: number; y1: number; x2: number; y2: number; page: number }[] = [];

vi.mock("jspdf", () => {
  class MockJsPDF {
    private currentPage = 1;
    private pages = [1];
    GState = function (this: any, opts: any) { return opts; };
    rect() {}
    line(x1: number, y1: number, x2: number, y2: number) {
      recordedPdfLines.push({ x1, y1, x2, y2, page: this.currentPage });
    }
    setDrawColor() {}
    setFillColor() {}
    setLineWidth() {}
    setFont(font: string) {
      recordedPdfFonts.push(font);
    }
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
    splitTextToSize(text: string) {
      return String(text || "").match(/.{1,42}(?:\s|$)/g) || [""];
    }
    text(txt: string | string[], x = 0, y = 0) {
      const joined = Array.isArray(txt) ? txt.join("\n") : String(txt || "");
      recordedPdfTexts.push({ text: joined, x, y, page: this.currentPage });
    }
    output() {
      return new Blob(["%PDF-mock"], { type: "application/pdf" });
    }
    save() {}
  }
  return { jsPDF: MockJsPDF };
});

describe("PDF Customisation Preferences & UI Controls", () => {
  beforeEach(() => {
    window.localStorage.clear();
    recordedPdfFonts.length = 0;
    recordedPdfTexts.length = 0;
    recordedPdfLines.length = 0;
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("defaults to single-column (compactLayout=false) and CBSE Style Arial (arial)", () => {
    const prefs = loadBrandingPrefs();
    expect(prefs.compactLayout).toBe(false);
    expect(prefs.pdfFont).toBe("arial");
    expect(PDF_FONT_OPTIONS).toEqual([
      { id: "arial", label: "CBSE Style (Arial)" },
      { id: "times_new_roman", label: "Times New Roman" },
    ]);
    expect(normalizePdfFont("times_new_roman")).toBe("times_new_roman");
    expect(normalizePdfFont("unknown-font")).toBe("arial");
  });

  it("persists compactLayout and pdfFont cleanly while migrating older stored JSON", () => {
    window.localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify({ watermarkEnabled: true }));
    expect(loadBrandingPrefs().compactLayout).toBe(false);
    expect(loadBrandingPrefs().pdfFont).toBe("arial");

    saveBrandingPrefs({ compactLayout: true, pdfFont: "times_new_roman" });
    const reloaded = loadBrandingPrefs();
    expect(reloaded.compactLayout).toBe(true);
    expect(reloaded.pdfFont).toBe("times_new_roman");
    expect(reloaded.watermarkEnabled).toBe(true);
  });

  it("renders exactly Compact Layout toggle and 2-option Font selector with zero font-size controls", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const onCompact = vi.fn();
    const onFont = vi.fn();
    const root = createRoot(container);

    act(() => {
      root.render(
        React.createElement(PdfCustomisationControls, {
          compactLayout: false,
          onCompactLayoutChange: onCompact,
          pdfFont: "arial",
          onPdfFontChange: onFont,
          instanceId: "unit",
        }),
      );
    });

    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const select = container.querySelector("select") as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll("option"));

    expect(checkbox).not.toBeNull();
    expect(checkbox.checked).toBe(false);
    expect(container.textContent).toContain("Compact Layout");

    expect(options).toHaveLength(2);
    expect(options.map((o) => o.textContent)).toEqual(["CBSE Style (Arial)", "Times New Roman"]);
    expect(options.map((o) => o.value)).toEqual(["arial", "times_new_roman"]);
    expect(select.value).toBe("arial");

    // Zero font-size controls/sliders/dropdowns
    expect(container.querySelectorAll("input[type='range']")).toHaveLength(0);
    expect(container.querySelectorAll("select")).toHaveLength(1);
    expect(container.textContent?.toLowerCase()).not.toContain("font size");

    act(() => {
      checkbox.click();
    });
    expect(onCompact).toHaveBeenCalledWith(true);

    act(() => {
      select.value = "times_new_roman";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onFont).toHaveBeenCalledWith("times_new_roman");

    act(() => {
      root.unmount();
    });
  });
});

describe("Client jsPDF fallback font & compact two-column layout", () => {
  beforeEach(() => {
    recordedPdfFonts.length = 0;
    recordedPdfTexts.length = 0;
    recordedPdfLines.length = 0;
  });

  const sampleQs = Array.from({ length: 14 }, (_, i) => ({
    position: i + 1,
    format: "mcq",
    marks: 1,
    text: `Question ${i + 1}: Find the value of x^2 + ${i + 1}x + 1 when x = 2 and solve step by step.`,
    options: ["1", "3", "5", "7"],
    correct_answer: "7",
  }));

  it("uses helvetica for arial and times for times_new_roman across paper & answer key", async () => {
    await generateTestPaperPdf(
      { id: "t1", exam_title: "Test A", pdfFont: "arial", compactLayout: false },
      sampleQs.slice(0, 3),
      false,
    );
    expect(recordedPdfFonts.every((f) => f === "helvetica")).toBe(true);

    recordedPdfFonts.length = 0;
    await generateTestPaperPdf(
      { id: "t2", exam_title: "Test B", pdfFont: "times_new_roman", compactLayout: false },
      sampleQs.slice(0, 3),
      false,
    );
    expect(recordedPdfFonts.every((f) => f === "times")).toBe(true);

    recordedPdfFonts.length = 0;
    await generateAnswerKeyPdf(
      { id: "ak1", exam_title: "Key B", pdfFont: "times_new_roman" },
      sampleQs.slice(0, 3),
      false,
    );
    expect(recordedPdfFonts.every((f) => f === "times")).toBe(true);
  });

  it("places questions in left & right columns with vertical divider when compactLayout=true", async () => {
    await generateTestPaperPdf(
      { id: "c1", exam_title: "Compact Test", pdfFont: "times_new_roman", compactLayout: true },
      sampleQs,
      false,
    );

    const qAnchors = recordedPdfTexts.filter((t) => /^Q\d+\.$/.test(t.text));
    expect(qAnchors).toHaveLength(14);
    expect(qAnchors.some((q) => q.x < 50)).toBe(true);
    expect(qAnchors.some((q) => q.x > 100)).toBe(true);

    // Subtle center vertical divider at x = 105 mm (margin 11 + colWidth 91 + gutter/2 3)
    const verticalDividers = recordedPdfLines.filter(
      (l) => Math.abs(l.x1 - 105) < 1 && Math.abs(l.x2 - 105) < 1 && l.y2 - l.y1 > 100,
    );
    expect(verticalDividers.length).toBeGreaterThanOrEqual(1);
    expect(recordedPdfFonts.every((f) => f === "times")).toBe(true);
  });
});

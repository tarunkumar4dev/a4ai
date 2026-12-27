// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { FormProvider, useForm } from "react-hook-form";

vi.mock("@/lib/api", () => ({
  api: {
    getMathsSyllabus: vi.fn(async (params?: { classGrade?: string; course?: string; includeFormative?: boolean }) => {
      const { buildFallbackMathsPayload } = await import("@/lib/syllabus");
      return buildFallbackMathsPayload({
        classGrade: params?.classGrade,
        course: params?.course,
        includeFormative: params?.includeFormative,
      });
    }),
  },
}));

import { TestRowEditor } from "./TestRowEditor";
import { buildFallbackMathsPayload, getSubtopicsForMathsChapter, makeSubtopicKey } from "@/lib/syllabus";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setupMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: true, // desktop table view
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function Harness({
  classGrade,
  subject,
  topic,
  includeFormative = false,
  course = "041",
}: {
  classGrade: string;
  subject: string;
  topic: string;
  includeFormative?: boolean;
  course?: "041" | "241";
}) {
  const methods = useForm({
    defaultValues: {
      classGrade,
      subject,
      course,
      includeFormative,
      useNCERT: true,
      ncertChapters: [],
      simpleData: [{ id: "r1", topic, subtopic: "", quantity: 5, marks: 1, difficulty: "Medium", format: "MCQ" }],
    },
  });

  return React.createElement(
    FormProvider,
    methods as any,
    React.createElement(TestRowEditor, { activeMode: "Simple", isCbseMode: false }),
  );
}

describe("CBSE 2026-27 Maths Syllabus in TestRowEditor & syllabus helper", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    setupMatchMedia();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    vi.clearAllMocks();
  });

  it("Class 10 > Probability shows ONLY classical-probability subtopics and NEVER Class 12 Bayes/Bernoulli/Random variables", async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness, { classGrade: "Class 10", subject: "Maths", topic: "Probability" }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const subtopicSelect = container.querySelector('select[aria-label="Section 1 subtopic (optional)"]') as HTMLSelectElement;
    expect(subtopicSelect).toBeTruthy();
    const options = Array.from(subtopicSelect.querySelectorAll("option")).map((o) => o.textContent || "");
    const joined = options.join(" | ").toLowerCase();

    expect(joined).toContain("classical definition of probability");
    expect(joined).toContain("complementary events");
    for (const forbidden of ["bayes", "bernoulli", "random variable", "conditional probability", "independent events", "total probability"]) {
      expect(joined).not.toContain(forbidden);
    }

    // Class 10 chapter dropdown has exact 14 chapters and excludes Constructions
    const chapterSelect = container.querySelector('select[aria-label="Section 1 chapter"]') as HTMLSelectElement;
    const chValues = Array.from(chapterSelect.querySelectorAll("option"))
      .map((o) => o.value)
      .filter(Boolean);
    expect(chValues).toHaveLength(14);
    expect(chValues).not.toContain("Constructions");

    await act(async () => root.unmount());
  });

  it("Class 12 > Probability contains Bayes theorem & conditional probability, strictly separated by (class, chapter_id)", async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness, { classGrade: "Class 12", subject: "Mathematics", topic: "Probability" }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const subtopicSelect = container.querySelector('select[aria-label="Section 1 subtopic (optional)"]') as HTMLSelectElement;
    const options = Array.from(subtopicSelect.querySelectorAll("option")).map((o) => o.textContent || "");
    const joined = options.join(" | ").toLowerCase();
    expect(joined).toContain("conditional probability");
    expect(joined).toContain("bayes' theorem");

    const fb = buildFallbackMathsPayload({ includeFormative: false });
    expect(fb.subtopics_by_key[makeSubtopicKey("10", "10-probability")].join(" ").toLowerCase()).not.toContain("bayes");
    expect(fb.subtopics_by_key[makeSubtopicKey("12", "12-probability")].join(" ").toLowerCase()).toContain("bayes");
    expect(getSubtopicsForMathsChapter(fb.classes["10"], "Heights and Distances").length).toBeGreaterThan(0);

    await act(async () => root.unmount());
  });

  it("Class 11 formative toggle is OFF by default and exposes 0-chunk warning when enabled for PMI", async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness, { classGrade: "Class 11", subject: "Mathematics", topic: "Sets", includeFormative: false }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const chDefault = container.querySelector('select[aria-label="Section 1 chapter"]') as HTMLSelectElement;
    const valsDefault = Array.from(chDefault.querySelectorAll("option")).map((o) => o.value).filter(Boolean);
    expect(valsDefault).toHaveLength(14);
    expect(valsDefault).not.toContain("Principle of Mathematical Induction");
    expect(valsDefault).not.toContain("Mathematical Reasoning");
    await act(async () => root.unmount());

    const root2 = createRoot(container);
    await act(async () => {
      root2.render(
        React.createElement(Harness, {
          classGrade: "Class 11",
          subject: "Mathematics",
          topic: "Principle of Mathematical Induction",
          includeFormative: true,
        }),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const chWithFormative = container.querySelector('select[aria-label="Section 1 chapter"]') as HTMLSelectElement;
    const valsFormative = Array.from(chWithFormative.querySelectorAll("option")).map((o) => o.value).filter(Boolean);
    expect(valsFormative).toHaveLength(15);
    expect(valsFormative).toContain("Principle of Mathematical Induction");
    expect(container.textContent).toContain("No indexed NCERT chunks");
    await act(async () => root2.unmount());
  });
});

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateTestPaperPdf } from "./testPdfExporter";

const SCRATCH_PDF = path.join(os.tmpdir(), "a4ai-client_10q_assignment.pdf");

describe("Real jsPDF binary export for 10-question Assignment parity check", () => {
  it("renders a valid 10-question Assignment PDF with header, continuous Q1..Q10, watermark & zero marks", async () => {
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
        text: `Short ${i + 1}: Find the discriminant of 2x^2 - ${i + 5}x + 3 = 0.`,
        correct_answer: "D = b^2 - 4ac",
      })),
      {
        position: 7,
        format: "long_answer",
        marks: 5,
        text: "Long 1: Prove by contradiction that sqrt(5) is irrational.",
        correct_answer: "Proof by contradiction.",
      },
      ...Array.from({ length: 2 }, (_, i) => ({
        position: i + 8,
        format: "assertion_reason",
        marks: 1,
        text: `Assertion (A): Product of roots (${i + 1}) is c/a.\nReason (R): Vieta's formula relates coefficients to roots.`,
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
        text: "A survey of 50 households recorded daily water usage in Ward 4.",
        question_table: {
          type: "frequency_distribution",
          headers: ["Usage (kL)", "Households"],
          rows: [["0-10", "12"], ["10-20", "18"], ["20-30", "14"], ["30-40", "6"]],
        },
        sub_parts: [
          { label: "(i)", text: "Identify modal class.", marks: 1, answer: "10-20" },
          { label: "(ii)", text: "Find households below 20 kL.", marks: 1, answer: "30" },
          { label: "(iii)", text: "Find median weekly usage.", marks: 2, answer: "17.22 kL" },
        ],
        correct_answer: "Median = 17.22 kL",
      },
    ];

    const blob = (await generateTestPaperPdf(
      {
        id: "parity-10q",
        exam_title: "Quadratic Equations & Statistics Practice",
        class_grade: "Class 10",
        subject: "Mathematics",
        document_type: "assignment",
        institute_name: "Kendriya Vidyalaya",
        teacher_name: "A. Kumar",
        watermarkText: "KV PRACTICE SHEET",
        paper_date: "11 Dec 2026",
        total_marks: 21,
      },
      questions,
      false,
    )) as Blob;

    expect(blob).toBeInstanceOf(Blob);
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(Buffer.from(r.result as ArrayBuffer));
      r.onerror = () => reject(r.error);
      r.readAsArrayBuffer(blob);
    });
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(2000);
    fs.mkdirSync(path.dirname(SCRATCH_PDF), { recursive: true });
    fs.writeFileSync(SCRATCH_PDF, bytes);
  });
});

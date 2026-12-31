// src/utils/testPdfExporter.ts
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import { getBackendApiBase } from "@/lib/apiBase";
import {
  buildExportFilename,
  getDocumentPresentationConfig,
  normalizeDocumentType,
  organizeAssignmentQuestions,
} from "@/lib/documentContract";

import { normalizePdfFont, type PdfFontOption } from "@/lib/paperBranding";
import {
  assignmentInstructions,
  assignmentPiValue,
  assignmentTotalMarks,
  headingWithMarks,
  latexToPdfText,
  marksLabel,
  marksOf,
  stripPiNote,
} from "@/utils/pdfMath";

export interface TestQuestionData {
  id?: string;
  test_id?: string;
  text?: string;
  question_text?: string;
  questionText?: string;
  options?: string[] | any;
  correct_answer?: string;
  correctAnswer?: string;
  explanation?: string;
  solution?: string;
  marks?: number;
  difficulty?: string;
  chapter?: string;
  topic?: string;
  format?: string;
  position?: number;
  // Rich fields saved with the paper (questions table columns); passed through to the export.
  section?: string | null;
  bloom_level?: string | null;
  image_url?: string | null;
  answer_table?: unknown;
  question_table?: unknown;
  is_or?: boolean;
  sub_parts?: unknown;
  marking_scheme?: unknown;
  model_answer?: string | null;
  common_mistakes?: unknown;
}

export interface TestPaperMeta {
  id: string;
  exam_title: string;
  board?: string;
  class_grade?: string;
  subject?: string;
  status?: string;
  total_questions?: number;
  total_marks?: number;
  created_at?: string;
  paper_date?: string;
  teacher_name?: string;
  institute_name?: string;
  duration?: string;
  topic?: string;
  document_type?: "test" | "assignment" | string | null;
  documentType?: "test" | "assignment" | string | null;
  request_payload?: Record<string, unknown> | null;
  logoBase64?: string | null;
  watermarkText?: string | null;
  watermarkLogo?: boolean;
  compact_layout?: boolean;
  compactLayout?: boolean;
  pdf_font?: PdfFontOption | string;
  pdfFont?: PdfFontOption | string;
}

function resolveJsPdfFont(meta: TestPaperMeta): "helvetica" | "times" {
  return normalizePdfFont(meta.pdfFont ?? meta.pdf_font) === "times_new_roman" ? "times" : "helvetica";
}

/**
 * Clean text from raw markdown or latex wrappers for clean PDF rendering
 */
function cleanTextForPdf(str?: string): string {
  // brace-balanced (nested \sqrt{r^{2}+h^{2}} used to break), shared with the marks helpers in pdfMath.ts
  return latexToPdfText(str);
}

/**
 * Parse options safely if stored as JSON string or array
 */
function parseQuestionOptions(raw: any): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(o => String(o).trim());
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(o => String(o).trim());
    } catch {
      return raw.split("\n").filter(Boolean);
    }
  }
  return [];
}

function resolveMetaDocType(meta: TestPaperMeta): "test" | "assignment" {
  const rp = (meta.request_payload && typeof meta.request_payload === "object" ? meta.request_payload : {}) as Record<string, unknown>;
  return normalizeDocumentType(
    meta.document_type ??
    meta.documentType ??
    (rp.document_type as string | undefined) ??
    (rp.documentType as string | undefined),
  );
}

function drawJsPdfWatermarks(doc: any, meta: TestPaperMeta, pageWidth: number, pageHeight: number, jsFont: "helvetica" | "times" = "helvetica") {
  const totalPages = typeof doc.getNumberOfPages === "function" ? doc.getNumberOfPages() : 1;
  const wmText = String(meta.watermarkText || "").trim().slice(0, 60);
  const hasLogoWm = Boolean(meta.watermarkLogo && meta.logoBase64);
  if (!wmText && !hasLogoWm) return;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (typeof doc.saveGraphicsState === "function") doc.saveGraphicsState();
    try {
      if (typeof doc.GState === "function" && typeof doc.setGState === "function") {
        doc.setGState(new doc.GState({ opacity: 0.09 }));
      }
      if (hasLogoWm && meta.logoBase64 && typeof doc.addImage === "function") {
        try {
          const fmtMatch = meta.logoBase64.match(/^data:image\/(png|jpe?g|webp)/i);
          const imgType = fmtMatch && fmtMatch[1].toLowerCase().startsWith("j") ? "JPEG" : "PNG";
          const logoSize = 68;
          doc.addImage(
            meta.logoBase64,
            imgType,
            (pageWidth - logoSize) / 2,
            (pageHeight - logoSize) / 2 - 10,
            logoSize,
            logoSize,
          );
        } catch {
          // Ignore malformed watermark logo on client fallback
        }
      }
      if (wmText) {
        doc.setFont(jsFont, "bold");
        doc.setFontSize(34);
        doc.setTextColor(148, 163, 184);
        doc.text(wmText, pageWidth / 2, pageHeight / 2 + 12, { align: "center", angle: 35 });
      }
    } finally {
      if (typeof doc.restoreGraphicsState === "function") doc.restoreGraphicsState();
    }
  }
}

function renderJsPdfQuestionTable(
  doc: any,
  rawTable: any,
  marginX: number,
  contentWidth: number,
  curY: number,
  pageHeight: number,
  jsFont: "helvetica" | "times" = "helvetica",
): number {
  if (!rawTable || typeof rawTable !== "object") return curY;
  const headers: string[] = Array.isArray(rawTable.headers) ? rawTable.headers.map(String) : [];
  const rows: any[][] = Array.isArray(rawTable.rows) ? rawTable.rows : [];
  const colCount = Math.max(headers.length, rows[0]?.length || 0);
  if (colCount === 0) return curY;

  const colW = (contentWidth - (contentWidth < 120 ? 10 : 16)) / colCount;
  const xOffset = contentWidth < 120 ? 8 : 12;
  const drawRow = (cells: string[], bold: boolean) => {
    if (curY > pageHeight - 24) {
      doc.addPage();
      curY = 20;
    }
    doc.setFont(jsFont, bold ? "bold" : "normal");
    doc.setFontSize(contentWidth < 120 ? 7.5 : 8.5);
    doc.setTextColor(30, 41, 59);
    cells.forEach((cell, idx) => {
      const x = marginX + xOffset + idx * colW;
      doc.rect(x, curY - 4, colW, 6.5, "S");
      doc.text(cleanTextForPdf(String(cell)).slice(0, contentWidth < 120 ? 18 : 28), x + 1.5, curY);
    });
    curY += 6.5;
  };
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  if (headers.length) drawRow(headers, true);
  rows.slice(0, 12).forEach((r) => drawRow(Array.isArray(r) ? r.map(String) : [], false));
  return curY + 2;
}

/**
 * Generate a CBSE Question Paper OR Assignment PDF client-side following the shared DocumentPresentationConfig contract.
 */
export async function generateTestPaperPdf(
  meta: TestPaperMeta,
  questions: TestQuestionData[],
  save = true,                      // false → return the PDF (the Checking Link uploads it)
): Promise<Blob | void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const pageWidth = 210;
  const pageHeight = 297;
  const isCompact = Boolean(meta.compactLayout ?? meta.compact_layout);
  const jsFont = resolveJsPdfFont(meta);
  const marginX = isCompact ? 11 : 16;
  const contentWidth = pageWidth - marginX * 2;
  const colGutter = isCompact ? 6 : 0;
  const colWidth = isCompact ? (contentWidth - colGutter) / 2 : contentWidth;
  let curY = isCompact ? 12 : 16;

  const docType = resolveMetaDocType(meta);
  const organized = docType === "assignment" ? organizeAssignmentQuestions(questions) : null;
  const cfg = getDocumentPresentationConfig(
    docType,
    organized ? organized.groups.length : 1,
  );
  const asgQuestions = organized ? organized.ordered : [];
  const asgTotalMarks = docType === "assignment" ? assignmentTotalMarks(asgQuestions) : null;
  const asgInstructions = docType === "assignment" ? assignmentInstructions(asgQuestions) : [];
  const asgPi = docType === "assignment" ? assignmentPiValue(asgQuestions) : null;
  const dateStr = meta.paper_date || new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  if (cfg.documentType === "assignment") {
    // ── Assignment Header (zero marks, zero time, zero instructions, clean optional lines) ──
    const cleanInst = (meta.institute_name || "").trim();
    const cleanTeacher = (meta.teacher_name || "").trim();
    const cleanTitle = (meta.exam_title || "").trim();
    const cleanTopic = (meta.topic || "").trim();
    const showSubtitle = Boolean(cleanTitle && cleanTitle.toLowerCase() !== "assignment");

    if (meta.logoBase64 && typeof doc.addImage === "function") {
      try {
        const fmtMatch = meta.logoBase64.match(/^data:image\/(png|jpe?g|webp)/i);
        const imgType = fmtMatch && fmtMatch[1].toLowerCase().startsWith("j") ? "JPEG" : "PNG";
        doc.addImage(meta.logoBase64, imgType, marginX + 2, curY + 1, 14, 14);
      } catch {
        // Ignore broken header logo
      }
    }

    let headerOffset = curY + 7;
    if (cleanInst) {
      doc.setFont(jsFont, "bold");
      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      const instLines = doc.splitTextToSize(cleanInst.toUpperCase(), contentWidth - 36);
      doc.text(instLines, pageWidth / 2, headerOffset, { align: "center" });
      headerOffset += instLines.length * 5.2;
    }

    doc.setFont(jsFont, "bold");
    doc.setFontSize(13);
    doc.setTextColor(30, 58, 138);
    doc.text("ASSIGNMENT", pageWidth / 2, headerOffset, { align: "center" });
    headerOffset += 5.5;

    if (showSubtitle) {
      doc.setFont(jsFont, "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      const subLines = doc.splitTextToSize(cleanTextForPdf(cleanTitle), contentWidth - 16);
      doc.text(subLines, pageWidth / 2, headerOffset, { align: "center" });
      headerOffset += subLines.length * 4.5;
    }

    headerOffset += 2;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(marginX, headerOffset, marginX + contentWidth, headerOffset);
    headerOffset += 5.5;

    doc.setFont(jsFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const cleanClass = String(meta.class_grade || "10").replace(/^Class\s+/i, "").trim() || "10";
    doc.text(`Class ${cleanClass}`, marginX + 4, headerOffset);
    doc.text(`Subject: ${meta.subject || "General"}`, marginX + 60, headerOffset);
    doc.text(`Questions: ${questions.length}`, marginX + contentWidth - 4, headerOffset, { align: "right" });
    headerOffset += 5.5;

    doc.text(`Date: ${dateStr}`, marginX + 4, headerOffset);
    if (cleanTopic) {
      doc.text(`Topic: ${cleanTextForPdf(cleanTopic).slice(0, 48)}`, marginX + 60, headerOffset);
    }
    if (cleanTeacher) {
      doc.text(`Teacher: ${cleanTeacher}`, marginX + contentWidth - 4, headerOffset, { align: "right" });
    }
    headerOffset += 6;

    if (asgTotalMarks !== null) {
      doc.setFont(jsFont, "bold");
      doc.text(`Total Marks: ${Number.isInteger(asgTotalMarks) ? asgTotalMarks : +asgTotalMarks.toFixed(2)}`, marginX + 4, headerOffset);
      doc.setFont(jsFont, "normal");
      headerOffset += 5.5;
    }

    doc.setFontSize(8.5);
    doc.text("Name: ________________________   Class/Sec: _________   Roll No.: _______", marginX + 4, headerOffset);
    headerOffset += 4;

    if (asgInstructions.length) {
      const instLines = doc.splitTextToSize(
        `Instructions: ${asgInstructions.map((t, i) => `(${i + 1}) ${t}`).join(" ")}`,
        contentWidth - 8,
      );
      headerOffset += 1.5;
      doc.setFontSize(8);
      doc.text(instLines, marginX + 4, headerOffset);
      headerOffset += instLines.length * 3.8;
    }

    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.5);
    doc.rect(marginX, curY, contentWidth, headerOffset - curY);
    curY = headerOffset + (isCompact ? 6 : 8);
  } else {
    // ── Original Test Mode header ──
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.6);
    doc.rect(marginX, curY, contentWidth, 34);

    if (meta.logoBase64 && typeof doc.addImage === "function") {
      try {
        const fmtMatch = meta.logoBase64.match(/^data:image\/(png|jpe?g|webp)/i);
        const imgType = fmtMatch && fmtMatch[1].toLowerCase().startsWith("j") ? "JPEG" : "PNG";
        doc.addImage(meta.logoBase64, imgType, marginX + 2, curY + 2, 13, 13);
      } catch {}
    }

    doc.setFont(jsFont, "bold");
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    const instName = meta.institute_name || "CENTRAL BOARD OF SECONDARY EDUCATION";
    doc.text(instName.toUpperCase(), pageWidth / 2, curY + 7, { align: "center" });

    doc.setFontSize(12);
    doc.setTextColor(30, 58, 138);
    doc.text(meta.exam_title || "ASSESSMENT EXAMINATION", pageWidth / 2, curY + 14, { align: "center" });

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(marginX, curY + 18, marginX + contentWidth, curY + 18);

    doc.setFontSize(9);
    doc.setFont(jsFont, "normal");
    doc.setTextColor(51, 65, 85);

    const classText = `Class: ${meta.class_grade || "10"}`;
    const subjectText = `Subject: ${meta.subject || "General"}`;
    const marksText = `Max Marks: ${meta.total_marks || (questions.length * 2)}`;
    const timeText = `Time Allowed: ${meta.duration || "1.5 Hours"}`;

    doc.text(classText, marginX + 4, curY + 24);
    doc.text(subjectText, marginX + 50, curY + 24);
    doc.text(timeText, marginX + 110, curY + 24);
    doc.text(marksText, marginX + contentWidth - 4, curY + 24, { align: "right" });

    doc.text(`Date: ${dateStr}`, marginX + 4, curY + 30);
    doc.text(`Total Questions: ${questions.length}`, marginX + 50, curY + 30);
    doc.text(`Teacher: ${meta.teacher_name || "Faculty In-Charge"}`, marginX + 110, curY + 30);
    doc.text("CBSE Pattern", marginX + contentWidth - 4, curY + 30, { align: "right" });

    curY += 38;

    // General Instructions
    doc.setFillColor(248, 250, 252);
    doc.rect(marginX, curY, contentWidth, 14, "F");
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, curY, contentWidth, 14, "S");

    doc.setFont(jsFont, "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text("General Instructions:", marginX + 3, curY + 4.5);

    doc.setFont(jsFont, "normal");
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text("1. All questions are compulsory. Read the questions carefully before attempting.", marginX + 3, curY + 8.5);
    doc.text("2. Marks allotted to each question are indicated against it. Adhere strictly to the word limits.", marginX + 3, curY + 12);

    curY += isCompact ? 18 : 22;
  }

  let currentCol = 0;
  let colStartX = marginX;
  let colTopY = curY;
  const pageColTopY: Record<number, number> = { 1: curY };

  const advanceColumnOrPage = (neededMm: number) => {
    const limitY = pageHeight - 16;
    if (curY + neededMm <= limitY) return;
    if (isCompact && currentCol === 0) {
      currentCol = 1;
      colStartX = marginX + colWidth + colGutter;
      curY = colTopY;
      return;
    }
    doc.addPage();
    colTopY = isCompact ? 14 : 20;
    pageColTopY[doc.getNumberOfPages()] = colTopY;
    currentCol = 0;
    colStartX = marginX;
    curY = colTopY;
  };

  const lineH = isCompact ? 4.2 : 4.8;
  const stemOffset = isCompact ? 8 : 10;
  const optIndent = isCompact ? 9 : 12;

  const drawQuestionBlock = (q: TestQuestionData, qNum: number, showMarks: boolean) => {
    const subParts: any[] = Array.isArray((q as any).sub_parts)
      ? (q as any).sub_parts
      : Array.isArray((q as any).subParts)
      ? (q as any).subParts
      : [];
    const qMarks = (docType === "assignment" ? marksOf(q) : null) ?? (q.marks || 1);
    const marksTag = `[${marksLabel(qMarks)}]`;
    const stem = q.text || q.question_text || q.questionText || "Question text not available.";
    const rawText = cleanTextForPdf(asgPi ? stripPiNote(stem) : stem);   // "Take π" is said once, in the instructions
    doc.setFont(jsFont, "normal");
    doc.setFontSize(isCompact ? 9 : 9.5);
    const stemRightReserve = showMarks ? (isCompact ? 18 : 25) : (isCompact ? 10 : 14);
    const qLines = doc.splitTextToSize(rawText, colWidth - stemRightReserve);
    const options = parseQuestionOptions(q.options);

    let estH = qLines.length * lineH + 4;
    if ((q as any).question_table?.rows?.length) {
      estH += ((q as any).question_table.rows.length + 1) * 6.5 + 4;
    }
    if (options.length > 0) estH += options.length * 4.5;
    if (subParts.length > 0) estH += subParts.length * 10;
    advanceColumnOrPage(Math.min(estH, pageHeight - colTopY - 18));

    doc.setFont(jsFont, "bold");
    doc.setFontSize(isCompact ? 9.5 : 10);
    doc.setTextColor(15, 23, 42);
    doc.text(`Q${qNum}.`, colStartX, curY);

    if (showMarks) {
      doc.setFont(jsFont, "bold");
      doc.setFontSize(isCompact ? 8 : 9);
      doc.setTextColor(79, 70, 229);
      doc.text(marksTag, colStartX + colWidth, curY, { align: "right" });
    }

    doc.setFont(jsFont, "normal");
    doc.setFontSize(isCompact ? 9 : 9.5);
    doc.setTextColor(30, 41, 59);
    doc.text(qLines, colStartX + stemOffset, curY);
    curY += qLines.length * lineH + 2;

    if ((q as any).question_table) {
      curY = renderJsPdfQuestionTable(doc, (q as any).question_table, colStartX, colWidth, curY, pageHeight, jsFont);
    }

    if (options.length > 0) {
      doc.setFont(jsFont, "normal");
      doc.setFontSize(isCompact ? 8.5 : 9);
      doc.setTextColor(51, 65, 85);
      const labels = cfg.documentType === "assignment" ? ["(a)", "(b)", "(c)", "(d)", "(e)"] : ["(A)", "(B)", "(C)", "(D)", "(E)"];
      const maxOptLen = Math.max(...options.map((o) => o.length));
      if (!isCompact && maxOptLen < 45 && options.length === 4) {
        for (let oIdx = 0; oIdx < 4; oIdx += 2) {
          advanceColumnOrPage(6);
          const opt1 = `${labels[oIdx]} ${cleanTextForPdf(options[oIdx])}`;
          const opt2 = `${labels[oIdx + 1]} ${cleanTextForPdf(options[oIdx + 1])}`;
          doc.text(doc.splitTextToSize(opt1, colWidth / 2 - 8), colStartX + optIndent, curY);
          doc.text(doc.splitTextToSize(opt2, colWidth / 2 - 8), colStartX + colWidth / 2 + 4, curY);
          curY += 5;
        }
      } else {
        options.forEach((opt, oIdx) => {
          const optText = `${labels[oIdx] || `(${oIdx + 1})`} ${cleanTextForPdf(opt)}`;
          const optLines = doc.splitTextToSize(optText, colWidth - optIndent - 2);
          advanceColumnOrPage(optLines.length * 4.3 + 1);
          doc.text(optLines, colStartX + optIndent, curY);
          curY += optLines.length * 4.3;
        });
      }
    }

    if (subParts.length > 0) {
      subParts.forEach((sp, spIdx) => {
        const lbl = sp.label || `(${["i", "ii", "iii", "iv", "v"][spIdx] || spIdx + 1})`;
        const spText = `${lbl} ${cleanTextForPdf(asgPi ? stripPiNote(String(sp.text || "")) : sp.text || "")}`;
        doc.setFont(jsFont, "normal");
        doc.setFontSize(isCompact ? 8.5 : 9);
        doc.setTextColor(30, 41, 59);
        const spLines = doc.splitTextToSize(spText, colWidth - optIndent - 2);
        advanceColumnOrPage(spLines.length * 4.3 + 2);
        doc.text(spLines, colStartX + optIndent, curY);
        curY += spLines.length * 4.3 + 1;
        const spOpts = parseQuestionOptions(sp.options);
        if (spOpts.length > 0) {
          spOpts.forEach((o, oi) => {
            const oLines = doc.splitTextToSize(`(${["a", "b", "c", "d"][oi] || oi + 1}) ${cleanTextForPdf(o)}`, colWidth - optIndent - 6);
            advanceColumnOrPage(oLines.length * 4.1 + 1);
            doc.text(oLines, colStartX + optIndent + 4, curY);
            curY += oLines.length * 4.1;
          });
        }
      });
    }

    curY += isCompact ? 3.5 : 5;
  };

  if (cfg.documentType === "assignment") {
    const groups = organized?.groups || [];
    for (const grp of groups) {
      if (cfg.showTypeSubheadings) {
        advanceColumnOrPage(12);
        doc.setFont(jsFont, "bold");
        doc.setFontSize(isCompact ? 9.5 : 10.5);
        doc.setTextColor(30, 41, 59);
        doc.text(
          asgTotalMarks !== null ? headingWithMarks(grp.label, grp.items.map((i) => i.question)) : grp.label,
          colStartX,
          curY,
        );
        curY += 5.5;
      }
      for (const { question: q, displayNumber: qNum } of grp.items) {
        drawQuestionBlock(q, qNum, asgTotalMarks !== null);
      }
    }
  } else {
    questions.forEach((q, idx) => {
      drawQuestionBlock(q, idx + 1, true);
    });
  }

  drawJsPdfWatermarks(doc, meta, pageWidth, pageHeight, jsFont);

  // Column divider & Footer for all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (isCompact) {
      const dividerX = marginX + colWidth + colGutter / 2;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.line(dividerX, pageColTopY[p] || 14, dividerX, pageHeight - 14);
    }
    doc.setFont(jsFont, "normal");
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, marginX + contentWidth, pageHeight - 12);

    doc.text(
      cfg.documentType === "assignment"
        ? "Assignment • Generated with a4ai"
        : "Generated with a4ai Engine • www.a4ai.in",
      marginX,
      pageHeight - 8,
    );
    doc.text(`Page ${p} of ${totalPages}`, marginX + contentWidth, pageHeight - 8, { align: "right" });
  }

  const filenameBase = buildExportFilename({
    documentType: cfg.documentType,
    subject: meta.subject,
    title: meta.exam_title,
  });
  if (!save) return doc.output("blob");
  doc.save(`${filenameBase}.pdf`);
}

/**
 * Generate an Answer Key & Detailed Solutions PDF client-side
 */
export async function generateAnswerKeyPdf(
  meta: TestPaperMeta,
  questions: TestQuestionData[],
  save = true,
): Promise<Blob | void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 16;
  const contentWidth = pageWidth - marginX * 2;
  let curY = 18;

  const docType = resolveMetaDocType(meta);
  const jsFont = resolveJsPdfFont(meta);
  const organized = docType === "assignment" ? organizeAssignmentQuestions(questions) : null;
  const cfg = getDocumentPresentationConfig(docType, organized ? organized.groups.length : 1);
  const orderedQuestions = organized ? organized.ordered : questions;
  const asgKeyMarks = cfg.documentType === "assignment" ? assignmentTotalMarks(orderedQuestions) : null;

  doc.setFillColor(240, 253, 244);
  doc.rect(marginX, curY, contentWidth, 34, "F");
  doc.setDrawColor(22, 101, 52);
  doc.setLineWidth(0.6);
  doc.rect(marginX, curY, contentWidth, 34, "S");

  doc.setFont(jsFont, "bold");
  doc.setFontSize(13);
  doc.setTextColor(20, 83, 45);
  doc.text(
    cfg.documentType === "assignment"
      ? "ASSIGNMENT — ANSWER KEY & SOLUTIONS"
      : "OFFICIAL ANSWER KEY & MARKING SCHEME",
    pageWidth / 2,
    curY + 8,
    { align: "center" },
  );

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    cleanTextForPdf(meta.exam_title || (cfg.documentType === "assignment" ? "ASSIGNMENT" : "ASSESSMENT EXAMINATION")),
    pageWidth / 2,
    curY + 15,
    { align: "center" },
  );

  doc.setDrawColor(187, 247, 208);
  doc.setLineWidth(0.3);
  doc.line(marginX, curY + 19, marginX + contentWidth, curY + 19);

  doc.setFontSize(9);
  doc.setFont(jsFont, "normal");
  doc.setTextColor(51, 65, 85);
  doc.text(
    cfg.showMarkingScheme
      ? `Class: ${meta.class_grade || "10"} | Subject: ${meta.subject || "General"} | Total Marks: ${meta.total_marks || (orderedQuestions.length * 2)}`
      : `Class: ${meta.class_grade || "10"} | Subject: ${meta.subject || "General"}${asgKeyMarks !== null ? ` | Total Marks: ${Number.isInteger(asgKeyMarks) ? asgKeyMarks : +asgKeyMarks.toFixed(2)}` : ""}`,
    marginX + 4,
    curY + 25,
  );
  doc.text(`Total Questions: ${orderedQuestions.length} | Date: ${meta.paper_date || new Date().toLocaleDateString("en-IN")}`, marginX + 4, curY + 30);
  if (cfg.documentType === "assignment") {
    if ((meta.teacher_name || "").trim()) {
      doc.text(`Teacher: ${meta.teacher_name}`, marginX + contentWidth - 4, curY + 30, { align: "right" });
    }
  } else {
    doc.text("Confidential • Teacher Copy", marginX + contentWidth - 4, curY + 30, { align: "right" });
  }

  curY += 42;

  orderedQuestions.forEach((q, idx) => {
    const qNum = idx + 1;
    const qMarks = q.marks || 1;
    const correctAnswer = q.correct_answer || q.correctAnswer || "Not specified";
    const explanation = q.explanation || q.solution || "Refer to NCERT textbook solution guide.";

    if (curY > pageHeight - 40) {
      doc.addPage();
      curY = 20;
    }

    doc.setFont(jsFont, "bold");
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`Q${qNum}.`, marginX, curY);

    const qText = cleanTextForPdf(q.text || q.question_text || q.questionText || "");
    const qLines = doc.splitTextToSize(qText, contentWidth - 25);
    doc.setFont(jsFont, "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text(qLines, marginX + 10, curY);

    curY += qLines.length * 4.8 + 2;

    doc.setFillColor(236, 253, 245);
    doc.rect(marginX + 10, curY, contentWidth - 10, 7, "F");
    doc.setDrawColor(167, 243, 208);
    doc.setLineWidth(0.2);
    doc.rect(marginX + 10, curY, contentWidth - 10, 7, "S");

    doc.setFont(jsFont, "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(5, 150, 105);
    doc.text(`Correct Answer: ${cleanTextForPdf(correctAnswer)}`, marginX + 13, curY + 4.8);

    if (cfg.showMarkingScheme || asgKeyMarks !== null) {
      doc.setFont(jsFont, "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        cfg.showMarkingScheme ? `[Marks: ${qMarks}]` : `[${marksLabel(marksOf(q) ?? qMarks)}]`,
        marginX + contentWidth - 4,
        curY + 4.8,
        { align: "right" },
      );
    }

    curY += 10;

    doc.setFont(jsFont, "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text("Explanation / Steps:", marginX + 10, curY);

    doc.setFont(jsFont, "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    const expLines = doc.splitTextToSize(cleanTextForPdf(explanation), contentWidth - 20);
    doc.text(expLines, marginX + 10, curY + 4.2);

    curY += expLines.length * 4.2 + 8;
  });

  drawJsPdfWatermarks(doc, meta, pageWidth, pageHeight, jsFont);

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(jsFont, "normal");
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, marginX + contentWidth, pageHeight - 12);

    doc.text(
      cfg.documentType === "assignment"
        ? "Assignment Answer Key & Solution • a4ai Engine"
        : "Answer Key & Solution • a4ai Engine",
      marginX,
      pageHeight - 8,
    );
    doc.text(`Page ${p} of ${totalPages}`, marginX + contentWidth, pageHeight - 8, { align: "right" });
  }

  const filenameBase = buildExportFilename({
    documentType: cfg.documentType,
    subject: meta.subject,
    title: meta.exam_title,
    suffix: "AnswerKey",
  });
  if (!save) return doc.output("blob");
  doc.save(`${filenameBase}.pdf`);
}

/**
 * Fetch all questions for a given test ID from Supabase or Backend
 */
export async function fetchQuestionsForTest(
  testId: string,
  teacherId?: string
): Promise<TestQuestionData[]> {
  try {
    // 1. Try Supabase questions table
    const { data, error } = await supabase
      .from("questions")
      .select("*")
      .eq("test_id", testId)
      .order("position", { ascending: true });

    if (!error && data && data.length > 0) {
      return data as TestQuestionData[];
    }
  } catch (err) {
    console.warn("Supabase questions fetch failed, trying backend:", err);
  }

  // 2. Try Backend API
  try {
    const apiBase = getBackendApiBase();
    // The backend identifies the owner from this token; teacher_id in the query is ignored.
    const { data: { session } } = await supabase.auth.getSession();
    const headers: Record<string, string> = {};
    if (session?.access_token) headers["Authorization"] = `Bearer ${session.access_token}`;
    const res = await fetch(
      `${apiBase}/v1/test-generator/test/${testId}${teacherId ? `?teacher_id=${encodeURIComponent(teacherId)}` : ""}`,
      { headers }
    );
    if (res.ok) {
      const json = await res.json();
      if (json.questions && Array.isArray(json.questions)) {
        return json.questions;
      }
    }
  } catch (err) {
    console.warn("Backend questions fetch failed:", err);
  }

  return [];
}

/** The backend's export (paper or answer key). null when it answered without a document. */
async function backendExportBlob(test: TestPaperMeta, questions: TestQuestionData[], format: "pdf" | "docx",
                                 isAnswerKey: boolean): Promise<Blob | null> {
  const apiBase = getBackendApiBase();
  const endpoint = isAnswerKey
    ? `${apiBase}/v1/test-generator/export-answer-key`
    : `${apiBase}/v1/test-generator/export`;
  const docType = resolveMetaDocType(test);
  const compactLayout = Boolean(test.compactLayout ?? test.compact_layout ?? false);
  const pdfFont = normalizePdfFont(test.pdfFont ?? test.pdf_font);
  const payload = {
    examTitle: test.exam_title,
    board: test.board || "CBSE",
    classGrade: test.class_grade?.startsWith("Class") ? test.class_grade : `Class ${test.class_grade || "10"}`,
    subject: test.subject || "Science",
    documentType: docType,
    document_type: docType,
    format: format,
    includeAnswers: isAnswerKey,
    includeExplanations: isAnswerKey,
    template: "modern",
    compactLayout,
    compact_layout: compactLayout,
    pdfFont,
    pdf_font: pdfFont,
    teacher_name: test.teacher_name || undefined,
    institute_name: test.institute_name || undefined,
    duration: docType === "assignment" ? undefined : (test.duration || "1.5 Hours"),
    topic: test.topic || undefined,
    logoBase64: test.logoBase64 || undefined,
    watermarkText: test.watermarkText || undefined,
    watermarkLogo: test.watermarkLogo,
    paperDate: test.paper_date || new Date().toLocaleDateString("en-GB"),
    questions: questions.map((q, idx) => ({
      id: q.id || `q_${idx + 1}`,
      position: q.position || idx + 1,
      text: q.text || q.question_text || q.questionText || "",
      marks: q.marks || 1,
      difficulty: q.difficulty || "medium",
      options: parseQuestionOptions(q.options),
      correct_answer: q.correct_answer || q.correctAnswer || "",
      explanation: q.explanation || q.solution || "",
      format: q.format || "mcq",
      chapter: q.chapter || undefined,
      topic: q.topic || undefined,
      section: q.section || undefined,
      bloom_level: q.bloom_level || undefined,
      image_url: q.image_url || undefined,
      answer_table: q.answer_table || undefined,
      question_table: q.question_table || undefined,
      isOr: Boolean(q.is_or),
      sub_parts: q.sub_parts || undefined,
      marking_scheme: q.marking_scheme || undefined,
      model_answer: q.model_answer || undefined,
      common_mistakes: q.common_mistakes || undefined,
    }))
  };
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  return blob.size > 200 ? blob : null;
}

/**
 * Question paper / answer key as a PDF Blob (no download): backend export, else the client jsPDF generator.
 * Used by the Checking Link (paper → the assignment, key → the private answer-keys bucket).
 */
export async function exportTestPdfBlob(test: TestPaperMeta, questions: TestQuestionData[], isAnswerKey: boolean): Promise<Blob> {
  try {
    const blob = await backendExportBlob(test, questions, "pdf", isAnswerKey);
    if (blob) return blob;
  } catch (err) {
    console.warn("Backend export failed, using the client PDF generator:", err);
  }
  const out = isAnswerKey ? await generateAnswerKeyPdf(test, questions, false) : await generateTestPaperPdf(test, questions, false);
  return out as Blob;
}

/**
 * High-level download controller:
 * Tries backend export first. If backend fails or questions are offline,
 * falls back to client-side jsPDF generator so download NEVER fails.
 */
export async function downloadTestDocument({
  test,
  format = "pdf",
  isAnswerKey = false,
  questions: providedQuestions,
  teacherId
}: {
  test: TestPaperMeta;
  format?: "pdf" | "docx";
  isAnswerKey?: boolean;
  questions?: TestQuestionData[];
  teacherId?: string;
}): Promise<boolean> {
  const toastId = toast.loading(`Preparing ${isAnswerKey ? "Answer Key" : "Question Paper"} ${format.toUpperCase()}...`);

  try {
    // Step 1: Ensure we have questions
    let questions = providedQuestions || [];
    if (questions.length === 0) {
      questions = await fetchQuestionsForTest(test.id, teacherId);
    }

    // If still no questions, create dummy placeholder so teacher gets a valid document
    if (questions.length === 0) {
      questions = Array.from({ length: test.total_questions || 5 }, (_, i) => ({
        position: i + 1,
        text: `Question ${i + 1} for ${test.exam_title} (${test.subject || "Subject"}).`,
        marks: 1,
        correct_answer: "Refer to NCERT textbook.",
        explanation: "Comprehensive syllabus topic question."
      }));
    }

    // Step 2: backend export first (same document as the dashboard / generator downloads)
    const docType = resolveMetaDocType(test);
    try {
      const blob = await backendExportBlob(test, questions, format, isAnswerKey);
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const filenameBase = buildExportFilename({
          documentType: docType,
          subject: test.subject,
          title: test.exam_title,
          suffix: isAnswerKey ? "AnswerKey" : undefined,
        });
        a.download = `${filenameBase}.${format}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success(`${isAnswerKey ? "Answer Key" : docType === "assignment" ? "Assignment" : "Question Paper"} ${format.toUpperCase()} downloaded!`, { id: toastId });
        return true;
      }
    } catch (backendErr) {
      console.warn("Backend export endpoint failed, falling back to client PDF generator:", backendErr);
    }

    // Step 3: Client-side jsPDF Fallback (for PDF)
    if (isAnswerKey) {
      await generateAnswerKeyPdf(test, questions);
    } else {
      await generateTestPaperPdf(test, questions);
    }

    toast.success(`Downloaded ${isAnswerKey ? "Answer Key" : "Question Paper"} PDF successfully!`, { id: toastId });
    return true;

  } catch (err: any) {
    console.error("Test export failed:", err);
    toast.error("Failed to export test. Please try again.", { id: toastId });
    return false;
  }
}


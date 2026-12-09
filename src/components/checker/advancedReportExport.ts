// src/components/checker/advancedReportExport.ts
// Advanced report PDF: summary page, question breakdown, coaching, and per-question detail pages
// with the student's answer image alongside step-by-step analysis, correct solution, and personal advice.
// Requires solutions (session) + advice (sheet) from the advanced checking pipeline (migration 48).

import { supabase } from "@/lib/supabaseClient";
import { BUCKET, countedTotal, signedUrls } from "./copyCheckerApi";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import type { GradedQuestion, Advice, Solutions } from "./AiGradeBreakdown";
import { effectiveMarks } from "./AiGradeBreakdown";
import { marksText, sheetTotal } from "./checkerExport";
import { markedCopyPages } from "./markedCopyExport";

const W = 1240, H = 1754;             // A4 at 150 dpi
const P = 60;                          // page padding
const CONTENT_W = W - 2 * P;

const SANS = "Inter, 'Segoe UI', Arial, sans-serif";
const COL = {
  bg: "#FFFFFF", fg: "#111827", muted: "#6B7280", border: "#E5E7EB",
  green: "#059669", greenBg: "#ECFDF5", greenBorder: "#A7F3D0",
  amber: "#D97706", amberBg: "#FFFBEB", amberBorder: "#FDE68A",
  red: "#DC2626", redBg: "#FEF2F2", redBorder: "#FECACA",
  blue: "#2563EB", blueBg: "#EFF6FF", blueBorder: "#BFDBFE",
  accent: "#7C3AED",
};

type Ctx = CanvasRenderingContext2D;

function wrapLines(ctx: Ctx, text: string, maxW: number, font: string): string[] {
  ctx.font = font;
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

function drawRoundedRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
}

function classify(gq: GradedQuestion): "correct" | "partial" | "wrong" | "skipped" {
  if (gq.counted === false) return "skipped";
  if (gq.not_attempted) return "skipped";
  const got = effectiveMarks(gq);
  if (got >= gq.max_marks * 0.95) return "correct";
  if (got > 0) return "partial";
  return "wrong";
}

function newPage(): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "top"; ctx.textAlign = "left";
  return { canvas, ctx };
}

// ── Summary page ──────────────────────────────────────────────────

function renderSummaryPage(
  session: CheckSession, sheet: CheckSheet,
  questions: GradedQuestion[], paperMax: number, blind: boolean,
): HTMLCanvasElement {
  const { canvas, ctx } = newPage();
  let y = P;

  // Header band
  drawRoundedRect(ctx, P, y, CONTENT_W, 100, 12, "#F3F4F6");
  ctx.fillStyle = COL.muted; ctx.font = `600 16px ${SANS}`;
  ctx.fillText("ADVANCED REPORT", P + 20, y + 16);
  ctx.fillStyle = COL.fg; ctx.font = `bold 26px ${SANS}`;
  const title = session.title.length > 50 ? session.title.slice(0, 50) + "..." : session.title;
  ctx.fillText(title, P + 20, y + 46, CONTENT_W - 40);
  ctx.fillStyle = COL.muted; ctx.font = `15px ${SANS}`;
  const meta = [session.class_grade && `Class ${session.class_grade}`, session.subject].filter(Boolean).join(" · ");
  ctx.fillText(meta, P + 20, y + 78, CONTENT_W - 40);
  y += 120;

  // Student name + score
  if (!blind) {
    ctx.fillStyle = COL.fg; ctx.font = `600 22px ${SANS}`;
    ctx.fillText(sheet.student_name, P, y);
    if (sheet.roll_no) {
      ctx.fillStyle = COL.muted; ctx.font = `16px ${SANS}`;
      ctx.fillText(`Roll No. ${sheet.roll_no}`, P + ctx.measureText(sheet.student_name).width + 16, y + 4);
    }
    y += 36;
  }

  // Big score
  const totalStr = marksText(sheet) ?? String(sheetTotal(sheet) ?? 0);
  ctx.fillStyle = COL.accent; ctx.font = `bold 72px ${SANS}`;
  ctx.fillText(totalStr, P, y);
  const totalW = ctx.measureText(totalStr).width;
  ctx.fillStyle = COL.muted; ctx.font = `bold 36px ${SANS}`;
  ctx.fillText(` / ${paperMax}`, P + totalW, y + 28);
  y += 100;

  // Score bar
  const pct = paperMax > 0 ? (sheetTotal(sheet) ?? 0) / paperMax : 0;
  drawRoundedRect(ctx, P, y, CONTENT_W, 20, 10, "#E5E7EB");
  const barCol = pct >= 0.75 ? COL.green : pct >= 0.5 ? COL.amber : COL.red;
  if (pct > 0) drawRoundedRect(ctx, P, y, Math.max(20, CONTENT_W * Math.min(1, pct)), 20, 10, barCol);
  y += 44;

  // Counts: correct / partial / wrong
  const counted = questions.filter(q => q.counted !== false);
  const correct = counted.filter(q => classify(q) === "correct").length;
  const partial = counted.filter(q => classify(q) === "partial").length;
  const wrong = counted.filter(q => classify(q) === "wrong").length;
  const skipped = counted.filter(q => classify(q) === "skipped").length;

  const badges: [string, number, string, string][] = [
    ["Correct", correct, COL.greenBg, COL.green],
    ["Partial", partial, COL.amberBg, COL.amber],
    ["Needs Work", wrong, COL.redBg, COL.red],
  ];
  if (skipped > 0) badges.push(["Skipped", skipped, "#F3F4F6", COL.muted]);

  const bw = Math.floor((CONTENT_W - (badges.length - 1) * 16) / badges.length);
  badges.forEach(([label, count, bg, fg], i) => {
    const bx = P + i * (bw + 16);
    drawRoundedRect(ctx, bx, y, bw, 70, 10, bg);
    ctx.fillStyle = fg; ctx.font = `bold 32px ${SANS}`;
    ctx.textAlign = "center";
    ctx.fillText(String(count), bx + bw / 2, y + 10);
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText(label, bx + bw / 2, y + 48);
    ctx.textAlign = "left";
  });
  y += 100;

  // Question breakdown table
  ctx.fillStyle = COL.fg; ctx.font = `bold 22px ${SANS}`;
  ctx.fillText("Question Breakdown", P, y); y += 36;

  // Table header
  const cols = [P, P + 100, P + 220, P + 400, P + CONTENT_W];
  ctx.fillStyle = "#F9FAFB";
  ctx.fillRect(P, y, CONTENT_W, 30);
  ctx.fillStyle = COL.muted; ctx.font = `bold 13px ${SANS}`;
  ctx.fillText("Q. No", cols[0] + 8, y + 8);
  ctx.fillText("Marks", cols[1] + 8, y + 8);
  ctx.fillText("Status", cols[2] + 8, y + 8);
  ctx.fillText("Comment", cols[3] + 8, y + 8);
  y += 32;

  for (const gq of counted) {
    const status = classify(gq);
    const got = effectiveMarks(gq);
    const commentLines = wrapLines(ctx, gq.feedback || "", cols[4] - cols[3] - 16, `13px ${SANS}`);
    const rowH = Math.max(28, commentLines.length * 18 + 8);

    if (y + rowH > H - P - 30) {
      // footer
      ctx.fillStyle = COL.muted; ctx.font = `12px ${SANS}`;
      ctx.textAlign = "center";
      ctx.fillText("continued on next page", W / 2, H - P);
      ctx.textAlign = "left";
      break;
    }

    // row bg
    ctx.strokeStyle = COL.border; ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(P, y + rowH); ctx.lineTo(P + CONTENT_W, y + rowH); ctx.stroke();

    ctx.fillStyle = COL.fg; ctx.font = `bold 14px ${SANS}`;
    ctx.fillText(`Q${gq.q_no}`, cols[0] + 8, y + 6);

    ctx.font = `14px ${SANS}`;
    ctx.fillText(`${got}/${gq.max_marks}`, cols[1] + 8, y + 6);

    const statusCol = status === "correct" ? COL.green : status === "partial" ? COL.amber : status === "skipped" ? COL.muted : COL.red;
    const statusLabel = status === "correct" ? "Correct" : status === "partial" ? "Partial" : status === "skipped" ? "Skipped" : "Needs Work";
    drawRoundedRect(ctx, cols[2] + 8, y + 3, ctx.measureText(statusLabel).width + 16, 22, 4,
      status === "correct" ? COL.greenBg : status === "partial" ? COL.amberBg : status === "skipped" ? "#F3F4F6" : COL.redBg);
    ctx.fillStyle = statusCol; ctx.font = `bold 12px ${SANS}`;
    ctx.fillText(statusLabel, cols[2] + 16, y + 7);

    ctx.fillStyle = COL.fg; ctx.font = `13px ${SANS}`;
    commentLines.forEach((line, i) => ctx.fillText(line, cols[3] + 8, y + 6 + i * 18, cols[4] - cols[3] - 16));

    y += rowH;
  }

  return canvas;
}

// ── Focus / coaching page ─────────────────────────────────────────

function renderFocusPage(advice: Advice): HTMLCanvasElement | null {
  if (!advice.strengths?.length && !advice.focus?.length) return null;
  const { canvas, ctx } = newPage();
  let y = P;

  ctx.fillStyle = COL.fg; ctx.font = `bold 28px ${SANS}`;
  ctx.fillText("What To Focus On", P, y); y += 50;

  if (advice.strengths.length > 0) {
    drawRoundedRect(ctx, P, y, CONTENT_W, 36, 8, COL.greenBg, COL.greenBorder);
    ctx.fillStyle = COL.green; ctx.font = `bold 15px ${SANS}`;
    ctx.fillText("STRENGTHS", P + 16, y + 10);
    y += 50;

    for (const s of advice.strengths) {
      const lines = wrapLines(ctx, s, CONTENT_W - 40, `16px ${SANS}`);
      ctx.fillStyle = COL.green; ctx.font = `bold 16px ${SANS}`;
      ctx.fillText("✓", P + 8, y);
      ctx.fillStyle = COL.fg; ctx.font = `16px ${SANS}`;
      lines.forEach((line, i) => ctx.fillText(line, P + 32, y + i * 24));
      y += lines.length * 24 + 12;
    }
    y += 20;
  }

  if (advice.focus.length > 0) {
    drawRoundedRect(ctx, P, y, CONTENT_W, 36, 8, COL.amberBg, COL.amberBorder);
    ctx.fillStyle = COL.amber; ctx.font = `bold 15px ${SANS}`;
    ctx.fillText("FOCUS AREAS", P + 16, y + 10);
    y += 50;

    for (const f of advice.focus) {
      const lines = wrapLines(ctx, f, CONTENT_W - 40, `16px ${SANS}`);
      ctx.fillStyle = COL.amber; ctx.font = `bold 16px ${SANS}`;
      ctx.fillText("→", P + 8, y);
      ctx.fillStyle = COL.fg; ctx.font = `16px ${SANS}`;
      lines.forEach((line, i) => ctx.fillText(line, P + 32, y + i * 24));
      y += lines.length * 24 + 12;
    }
  }

  return canvas;
}

// ── Per-question detail pages ─────────────────────────────────────

function renderQuestionPage(
  gq: GradedQuestion,
  solutions: Solutions | null,
  advice: Advice | null,
  pageImages: Map<number, HTMLImageElement>,
): HTMLCanvasElement[] {
  const pages: HTMLCanvasElement[] = [];
  const status = classify(gq);
  const got = effectiveMarks(gq);

  const { canvas, ctx } = newPage();
  pages.push(canvas);
  let y = P;

  // Question header
  const statusCol = status === "correct" ? COL.green : status === "partial" ? COL.amber : COL.red;
  const headerBg = status === "correct" ? COL.greenBg : status === "partial" ? COL.amberBg : COL.redBg;
  drawRoundedRect(ctx, P, y, CONTENT_W, 56, 10, headerBg);
  ctx.fillStyle = COL.fg; ctx.font = `bold 24px ${SANS}`;
  ctx.fillText(`Question ${gq.q_no}`, P + 16, y + 16);
  ctx.fillStyle = statusCol; ctx.font = `bold 20px ${SANS}`;
  ctx.textAlign = "right";
  ctx.fillText(`${got} / ${gq.max_marks}`, P + CONTENT_W - 16, y + 18);
  ctx.textAlign = "left";
  y += 72;

  // Student's work image (if available)
  const img = gq.page_index != null ? pageImages.get(gq.page_index) : null;
  if (img) {
    const imgMaxH = 400;
    const imgMaxW = CONTENT_W;
    const scale = Math.min(imgMaxW / img.naturalWidth, imgMaxH / img.naturalHeight, 1);
    const imgW = Math.round(img.naturalWidth * scale);
    const imgH = Math.round(img.naturalHeight * scale);

    drawRoundedRect(ctx, P, y, CONTENT_W, 32, 8, "#F3F4F6");
    ctx.fillStyle = COL.muted; ctx.font = `bold 13px ${SANS}`;
    ctx.fillText("STUDENT'S WORK", P + 12, y + 9);
    y += 40;

    ctx.save();
    ctx.beginPath();
    drawRoundedRect(ctx, P, y, imgW, imgH, 6, "#FFF");
    ctx.clip();
    ctx.drawImage(img, P, y, imgW, imgH);
    ctx.restore();
    ctx.strokeStyle = COL.border; ctx.lineWidth = 1;
    ctx.strokeRect(P, y, imgW, imgH);
    y += imgH + 20;
  }

  // Step-by-step analysis (sub-parts or main feedback)
  const analysisSection = (label: string, text: string, bgCol: string, borderCol: string, textCol: string) => {
    if (!text) return;
    if (y > H - 160) return; // skip if no room
    drawRoundedRect(ctx, P, y, CONTENT_W, 28, 6, bgCol, borderCol);
    ctx.fillStyle = textCol; ctx.font = `bold 12px ${SANS}`;
    ctx.fillText(label, P + 10, y + 8);
    y += 36;

    const lines = wrapLines(ctx, text, CONTENT_W - 20, `15px ${SANS}`);
    ctx.fillStyle = COL.fg; ctx.font = `15px ${SANS}`;
    for (const line of lines) {
      if (y > H - P - 20) break;
      ctx.fillText(line, P + 10, y);
      y += 22;
    }
    y += 12;
  };

  // Feedback
  if (gq.feedback && gq.feedback !== "See sub-part feedback") {
    analysisSection("ANALYSIS", gq.feedback, "#F3F4F6", COL.border, COL.muted);
  }
  if (gq.has_subparts) {
    for (const sp of gq.subpart_grades || []) {
      if (sp.counted === false) continue;
      if (y > H - 120) break;
      ctx.fillStyle = COL.fg; ctx.font = `bold 14px ${SANS}`;
      ctx.fillText(`Part ${sp.sub_id}: ${sp.marks_awarded}/${sp.max_marks}`, P + 10, y);
      y += 22;
      if (sp.feedback) {
        const lines = wrapLines(ctx, sp.feedback, CONTENT_W - 30, `14px ${SANS}`);
        ctx.fillStyle = COL.muted; ctx.font = `14px ${SANS}`;
        for (const line of lines) {
          if (y > H - P - 20) break;
          ctx.fillText(line, P + 20, y);
          y += 20;
        }
        y += 8;
      }
    }
  }

  // Solution (from solutions data)
  const leaves = gq.has_subparts
    ? (gq.subpart_grades || []).filter(s => s.counted !== false).map(s => s.sub_id)
    : [gq.q_no];
  const solTexts = leaves
    .map(k => solutions?.by_leaf[k]?.solution)
    .filter((s): s is string => !!s);
  if (solTexts.length > 0) {
    const sol = solTexts.join("\n\n");
    analysisSection("CORRECT SOLUTION", sol, COL.blueBg, COL.blueBorder, COL.blue);
  }

  // Advice (from advice data)
  const advTexts = leaves.flatMap(k => advice?.by_leaf[k]?.fixes || []);
  const encTexts = leaves.map(k => advice?.by_leaf[k]?.encouragement).filter((s): s is string => !!s);
  if (advTexts.length > 0 || encTexts.length > 0) {
    const advAll = [...advTexts, ...encTexts].join("\n");
    analysisSection("WHAT TO IMPROVE", advAll, COL.amberBg, COL.amberBorder, COL.amber);
  }

  return pages;
}

// ── Main builder ──────────────────────────────────────────────────

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

export async function buildAdvancedReportPdf(
  session: CheckSession, sheet: CheckSheet,
  solutions: Solutions | null, advice: Advice | null,
  opts: { urls: Record<string, string>; blind: boolean },
): Promise<Blob> {
  const r = sheet.ai_result;
  if (!r) throw new Error("This copy has not been checked yet.");
  const { jsPDF } = await import("jspdf");

  const paperMax = session.rubric ? countedTotal(session.rubric) : (r.max_marks || 0);
  const counted = (r.graded_questions || []).filter(q => q.counted !== false);

  // Load page images
  const all = markedCopyPages(sheet);
  const missing = all.filter(p => !opts.urls[p]);
  const urls = missing.length ? { ...opts.urls, ...(await signedUrls(missing)) } : opts.urls;
  const pageImages = new Map<number, HTMLImageElement>();
  await Promise.all(all.map(async (p, i) => {
    if (urls[p]) {
      try { pageImages.set(i, await loadImage(urls[p])); } catch { /* skip */ }
    }
  }));

  // Build pages
  const canvases: HTMLCanvasElement[] = [];

  // 1. Summary
  canvases.push(renderSummaryPage(session, sheet, r.graded_questions || [], paperMax, opts.blind));

  // 2. Focus / coaching
  if (advice) {
    const focus = renderFocusPage(advice);
    if (focus) canvases.push(focus);
  }

  // 3. Per-question detail pages
  for (const gq of counted) {
    if (gq.not_attempted && classify(gq) === "skipped") continue;
    const qPages = renderQuestionPage(gq, solutions, advice, pageImages);
    canvases.push(...qPages);
  }

  // Assemble PDF
  let pdf: InstanceType<typeof jsPDF> | null = null;
  for (const c of canvases) {
    const pdfW = 210;
    const pdfH = Math.round((c.height / c.width) * pdfW);
    if (!pdf) pdf = new jsPDF({ orientation: "p", unit: "mm", format: [pdfW, pdfH] });
    else pdf.addPage([pdfW, pdfH], "p");
    pdf.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, pdfW, pdfH);
  }

  if (!pdf) throw new Error("No pages generated.");
  return pdf.output("blob");
}

export function advancedReportFileName(session: CheckSession, sheet: CheckSheet, blind: boolean): string {
  const clean = (t: string) => t.replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 50);
  const who = blind ? "student" : clean(sheet.student_name) || "student";
  return `${clean(session.title) || "check"}_${who}_report.pdf`;
}

export async function downloadAdvancedReport(
  session: CheckSession, sheet: CheckSheet,
  solutions: Solutions | null, advice: Advice | null,
  opts: { urls: Record<string, string>; blind: boolean },
): Promise<void> {
  const blob = await buildAdvancedReportPdf(session, sheet, solutions, advice, opts);
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  if (!uid) throw new Error("Please log in again.");
  const folder = `${uid}/${session.id}/${sheet.id}/rendered`;
  const path = `${folder}/report_${Date.now()}.pdf`;
  const store = supabase.storage.from(BUCKET);
  const { error } = await store.upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(error.message);
  const { data: old } = await store.list(folder);
  const stale = (old || []).map(f => `${folder}/${f.name}`).filter(p => p !== path && p.endsWith("_report.pdf"));
  if (stale.length) await store.remove(stale);
  const { data: signed, error: signError } = await store.createSignedUrl(path, 600, {
    download: advancedReportFileName(session, sheet, opts.blind),
  });
  if (signError || !signed?.signedUrl) throw new Error(signError?.message || "Could not create the download link.");
  window.location.assign(signed.signedUrl);
}

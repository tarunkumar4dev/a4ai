// Teacher-initiated sharing of one direct Check Copies result. The raw pages and
// the teacher's key never leave the checker. Only a marked PDF gets a link.
import { supabase } from "@/lib/supabaseClient";
import { indianMobile10, waLink } from "@/lib/parentNotify";
import { shrinkPdf, UPLOAD_LIMIT_BYTES } from "@/lib/pdfCompress";
import { graceOf, isPublishable } from "./checkerExport";
import { finalTotal } from "./copyTotal";
import { BUCKET, countedTotal, type CheckSession, type CheckSheet } from "./copyCheckerApi";
import { buildMarkedCopyPdf, markedCopyFileName, markedCopyPages } from "./markedCopyExport";
export { resendNote } from "./parentResend";

export const LINK_DAYS = 7;
/** Part of the stored parent PDF's name. Bump it whenever what the PDF draws changes, or an old file with the same
 *  marks is handed out again: "parent-v1" files from 14-16 Dec still print grace as "19+2*" (fixed 16 Dec, 86f7a4a). */
export const PARENT_PDF_VERSION = "parent-v2";
export type ParentContact = { id: string; name: string; parent_phone: string | null; is_active: boolean | null };
export type CopyScore = { total: number; max: number; percent: number };

export function isTest(session: CheckSession) {
  return (session.source === "test" || session.source === "upload") && !session.assignment_id
    && session.rubric?.document_type !== "assignment";
}

export function copyScore(sheet: CheckSheet, paperMax?: number): CopyScore | null {
  if (!isPublishable(sheet) || !sheet.ai_result || sheet.submission_id) return null;
  const max = Number(paperMax ?? sheet.ai_result.max_marks ?? sheet.max_marks);
  const total = finalTotal(sheet, Number.isFinite(max) ? max : null);
  if (total == null || !Number.isFinite(total) || !Number.isFinite(max) || max <= 0 || total < 0 || total > max) return null;
  return { total, max, percent: Math.round(total / max * 1000) / 10 };
}

// Legacy checks with a PDF but no normalized pages can't be drawn in full.
// Refuse partial copies, mixed student paths and papers / keys in the same bucket.
export function hasCopyPages(sheet: CheckSheet, teacherId: string): boolean {
  const normalized = sheet.ai_result?.norm_pages;
  const pages = markedCopyPages(sheet);
  if (!pages.length || new Set(pages).size !== pages.length) return false;
  if (normalized?.length) {
    if (pages.length < sheet.pages.length || new Set(normalized.map(p => p.index)).size !== pages.length
      || normalized.some(p => !Number.isInteger(p.index) || p.index < 0 || p.index >= pages.length)) return false;
  } else if (pages.length !== sheet.pages.length) return false;
  const folder = `${teacherId}/${sheet.session_id}/` + (normalized?.length ? `${sheet.id}/norm/` : `sheets/${sheet.id}/`);
  return pages.every(p => p?.startsWith(folder) && /^[\w.-]+\.(jpe?g|png|webp)$/i.test(p.slice(folder.length)));
}

// Students RLS applies here as it does in StudentPicker. Never match on name,
// roll number, array position, or fall back to a student's own mobile.
export async function parentContacts(ids: string[], signal: AbortSignal) {
  const byId = new Map<string, ParentContact>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase.from("students").select("id,name,parent_phone,is_active")
      .in("id", unique.slice(i, i + 100)).not("is_active", "is", false).abortSignal(signal);
    if (error) throw new Error("Couldn't load parent numbers. Check your connection and retry.");
    for (const row of data || []) byId.set(row.id, row);
  }
  return byId;
}

const line = (value: string | null, limit = 120) =>
  Array.from((value || "").replace(/\s+/g, " ").trim()).slice(0, limit).join("");

export function parentMessage(session: CheckSession, sheet: CheckSheet, score: CopyScore, link?: string) {
  const who = [line(sheet.student_name), sheet.roll_no && `Roll ${line(sheet.roll_no, 24)}`].filter(Boolean).join(" · ");
  const test = [line(session.title, 200), line(session.subject, 50), session.class_grade && `Class ${line(session.class_grade, 20)}`]
    .filter(Boolean).join(" · ");
  // score.total already includes anything the teacher awarded on top. It is sent as one number: a parent
  // reading "27 including 2 grace marks" learns that 2 of them were a concession, which is the teacher's
  // business, not the message's. The breakdown stays in the teacher's view.
  return [
    "Dear Parent/Guardian,", "", `*${who}*`, test,
    `Score *${score.total}/${score.max}* (${score.percent}%)`,
    "",
    link ? `Checked answer sheet with feedback (PDF, valid for ${LINK_DAYS} days)\n${link}\nPlease keep this link private.`
      : "The checked answer sheet with feedback is attached.",
  ].join("\n");
}

/** Verify the persisted result and recipient in one RLS read just before handing
 * off. Advice updates also change updated_at, so use checked_at + the editable
 * fields instead. Never silently substitute a different phone after a click. */
async function verifyRecipient(session: CheckSession, sheet: CheckSheet, phone: string, signal: AbortSignal) {
  const { data, error } = await supabase.from("check_sheets").select(`
    id, session_id, submission_id, student_id, student_name, roll_no, status, checked_at, ai_marks, final_marks, max_marks,
    ${sheet.grace_marks !== undefined ? "grace_marks," : ""}
    ${sheet.review_blocked !== undefined ? "review_blocked," : ""}
    student:students!student_id(id,parent_phone,is_active),
    exam:check_sessions!session_id(id,title,subject,class_grade,total_marks,rubric_status,source,assignment_id,kind:rubric->>document_type)
  `).eq("id", sheet.id).eq("session_id", session.id).abortSignal(signal).maybeSingle();
  if (error) throw new Error("Couldn't verify the result and parent number. Please retry.");
  const current = data as unknown as (CheckSheet & { student: ParentContact | null; exam: (CheckSession & { kind?: string }) | null }) | null;
  const exam = current?.exam;
  if (!current || !exam || current.id !== sheet.id || current.session_id !== session.id || exam.id !== session.id
    || !isPublishable(current) || current.submission_id || current.student_id !== sheet.student_id
    || current.student_name !== sheet.student_name || current.roll_no !== sheet.roll_no
    || current.checked_at !== sheet.checked_at || current.final_marks !== sheet.final_marks
    || current.ai_marks !== sheet.ai_marks || current.max_marks !== sheet.max_marks || graceOf(current) !== graceOf(sheet)
    || !isTest(exam) || exam.kind === "assignment" || exam.rubric_status !== session.rubric_status || exam.total_marks !== session.total_marks
    || exam.title !== session.title || exam.subject !== session.subject || exam.class_grade !== session.class_grade) {
    throw new Error("This result changed or is unavailable. Reopen the check before sharing.");
  }
  if (sheet.student_id && (current.student?.id !== sheet.student_id || current.student.is_active === false
      || indianMobile10(current.student.parent_phone) !== phone)) {
    throw new Error("Parent number changed or unavailable. Refresh the list and check the number.");
  }
}

async function renderCopy(session: CheckSession, sheet: CheckSheet, signal: AbortSignal) {
  const blob = await buildMarkedCopyPdf(session, sheet, { urls: {}, blind: false, signal });
  signal.throwIfAborted();
  return blob.size > UPLOAD_LIMIT_BYTES ? shrinkPdf(blob, { name: "Checked copy" }) : blob;
}

// Reopening WhatsApp, retrying after a lost upload response, or working in two tabs
// must not make another file. A recheck or a grace change gets a new immutable URL.
// Teacher downloads only prune marked_<timestamp>.pdf. Removing a sheet clears rendered/.
/** The slow part of a parent link: the checked PDF drawn and uploaded once under a name that is a hash of everything it
 *  shows. Makes no link and touches no flag, so it can run ahead of the teacher's tap (Send to all). */
async function stagePdf(session: CheckSession, sheet: CheckSheet, teacherId: string, score: CopyScore, signal: AbortSignal) {
  const store = supabase.storage.from(BUCKET);
  const folder = `${teacherId}/${session.id}/${sheet.id}/rendered`;
  const input = JSON.stringify([PARENT_PDF_VERSION, session.title, score, sheet.student_id, sheet.student_name, sheet.roll_no,
    sheet.checked_at, graceOf(sheet), sheet.pages, sheet.ai_result]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const name = `parent_${Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("")}.pdf`;
  const path = `${folder}/${name}`;
  const exists = async () => {
    const { data, error } = await store.list(folder, { search: name, limit: 1 }, { signal });
    if (error) throw new Error("Couldn't check PDF storage. Please retry.");
    return data?.some(f => f.name === name);
  };
  if (!(await exists())) {
    signal.throwIfAborted();
    const blob = await renderCopy(session, sheet, signal);
    signal.throwIfAborted();
    const { error } = await store.upload(path, blob, { contentType: "application/pdf", upsert: false, cacheControl: "0" });
    if (error && !(await exists())) throw new Error("Couldn't upload the checked PDF. Check your connection and retry.");
  }
  return { name, path };
}

async function pdfLink(session: CheckSession, sheet: CheckSheet, teacherId: string, score: CopyScore, signal: AbortSignal) {
  const store = supabase.storage.from(BUCKET);
  const { name, path } = await stagePdf(session, sheet, teacherId, score, signal);
  signal.throwIfAborted();
  const { data, error } = await store.createSignedUrl(path, LINK_DAYS * 86400, { download: "checked-answer-sheet.pdf" });
  if (error || !data?.signedUrl) throw new Error("Couldn't create a PDF link. Please retry.");
  const signature = new URL(data.signedUrl).searchParams.get("token");
  const { data: token, error: linkError } = await supabase.rpc("create_parent_pdf_link", {
    p_sheet: sheet.id, p_name: name, p_signature: signature,
  }).abortSignal(signal);
  if (linkError || !/^[\w-]{22}$/.test(token || "")) throw new Error("Couldn't create a short PDF link. Please retry.");
  return new URL("/p/" + token, window.location.origin).href;
}

export type PreparedCopy = { kind: "whatsapp"; href: string } | { kind: "file"; file: File; text: string };

/** Send to all: draws and uploads this copy's checked PDF ahead of the teacher's tap, and nothing else. The parent link is
 *  made when the teacher taps (prepareParentCopy then finds the file and only makes the link), so a copy whose link was
 *  taken back ("send again") keeps that mark until its new link really exists. */
export async function stageParentCopy(session: CheckSession, sheet: CheckSheet, teacherId: string,
  rawPhone: string, signal: AbortSignal): Promise<void> {
  const phone = indianMobile10(rawPhone);
  const score = copyScore(sheet, session.rubric ? countedTotal(session.rubric) : undefined);
  if (!phone || !score || !isTest(session) || sheet.session_id !== session.id || !hasCopyPages(sheet, teacherId)) {
    throw new Error("Check the parent number and the marked pages before sharing.");
  }
  await stagePdf(session, sheet, teacherId, score, signal);
}

export async function prepareParentCopy(session: CheckSession, sheet: CheckSheet, teacherId: string,
  rawPhone: string, kind: PreparedCopy["kind"], signal: AbortSignal): Promise<PreparedCopy> {
  const phone = indianMobile10(rawPhone);
  const score = copyScore(sheet, session.rubric ? countedTotal(session.rubric) : undefined);
  if (!phone || !score || !isTest(session) || sheet.session_id !== session.id || !hasCopyPages(sheet, teacherId)) {
    throw new Error("Check the parent number and the marked pages before sharing.");
  }
  let result: PreparedCopy;
  if (kind === "file") {
    const pdf = await renderCopy(session, sheet, signal);
    const file = new File([pdf], markedCopyFileName(session, sheet, false), { type: "application/pdf" });
    result = { kind, file, text: parentMessage(session, sheet, score) };
  } else {
    const link = await pdfLink(session, sheet, teacherId, score, signal);
    result = { kind, href: waLink(phone, parentMessage(session, sheet, score, link))! };
  }
  signal.throwIfAborted();
  await verifyRecipient(session, sheet, phone, signal);
  signal.throwIfAborted();
  return result;
}

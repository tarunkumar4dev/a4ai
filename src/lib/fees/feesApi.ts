// src/lib/fees/feesApi.ts — every Fees screen talks to the database through here (RPCs of migrations 60 + 61,
// plus RLS-scoped reads of the fee tables). Fetchers throw a FeeError so TanStack Query shows it.
// Query keys: ["institute", <id>, "fees", ...] — one prefix, so a money change refreshes every fee screen at once
// (feesInvalidate). These keys are separate from instituteQueries' INVALIDATES (no institute resource changes).
import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabaseClient";

export type FeeErrorKind = "permission" | "missing" | "other";
export class FeeError extends Error {
  constructor(message: string, readonly kind: FeeErrorKind) { super(message); }
}

/** Plain-English error. The RPCs already raise readable messages; this maps the technical ones. */
export function toFeeError(e: { code?: string; message?: string } | null | undefined): FeeError {
  const code = e?.code ?? "";
  if (code === "42501") return new FeeError(e?.message || "You don't have access to this section. Contact your institute admin.", "permission");
  // function / table not on the server yet (migration 60 / 61 not run)
  if (code === "PGRST202" || code === "42883" || code === "42P01" || code === "PGRST205") {
    return new FeeError("Fee management isn't switched on for this institute yet. Ask the a4ai team to enable it.", "missing");
  }
  return new FeeError(e?.message || "Something went wrong. Please try again.", "other");
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw toFeeError(error);
  return data as T;
}

export const feeKeys = {
  all: (inst: string) => ["institute", inst, "fees"] as const,
  generate: (inst: string) => ["institute", inst, "fees", "generate"] as const,
  summary: (inst: string, ay: string) => ["institute", inst, "fees", "summary", ay] as const,
  collection: (inst: string, month: number, year: number) => ["institute", inst, "fees", "collection", year, month] as const,
  recent: (inst: string, limit: number) => ["institute", inst, "fees", "recent", limit] as const,
  dues: (inst: string, classId: string) => ["institute", inst, "fees", "dues", classId] as const,
  defaulters: (inst: string, minDays: number) => ["institute", inst, "fees", "defaulters", minDays] as const,
  ledger: (inst: string, studentId: string) => ["institute", inst, "fees", "ledger", studentId] as const,
  structures: (inst: string) => ["institute", inst, "fees", "structures"] as const,
  discounts: (inst: string) => ["institute", inst, "fees", "discounts"] as const,
  monthPayments: (inst: string, month: number, year: number) => ["institute", inst, "fees", "monthPayments", year, month] as const,
  outstanding: (inst: string, studentId: string) => ["institute", inst, "fees", "outstanding", studentId] as const,
  reminderPreview: (inst: string, req: unknown) => ["institute", inst, "fees", "reminderPreview", JSON.stringify(req)] as const,
  health: (inst: string) => ["institute", inst, "fees", "health"] as const,
};

/** After any money change: every fee screen refetches (generation is not re-run). */
export function feesInvalidate(qc: QueryClient, inst: string) {
  return qc.invalidateQueries({
    queryKey: feeKeys.all(inst),
    predicate: q => q.queryKey[3] !== "generate",
  });
}

/* ─────────────── types (shapes of 61's RPCs) ─────────────── */
export interface ClassBreakdown {
  class_id: string | null; class_name: string; student_count: number; total_due: number; total_collected: number;
  outstanding: number; overdue: number; collection_rate: number | null;
}
export interface DuesSummary {
  institute_id: string; academic_year: string; total_due: number; total_collected: number; total_waived: number;
  total_outstanding: number; total_overdue: number; student_count: number; defaulter_count: number;
  collection_rate: number | null; classes: ClassBreakdown[];
}
export interface CollectionSummary {
  month: number; year: number; total_collected: number; total_transactions: number; previous_month_collected: number;
  change_percent: number | null;
  modes: { mode: string; amount: number; count: number }[];
  days: { date: string; amount: number; count: number }[];
  classes: { class_id: string | null; class_name: string; collected: number; outstanding: number }[];
}
export interface RecentPayment {
  payment_id: string; receipt_number: string; student_id: string; student_name: string; class_name: string | null;
  amount: number; payment_mode: string; reference_number: string | null; payment_date: string; created_at: string;
  received_by_name: string; is_reversed: boolean; allocation_summary: string | null;
}
export interface DuesRow {
  student_id: string; student_name: string; roll_no: string | null; class_name: string; parent_name: string | null;
  parent_phone: string | null; total_due: number; total_paid: number; total_waived: number; outstanding: number;
  oldest_overdue_date: string | null; days_overdue: number; last_payment_date: string | null;
  installment_count: number; paid_count: number; overdue_count: number;
}
export interface DefaulterRow {
  student_id: string; student_name: string; roll_no: string | null; class_id: string | null; class_name: string | null;
  parent_name: string | null; parent_phone: string | null; overdue_amount: number; total_outstanding: number;
  days_overdue: number; overdue_installment_count: number; last_payment_date: string | null; last_reminder_date: string | null;
}
export type PaymentStatus = "paid" | "partially_paid" | "unpaid" | "waived";
export type DueStatus = "upcoming" | "due" | "overdue" | "past_due";
export interface LedgerInstallment {
  id: string; label: string; due_date: string; base_amount: number; discount_amount: number; late_fee: number;
  net_amount: number; waived: number; paid: number; balance: number; payment_status: PaymentStatus; due_status: DueStatus;
  days_past_due: number;
}
export interface LedgerAssignment {
  assignment_id: string; fee_structure_id: string; fee_name: string; fee_type: "recurring" | "one_time";
  recurrence: string | null; academic_year: string; is_active: boolean; discount_name: string | null;
  discount_value: string | null; installments: LedgerInstallment[];
}
export interface LedgerPayment {
  id: string; receipt_number: string; date: string; amount: number; mode: string; reference: string | null;
  remarks: string | null; received_by_name: string; is_reversed: boolean; reversal_reason: string | null;
  allocations: { fee_name: string; period: string; amount: number }[];
}
export interface Ledger {
  student: { id: string; name: string; roll_no: string | null; class_id: string | null; class_name: string | null;
             parent_name: string | null; parent_phone: string | null; institute_id: string };
  summary: { total_due: number; total_paid: number; total_waived: number; outstanding: number; overdue: number };
  assignments: LedgerAssignment[];
  payments: LedgerPayment[];
  waivers: { installment_id: string; period: string; amount: number; reason: string | null; waived_at: string; waived_by_name: string }[];
  reminders: { sent_at: string | null; via: string; status: string; triggered_by: string }[];
}
export interface FeeStructure {
  id: string; name: string; fee_type: "recurring" | "one_time"; recurrence: string | null; amount: number;
  academic_year: string; due_day: number; late_fee_amount: number; late_fee_after_days: number; is_active: boolean;
  class_ids: string[];
}
export interface FeeDiscount {
  id: string; name: string; discount_type: "percentage" | "fixed_amount"; value: number; is_active: boolean;
  structure_ids: string[];
}
export interface OutstandingInstallment {
  id: string; fee_name: string; installment_label: string; due_date: string; net_amount: number; waived_amount: number;
  paid_amount: number; outstanding: number; due_status: string | null;
}
export interface RecordedPayment {
  id: string; receipt_number: string; student_name: string; total_amount: number; payment_date: string;
  payment_mode: string; duplicate: boolean;
  allocations: { fee_installment_id: string; fee_name: string; installment_label: string; amount: number; outstanding: number }[];
}

/* ─────────────── reads ─────────────── */
export const generateInstallments = (inst: string) => rpc<number>("fee_generate_for_institute", { p_institute_id: inst });
export const fetchSummary = (inst: string, ay: string) =>
  rpc<DuesSummary>("fee_dues_summary", { p_institute_id: inst, p_academic_year: ay });
export const fetchCollection = (inst: string, month: number, year: number) =>
  rpc<CollectionSummary>("fee_collection_summary", { p_month: month, p_year: year, p_institute_id: inst });
export const fetchRecent = (inst: string, limit: number) =>
  rpc<RecentPayment[]>("fee_recent_payments", { p_limit: limit, p_institute_id: inst });
export const fetchDues = (classId: string) => rpc<DuesRow[]>("fee_dues_by_class", { p_class_id: classId });
export const fetchDefaulters = (inst: string, minDays: number) =>
  rpc<DefaulterRow[]>("fee_defaulters", { p_min_overdue_days: minDays, p_institute_id: inst });
export const fetchLedger = (studentId: string) => rpc<Ledger>("fee_student_ledger", { p_student_id: studentId });

export async function fetchStructures(inst: string): Promise<FeeStructure[]> {
  const { data, error } = await supabase.from("fee_structures")
    .select("id, name, fee_type, recurrence, amount, academic_year, due_day, late_fee_amount, late_fee_after_days, is_active, fee_structure_classes(department_id)")
    .eq("institute_id", inst).order("academic_year", { ascending: false }).order("name");
  if (error) throw toFeeError(error);
  return (data ?? []).map((r: Record<string, unknown>) => ({
    ...(r as unknown as FeeStructure),
    amount: Number(r.amount), late_fee_amount: Number(r.late_fee_amount),
    class_ids: ((r.fee_structure_classes as { department_id: string }[] | null) ?? []).map(c => c.department_id),
  }));
}

export async function fetchDiscounts(inst: string): Promise<FeeDiscount[]> {
  const { data, error } = await supabase.from("fee_discounts")
    .select("id, name, discount_type, value, is_active, fee_discount_structures(fee_structure_id)")
    .eq("institute_id", inst).order("name");
  if (error) throw toFeeError(error);
  return (data ?? []).map((r: Record<string, unknown>) => ({
    ...(r as unknown as FeeDiscount),
    value: Number(r.value),
    structure_ids: ((r.fee_discount_structures as { fee_structure_id: string }[] | null) ?? []).map(c => c.fee_structure_id),
  }));
}

export async function fetchOutstanding(studentId: string): Promise<OutstandingInstallment[]> {
  const { data, error } = await supabase.from("fee_installment_status")
    .select("id, fee_name, installment_label, due_date, net_amount, waived_amount, paid_amount, outstanding, due_status")
    .eq("student_id", studentId).gt("outstanding", 0).order("due_date").order("fee_name");
  if (error) throw toFeeError(error);
  return (data ?? []).map(r => ({ ...r, outstanding: Number(r.outstanding), net_amount: Number(r.net_amount),
    waived_amount: Number(r.waived_amount), paid_amount: Number(r.paid_amount) })) as OutstandingInstallment[];
}

export interface MonthPayment {
  receipt_number: string; payment_date: string; total_amount: number; payment_mode: string;
  reference_number: string | null; is_reversed: boolean; student_name: string;
}
export async function fetchMonthPayments(inst: string, month: number, year: number): Promise<MonthPayment[]> {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const out: MonthPayment[] = [];
  for (let from = 0; ; from += 1000) {   // PostgREST returns at most 1000 rows per request
    const { data, error } = await supabase.from("fee_payments")
      .select("receipt_number, payment_date, total_amount, payment_mode, reference_number, is_reversed, students(name)")
      .eq("institute_id", inst).gte("payment_date", start).lte("payment_date", end)
      .order("payment_date").order("receipt_number").range(from, from + 999);
    if (error) throw toFeeError(error);
    for (const r of (data ?? []) as unknown as (Omit<MonthPayment, "student_name"> & { students: { name: string } | null })[]) {
      out.push({ ...r, total_amount: Number(r.total_amount), student_name: r.students?.name ?? "" });
    }
    if (!data || data.length < 1000) return out;
  }
}

export interface StudentHit { id: string; name: string; roll_no: string | null; parent_phone: string | null; department_id: string | null }
/** Name or parent phone. The text is reduced to letters / digits / spaces before it goes into the filter. */
export async function searchStudents(inst: string, q: string): Promise<StudentHit[]> {
  const clean = q.replace(/[^\p{L}\p{N} .'-]/gu, "").trim().slice(0, 40);
  if (clean.length < 2) return [];
  const digits = clean.replace(/\D/g, "");
  let query = supabase.from("students").select("id, name, roll_no, parent_phone, department_id")
    .eq("institute_id", inst).eq("is_active", true).order("name").limit(20);
  query = digits.length >= 4 && digits.length === clean.replace(/\s/g, "").length
    ? query.ilike("parent_phone", `%${digits}%`)
    : query.ilike("name", `%${clean}%`);
  const { data, error } = await query;
  if (error) throw toFeeError(error);
  return (data ?? []) as StudentHit[];
}

/* ─────────────── writes (RPCs of migration 60) ─────────────── */
export const recordPayment = (a: {
  studentId: string; totalAmount: number; date: string; mode: string; reference: string; remarks: string;
  allocations: { fee_installment_id: string; amount: number }[]; idempotencyKey: string;
}) => rpc<RecordedPayment>("fee_record_payment", {
  p_student_id: a.studentId, p_total_amount: a.totalAmount, p_payment_date: a.date, p_payment_mode: a.mode,
  p_reference_number: a.reference || null, p_remarks: a.remarks || null, p_allocations: a.allocations,
  p_idempotency_key: a.idempotencyKey,
});
export const reversePayment = (paymentId: string, reason: string) =>
  rpc<unknown>("fee_reverse_payment", { p_payment_id: paymentId, p_reason: reason });
export const waiveInstallment = (installmentId: string, amount: number, reason: string) =>
  rpc<unknown>("fee_waive_installment", { p_installment_id: installmentId, p_amount: amount, p_reason: reason || null });

export interface StructureInput {
  id: string | null; name: string; fee_type: "recurring" | "one_time"; recurrence: string | null; amount: number;
  academic_year: string; due_day: number; late_fee_amount: number; late_fee_after_days: number; class_ids: string[];
}
export const saveStructure = (inst: string, s: StructureInput) => rpc<{ id: string; existing_installments: number }>("fee_save_structure", {
  p_institute_id: inst, p_id: s.id, p_name: s.name, p_fee_type: s.fee_type, p_recurrence: s.fee_type === "recurring" ? s.recurrence : null,
  p_amount: s.amount, p_academic_year: s.academic_year, p_due_day: s.due_day, p_late_fee_amount: s.late_fee_amount,
  p_late_fee_after_days: s.late_fee_after_days, p_department_ids: s.class_ids,
});
export const structureImpact = (id: string) =>
  rpc<{ existing_installments: number; active_students: number }>("fee_structure_impact", { p_id: id });
export const setStructureActive = (id: string, active: boolean) =>
  rpc<null>("fee_set_structure_active", { p_id: id, p_active: active });
export const saveDiscount = (inst: string, d: { id: string | null; name: string; discount_type: string; value: number; structure_ids: string[] }) =>
  rpc<string>("fee_save_discount", { p_institute_id: inst, p_id: d.id, p_name: d.name, p_discount_type: d.discount_type,
    p_value: d.value, p_structure_ids: d.structure_ids });
export const setDiscountActive = (id: string, active: boolean) =>
  rpc<null>("fee_set_discount_active", { p_id: id, p_active: active });

export interface ClassPreview {
  to_assign: { id: string; name: string; roll_no: string | null }[];
  already_assigned: { id: string; name: string; roll_no: string | null }[];
  to_assign_count: number; already_count: number;
}
export const previewClassAssign = (structureId: string, classId: string) =>
  rpc<ClassPreview>("fee_assign_class_preview", { p_structure_id: structureId, p_department_id: classId });
export const assignClass = (structureId: string, classId: string, from: string | null, discountId: string | null) =>
  rpc<{ assigned: number; installments_created: number; already_count: number }>("fee_assign_class", {
    p_structure_id: structureId, p_department_id: classId, p_effective_from: from, p_discount_id: discountId });

/* ─────────────── S4: reminders through the outbox, receipts, health (migration 62) ─────────────── */
export const ensureInstallments = (inst: string) => rpc<number>("fee_ensure_installments", { p_institute_id: inst });

export type RecipientStatus = "will_send" | "already_reminded_today" | "no_parent_phone" | "institute_daily_limit";
export interface ReminderRecipient {
  phone: string | null; parent_name: string | null; students: string[]; total: number; days_overdue: number; status: RecipientStatus;
  items: { installment_id: string; student_id: string; student_name: string; fee_name: string; label: string; outstanding: number; days_overdue: number }[];
}
export interface ReminderPreview {
  recipients: ReminderRecipient[]; will_send: number; already_today: number; no_phone: number; over_limit?: number;
  total_pending: number; installment_ids: string[]; daily_limit: number; sent_today: number;
}
export interface ReminderRequest { studentIds?: string[]; installmentIds?: string[]; overdueOnly?: boolean }
export const previewReminders = (r: ReminderRequest) => rpc<ReminderPreview>("fee_reminder_preview", {
  p_student_ids: r.studentIds?.length ? r.studentIds : null, p_installment_ids: r.installmentIds?.length ? r.installmentIds : null,
  p_overdue_only: !!r.overdueOnly,
});
export interface ReminderSendResult {
  queued: number; skipped: number; message_ids: string[];
  skipped_reasons: { student_id: string; student_name: string; installment_id?: string; reason: string }[];
}
export const sendReminders = (installmentIds: string[], triggeredBy: "manual" | "agent_command" = "manual") =>
  rpc<ReminderSendResult>("fee_reminder_send", { p_installment_ids: installmentIds, p_triggered_by: triggeredBy });

/** Wake the WhatsApp sender now (it also runs every minute and right after each commit). Never throws. */
export async function kickSender(): Promise<void> {
  try { await supabase.functions.invoke("send-fee-whatsapp", { body: {} }); } catch { /* the cron picks it up */ }
}

export interface ReceiptData {
  receipt_number: string; payment_date: string; academic_year: string;
  institute: { name: string; logo_url: string | null; contact_phone: string | null; contact_email: string | null };
  student: { name: string; roll_no: string | null; class_name: string | null };
  parent_name: string | null;
  lines: { fee_name: string; period: string; amount: number; balance_now: number }[];
  total: number; mode: string; reference: string | null; remarks: string | null; received_by_name: string;
  is_reversed: boolean; reversal: { reason: string; reversed_at: string } | null; generated_at: string;
}
export const fetchReceipt = (paymentId: string) => rpc<ReceiptData>("fee_receipt_data", { p_payment_id: paymentId });
export const receiptLink = (paymentId: string) => rpc<string>("fee_receipt_link", { p_payment_id: paymentId });
export const fetchReceiptByToken = (token: string) => rpc<ReceiptData>("fee_receipt_by_token", { p_token: token });

export interface FeeHealth {
  jobs: { job_name: string; last_success_at: string | null; last_status: string | null; last_run_at: string | null; last_error: string | null; stale: boolean }[];
  sent_7d: number; failed_7d: number; queued_now: number;
  failed: { id: string; kind: string; student_id: string | null; student_name: string | null; parent_name: string | null; phone: string; error: string | null; created_at: string; text: string | null }[];
}
export const fetchHealth = (inst: string) => rpc<FeeHealth>("fee_health", { p_institute_id: inst });

/** Classes the caller may see fees of (admin: all; teacher: the ones they teach in) — migration 63. */
export const fetchMyClasses = (inst: string) =>
  rpc<{ class_id: string; name: string; student_count: number }[]>("fee_find_classes", { p_query: "", p_institute_id: inst })
    .then(rows => rows.map(r => ({ id: r.class_id, name: r.name })));

/** S6: does every total equal the sum of its ledger rows? (migration 64, admin) */
export interface FeeReconcile { ok: boolean; checked_at: string; checks: { name: string; ok: boolean; discrepancy: number; details: unknown }[] }
export const fetchReconcile = (inst: string) => rpc<FeeReconcile>("fee_reconcile", { p_institute_id: inst });

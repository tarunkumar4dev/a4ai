// src/lib/fees/format.ts — pure helpers of the Fees screens (no React, no network): Indian money format, money
// typed by people (parsed to whole paise, so no floating point ever adds up two amounts), allocation checks for the
// Record Payment form, dates in IST, CSV, and the WhatsApp texts.

/** "₹1,50,000" / "₹1,500.50" (Indian grouping; decimals only when there are paise). */
export function formatINR(amount: number | string | null | undefined): string {
  const n = typeof amount === "string" ? Number(amount) : amount ?? 0;
  if (!Number.isFinite(n)) return "₹0";
  const whole = Math.abs(Math.round(n * 100)) % 100 === 0;
  const s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : ""}₹${s}`;
}

/** Text typed in an amount box → whole paise. null = not a valid amount (letters, minus, more than 2 decimals). */
export function toPaise(raw: string | number): number | null {
  const s = String(raw).replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [r, p = ""] = s.split(".");
  const paise = Number(r) * 100 + Number((p + "00").slice(0, 2));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Paise → rupees for the RPC (exact for 2 decimals; JSON keeps the shortest form, e.g. 123.45). */
export const paiseToRupees = (paise: number) => Math.round(paise) / 100;

/** Rupee amount from the server (numeric → JSON number) → paise. */
export const rupeesToPaise = (rupees: number | string) => Math.round(Number(rupees) * 100);

/** Today in India as YYYY-MM-DD (the server's fee_today()). */
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** "2026-27" for 1 Apr 2026 – 31 Mar 2027 (same rule as fee_academic_year_of). */
export function academicYearOf(isoDate: string): string {
  const [y, m] = isoDate.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** The current year and the four before / one after, newest first. */
export function academicYearOptions(today: string = istToday()): string[] {
  const start = Number(academicYearOf(today).slice(0, 4));
  return [start + 1, start, start - 1, start - 2, start - 3].map(y => `${y}-${String((y + 1) % 100).padStart(2, "0")}`);
}

/** "10 Dec 2026" from "2026-12-10" (date-only strings are not shifted by time zones). */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "—";
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = MONTHS.map(m => m.slice(0, 3));

/** Colour band of a dues row: 1–29 days yellow, 30–60 orange, over 60 red. */
export type Severity = "none" | "low" | "mid" | "high";
export function overdueSeverity(days: number | null | undefined): Severity {
  const d = days ?? 0;
  if (d > 60) return "high";
  if (d >= 30) return "mid";
  if (d >= 1) return "low";
  return "none";
}

export const PAYMENT_MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "cheque", label: "Cheque" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number]["value"];
export const modeLabel = (m: string) => PAYMENT_MODES.find(x => x.value === m)?.label ?? m;
/** Modes where a reference (UPI txn id, cheque no., UTR) makes sense. */
export const modeNeedsReference = (m: string) => m === "upi" || m === "cheque" || m === "bank_transfer";

/* ─────────────── Record Payment: one row per outstanding installment ─────────────── */
export interface AllocationRow { id: string; label: string; balancePaise: number; selected: boolean; amount: string }
export interface AllocationPlan {
  allocations: { fee_installment_id: string; amount: number }[];
  totalPaise: number;
  errors: Record<string, string>;   // per installment id
  ok: boolean;
}

/** Checks the selected rows exactly like fee_record_payment will (> 0, ≤ balance, ≤ 2 decimals). */
export function planAllocations(rows: AllocationRow[]): AllocationPlan {
  const errors: Record<string, string> = {};
  const allocations: AllocationPlan["allocations"] = [];
  let totalPaise = 0;
  for (const r of rows) {
    if (!r.selected) continue;
    const p = toPaise(r.amount);
    if (p === null) { errors[r.id] = "Enter an amount like 1500 or 1500.50"; continue; }
    if (p <= 0) { errors[r.id] = "Amount must be more than ₹0"; continue; }
    if (p > r.balancePaise) { errors[r.id] = `Only ${formatINR(paiseToRupees(r.balancePaise))} is pending`; continue; }
    allocations.push({ fee_installment_id: r.id, amount: paiseToRupees(p) });
    totalPaise += p;
  }
  return { allocations, totalPaise, errors, ok: allocations.length > 0 && Object.keys(errors).length === 0 };
}

/* ─────────────── CSV (Excel opens it; cells that look like formulas are neutralised) ─────────────── */
export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map(r => r.map(cell).join(",")).join("\r\n");
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ─────────────── WhatsApp texts (sent through wa.me — no automated sender yet) ─────────────── */
export function reminderText(o: {
  parentName?: string | null; studentName: string; amount: number; daysOverdue: number; instituteName: string;
}): string {
  const hello = `Namaste${o.parentName ? ` ${o.parentName}` : ""}`;
  if (o.daysOverdue > 0) {
    return `${hello}, ${o.studentName} ki fees ki payment ${formatINR(o.amount)} ${o.daysOverdue} din se overdue hai. `
      + `Kripya jald se jald payment karein. — ${o.instituteName}`;
  }
  return `${hello}, ${o.studentName} ki fees ki payment ${formatINR(o.amount)} due hai. Kripya payment karein. — ${o.instituteName}`;
}

export function receiptText(o: {
  parentName?: string | null; studentName: string; receiptNumber: string; amount: number; date: string; mode: string;
  lines: { fee: string; period: string; amount: number }[]; instituteName: string;
}): string {
  const items = o.lines.map(l => `• ${l.fee === l.period ? l.fee : `${l.fee} — ${l.period}`}: ${formatINR(l.amount)}`).join("\n");
  return `Namaste${o.parentName ? ` ${o.parentName}` : ""}, ${o.studentName} ki fees ki payment mil gayi hai. 🙏\n`
    + `Receipt: ${o.receiptNumber}\nDate: ${fmtDate(o.date)}\nAmount: ${formatINR(o.amount)} (${modeLabel(o.mode)})\n${items}\n— ${o.instituteName}`;
}

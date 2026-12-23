// /institute → Fees end to end, Supabase mocked in the browser (no live DB; the money rules themselves are tested
// on Postgres by supabase/tests/60_fee_management_test.py + 61_fee_reports_test.py). The mock keeps a tiny fee
// model so one run goes: create fee → assign to class → record payment → dues → ledger → reverse → defaulters →
// reminders → report + CSV. Also: phone layout, no access, fees switched off on the server.
import { test, expect, type Page, type Route } from "@playwright/test";

const MOCK = "http://mock.supabase.local";
const INST = "inst-1", USER = "user-admin";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "owner@example.com", user_metadata: { full_name: "Owner" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
const adminAccess = { institute_id: INST, institute_name: "MSIT", primary_role: "admin", home_route: "/institute", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] };
const teacherAccess = { ...adminAccess, primary_role: "teacher", home_route: "/dashboard", teaching_batch_ids: ["b-1"] };

const STUDENTS = [1, 2, 3].map(i => ({
  id: `stu-${i}`, institute_id: INST, name: `Student 0${i}`, roll_no: `${i}`, class_level: "10", parent_name: `Parent ${i}`,
  parent_phone: `98765000${i}0`, batch_id: "b-1", is_active: true, department_id: "d-1", section_id: null, batches: { name: "Science" },
}));
const DEPTS = [{ id: "d-1", institute_id: INST, name: "10th class", student_code: "A", teacher_code: "B" }];
const DUES = ["2026-11-10", "2026-12-10"];

interface Inst { id: string; student_id: string; label: string; due_date: string; net: number; waived: number }
interface Pay { id: string; receipt: string; student_id: string; amount: number; date: string; mode: string; reversed: boolean; reason?: string; allocs: { id: string; amount: number }[]; key: string }

class FeeDb {
  structures: { id: string; name: string; amount: number; academic_year: string; classes: string[]; is_active: boolean }[] = [];
  installments: Inst[] = [];
  payments: Pay[] = [];
  rpcBodies: Record<string, any[]> = {};
  generateError: { code: string; message: string } | null = null;
  remindedToday = new Set<string>();
  access: Record<string, unknown> = adminAccess;
  senderKicks = 0;

  paid(id: string) { return this.payments.filter(p => !p.reversed).flatMap(p => p.allocs).filter(a => a.id === id).reduce((t, a) => t + a.amount, 0); }
  out(i: Inst) { return Math.max(0, i.net - i.waived - this.paid(i.id)); }
  overdue(i: Inst) { return this.out(i) > 0 && i.due_date < "2026-12-20"; }
  days(d: string) { return Math.round((Date.parse("2026-12-22") - Date.parse(d)) / 86400000); }
  student(id: string) { return STUDENTS.find(s => s.id === id)!; }
  statusRow(i: Inst) {
    return { id: i.id, fee_name: "Tuition", installment_label: i.label, due_date: i.due_date, net_amount: i.net, waived_amount: i.waived,
      paid_amount: this.paid(i.id), outstanding: this.out(i), due_status: this.overdue(i) ? "overdue" : "due" };
  }

  async install(page: Page) {
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
    await page.route(`${MOCK}/**`, (route: Route) => this.handle(route));
    await page.route(u => !["localhost", "mock.supabase.local"].includes(u.hostname), r => r.abort());
  }

  private json(route: Route, body: unknown, status = 200, extra: Record<string, string> = {}) {
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
  }

  handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/v1/user")) return this.json(route, user);
    if (url.pathname.startsWith("/auth/")) return this.json(route, {});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    if (url.pathname.startsWith("/functions/v1/send-fee-whatsapp")) { this.senderKicks++; return this.json(route, { sent: 0, failed: 0, retried: 0 }); }
    const table = url.pathname.replace("/rest/v1/", "");
    const q = url.searchParams;
    let body: any = null;
    try { body = JSON.parse(req.postData() || "null"); } catch { /* not JSON */ }
    if (table.startsWith("rpc/")) (this.rpcBodies[table.slice(4)] ??= []).push(body);
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");

    switch (table) {
      case "rpc/get_my_access": return this.json(route, [this.access]);
      case "rpc/fee_find_classes": return this.json(route, [{ class_id: "d-1", name: "10th class", student_count: 3 }]);
      case "rpc/fee_reconcile":
        return this.json(route, { ok: true, checked_at: "2026-12-22T10:00:00Z", checks: [{ name: "allocations_equal_payments", ok: true, discrepancy: 0, details: {} }] });
      case "institutes": return q.get("owner_id") ? this.json(route, [{ id: INST }])
        : this.json(route, { id: INST, name: "MSIT", join_code: "JOIN42", max_teachers: 50, max_students: 500, monthly_test_limit: 100 });
      case "departments": return this.json(route, DEPTS);
      case "students": {
        if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": `*/${STUDENTS.length}` }, body: "" });
        const name = q.get("name");
        const list = name?.startsWith("ilike.") ? STUDENTS.filter(s => s.name.toLowerCase().includes(name.slice(6).replace(/[%*]/g, "").toLowerCase())) : STUDENTS;
        return this.json(route, list, 200, { "content-range": `0-${list.length - 1}/${list.length}` });
      }
      case "rpc/fee_ensure_installments":
        return this.generateError ? this.json(route, this.generateError, 403) : this.json(route, 0);
      case "rpc/fee_health":
        return this.json(route, { jobs: [
          { job_name: "fee_cron_generate_installments", last_success_at: "2026-12-22T19:00:00Z", last_status: "success", last_run_at: "2026-12-22T19:00:00Z", last_error: null, stale: false },
          { job_name: "fee_cron_apply_late_fees", last_success_at: null, last_status: null, last_run_at: null, last_error: null, stale: true },
          { job_name: "fee_cron_weekly_owner_summary", last_success_at: null, last_status: null, last_run_at: null, last_error: null, stale: true }],
          sent_7d: 4, failed_7d: 1, queued_now: 0,
          failed: [{ id: "m-1", kind: "reminder", student_id: "stu-2", student_name: "Student 02", parent_name: "Parent 2", phone: "9876500020", error: "template not configured", created_at: "2026-12-22T10:00:00Z", text: "Namaste" }] });
      case "rpc/fee_reminder_preview": {
        const want = new Set<string>(body.p_student_ids ?? []);
        const recipients = STUDENTS.filter(s => want.has(s.id)).flatMap(s => {
          const items = this.installments.filter(i => i.student_id === s.id && this.out(i) > 0 && (!body.p_overdue_only || this.overdue(i)));
          if (!items.length) return [];
          return [{ phone: s.parent_phone, parent_name: s.parent_name, students: [s.name], total: items.reduce((t, i) => t + this.out(i), 0),
            days_overdue: this.days(items[0].due_date), status: this.remindedToday.has(s.parent_phone) ? "already_reminded_today" : "will_send",
            items: items.map(i => ({ installment_id: i.id, student_id: s.id, student_name: s.name, fee_name: "Tuition", label: i.label, outstanding: this.out(i), days_overdue: this.days(i.due_date) })) }];
        });
        const send = recipients.filter(r => r.status === "will_send");
        return this.json(route, { recipients, will_send: send.length, already_today: recipients.length - send.length, no_phone: 0, over_limit: 0,
          total_pending: send.reduce((t, r) => t + r.total, 0), installment_ids: send.flatMap(r => r.items.map(i => i.installment_id)), daily_limit: 200, sent_today: this.remindedToday.size });
      }
      case "rpc/fee_reminder_send": {
        const phones = new Set(this.installments.filter(i => body.p_installment_ids.includes(i.id)).map(i => this.student(i.student_id).parent_phone));
        phones.forEach(ph => this.remindedToday.add(ph));
        return this.json(route, { queued: phones.size, skipped: 0, skipped_reasons: [], message_ids: [...phones].map((_, k) => `msg-${k}`) });
      }
      case "rpc/fee_receipt_data":
      case "rpc/fee_receipt_by_token": {
        const p = table.endsWith("by_token") ? this.payments[0] : this.payments.find(x => x.id === body.p_payment_id)!;
        if (!p) return this.json(route, { code: "P0002", message: "This receipt link has expired or is not valid" }, 404);
        const s = this.student(p.student_id);
        return this.json(route, { receipt_number: p.receipt, payment_date: p.date, academic_year: "2026-27", institute: { name: "MSIT", logo_url: null, contact_phone: null, contact_email: null },
          student: { name: s.name, roll_no: s.roll_no, class_name: "10th class" }, parent_name: s.parent_name,
          lines: p.allocs.map(a => ({ fee_name: "Tuition", period: this.installments.find(i => i.id === a.id)!.label, amount: a.amount, balance_now: 1000 })),
          total: p.amount, mode: p.mode, reference: null, remarks: null, received_by_name: "Owner", is_reversed: p.reversed,
          reversal: p.reversed ? { reason: p.reason, reversed_at: "2026-12-22T10:00:00Z" } : null, generated_at: "2026-12-22T10:00:00Z" });
      }
      case "fee_structures":
        return this.json(route, this.structures.map(s => ({ id: s.id, name: s.name, fee_type: "recurring", recurrence: "monthly", amount: s.amount,
          academic_year: s.academic_year, due_day: 10, late_fee_amount: 0, late_fee_after_days: 0, is_active: s.is_active,
          fee_structure_classes: s.classes.map(c => ({ department_id: c })) })));
      case "fee_discounts": return this.json(route, []);
      case "rpc/fee_save_structure": {
        const id = `fs-${this.structures.length + 1}`;
        this.structures.push({ id, name: body.p_name, amount: body.p_amount, academic_year: body.p_academic_year, classes: body.p_department_ids, is_active: true });
        return this.json(route, { id, existing_installments: 0 });
      }
      case "rpc/fee_assign_class_preview":
        return this.json(route, { to_assign: STUDENTS.map(s => ({ id: s.id, name: s.name, roll_no: s.roll_no })), already_assigned: [], to_assign_count: 3, already_count: 0 });
      case "rpc/fee_assign_class": {
        const amount = this.structures.find(s => s.id === body.p_structure_id)!.amount;
        for (const s of STUDENTS) DUES.forEach((d, k) => this.installments.push({ id: `${s.id}-i${k}`, student_id: s.id, label: k ? "December 2026" : "November 2026", due_date: d, net: amount, waived: 0 }));
        return this.json(route, { assigned: 3, installments_created: 6, already_count: 0 });
      }
      case "fee_installment_status": {
        const sid = q.get("student_id")?.replace("eq.", "");
        return this.json(route, this.installments.filter(i => i.student_id === sid && this.out(i) > 0).map(i => this.statusRow(i)));
      }
      case "rpc/fee_record_payment": {
        const dup = this.payments.find(p => p.key === body.p_idempotency_key);
        const total = body.p_allocations.reduce((t: number, a: any) => t + a.amount, 0);
        if (!dup && Math.abs(total - body.p_total_amount) > 0.001) return this.json(route, { code: "22023", message: "Installments add up wrong" }, 400);
        const p: Pay = dup ?? { id: `p-${this.payments.length + 1}`, receipt: `MSI-2026-${String(this.payments.length + 1).padStart(6, "0")}`, student_id: body.p_student_id,
          amount: body.p_total_amount, date: body.p_payment_date, mode: body.p_payment_mode, reversed: false, key: body.p_idempotency_key,
          allocs: body.p_allocations.map((a: any) => ({ id: a.fee_installment_id, amount: a.amount })) };
        if (!dup) this.payments.push(p);
        return this.json(route, { id: p.id, receipt_number: p.receipt, student_name: this.student(p.student_id).name, total_amount: p.amount,
          payment_date: p.date, payment_mode: p.mode, duplicate: !!dup,
          allocations: p.allocs.map(a => ({ fee_installment_id: a.id, fee_name: "Tuition", installment_label: this.installments.find(i => i.id === a.id)!.label, amount: a.amount, outstanding: 0 })) });
      }
      case "rpc/fee_reverse_payment": {
        const p = this.payments.find(x => x.id === body.p_payment_id)!;
        p.reversed = true; p.reason = body.p_reason;
        return this.json(route, {});
      }
      case "rpc/fee_dues_summary": {
        const due = this.installments.reduce((t, i) => t + i.net, 0), out = this.installments.reduce((t, i) => t + this.out(i), 0);
        const overdue = this.installments.filter(i => this.overdue(i)).reduce((t, i) => t + this.out(i), 0);
        const collected = due - out;
        return this.json(route, { institute_id: INST, academic_year: body.p_academic_year, total_due: due, total_collected: collected, total_waived: 0,
          total_outstanding: out, total_overdue: overdue, student_count: this.installments.length ? 3 : 0,
          defaulter_count: new Set(this.installments.filter(i => this.overdue(i)).map(i => i.student_id)).size,
          collection_rate: due ? Math.round((collected / due) * 1000) / 10 : null,
          classes: due ? [{ class_id: "d-1", class_name: "10th class", student_count: 3, total_due: due, total_collected: collected, outstanding: out, overdue, collection_rate: Math.round((collected / due) * 1000) / 10 }] : [] });
      }
      case "rpc/fee_collection_summary": {
        const live = this.payments.filter(p => !p.reversed);
        const n = new Date(body.p_year, body.p_month, 0).getDate();
        const days = Array.from({ length: n }, (_, k) => {
          const date = `${body.p_year}-${String(body.p_month).padStart(2, "0")}-${String(k + 1).padStart(2, "0")}`;
          const ps = live.filter(p => p.date === date);
          return { date, amount: ps.reduce((t, p) => t + p.amount, 0), count: ps.length };
        });
        const total = days.reduce((t, d) => t + d.amount, 0);
        return this.json(route, { month: body.p_month, year: body.p_year, total_collected: total, total_transactions: days.reduce((t, d) => t + d.count, 0),
          previous_month_collected: 0, change_percent: null,
          modes: ["cash", "upi", "cheque", "bank_transfer", "other"].map(m => ({ mode: m, amount: live.filter(p => p.mode === m).reduce((t, p) => t + p.amount, 0), count: live.filter(p => p.mode === m).length })),
          days, classes: [{ class_id: "d-1", class_name: "10th class", collected: total, outstanding: this.installments.reduce((t, i) => t + this.out(i), 0) }] });
      }
      case "rpc/fee_recent_payments":
        return this.json(route, [...this.payments].reverse().map(p => ({ payment_id: p.id, receipt_number: p.receipt, student_id: p.student_id,
          student_name: this.student(p.student_id).name, class_name: "10th class", amount: p.amount, payment_mode: p.mode, reference_number: null,
          payment_date: p.date, created_at: p.date, received_by_name: "Owner", is_reversed: p.reversed, allocation_summary: "November Tuition" })));
      case "rpc/fee_dues_by_class":
        return this.json(route, STUDENTS.map(s => {
          const mine = this.installments.filter(i => i.student_id === s.id);
          const od = mine.filter(i => this.overdue(i)).map(i => i.due_date).sort();
          return { student_id: s.id, student_name: s.name, roll_no: s.roll_no, class_name: "10th class", parent_name: s.parent_name, parent_phone: s.parent_phone,
            total_due: mine.reduce((t, i) => t + i.net, 0), total_paid: mine.reduce((t, i) => t + this.paid(i.id), 0), total_waived: 0,
            outstanding: mine.reduce((t, i) => t + this.out(i), 0), oldest_overdue_date: od[0] ?? null, days_overdue: od[0] ? this.days(od[0]) : 0,
            last_payment_date: null, installment_count: mine.length, paid_count: mine.filter(i => this.out(i) === 0).length, overdue_count: od.length };
        }).sort((a, b) => b.outstanding - a.outstanding));
      case "rpc/fee_defaulters":
        return this.json(route, STUDENTS.flatMap(s => {
          const od = this.installments.filter(i => i.student_id === s.id && this.overdue(i));
          if (!od.length) return [];
          const oldest = od.map(i => i.due_date).sort()[0];
          return [{ student_id: s.id, student_name: s.name, roll_no: s.roll_no, class_id: "d-1", class_name: "10th class", parent_name: s.parent_name,
            parent_phone: s.parent_phone, overdue_amount: od.reduce((t, i) => t + this.out(i), 0), total_outstanding: od.reduce((t, i) => t + this.out(i), 0),
            days_overdue: this.days(oldest), overdue_installment_count: od.length, last_payment_date: null, last_reminder_date: null }];
        }));
      case "rpc/fee_student_ledger": {
        const s = this.student(body.p_student_id);
        const mine = this.installments.filter(i => i.student_id === s.id);
        const out = mine.reduce((t, i) => t + this.out(i), 0);
        return this.json(route, {
          student: { id: s.id, name: s.name, roll_no: s.roll_no, class_id: "d-1", class_name: "10th class", parent_name: s.parent_name, parent_phone: s.parent_phone, institute_id: INST },
          summary: { total_due: mine.reduce((t, i) => t + i.net, 0), total_paid: mine.reduce((t, i) => t + this.paid(i.id), 0), total_waived: 0, outstanding: out,
            overdue: mine.filter(i => this.overdue(i)).reduce((t, i) => t + this.out(i), 0) },
          assignments: [{ assignment_id: "a-1", fee_structure_id: "fs-1", fee_name: "Tuition", fee_type: "recurring", recurrence: "monthly", academic_year: "2026-27",
            is_active: true, discount_name: null, discount_value: null,
            installments: mine.map(i => ({ id: i.id, label: i.label, due_date: i.due_date, base_amount: i.net, discount_amount: 0, late_fee: 0, net_amount: i.net,
              waived: 0, paid: this.paid(i.id), balance: this.out(i), days_past_due: this.days(i.due_date),
              payment_status: this.out(i) === 0 ? "paid" : this.paid(i.id) > 0 ? "partially_paid" : "unpaid", due_status: this.overdue(i) ? "overdue" : "due" })) }],
          payments: this.payments.filter(p => p.student_id === s.id).map(p => ({ id: p.id, receipt_number: p.receipt, date: p.date, amount: p.amount, mode: p.mode,
            reference: null, remarks: null, received_by_name: "Owner", is_reversed: p.reversed, reversal_reason: p.reason ?? null,
            allocations: p.allocs.map(a => ({ fee_name: "Tuition", period: this.installments.find(i => i.id === a.id)!.label, amount: a.amount })) })),
          waivers: [], reminders: [],
        });
      }
      case "fee_payments":
        return this.json(route, this.payments.map(p => ({ receipt_number: p.receipt, payment_date: p.date, total_amount: p.amount, payment_mode: p.mode,
          reference_number: null, is_reversed: p.reversed, students: { name: this.student(p.student_id).name } })));
    }
    return this.json(route, one ? {} : []);
  }
}

const nav = (page: Page, label: string) => page.locator("aside nav button", { hasText: label });
const feesNav = (page: Page, label: string) => page.getByRole("navigation", { name: "Fees sections" }).getByRole("button", { name: label });

async function openFees(page: Page, db: FeeDb) {
  await db.install(page);
  await page.goto("/institute?tab=fees");
  await expect(page.getByRole("heading", { name: "Fees", exact: true })).toBeVisible();
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("create fee → assign → record payment → dues → ledger → reverse → reminders → report", async ({ page }) => {
    const db = new FeeDb();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await openFees(page, db);
    await expect(nav(page, "Fees")).toBeVisible();
    expect(db.rpcBodies.fee_ensure_installments).toEqual([{ p_institute_id: INST }]);

    // 1. no fee yet → create one
    await expect(page.getByText("No fee structures yet. Create your first fee structure to get started.")).toBeVisible();
    await page.getByRole("button", { name: "Create fee structure" }).first().click();
    await page.getByRole("button", { name: "Create fee structure" }).first().click();
    await page.getByLabel("Fee name").fill("Tuition");
    await page.getByLabel(/^Amount/).fill("4000");
    await page.getByLabel("10th class").check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Tuition created")).toBeVisible();
    expect(db.rpcBodies.fee_save_structure[0]).toMatchObject({ p_name: "Tuition", p_amount: 4000, p_fee_type: "recurring", p_recurrence: "monthly", p_department_ids: ["d-1"] });

    // 2. assign to the class (preview first)
    await page.getByRole("button", { name: "Assign to class" }).click();
    await expect(page.getByText(/3\s*students will get this fee/)).toBeVisible();
    await page.getByRole("button", { name: "Assign to 3 students" }).click();
    await expect(page.getByText(/assigned to 3 students · 6 installments created/)).toBeVisible();

    // 3. overview numbers
    await feesNav(page, "Overview").click();
    await expect(page.getByText("₹24,000").first()).toBeVisible();

    // 4. record a partial payment: wrong decimals are refused before sending
    await page.getByTestId("fee-record-payment").click();
    await page.getByLabel("Student name or parent phone").fill("Student 01");
    await page.getByRole("button", { name: /Student 01/ }).click();
    await page.getByLabel(/Tuition — November 2026/).check();
    const amount = page.getByLabel("Amount for November 2026");
    await expect(amount).toHaveValue("4000");
    await amount.fill("1000.505");
    await expect(page.getByText("Enter an amount like 1500 or 1500.50")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Review/ })).toBeDisabled();
    await amount.fill("3000");
    await page.getByRole("radio", { name: "UPI" }).click();
    await page.getByLabel("UPI transaction ID").fill("UPI-778");
    await page.getByRole("button", { name: /^Review ₹3,000/ }).click();
    await expect(page.getByText("Check before saving")).toBeVisible();
    await page.getByTestId("fee-confirm-payment").click();
    await expect(page.getByText("Payment saved", { exact: true })).toBeVisible();
    await expect(page.getByText("MSI-2026-000001").first()).toBeVisible();
    const pay = db.rpcBodies.fee_record_payment[0];
    expect(pay).toMatchObject({ p_student_id: "stu-1", p_total_amount: 3000, p_payment_mode: "upi", p_reference_number: "UPI-778",
      p_allocations: [{ fee_installment_id: "stu-1-i0", amount: 3000 }] });
    expect(pay.p_idempotency_key.length).toBeGreaterThanOrEqual(8);
    await expect(page.getByText("The receipt goes to the parent on WhatsApp automatically.")).toBeVisible();
    expect(db.senderKicks).toBeGreaterThan(0);
    const wa = await page.getByRole("link", { name: "WhatsApp manually" }).getAttribute("href");
    expect(wa).toContain("wa.me/919876500010");
    expect(decodeURIComponent(wa!)).toContain("MSI-2026-000001");
    const pdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download receipt (PDF)" }).click();
    expect((await pdf).suggestedFilename()).toBe("Receipt_MSI-2026-000001.pdf");
    await page.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 5. dues of the class: Student 01 now owes 5000, sorted below the others
    await feesNav(page, "Dues").click();
    const rows = page.locator("table tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.last()).toContainText("Student 01");
    await expect(rows.last()).toContainText("₹5,000");
    await expect(rows.first()).toHaveClass(/border-l-(yellow|orange|red)/);

    // 6. ledger: partial badge, payment listed; reverse it with a reason
    await rows.last().click();
    await expect(page.getByRole("heading", { name: "Student 01" })).toBeVisible();
    await expect(page.getByText("Partial").first()).toBeVisible();
    await page.getByRole("button", { name: "Reverse" }).click();
    await page.getByLabel("Reason").fill("Wrong student");
    await page.getByRole("button", { name: "Reverse ₹3,000" }).click();
    await expect(page.getByText("Receipt MSI-2026-000001 reversed")).toBeVisible();
    expect(db.rpcBodies.fee_reverse_payment[0]).toEqual({ p_payment_id: "p-1", p_reason: "Wrong student" });
    await expect(page.getByText("Wrong student")).toBeVisible();
    expect(await page.getByRole("link", { name: "WhatsApp manually" }).getAttribute("href")).toContain("wa.me/919876500010");
    const revPdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "Receipt PDF" }).click();
    expect((await revPdf).suggestedFilename()).toBe("Receipt_MSI-2026-000001.pdf");
    const stmt = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download statement" }).click();
    expect((await stmt).suggestedFilename()).toBe("Fee_statement_Student_01.pdf");
    await page.getByRole("button", { name: "← Back" }).click();
    await expect(page.locator("table tbody tr")).toHaveCount(3);

    // 7. defaulters → remind all (the list is the confirmation; wa.me per parent)
    await feesNav(page, "Defaulters").click();
    await page.getByRole("button", { name: "Send reminder to all defaulters" }).click();
    await expect(page.getByRole("heading", { name: "Send fee reminders" })).toBeVisible();
    expect(db.rpcBodies.fee_reminder_preview.at(-1)).toMatchObject({ p_overdue_only: true });
    expect(db.rpcBodies.fee_reminder_preview.at(-1).p_student_ids).toHaveLength(3);
    const manualLink = await page.getByRole("link", { name: "WhatsApp manually" }).first().getAttribute("href");
    expect(decodeURIComponent(manualLink!)).toMatch(/din se overdue hai/);
    await page.getByTestId("fee-send-reminders").click();
    await expect(page.getByText("3 reminders queued for WhatsApp.")).toBeVisible();
    expect(db.rpcBodies.fee_reminder_send[0].p_triggered_by).toBe("manual");
    expect(db.rpcBodies.fee_reminder_send[0].p_installment_ids.length).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // a second send the same day: the server says they were reminded already
    await page.getByRole("button", { name: "Send reminder to all defaulters" }).click();
    await expect(page.getByText(/3 already got one today/)).toBeVisible();
    await expect(page.getByTestId("fee-send-reminders")).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();

    // 8. health panel on Settings
    await feesNav(page, "Settings").click();
    await expect(page.getByRole("heading", { name: "System health" })).toBeVisible();
    await expect(page.getByText("Not running")).toHaveCount(2);
    await page.getByRole("button", { name: "See which parents" }).click();
    await expect(page.getByText("template not configured")).toBeVisible();
    await expect(page.getByTestId("fee-reconcile")).toContainText("every total matches");

    // 9. report + CSV
    await feesNav(page, "Reports").click();
    await expect(page.getByText("By payment mode")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    expect((await download).suggestedFilename()).toMatch(/^MSIT_fees_\d{4}-\d{2}\.csv$/);

    expect(errors).toEqual([]);
  });

  test("parent opens the WhatsApp receipt link without signing in; reversed receipts say so", async ({ page }) => {
    const db = new FeeDb();
    db.installments.push({ id: "stu-1-i0", student_id: "stu-1", label: "November 2026", due_date: "2026-11-10", net: 4000, waived: 0 });
    db.payments.push({ id: "p-1", receipt: "MSI-2026-000007", student_id: "stu-1", amount: 4000, date: "2026-12-01", mode: "cash", reversed: true, reason: "Cheque bounced", allocs: [{ id: "stu-1-i0", amount: 4000 }], key: "k" });
    await page.route(`${MOCK}/**`, (route: Route) => db.handle(route));
    await page.goto("/fee-receipt/AbCdEfGhIjKlMnOpQrStUv");
    await expect(page.getByRole("heading", { name: "MSIT" })).toBeVisible();
    await expect(page.getByText("MSI-2026-000007")).toBeVisible();
    await expect(page.getByText(/This payment was reversed/)).toBeVisible();
    await expect(page.getByText(/Cheque bounced/)).toBeVisible();
  });

  test("a non-admin gets the no-access message", async ({ page }) => {
    const db = new FeeDb();
    db.generateError = { code: "42501", message: "Only the institute owner or admin can do this" };
    await openFees(page, db);
    await expect(page.getByText("You don't have access to this section. Contact your institute admin.")).toBeVisible();
  });

  test("fees not set up on the server: a clear message, no retry loop", async ({ page }) => {
    const db = new FeeDb();
    db.generateError = { code: "PGRST202", message: "Could not find the function" };
    await openFees(page, db);
    await expect(page.getByText(/Fee management isn't switched on/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });
});

test("phone: record payment is full screen and nothing scrolls sideways", async ({ page }) => {
  const db = new FeeDb();
  db.structures.push({ id: "fs-1", name: "Tuition", amount: 4000, academic_year: "2026-27", classes: ["d-1"], is_active: true });
  for (const s of STUDENTS) DUES.forEach((d, k) => db.installments.push({ id: `${s.id}-i${k}`, student_id: s.id, label: k ? "December 2026" : "November 2026", due_date: d, net: 4000, waived: 0 }));
  await openFees(page, db);
  await expect(page.getByText("₹24,000").first()).toBeVisible();
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await sideways()).toBeLessThanOrEqual(1);
  await page.getByTestId("fee-record-payment").click();
  const card = page.getByRole("dialog").locator(":scope > div");
  const box = await card.boundingBox();
  const vw = page.viewportSize()!.width;
  expect(Math.round(box!.width)).toBe(vw);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const name of ["Dues", "Defaulters", "Reports", "Settings"]) {
    await feesNav(page, name).click();
    await page.waitForTimeout(300);
    expect(await sideways(), name).toBeLessThanOrEqual(1);
  }
});

test("teacher: Fees tab records a payment for own students; no reverse / waive / reminders", async ({ page }) => {
  const db = new FeeDb();
  db.access = teacherAccess;
  db.structures.push({ id: "fs-1", name: "Tuition", amount: 4000, academic_year: "2026-27", classes: ["d-1"], is_active: true });
  for (const s of STUDENTS) DUES.forEach((d, k) => db.installments.push({ id: `${s.id}-i${k}`, student_id: s.id, label: k ? "December 2026" : "November 2026", due_date: d, net: 4000, waived: 0 }));
  await db.install(page);
  await page.goto("/dashboard?tab=fees");
  await expect(page.getByRole("heading", { name: "Fees", exact: true })).toBeVisible();
  await expect(page.locator("table tbody tr")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Send reminder/ })).toHaveCount(0);
  await page.locator("table tbody tr").first().click();
  await expect(page.getByRole("button", { name: "Download statement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reverse" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Waive" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send reminder" })).toHaveCount(0);
  await page.getByTestId("teacher-record-fee").click();
  await page.getByLabel("Student name or parent phone").fill("Student 02");
  await page.getByRole("button", { name: /Student 02/ }).click();
  await page.getByLabel(/Tuition — November 2026/).check();
  await page.getByRole("radio", { name: "Cash" }).click();
  await page.getByRole("button", { name: /^Review ₹4,000/ }).click();
  await page.getByTestId("fee-confirm-payment").click();
  await expect(page.getByText("Payment saved", { exact: true })).toBeVisible();
  expect(db.rpcBodies.fee_record_payment[0]).toMatchObject({ p_student_id: "stu-2", p_total_amount: 4000, p_payment_mode: "cash" });
});

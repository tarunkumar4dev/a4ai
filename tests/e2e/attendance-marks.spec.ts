// Teacher dashboard → "Attendance & Marks": tick "Test on this day", set "Out of", type marks next to P/A/L, one Save
// sends attendance and then the marks (save_class_test). Report card (/institute/students/:id) shows the marks.
// Supabase mocked in the browser — no live DB.
import { test, expect, type Page, type Route } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const INST = "inst-1", USER = "user-t1", BATCH = "b-1", SUBJECT = "sub-1", SID = "sess-1", TEST_ID = "test-1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "teacher.ece2@msit.a4ai.in", user_metadata: { full_name: "Priya Sharma" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
const access = { institute_id: INST, institute_name: "MSIT", primary_role: "teacher", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [BATCH] };

const STUDENTS = [
  { id: "s1", name: "Asha Rao", roll_no: "1", parent_phone: "+919876543210", parent_name: "Mrs Rao", student_batches: [{ batch_id: BATCH }] },
  { id: "s2", name: "Bilal Khan", roll_no: "2", parent_phone: null, parent_name: null, student_batches: [{ batch_id: BATCH }] },
  { id: "s3", name: "Chitra Iyer", roll_no: "3", parent_phone: "98123 45678", parent_name: null, student_batches: [{ batch_id: BATCH }] },
];

// wa.me links are recorded, not opened
function recordWindowOpen() {
  (window as any).__opened = [];
  window.open = ((u?: string | URL, n?: string) => { (window as any).__opened.push([String(u), n]); return null; }) as typeof window.open;
}

type Opts = { savedTest?: boolean; noTables?: boolean; testError?: string; attendanceSaved?: boolean };
class Db {
  calls: { name: string; body: any }[] = [];
  /** set_class_status: holiday / cancelled keeps the class (and drops its marks) until "held" */
  voided: { status: string; note: string | null } | null = null;
  constructor(private o: Opts = {}) {}

  async install(page: Page) {
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
    await page.addInitScript(recordWindowOpen);
    await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
    await page.route(`${MOCK}/**`, (route) => this.handle(route));
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  private handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/v1/user")) return this.json(route, user);
    if (url.pathname.startsWith("/auth/")) return this.json(route, {});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    const path = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "*/0" }, body: "" });
    if (path.startsWith("rpc/")) {
      const name = path.slice(4);
      let body: any = null;
      try { body = req.postDataJSON(); } catch { /* GET rpc */ }
      this.calls.push({ name, body });
      if (name === "get_my_access") return this.json(route, [access]);
      if (name === "get_teacher_day_sessions") return this.json(route, []);
      if (name === "get_my_teaching_targets") return this.json(route, [{ batch_id: BATCH, batch_name: "ECE-2", section_name: "ECE-2", subject_id: SUBJECT, subject_name: "Physics", subject_code: "PHY", is_mine: true, student_count: 3 }]);
      if (name === "save_class_attendance") return this.json(route, SID);
      if (name === "set_class_status") {
        this.voided = body.p_status === "held" ? null : { status: body.p_status, note: body.p_note };
        return this.json(route, SID);
      }
      if (name === "save_class_test") {
        if (this.o.testError) return this.json(route, { code: "P0001", message: this.o.testError }, 400);
        return this.json(route, TEST_ID);
      }
      if (name === "delete_class_test") return this.json(route, null);
      if (name === "a4_can_view_student") return this.json(route, true);
      if (name === "get_student_test_marks") {
        if (this.o.noTables) return this.json(route, { code: "PGRST202", message: "Could not find the function public.get_student_test_marks" }, 404);
        return this.json(route, [
          { test_id: "t2", test_date: "2026-12-06", title: "Sunday test", max_marks: 20, marks: 18, absent: false, subject_id: SUBJECT, subject_name: "Physics", batch_id: BATCH, batch_name: "ECE-2" },
          { test_id: "t1", test_date: "2026-11-29", title: "Unit test 1", max_marks: 40, marks: null, absent: true, subject_id: "sub-2", subject_name: "Maths", batch_id: BATCH, batch_name: "ECE-2" },
          { test_id: "t0", test_date: "2026-11-22", title: "Weekly <b>quiz</b>", max_marks: 10, marks: 6, absent: false, subject_id: "sub-2", subject_name: "Maths", batch_id: BATCH, batch_name: "ECE-2" },
        ]);
      }
      return this.json(route, []);
    }
    if (path === "institute_members") return this.json(route, one ? { institute_id: INST } : [{ institute_id: INST }]);
    if (path === "institutes") return this.json(route, one ? { id: INST, name: "MSIT" } : [{ id: INST, name: "MSIT" }]);
    if (path === "students") {
      if (one) return this.json(route, { id: "s1", institute_id: INST, name: "Asha Rao", roll_no: "1", batch_id: BATCH, class_level: "10", gender: "female", parent_phone: "+919876543210", parent_name: "Mrs Rao" });
      return this.json(route, STUDENTS);
    }
    if (path === "batches") return this.json(route, one ? { name: "ECE-2", class_level: "10" } : []);
    if (path === "class_sessions") {
      const row = this.o.attendanceSaved || this.voided
        ? { id: SID, teacher_id: USER, status: this.voided?.status ?? "conducted", status_note: this.voided?.note ?? null, created_at: "2026-12-01T00:00:00Z" }
        : null;
      return this.json(route, one ? row : row ? [row] : []);
    }
    if (path === "attendance_records") {
      return this.json(route, this.o.attendanceSaved && !this.voided ? STUDENTS.map((s) => ({ student_id: s.id, status: s.id === "s3" ? "absent" : "present" })) : []);
    }
    if (path === "class_tests") {
      if (this.o.noTables) return this.json(route, { code: "PGRST205", message: "Could not find the table 'public.class_tests' in the schema cache" }, 404);
      return this.json(route, this.o.savedTest ? { id: TEST_ID, title: "Sunday test", max_marks: 20 } : null);
    }
    if (path === "class_test_marks") {
      return this.json(route, this.o.savedTest ? [{ student_id: "s1", marks: 15, absent: false }, { student_id: "s3", marks: null, absent: true }] : []);
    }
    return this.json(route, one ? {} : []);
  }

  rpc(name: string) { return this.calls.filter((c) => c.name === name); }
}

async function openClass(page: Page, db: Db) {
  await db.install(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Attendance & Marks" }).first().click();
  // the <select> sits inside its <label>, so its accessible name also carries the chosen option ("Class Choose a class…")
  await page.locator("label", { hasText: /^Class/ }).locator("select").selectOption(BATCH);
  await page.getByRole("button", { name: "Open class" }).click();
  await expect(page.getByRole("list", { name: "Students" })).toBeVisible({ timeout: 30_000 });
}

const sheet = (page: Page) => page.locator(".att-sheet");
const marksBox = (page: Page, name: string) => page.getByLabel(new RegExp(`^Marks for ${name}`));
const statusOf = (page: Page, name: string, status: "Present" | "Absent" | "Leave") =>
  page.getByRole("group", { name: `Attendance for ${name}` }).getByRole("button", { name: status, exact: true });

test("tick the test, type marks, one Save sends attendance then marks", async ({ page }) => {
  const db = new Db();
  await openClass(page, db);

  await expect(marksBox(page, "Asha Rao")).toHaveCount(0);        // no marks boxes until the tick
  await sheet(page).getByLabel("Test on this day").check();
  await expect(sheet(page).getByLabel("Test name")).toHaveValue(/ test$/); // "<weekday> test"
  await expect(sheet(page).getByLabel("Out of", { exact: true })).toBeFocused();
  const save = sheet(page).getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();                               // no "out of" yet
  await expect(sheet(page)).toContainText("Enter the total marks");

  await sheet(page).getByLabel("Test name").fill("Sunday test");
  await sheet(page).getByLabel("Out of", { exact: true }).fill("20");
  await statusOf(page, "Chitra Iyer", "Absent").click();

  // Enter jumps to the next student's box
  await marksBox(page, "Asha Rao").fill("18");
  await marksBox(page, "Asha Rao").press("Enter");
  await expect(marksBox(page, "Bilal Khan")).toBeFocused();
  await page.keyboard.type("25");
  await expect(sheet(page)).toContainText("Max 20");
  await expect(save).toBeDisabled();
  await marksBox(page, "Bilal Khan").fill("12.5");
  await expect(marksBox(page, "Chitra Iyer")).toHaveAttribute("placeholder", "Abs");
  await expect(sheet(page).getByTestId("test-bar")).toContainText("2/2 marks entered · avg 15.3/20");

  await save.click();
  await expect(page.getByText("Saved attendance + marks: Physics · ECE-2")).toBeVisible();

  const order = db.calls.map((c) => c.name).filter((n) => n === "save_class_attendance" || n === "save_class_test");
  expect(order).toEqual(["save_class_attendance", "save_class_test"]);
  const body = db.rpc("save_class_test")[0].body;
  expect(body).toMatchObject({ p_institute_id: INST, p_batch_id: BATCH, p_subject_id: SUBJECT, p_title: "Sunday test", p_max_marks: 20 });
  expect(body.p_marks).toEqual([
    { student_id: "s1", marks: 18, absent: false },
    { student_id: "s2", marks: 12.5, absent: false },
    { student_id: "s3", marks: null, absent: true },   // blank + Absent = absent for the test
  ]);
  await expect(save).toBeDisabled();                               // nothing left to save
  await expect(sheet(page).getByRole("status")).toContainText("Saved at");
});

test("a saved test opens ticked with its marks; only marks changed → only marks are sent", async ({ page }) => {
  const db = new Db({ savedTest: true, attendanceSaved: true });
  await openClass(page, db);

  await expect(sheet(page).getByLabel("Test on this day")).toBeChecked();
  await expect(sheet(page).getByLabel("Out of", { exact: true })).toHaveValue("20");
  await expect(marksBox(page, "Asha Rao")).toHaveValue("15");
  await expect(marksBox(page, "Chitra Iyer")).toHaveValue("");

  await marksBox(page, "Bilal Khan").fill("9");
  await expect(sheet(page).getByRole("status")).toContainText("Test marks not saved yet");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved marks: Physics · ECE-2")).toBeVisible();
  expect(db.rpc("save_class_attendance")).toHaveLength(0);
  expect(db.rpc("save_class_test")[0].body.p_marks).toContainEqual({ student_id: "s2", marks: 9, absent: false });
});

test("unticking a saved test asks first, then Save deletes it", async ({ page }) => {
  const db = new Db({ savedTest: true, attendanceSaved: true });
  await openClass(page, db);

  // click, not uncheck(): a saved test asks first, so the box only changes after "Remove test"
  await sheet(page).getByLabel("Test on this day").click();
  await expect(page.getByRole("alertdialog")).toContainText("Remove this test?");
  await page.getByRole("button", { name: "Remove test" }).click();
  await expect(sheet(page).getByLabel("Test on this day")).not.toBeChecked();
  expect(db.rpc("delete_class_test")).toHaveLength(0);               // nothing until Save
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved test removed: Physics · ECE-2")).toBeVisible();
  expect(db.rpc("delete_class_test")[0].body).toEqual({ p_test_id: TEST_ID });
});

test("marks refused by the server: attendance saved, marks kept on screen with the reason", async ({ page }) => {
  const db = new Db({ testError: "Marks for Asha Rao must be between 0 and 20" });
  await openClass(page, db);

  await sheet(page).getByLabel("Test on this day").check();
  await sheet(page).getByLabel("Out of", { exact: true }).fill("20");
  await marksBox(page, "Asha Rao").fill("18");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet(page).getByRole("status")).toContainText("Attendance saved, but marks were not: Marks for Asha Rao must be between 0 and 20");
  await expect(marksBox(page, "Asha Rao")).toHaveValue("18");
  await expect(sheet(page).getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("before migration 49: no tick, attendance works as before", async ({ page }) => {
  const db = new Db({ noTables: true });
  await openClass(page, db);
  await expect(sheet(page).getByLabel("Test on this day")).toHaveCount(0);
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved: Physics · ECE-2")).toBeVisible();
  expect(db.rpc("save_class_test")).toHaveLength(0);
});

test("report card shows the test marks per subject and every test", async ({ page }) => {
  const db = new Db();
  await db.install(page);
  await page.goto("/institute/students/s1");
  const card = page.getByTestId("test-marks-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  // Physics 18/20 = 90 %, Maths 6/10 (the absent 40-mark test doesn't count) = 60 %, overall 24/30 = 80 %
  await expect(card).toContainText("Overall 80%");
  await expect(card).toContainText("18/20");
  await expect(card).toContainText("6/10");
  await expect(card).toContainText("Absent");
  await expect(card).toContainText("Maths · Weekly <b>quiz</b>");     // shown as text, never as HTML
  await expect(page.getByText("Test Marks", { exact: true }).first()).toBeVisible();
});

test("report card before migration 49: no marks card, page still works", async ({ page }) => {
  const db = new Db({ noTables: true });
  await db.install(page);
  await page.goto("/institute/students/s1");
  await expect(page.getByText("Monthly Attendance")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("test-marks-card")).toHaveCount(0);
});

const opened = (page: Page) => page.evaluate(() => (window as any).__opened as [string, string][]);
// searchParams already decodes (a second decodeURIComponent would break on the "%" in "(90%)")
const waText = (url: string) => new URL(url).searchParams.get("text") || "";

test("after saving, Send marks to parents opens WhatsApp with the SAVED marks", async ({ page }) => {
  const db = new Db();
  await openClass(page, db);
  await sheet(page).getByLabel("Test on this day").check();
  await sheet(page).getByLabel("Test name").fill("Sunday test");
  await sheet(page).getByLabel("Out of", { exact: true }).fill("20");
  await statusOf(page, "Chitra Iyer", "Absent").click();
  await marksBox(page, "Asha Rao").fill("18");
  await expect(sheet(page).getByTestId("send-marks")).toHaveCount(0);          // nothing saved yet
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved attendance + marks: Physics · ECE-2")).toBeVisible();

  await sheet(page).getByTestId("send-marks").click();
  const dlg = page.getByRole("dialog", { name: "Send marks to parents" });
  await expect(dlg).toContainText("Physics · Sunday test · out of 20");
  const list = dlg.getByRole("list", { name: "Parents to message" });
  await expect(list).toContainText("Asha Rao");
  await expect(list).toContainText("Chitra Iyer");
  await expect(list).not.toContainText("Bilal Khan");                            // no result → not listed
  await dlg.getByRole("button", { name: "WhatsApp Asha Rao's parent" }).click();
  await expect(dlg.getByRole("button", { name: "WhatsApp Asha Rao's parent" })).toHaveText("Sent ✓");
  await dlg.getByRole("button", { name: "WhatsApp Chitra Iyer's parent" }).click();
  const [[asha, win], [chitra]] = await opened(page);
  expect(asha.startsWith("https://wa.me/919876543210?text=")).toBe(true);
  expect(win).toBe("a4ai_wa");
  expect(waText(asha)).toContain("Hi Mrs Rao");
  expect(waText(asha)).toContain('Asha Rao (ECE-2) scored *18 / 20* (90%) in the Physics test "Sunday test"');
  expect(waText(asha)).not.toContain("Class average");                          // fewer than 5 results
  expect(chitra.startsWith("https://wa.me/919812345678?text=")).toBe(true);
  expect(waText(chitra)).toContain("*ABSENT*");

  // an unsaved edit hides the button again (only saved marks go to parents)
  await dlg.getByRole("button", { name: "Close" }).last().click();
  await marksBox(page, "Asha Rao").fill("17");
  await expect(sheet(page).getByTestId("send-marks")).toHaveCount(0);
});

test("report card: Share with parent sends attendance + marks summary", async ({ page }) => {
  const db = new Db();
  await db.install(page);
  await page.goto("/institute/students/s1");
  await expect(page.getByTestId("test-marks-card")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("share-report").click();
  const [[url]] = await opened(page);
  expect(url.startsWith("https://wa.me/919876543210?text=")).toBe(true);
  const text = waText(url);
  expect(text).toContain("Hi Mrs Rao, here is Asha Rao's report");
  expect(text).toContain("Test marks overall: *80%*");
  expect(text).toContain("• Physics: 18/20 (90%)");
  expect(text).toContain("Maths – Unit test 1: Absent");
});

/* ─────────────── student portal (/student, access code) ─────────────── */

const PORTAL_RESULTS = [
  { test_id: "t2", test_date: "2026-12-06", title: "Sunday test", subject_name: "Physics", max_marks: 20, marks: 18, absent: false, class_avg: 14.5, class_highest: 20, class_taken: 30 },
  { test_id: "t1", test_date: "2026-11-29", title: "Unit test 1", subject_name: "Maths", max_marks: 40, marks: null, absent: true, class_avg: null, class_highest: null, class_taken: 3 },
  { test_id: "t0", test_date: "2026-11-22", title: "Quiz", subject_name: "Maths", max_marks: 10, marks: 6, absent: false, class_avg: null, class_highest: null, class_taken: 2 },
];

async function openPortal(page: Page, marks: "ok" | "missing" | "none") {
  const calls: { name: string; body: any }[] = [];
  await page.addInitScript(() => { localStorage.setItem("a4ai_student_code", "AMAN01"); });
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
  await page.route(`${MOCK}/**`, (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname.replace("/rest/v1/", "");
    const json = (b: unknown, status = 200) => route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (path.startsWith("rpc/")) {
      let body: any = null;
      try { body = req.postDataJSON(); } catch { /* GET */ }
      calls.push({ name: path.slice(4), body });
    }
    if (path === "rpc/get_student_by_code") return json({ id: "s1", name: "Asha Rao", roll_no: "1", batch_id: BATCH, batch_name: "ECE-2", institute_id: INST, institute_name: "MSIT", class_level: "10" });
    if (path === "rpc/get_student_feed") return json({ assignments: [], announcements: [], events: [] });
    if (path === "rpc/get_portal_test_marks") {
      if (marks === "missing") return json({ code: "PGRST202", message: "Could not find the function public.get_portal_test_marks" }, 404);
      return json({ state: "ok", results: marks === "ok" ? PORTAL_RESULTS : [] });
    }
    return json([]);
  });
  await page.goto("/student");
  await expect(page.getByRole("heading", { name: /Welcome back, Asha/ })).toBeVisible({ timeout: 30_000 });
  return calls;
}

test("portal: Home shows the latest marks, Marks shows every test with the class average", async ({ page }) => {
  const calls = await openPortal(page, "ok");
  const latest = page.getByRole("list", { name: "Latest test marks" });
  await expect(latest).toContainText("Physics · Sunday test");
  await expect(latest).toContainText("18/20");
  expect(calls.find((c) => c.name === "get_portal_test_marks")?.body).toEqual({ p_code: "AMAN01" });

  await page.getByRole("button", { name: "All marks" }).click();
  await expect(page.getByRole("heading", { name: "My marks" })).toBeVisible();
  const view = page.getByTestId("student-test-marks");
  await expect(view).toContainText("80%");                                     // (18 + 6) / (20 + 10)
  await expect(view).toContainText("class avg 14.5, highest 20");
  await expect(view).toContainText("Absent");
  await expect(view.getByText(/class avg/)).toHaveCount(1);                    // hidden below 5 results
});

test("portal: no marks yet", async ({ page }) => {
  await openPortal(page, "none");
  await expect(page.getByRole("list", { name: "Latest test marks" })).toHaveCount(0);
  await page.getByRole("navigation").first().getByRole("button", { name: "Marks" }).click();
  await expect(page.getByText("No test marks yet")).toBeVisible();
});

test("portal: before migration 50 the Marks view says so, Home has no marks card", async ({ page }) => {
  await openPortal(page, "missing");
  await expect(page.getByRole("list", { name: "Latest test marks" })).toHaveCount(0);
  await page.getByRole("navigation").first().getByRole("button", { name: "Marks" }).click();
  await expect(page.getByText("Marks aren't available yet")).toBeVisible();
});

/* ─────────────── institute dashboard: test register ─────────────── */

test("institute: Attendance & Marks lists class tests; a test opens with ranks, Excel and WhatsApp", async ({ page }) => {
  const adminUser = { ...user, id: "user-admin", user_metadata: { full_name: "Demo Admin" } };
  const adminJwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-admin", role: "authenticated", aud: "authenticated", exp })}.sig`;
  await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); },
    [JSON.stringify({ ...session, access_token: adminJwt, user: adminUser })]);
  await page.addInitScript(recordWindowOpen);
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
  await page.route(`${MOCK}/**`, (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const json = (b: unknown, status = 200) => route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (url.pathname.startsWith("/auth/v1/user")) return json(adminUser);
    if (url.pathname.startsWith("/auth/")) return json({});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    const path = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "*/3" }, body: "" });
    if (path === "rpc/get_my_access") return json([{ ...access, primary_role: "admin", home_route: "/institute" }]);
    if (path === "institutes") {
      if (url.searchParams.get("owner_id")) return json([{ id: INST }]);
      return json({ id: INST, name: "MSIT", join_code: "JOIN42", max_teachers: 50, max_students: 500, monthly_test_limit: 100 });
    }
    if (path === "batches") return json([{ id: BATCH, institute_id: INST, name: "ECE-2", class_level: "2025", is_active: true, department_id: null, section_id: null, created_at: "2026-10-10T00:00:00Z" }]);
    if (path === "class_tests") return json([
      { id: TEST_ID, title: "Sunday test", test_date: "2026-12-06", max_marks: 20, batch_id: BATCH, subjects: { name: "Physics" },
        class_test_marks: [{ marks: 18, absent: false }, { marks: 12, absent: false }, { marks: null, absent: true }] },
    ]);
    if (path === "class_test_marks") return json([
      { student_id: "s1", marks: 18, absent: false, students: null },
      { student_id: "s2", marks: 12, absent: false, students: null },
      { student_id: "s3", marks: null, absent: true, students: null },
    ]);
    if (path === "students") return json(STUDENTS);
    return json(one ? {} : []);
  });

  await page.goto("/institute");
  await page.locator("aside nav button").filter({ hasText: "Attendance & Marks" }).click();
  const panel = page.getByTestId("class-tests-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel).toContainText("Physics · Sunday test");
  await expect(panel).toContainText("2 marked · 1 absent");
  await expect(panel).toContainText("avg 15 (75%)");
  await panel.getByRole("button", { name: /Physics · Sunday test/ }).click();

  const sheetDlg = page.getByRole("dialog", { name: "Physics · Sunday test" });
  const table = sheetDlg.getByRole("table", { name: "Marks" });
  await expect(table.getByRole("row").nth(1)).toContainText("Asha Rao");
  await expect(table.getByRole("row").nth(1)).toContainText("90%");
  await expect(table.getByRole("row").nth(3)).toContainText("Absent");

  await sheetDlg.getByRole("button", { name: "📱 Send to parents" }).click();
  const wa = page.getByRole("dialog", { name: "Send marks to parents" });
  await wa.getByRole("button", { name: "WhatsApp Asha Rao's parent" }).click();
  const [[link]] = await opened(page);
  expect(waText(link)).toContain("scored *18 / 20* (90%)");
  // closing the WhatsApp list keeps the marks sheet open
  await wa.getByRole("button", { name: "Close" }).last().click();
  await expect(wa).toHaveCount(0);
  await expect(sheetDlg).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), sheetDlg.getByRole("button", { name: "⬇ Excel" }).click()]);
  expect(download.suggestedFilename()).toBe("a4ai_marks_ECE-2_Physics_2026-12-06.xlsx");
});

test.describe("portal on a 360 px phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  test("6-item bottom bar fits, Marks view has no sideways scroll", async ({ page }) => {
    await openPortal(page, "ok");
    const bar = page.getByRole("navigation", { name: "Student portal" }).last();
    for (const label of ["Home", "Tasks", "Marks", "Calendar", "Files", "Activity"]) await expect(bar.getByRole("button", { name: label })).toBeVisible();
    await bar.getByRole("button", { name: "Marks" }).click();
    await expect(page.getByTestId("student-test-marks")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const clipped = await bar.getByRole("button").evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
    expect(clipped).toEqual([]);
  });
});

test("holiday: asks with a reason, hides the list, and \"Class held\" undoes it", async ({ page }) => {
  const db = new Db({ attendanceSaved: true });
  await openClass(page, db);

  const group = sheet(page).getByRole("group", { name: "Class status" });
  await group.getByRole("button", { name: "Holiday" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("will not count in anyone's attendance");
  await page.getByLabel("Reason").fill("Diwali");
  await page.getByRole("button", { name: "Mark as holiday" }).click();

  await expect(sheet(page)).toContainText("Marked as holiday · Diwali");
  await expect(page.getByRole("list", { name: "Students" })).toHaveCount(0);
  await expect(sheet(page).getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  expect(db.rpc("set_class_status")[0].body).toMatchObject({ p_batch_id: BATCH, p_subject_id: SUBJECT, p_status: "holiday", p_note: "Diwali", p_session_id: SID });
  expect(db.rpc("save_class_attendance")).toHaveLength(0);

  await group.getByRole("button", { name: "Class held" }).click();
  await expect(page.getByRole("list", { name: "Students" })).toBeVisible();
  expect(db.rpc("set_class_status")[1].body).toMatchObject({ p_status: "held", p_session_id: SID });
});

test("holiday on 25 Dec: the Indian calendar offers Christmas; a typed reason still works", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-25T10:00:00+05:30"));
  const db = new Db({ attendanceSaved: true });
  await openClass(page, db);

  await sheet(page).getByRole("group", { name: "Class status" }).getByRole("button", { name: "Holiday" }).click();
  const pick = page.getByLabel("Indian calendar holiday");
  await expect(pick).toHaveValue("Christmas");                  // the day's holiday is pre-filled
  await expect(page.getByLabel("Reason")).toHaveValue("Christmas");
  await pick.selectOption("Christmas Eve");
  await expect(page.getByLabel("Reason")).toHaveValue("Christmas Eve");
  await page.getByLabel("Reason").fill("Christmas break");
  await page.getByRole("button", { name: "Mark as holiday" }).click();
  await expect(sheet(page)).toContainText("Marked as holiday · Christmas break");
  expect(db.rpc("set_class_status")[0].body).toMatchObject({ p_status: "holiday", p_note: "Christmas break" });
});

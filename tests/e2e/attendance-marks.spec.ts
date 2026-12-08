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
  { id: "s1", name: "Asha Rao", roll_no: "1", parent_phone: null, parent_name: null, student_batches: [{ batch_id: BATCH }] },
  { id: "s2", name: "Bilal Khan", roll_no: "2", parent_phone: null, parent_name: null, student_batches: [{ batch_id: BATCH }] },
  { id: "s3", name: "Chitra Iyer", roll_no: "3", parent_phone: null, parent_name: null, student_batches: [{ batch_id: BATCH }] },
];

type Opts = { savedTest?: boolean; noTables?: boolean; testError?: string; attendanceSaved?: boolean };
class Db {
  calls: { name: string; body: any }[] = [];
  constructor(private o: Opts = {}) {}

  async install(page: Page) {
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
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
      if (one) return this.json(route, { id: "s1", institute_id: INST, name: "Asha Rao", roll_no: "1", batch_id: BATCH, class_level: "10", gender: "female" });
      return this.json(route, STUDENTS);
    }
    if (path === "batches") return this.json(route, one ? { name: "ECE-2", class_level: "10" } : []);
    if (path === "class_sessions") {
      const row = this.o.attendanceSaved ? { id: SID, teacher_id: USER, status: "conducted", created_at: "2026-12-01T00:00:00Z" } : null;
      return this.json(route, one ? row : row ? [row] : []);
    }
    if (path === "attendance_records") {
      return this.json(route, this.o.attendanceSaved ? STUDENTS.map((s) => ({ student_id: s.id, status: s.id === "s3" ? "absent" : "present" })) : []);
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

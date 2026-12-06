// "Check Copies" runs on the server queue (migration 46), Supabase mocked in the browser — no live DB, no backend.
// Checks: the teacher can send copies while the marking scheme is still being prepared; copies go to
// enqueue_check_sheets (never the old in-browser /copy-checker calls); the waiting screen says the page can be
// closed; the server's result shows up on its own (polling) as the leaderboard; add student → photo → Done
// opens the form for the next student; a copy held by the daily limit does not keep the page on "checking".
import { test, expect, type Page, type Route } from "@playwright/test";

test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const USER = "user-t", SID = "sess-1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "teacher@example.com", user_metadata: { full_name: "Test Teacher" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
/** an individual teacher: no institute → students are added by name */
const access = { institute_id: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] };

const RUBRIC = {
  questions: [{ q_no: "1", question_text: "Define photosynthesis.", marks: 5, scheme_source: "key", points: [{ id: "p1", text: "Definition", expected: "Plants make food from light", marks: 5 }], subparts: [] }],
  total_marks: 5, total_questions: 1,
};
const aiResult = (marks: number) => ({
  total_marks_awarded: marks, max_marks: 5, percentage: marks * 20, overall_remarks: "Good.", needs_review_count: 0,
  graded_questions: [{ q_no: "1", max_marks: 5, marks_awarded: marks, student_answer_summary: "", key_concepts_found: [], key_concepts_missed: [], feedback: "", confidence: "high", legibility_issue: false, not_attempted: false, has_subparts: false, subpart_grades: [] }],
});
const now = () => new Date().toISOString();

type Sheet = Record<string, any>;
class Db {
  calls: { method: string; path: string; body: any }[] = [];
  session: Record<string, any> = {
    id: SID, teacher_id: USER, title: "Biology unit test", source: "upload", test_id: null, batch_id: null, assignment_id: null,
    subject: "Biology", class_grade: "10", strictness: "medium", qp_paths: [`${USER}/${SID}/paper/1.jpg`], key_paths: [],
    rubric: null, rubric_status: "building", rubric_error: null, total_marks: null, created_at: "2026-12-01T10:00:00Z", updated_at: now(),
  };
  sheets: Sheet[] = [];
  /** live DB without migration 46: the RPCs do not exist yet */
  noMigration46 = false;
  jobs: Record<string, any>[] = [{ sheet_id: null, state: "running", error: null, idempotency_key: `srubric:${SID}` }];

  addSheet(name: string, roll: string, fields: Sheet = {}) {
    const s = { id: `sh-${this.sheets.length + 1}`, session_id: SID, teacher_id: USER, student_id: null, submission_id: null, student_name: name, roll_no: roll,
      pages: [], status: "pending", ai_result: null, ai_marks: null, max_marks: null, final_marks: null, feedback: null, error: null,
      created_at: now(), updated_at: now(), ...fields };
    this.sheets.push(s);
    return s;
  }
  /** what the worker does: scheme ready, every queued copy checked */
  finishOnServer(marks: number[]) {
    Object.assign(this.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
    this.jobs = this.jobs.map(j => ({ ...j, state: "done" }));
    this.sheets.filter(s => s.status === "checking").forEach((s, i) =>
      Object.assign(s, { status: "checked", ai_result: aiResult(marks[i] ?? 3), ai_marks: marks[i] ?? 3, max_marks: 5, updated_at: now() }));
  }
  rpc(name: string) { return this.calls.filter(c => c.path === `rpc/${name}`); }

  async install(page: Page) {
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
    await page.route(`${MOCK}/**`, (route: Route) => this.handle(route));
    // anything else off-site (fonts, analytics, the FastAPI backend) is refused — the checker must not need it
    await page.route(u => !["localhost", "mock.supabase.local"].includes(u.hostname), r => {
      this.calls.push({ method: r.request().method(), path: `EXTERNAL ${r.request().url()}`, body: null });
      return r.abort();
    });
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
    if (url.pathname.startsWith("/storage/v1/object/sign/")) return this.json(route, []);
    if (url.pathname.startsWith("/storage/")) return this.json(route, { Key: url.pathname.split("/object/")[1] || "" });

    const path = url.pathname.replace("/rest/v1/", "");
    let body: any = null;
    try { body = JSON.parse(req.postData() || "null"); } catch { /* not JSON */ }
    this.calls.push({ method: req.method(), path, body });
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    const q = url.searchParams;

    if (path === "rpc/get_my_access") return this.json(route, [access]);
    if (this.noMigration46 && (path === "rpc/enqueue_check_sheets" || path === "rpc/request_check_rubric")) {
      return this.json(route, { code: "PGRST202", message: `Could not find the function public.${path.slice(4)} in the schema cache` }, 404);
    }
    if (path === "rpc/enqueue_check_sheets") {
      const ids: string[] = body.p_sheet_ids;
      for (const s of this.sheets.filter(x => ids.includes(x.id))) {
        s.status = "checking"; s.updated_at = now();
        this.jobs = this.jobs.filter(j => j.sheet_id !== s.id).concat({ sheet_id: s.id, state: "queued", error: null, idempotency_key: `copy:${s.id}` });
      }
      return this.json(route, { queued: ids.length });
    }
    if (path === "rpc/request_check_rubric") return this.json(route, { status: "building", reopened: 0 });
    if (path === "check_sessions") return this.json(route, one ? this.session : [this.session]);
    if (path === "check_jobs") return this.json(route, this.jobs);
    if (path === "check_sheets") {
      if (req.method() === "POST") {
        const s = this.addSheet(body.student_name, body.roll_no);
        return this.json(route, one ? s : [s], 201);
      }
      const idEq = q.get("id")?.replace("eq.", "");
      if (req.method() === "PATCH") {
        const s = this.sheets.find(x => x.id === idEq)!;
        Object.assign(s, body);
        return route.fulfill({ status: 204, headers: cors, body: "" });
      }
      const idIn = q.get("id")?.match(/^in\.\((.*)\)$/)?.[1]?.split(",").map(v => v.replace(/"/g, ""));
      const rows = idIn ? this.sheets.filter(s => idIn.includes(s.id)) : this.sheets;
      return this.json(route, JSON.parse(JSON.stringify(rows)));
    }
    return this.json(route, one ? {} : []);
  }
}

async function openCheck(page: Page, db: Db) {
  await db.install(page);
  await page.goto("/dashboard/test-generator?tab=check");
  await page.getByRole("button", { name: /Biology unit test/ }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Biology unit test");
}

const oldBackendCalls = (db: Db) => db.calls.filter(c => /copy-checker/.test(c.path));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("copies are sent while the scheme is being prepared; the result shows up on its own", async ({ page }) => {
  const db = new Db();
  db.addSheet("Asha Verma", "1", { pages: [`${USER}/${SID}/sheets/sh-1/a.jpg`], status: "uploaded" });
  db.addSheet("Ravi Kumar", "2", { pages: [`${USER}/${SID}/sheets/sh-2/a.jpg`], status: "uploaded" });
  await openCheck(page, db);

  await expect(page.getByText("Preparing the marking scheme in the background")).toBeVisible();
  await expect(page.getByRole("button", { name: "Prepare" })).toHaveCount(0);   // the server is on it

  const send = page.getByRole("button", { name: "Check 2 uploaded" });
  await expect(send).toBeEnabled();                                              // no need to wait for the scheme
  await send.click();
  await expect.poll(() => db.rpc("enqueue_check_sheets").length).toBe(1);
  expect(db.rpc("enqueue_check_sheets")[0].body).toEqual({ p_sheet_ids: ["sh-1", "sh-2"] });

  // waiting screen: scheme first, and the teacher may leave
  await expect(page.getByRole("heading", { name: "Preparing the marking scheme…" })).toBeVisible();
  await expect(page.getByText("2 copies will be checked as soon as it is ready.")).toBeVisible();
  await expect(page.getByText(/You can close this page/)).toBeVisible();

  // a reload (= page closed and opened again) does not lose anything: the state comes from the server
  await page.reload();
  await page.getByRole("button", { name: /Biology unit test/ }).click();
  await expect(page.getByRole("heading", { name: "Preparing the marking scheme…" })).toBeVisible();

  db.finishOnServer([4, 2]);
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible({ timeout: 20_000 });
  const rows = page.locator('section[aria-labelledby="ck-leaderboard-title"] ol > li');
  await expect(rows.nth(0)).toContainText("Asha Verma");
  await expect(rows.nth(1)).toContainText("Ravi Kumar");
  expect(oldBackendCalls(db)).toEqual([]);
});

test("add student → photo → Done queues the copy and opens the form for the next student", async ({ page }) => {
  const db = new Db();
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [{ sheet_id: null, state: "done", error: null, idempotency_key: `srubric:${SID}` }];
  await openCheck(page, db);

  await page.getByRole("button", { name: "Add student" }).click();
  await page.getByLabel("Student name", { exact: true }).fill("Meera Iyer");
  await page.getByLabel("Roll no").fill("7");
  await page.getByRole("button", { name: /Add & open camera/ }).click();

  const copy = page.getByRole("dialog", { name: /Meera Iyer/ });
  await expect(copy).toBeVisible();
  await copy.locator('input[type="file"][multiple]').setInputFiles({ name: "page1.png", mimeType: "image/png", buffer: PNG });
  await expect(copy.getByText("1 page")).toBeVisible();

  const done = copy.getByRole("button", { name: "Done — check this copy & add next student" });
  await expect(done).toBeEnabled();
  await done.click();
  await expect.poll(() => db.rpc("enqueue_check_sheets").length).toBe(1);
  expect(db.rpc("enqueue_check_sheets")[0].body).toEqual({ p_sheet_ids: ["sh-1"] });

  // the copy closes, the page shows it is being checked, and the name form for the next student is open
  await expect(copy).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The papers are being checked…" })).toBeVisible();
  await expect(page.getByLabel("Student name", { exact: true })).toBeFocused();
  expect(oldBackendCalls(db)).toEqual([]);
});

test("a copy held by the daily limit does not keep the page on the waiting screen", async ({ page }) => {
  const db = new Db();
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [{ sheet_id: null, state: "done", error: null, idempotency_key: `srubric:${SID}` }];
  db.addSheet("Asha Verma", "1", { pages: ["p"], status: "checked", ai_result: aiResult(4), ai_marks: 4, max_marks: 5 });
  db.addSheet("Ravi Kumar", "2", { pages: ["p"], status: "checking" });
  db.jobs.push({ sheet_id: "sh-2", state: "blocked_quota", error: "Daily AI check limit reached (100 copies). This copy will be checked tomorrow.", idempotency_key: "copy:sh-2" });
  await openCheck(page, db);

  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(page.getByText("Checks tomorrow")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The papers are being checked…" })).toHaveCount(0);
});

test("a scheme left 'building' by the old in-browser way (no server job) can be prepared again", async ({ page }) => {
  const db = new Db();
  db.jobs = [];
  await openCheck(page, db);

  const prepare = page.getByRole("button", { name: "Prepare" });
  await expect(prepare).toBeVisible();
  await prepare.click();
  await expect.poll(() => db.rpc("request_check_rubric").length).toBe(1);
  expect(db.rpc("request_check_rubric")[0].body).toEqual({ p_session_id: SID, p_force: true });
});

test("without migration 46 on the server, copies are still checked the old way", async ({ page }) => {
  const db = new Db();
  db.noMigration46 = true;
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [];
  db.addSheet("Asha Verma", "1", { pages: ["p"], status: "uploaded" });
  const backend: string[] = [];
  page.on("request", r => { if (/copy-checker/.test(r.url())) backend.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await openCheck(page, db);

  await page.getByRole("button", { name: "Check 1 uploaded" }).click();
  await expect.poll(() => backend).toEqual([expect.stringMatching(/^POST .*\/copy-checker\/sheets\/sh-1\/check$/)]);
  await expect(page.getByText(/could not find the function/i)).toHaveCount(0);   // no raw error for the teacher
});

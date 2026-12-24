// "Check Copies" runs on the server queue (migration 46), Supabase mocked in the browser — no live DB, no backend.
// Checks: the teacher can send copies while the marking scheme is still being prepared; copies go to
// enqueue_check_sheets (never the old in-browser /copy-checker calls); the waiting screen says the page can be
// closed; the server's result shows up on its own (polling) as the leaderboard; add student → photo → Done
// opens the form for the next student; a copy held by the daily limit does not keep the page on "checking".
// Migration 47: a checked copy is final at once (no Approve), the AI's marks can't be edited, grace marks go into
// the total ("4", with "3 + 1 grace = 4" for the teacher, never "3+1*"); a student's ⋯ menu downloads the checked copy.
// A PDF over the 15 MB bucket limit is compressed in the browser (real pdf.js + jsPDF) before it is uploaded.
import { readFile } from "node:fs/promises";
import { test, expect, type Page, type Route } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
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
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
/** a copy as the server keeps it after 47: approved, final = AI marks + grace */
const checkedFields = (marks: number, grace = 0) => ({
  status: "approved", ai_result: aiResult(marks), ai_marks: marks, max_marks: 5, grace_marks: grace,
  final_marks: marks + grace, approved_at: now(), updated_at: now(),
});

type Sheet = Record<string, any>;
class Db {
  calls: { method: string; path: string; body: any }[] = [];
  session: Record<string, any> = {
    id: SID, teacher_id: USER, title: "Biology unit test", source: "upload", test_id: null, batch_id: null, assignment_id: null,
    subject: "Biology", class_grade: "10", strictness: "medium", qp_paths: [`${USER}/${SID}/paper/1.jpg`], key_paths: [],
    rubric: null, rubric_status: "building", rubric_error: null, total_marks: null, created_at: "2026-12-01T10:00:00Z", updated_at: now(),
  };
  sheets: Sheet[] = [];
  students: { id: string; name: string; parent_phone: string | null; is_active?: boolean }[] = [];
  contactBatches: string[][] = [];
  linkLifetimes: number[] = [];
  failSign = false;
  failContacts = false;
  /** live DB without migration 46: the RPCs do not exist yet */
  noMigration46 = false;
  sessionDeleted = false;
  jobs: Record<string, any>[] = [{ sheet_id: null, state: "running", error: null, idempotency_key: `srubric:${SID}` }];

  addSheet(name: string, roll: string, fields: Sheet = {}) {
    const s = { id: `sh-${this.sheets.length + 1}`, session_id: SID, teacher_id: USER, student_id: null, submission_id: null, student_name: name, roll_no: roll,
      pages: [], status: "pending", ai_result: null, ai_marks: null, max_marks: null, final_marks: null, feedback: null, error: null,
      created_at: now(), updated_at: now(), ...fields };
    this.sheets.push(s);
    return s;
  }
  /** what the worker does: scheme ready, every queued copy checked — and final at once (trigger of 47) */
  finishOnServer(marks: number[]) {
    Object.assign(this.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
    this.jobs = this.jobs.map(j => ({ ...j, state: "done" }));
    this.sheets.filter(s => s.status === "checking").forEach((s, i) => Object.assign(s, checkedFields(marks[i] ?? 3, s.grace_marks ?? 0)));
  }
  /** storage calls (method + path), e.g. "POST /object/answer-sheets/…" */
  storage: string[] = [];
  /** file uploads into the bucket: path + request body (multipart: the file plus a few form fields) */
  uploads: { path: string; size: number; body: string }[] = [];
  /** answer each upload after this many ms (in arrival order; the last value repeats), and count how many are open at once */
  uploadDelays: number[] = [];
  uploadsOpen = 0;
  peakUploads = 0;
  /** a real database takes ~100-300 ms per write; 0 = instant */
  sheetWriteDelay = 0;
  rpc(name: string) { return this.calls.filter(c => c.path === `rpc/${name}`); }
  writes(path: string, method: string) { return this.calls.filter(c => c.path === path && c.method === method); }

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

  /** Storage of the private bucket: signed page URLs → a PNG, upload / list / remove of the marked copy, and its
   *  signed download link → a PDF sent as an attachment (the browser downloads it). */
  private storageCall(route: Route, url: URL) {
    const req = route.request();
    const p = url.pathname.replace("/storage/v1", "");
    this.storage.push(`${req.method()} ${p}`);
    let body: any = null;
    try { body = JSON.parse(req.postData() || "null"); } catch { /* a file */ }
    if (req.method() === "POST" && p === "/object/sign/answer-sheets") {
      return this.json(route, (body.paths as string[]).map(path => ({ path, signedURL: `/object/page/${path}?token=t`, error: null })));
    }
    if (req.method() === "POST" && p.startsWith("/object/sign/answer-sheets/")) {
      this.linkLifetimes.push(body.expiresIn);
      if (this.failSign) return this.json(route, { message: "Storage unavailable" }, 503);
      return this.json(route, { signedURL: `/object/file/${p.slice("/object/sign/answer-sheets/".length)}?token=t` });
    }
    if (req.method() === "GET" && p.startsWith("/object/page/")) {
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "image/png" }, body: PNG });
    }
    if (req.method() === "GET" && (p.startsWith("/object/file/") || p.startsWith("/object/sign/answer-sheets/"))) {
      const name = url.searchParams.get("download") || "copy.pdf";
      return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"` }, body: "%PDF-1.4" });
    }
    if (p.startsWith("/object/list/")) {
      const found = this.uploads.filter(f => f.path.endsWith(`/${body.prefix}/${body.search}`));
      return this.json(route, found.map(() => ({ name: body.search })));
    }
    if (req.method() === "DELETE") return this.json(route, []);
    if (req.method() === "POST" && p.startsWith("/object/answer-sheets/")) {
      const buf = req.postDataBuffer();
      this.uploads.push({ path: p, size: buf?.length ?? -1, body: buf?.toString("latin1") ?? "" });
      if (this.uploadDelays.length) {
        const wait = this.uploadDelays.length > 1 ? this.uploadDelays.shift()! : this.uploadDelays[0];
        this.peakUploads = Math.max(this.peakUploads, ++this.uploadsOpen);
        return new Promise<void>(r => setTimeout(r, wait)).then(() => {
          this.uploadsOpen--;
          return this.json(route, { Key: p.split("/object/")[1] || "" });
        });
      }
    }
    return this.json(route, { Key: p.split("/object/")[1] || "" });
  }

  private async handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/v1/user")) return this.json(route, user);
    if (url.pathname.startsWith("/auth/")) return this.json(route, {});
    if (url.pathname.startsWith("/storage/")) return this.storageCall(route, url);

    const path = url.pathname.replace("/rest/v1/", "");
    let body: any = null;
    try { body = JSON.parse(req.postData() || "null"); } catch { /* not JSON */ }
    this.calls.push({ method: req.method(), path, body });
    if (this.sheetWriteDelay && req.method() === "PATCH" && path === "check_sheets") await new Promise(r => setTimeout(r, this.sheetWriteDelay));
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    const q = url.searchParams;

    if (path === "rpc/create_parent_pdf_link") return this.json(route, body.p_sheet.padStart(22, "a"));
    if (path === "rpc/resolve_parent_pdf_link") {
      const item = this.uploads.find(f => body.p_token.endsWith(f.path.split("/")[5]));
      return this.json(route, item ? { path: item.path.split("/answer-sheets/")[1], signature: "t" } : null);
    }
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
    if (path === "check_sessions") {
      if (req.method() === "PATCH") { Object.assign(this.session, body); return route.fulfill({ status: 204, headers: cors, body: "" }); }
      if (req.method() === "DELETE") { this.sessionDeleted = true; return route.fulfill({ status: 204, headers: cors, body: "" }); }
      if (this.sessionDeleted) return this.json(route, one ? null : [], one ? 406 : 200);
      return this.json(route, one ? this.session : [this.session]);
    }
    if (path === "check_jobs") return this.json(route, this.jobs);
    if (path === "students") {
      if (this.failContacts) return this.json(route, { message: "Unavailable" }, 503);
      const ids = q.get("id")?.slice(4, -1).split(",") || [];
      this.contactBatches.push(ids);
      return this.json(route, this.students.filter(s => ids.includes(s.id) && s.is_active !== false));
    }
    if (path === "check_sheets") {
      if (req.method() === "POST") {
        const s = this.addSheet(body.student_name, body.roll_no);
        return this.json(route, one ? s : [s], 201);
      }
      const idEq = q.get("id")?.match(/^eq\.(.+)$/)?.[1];
      if (req.method() === "PATCH") {
        const s = this.sheets.find(x => x.id === idEq)!;
        if ("grace_marks" in body) {                     // trigger of 47: final = AI marks + grace, never above max
          const g = Number(body.grace_marks);
          if (s.ai_marks + g > s.max_marks) {
            return this.json(route, { code: "22023", message: `Grace marks can be at most ${s.max_marks - s.ai_marks} here (the total can't go above ${s.max_marks}).` }, 400);
          }
          Object.assign(s, body, { final_marks: s.ai_marks + g });
        } else {
          Object.assign(s, body);
        }
        if ((req.headers()["prefer"] || "").includes("return=representation")) return this.json(route, one ? s : [s]);
        return route.fulfill({ status: 204, headers: cors, body: "" });
      }
      if (req.method() === "DELETE") {
        this.sheets = this.sheets.filter(x => x.id !== idEq);
        return route.fulfill({ status: 204, headers: cors, body: "" });
      }
      const idIn = q.get("id")?.match(/^in\.\((.*)\)$/)?.[1]?.split(",").map(v => v.replace(/"/g, ""));
      const rows = idIn ? this.sheets.filter(s => idIn.includes(s.id)) : this.sheets;
      if (idEq) {
        const row = rows.find(s => s.id === idEq);
        return this.json(route, row ? [{ ...row, student: this.students.find(s => s.id === row.student_id) ?? null, exam: this.session }] : []);
      }
      const offset = Number(q.get("offset") || 0);
      return this.json(route, rows.slice(offset, offset + Number(q.get("limit") || 1000)));
    }
    return this.json(route, one ? {} : []);
  }
}

async function openCheck(page: Page, db: Db) {
  await db.install(page);
  await page.goto("/dashboard/test-generator?tab=check");
  await page.getByRole("button", { name: /^Biology unit test/ }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Biology unit test");
}

const oldBackendCalls = (db: Db) => db.calls.filter(c => /copy-checker/.test(c.path));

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
  await page.getByRole("button", { name: /^Biology unit test/ }).click();
  await expect(page.getByRole("heading", { name: "Preparing the marking scheme…" })).toBeVisible();

  db.finishOnServer([4, 2]);
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible({ timeout: 20_000 });
  const rows = page.getByRole("region", { name: "Leaderboard" }).getByRole("listitem");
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

test("several pages upload together, stay in the order picked, and are saved in few writes", async ({ page }) => {
  const db = new Db();
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [{ sheet_id: null, state: "done", error: null, idempotency_key: `srubric:${SID}` }];
  // the first page is the slowest to arrive, so the pages finish out of order
  db.uploadDelays = [400, 60, 60, 60, 60, 60];
  db.sheetWriteDelay = 150;
  await openCheck(page, db);

  await page.getByRole("button", { name: "Add student" }).click();
  await page.getByLabel("Student name", { exact: true }).fill("Meera Iyer");
  await page.getByLabel("Roll no").fill("7");
  await page.getByRole("button", { name: /Add & open camera/ }).click();
  const copy = page.getByRole("dialog", { name: /Meera Iyer/ });
  await expect(copy).toBeVisible();

  // six pages of strictly growing size (a PNG ignores bytes after its end), so the order is readable afterwards
  const pages = Array.from({ length: 6 }, (_, i) => ({ name: `page${i + 1}.png`, mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.alloc(40 * (i + 1), 7)]) }));
  const started = Date.now();
  await copy.locator('input[type="file"][multiple]').setInputFiles(pages);
  await expect(copy.getByText("6 pages")).toBeVisible();
  const took = Date.now() - started;

  expect(db.uploads).toHaveLength(6);
  expect(db.peakUploads).toBeGreaterThanOrEqual(2);          // really in parallel…
  expect(db.peakUploads).toBeLessThanOrEqual(3);              // …but never more than three at once
  // the saved list is the pick order: each saved page is a bigger file than the one before it
  const saved: string[] = db.sheets[0].pages;
  expect(saved).toHaveLength(6);
  const sizes = saved.map(path => db.uploads.find(u => u.path.endsWith(path))!.size);
  expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
  // fewer saves than pages (coalesced), and the last one has them all
  const saves = db.writes("check_sheets", "PATCH").filter(c => c.body && "pages" in c.body);
  expect(saves.length).toBeLessThan(6);
  expect(saves.at(-1)!.body.pages).toHaveLength(6);
  expect(saves.at(-1)!.body.status).toBe("uploaded");
  // one at a time it would be at least 400 + 5 × 60 ms of waiting for the uploads alone
  expect(took).toBeLessThan(400 + 5 * 60 + 600);
});

test("a page photographed while the last one is still uploading is not lost", async ({ page }) => {
  const db = new Db();
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [{ sheet_id: null, state: "done", error: null, idempotency_key: `srubric:${SID}` }];
  db.uploadDelays = [600, 40];                 // page 1 is slow, page 2 arrives and finishes first
  db.sheetWriteDelay = 120;
  await openCheck(page, db);

  await page.getByRole("button", { name: "Add student" }).click();
  await page.getByLabel("Student name", { exact: true }).fill("Meera Iyer");
  await page.getByLabel("Roll no").fill("7");
  await page.getByRole("button", { name: /Add & open camera/ }).click();
  const copy = page.getByRole("dialog", { name: /Meera Iyer/ });
  await expect(copy).toBeVisible();

  const input = copy.locator('input[type="file"][multiple]');
  const shot = (i: number) => ({ name: `page${i}.png`, mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.alloc(40 * i, 7)]) });
  await input.setInputFiles(shot(1));
  await expect.poll(() => db.uploads.length).toBe(1);        // page 1 is on its way (slow)…
  await input.setInputFiles(shot(2));                         // …and the teacher photographs page 2
  await expect(copy.getByText("2 pages")).toBeVisible({ timeout: 15_000 });

  const saved: string[] = db.sheets[0].pages;
  expect(saved).toHaveLength(2);                              // used to end with only the last page saved
  const sizes = saved.map(path => db.uploads.find(u => u.path.endsWith(path))!.size);
  expect(sizes[0]).toBeLessThan(sizes[1]);                    // page 1 first, as photographed
  const saves = db.writes("check_sheets", "PATCH").filter(c => c.body && "pages" in c.body);
  expect(saves.at(-1)!.body.pages).toHaveLength(2);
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

/* ── Buttons: rename, edit student, remove, check again, grace marks, download, retry failed, delete ── */
function readyDb() {
  const db = new Db();
  Object.assign(db.session, { rubric: RUBRIC, rubric_status: "ready", total_marks: 5 });
  db.jobs = [{ sheet_id: null, state: "done", error: null, idempotency_key: `srubric:${SID}` }];
  return db;
}
const rowMenu = (page: Page, name: string) => page.getByRole("button", { name: `Actions for ${name}` });

test("rename the check from the pencil next to its title", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], status: "uploaded" });
  await openCheck(page, db);

  await page.getByRole("button", { name: "Rename check" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Rename check" });
  const input = dlg.getByLabel("Name of this check");
  await input.fill("   ");
  await expect(dlg.getByRole("button", { name: "Save" })).toBeDisabled();       // a check needs a name
  await input.fill("Biology  unit test 2");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => db.writes("check_sessions", "PATCH").length).toBe(1);
  expect(db.writes("check_sessions", "PATCH")[0].body.title).toBe("Biology unit test 2");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Biology unit test 2");
});

test("a student's ⋯ menu edits the name + roll no and removes the student", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], status: "uploaded" });
  db.addSheet("Ravi Kumar", "2", { pages: ["p"], status: "uploaded" });
  await openCheck(page, db);

  await rowMenu(page, "Asha Verma").click();
  await page.getByRole("menuitem", { name: "Edit name & roll no" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Edit student" });
  await dlg.getByLabel("Student name").fill("Asha V. Sharma");
  await dlg.getByLabel(/Roll no/).fill("11");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => db.writes("check_sheets", "PATCH").length).toBe(1);
  expect(db.writes("check_sheets", "PATCH")[0].body).toEqual({ student_name: "Asha V. Sharma", roll_no: "11" });
  await expect(page.getByText("Asha V. Sharma")).toBeVisible();

  await rowMenu(page, "Ravi Kumar").click();
  await page.getByRole("menuitem", { name: "Remove from this check" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect.poll(() => db.writes("check_sheets", "DELETE").length).toBe(1);
  await expect(page.getByText("Ravi Kumar")).toHaveCount(0);
});

test("a checked copy is final: no Approve, the AI's marks can't be edited, grace marks go into the total", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], ...checkedFields(3) });
  db.addSheet("Ravi Kumar", "2", { pages: ["p"], ...checkedFields(4) });
  await openCheck(page, db);

  const board = page.getByRole("region", { name: "Leaderboard" });
  await expect(board.locator("ol > li").nth(0)).toContainText("Ravi Kumar");
  await expect(board.locator("ol > li").nth(1)).toContainText("3/5");
  await expect(page.getByRole("button", { name: /Approve/ })).toHaveCount(0);     // nothing to approve

  await rowMenu(page, "Asha Verma").click();
  await page.getByRole("menuitem", { name: "Give grace marks" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Grace marks · Asha Verma" });
  const input = dlg.getByLabel(/Grace marks/);
  await input.fill("3");
  await expect(dlg.getByRole("alert")).toHaveText("At most 2 — the total can't go above 5.");
  await expect(dlg.getByRole("button", { name: "Save" })).toBeDisabled();
  await input.fill("1.3");
  await expect(dlg.getByRole("alert")).toHaveText("Use whole or half marks (like 1 or 1.5).");
  await input.fill("1");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => db.writes("check_sheets", "PATCH").length).toBe(1);
  expect(db.writes("check_sheets", "PATCH")[0].body).toMatchObject({ grace_marks: 1 });
  expect(db.writes("check_sheets", "PATCH")[0].body).not.toHaveProperty("final_marks");   // the server works it out

  // 3 by the AI + 1 grace: the total is 4 (ties with Ravi's 4); the teacher sees "+1 grace" beside it
  await expect(board).toContainText("4/5");
  await expect(board).not.toContainText("3+1*");
  await expect(board).toContainText("+1 grace");
  await expect(board).toContainText("Totals include the grace marks you added");

  // the copy: the final total as the headline, the breakdown under it, no ✎ on a question, no Approve
  await board.getByText("Asha Verma").click();
  const copy = page.getByRole("dialog", { name: /Asha Verma/ });
  await expect(copy.getByText("4", { exact: true }).first()).toBeVisible();
  await expect(copy.getByText("3 + 1 grace = 4")).toBeVisible();
  await expect(copy).not.toContainText("3+1*");
  await expect(copy.getByRole("button", { name: /Change marks for Q/ })).toHaveCount(0);
  await expect(copy.getByRole("button", { name: /Approve/ })).toHaveCount(0);
  await expect(copy.getByRole("button", { name: "Change grace marks (+1)" })).toBeVisible();
  await expect(copy.getByRole("button", { name: /^(Next student|Close)$/ }).last()).toBeVisible();
});

test("open copy: tap the name to edit; Check again re-queues a checked copy", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], ...checkedFields(4) });
  await openCheck(page, db);

  // the name in the copy's top bar opens the edit dialog
  await page.getByText("Asha Verma").first().click();
  const copy = page.getByRole("dialog", { name: /Asha Verma/ });
  await copy.getByRole("button", { name: "Edit name and roll no of Asha Verma" }).click();
  await expect(page.getByRole("alertdialog", { name: "Edit student" })).toBeVisible();
  await page.keyboard.press("Escape");                                             // closes the dialog, not the copy
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(copy).toBeVisible();

  await copy.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("your grace marks stay");
  await page.getByRole("alertdialog").getByRole("button", { name: "Check again" }).click();
  await expect.poll(() => db.rpc("enqueue_check_sheets").length).toBe(1);
  expect(db.rpc("enqueue_check_sheets")[0].body).toEqual({ p_sheet_ids: ["sh-1"] });
  await expect(copy.getByText(/Being checked on the server/)).toBeVisible();
});

const rendered = (db: { storage: string[] }) => ({
  uploaded: db.storage.some(c => new RegExp(`^POST /object/answer-sheets/${USER}/${SID}/sh-1/rendered/marked_\\d+\\.pdf$`).test(c)),
  signed: db.storage.some(c => c.startsWith(`POST /object/sign/answer-sheets/${USER}/${SID}/sh-1/rendered/`)),
});

async function downloadFromMenu(page: Page) {
  await rowMenu(page, "Asha Verma").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("menuitem", { name: "Download checked copy" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Biology unit test_Asha Verma_marked.pdf");
  return download;
}

async function scannedPage(page: Page) {
  const scan = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1240;
    c.height = 1754;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    for (let y = 100; y < c.height; y += 60) {
      ctx.fillStyle = "#bed2ed";
      ctx.fillRect(0, y, c.width, 2);
      ctx.fillStyle = "#204692";
      ctx.font = "30px cursive";
      ctx.fillText("Photosynthesis converts light energy to chemical energy.", 80, y - 6);
    }
    return c.toDataURL("image/jpeg", 0.85).split(",")[1];
  });
  return Buffer.from(scan, "base64");
}

for (const level of ["simple", "advanced"]) {
  test(`teacher PDF on a slow connection (${level})`, async ({ page }) => {
    const db = readyDb();
    Object.assign(db.session, { report_level: level, solutions: { by_leaf: {} }, solutions_status: "ready" });
    const pages = Array.from({ length: 8 }, (_, i) => `${USER}/${SID}/sh-1/norm/p${i}.jpg`);
    db.addSheet("Asha Verma", "1", { ...checkedFields(4), pages, advice: { by_leaf: {} }, advice_status: "ready" });
    await openCheck(page, db);
    const photo = await scannedPage(page);
    let reads = 0, active = 0, peak = 0;
    await page.route("**/storage/v1/object/page/**", async route => {
      reads++;
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 150));
      active--;
      await route.fulfill({ status: 200, headers: { ...cors, "content-type": "image/jpeg" }, body: photo });
    });
    const save = async () => {
      await rowMenu(page, "Asha Verma").click();
      const start = Date.now();
      const [file] = await Promise.all([
        page.waitForEvent("download", { timeout: 30_000 }),
        page.getByRole("menuitem", { name: level === "simple" ? "Download checked copy" : "Download advanced report" }).click(),
      ]);
      const data = await readFile((await file.path())!);
      if (process.env.PW_REPORT_TIMINGS) console.log(level, Date.now() - start, "ms", { reads, peak, bytes: data.length });
      return data;
    };
    const first = await save();
    const count = first.toString("latin1").match(/\/Type \/Page\b/g)?.length;
    if (level === "simple") expect(count).toBe(9);
    else expect(count).toBeGreaterThan(8);
    expect(reads).toBe(8);
    if (level === "simple") {
      expect(peak).toBeGreaterThan(1);
      expect(peak).toBeLessThanOrEqual(3);
    }
    const second = await save();
    expect(second.equals(first)).toBe(true);
    expect(reads).toBe(8);
    expect(db.storage.filter(c => c === "POST /object/sign/answer-sheets")).toHaveLength(1);
    expect(db.uploads).toHaveLength(0);
  });
}

test("an advanced report retries just the missing page and includes the complete appendix", async ({ page }) => {
  const db = readyDb();
  Object.assign(db.session, { report_level: "advanced", solutions: { by_leaf: {} }, solutions_status: "ready" });
  db.addSheet("Asha Verma", "1", { ...checkedFields(4), pages: ["p0.jpg", "p1.jpg", "p2.jpg"],
    advice: { by_leaf: {} }, advice_status: "ready" });
  await openCheck(page, db);
  const attempts: string[] = [];
  await page.route("**/storage/v1/object/page/**", async route => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    const fail = name === "p1.jpg" && !attempts.includes(name);
    attempts.push(name);
    return fail ? route.abort() : route.fallback();
  });
  await rowMenu(page, "Asha Verma").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download advanced report" }).click(),
  ]);
  expect(attempts.sort()).toEqual(["p0.jpg", "p1.jpg", "p1.jpg", "p2.jpg"]);
  const pdf = await readFile((await download.path())!, "latin1");
  expect(pdf.match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(3);
});

test("an advanced check can download just the marked pages without waiting for personal tips", async ({ page }) => {
  const db = readyDb();
  db.session.report_level = "advanced";
  db.addSheet("Asha Verma", "1", { pages: ["p0.jpg"], ...checkedFields(4), advice_status: "none" });
  await openCheck(page, db);
  const first = await downloadFromMenu(page);
  const board = page.getByRole("region", { name: "Leaderboard" });
  await board.getByText("Asha Verma").click();
  const copy = page.getByRole("dialog", { name: /Asha Verma/ });
  await expect(copy.getByRole("button", { name: "Download advanced report" })).toBeVisible();
  const [second] = await Promise.all([
    page.waitForEvent("download"),
    copy.getByRole("button", { name: "Download checked copy" }).click(),
  ]);
  expect((await readFile((await first.path())!)).equals(await readFile((await second.path())!))).toBe(true);
  expect(db.rpc("request_advice")).toHaveLength(0);
});

test("the open check rebuilds a downloaded PDF after grace marks change", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p0.jpg"], ...checkedFields(4) });
  await openCheck(page, db);
  const first = await downloadFromMenu(page);
  await rowMenu(page, "Asha Verma").click();
  await page.getByRole("menuitem", { name: "Give grace marks" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Grace marks · Asha Verma" });
  await dialog.getByLabel(/Grace marks/).fill("1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Leaderboard" })).toContainText("+1 grace");      // 4 + 1 = 5/5
  const second = await downloadFromMenu(page);
  expect(db.storage.filter(c => c === "POST /object/sign/answer-sheets")).toHaveLength(2);
  expect((await readFile((await first.path())!)).equals(await readFile((await second.path())!))).toBe(false);
});

test("a student's ⋯ menu downloads the checked copy as a PDF", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: [`${USER}/${SID}/sheets/sh-1/a.jpg`], ...checkedFields(4, 1) });
  db.addSheet("Ravi Kumar", "2", { pages: [], status: "pending" });
  await openCheck(page, db);

  // only a checked copy has the option
  await rowMenu(page, "Ravi Kumar").click();
  await expect(page.getByRole("menuitem", { name: "Edit name & roll no" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Download checked copy" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // built in the browser from the page photo and saved straight from it: nothing is uploaded
  await downloadFromMenu(page);
  expect(db.storage).toContainEqual("POST /object/sign/answer-sheets");
  expect(rendered(db)).toEqual({ uploaded: false, signed: false });
  await expect(page.getByText("Download started")).toBeVisible();

  // if the file never arrived, the same message sends it through a signed link instead
  await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: "Didn't get it?" }).click(),
  ]);
  expect(rendered(db)).toEqual({ uploaded: true, signed: true });
  expect(oldBackendCalls(db)).toEqual([]);
});

test("the Android app, which cannot save a file itself, gets the copy through a signed link", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", {
    get: () => "Mozilla/5.0 (Linux; Android 13; Pixel 5; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0 Mobile Safari/537.36",
  }));
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: [`${USER}/${SID}/sheets/sh-1/a.jpg`], ...checkedFields(4, 1) });
  await openCheck(page, db);

  await downloadFromMenu(page);
  expect(rendered(db)).toEqual({ uploaded: true, signed: true });
  await expect(page.getByText("Download started")).toBeVisible();
  await expect(page.getByRole("button", { name: "Didn't get it?" })).toHaveCount(0);
  await downloadFromMenu(page);
  expect(db.uploads).toHaveLength(1);
  expect(db.linkLifetimes).toEqual([600, 600]);
  expect(oldBackendCalls(db)).toEqual([]);
});

test("phone: the leaderboard and Add student come before the marking scheme", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], ...checkedFields(4) });
  await openCheck(page, db);

  const top = async (l: ReturnType<Page["locator"]>) => (await l.boundingBox())!.y;
  const board = page.getByRole("heading", { name: "Leaderboard" });
  const add = page.getByRole("button", { name: "Add student", exact: true });
  const scheme = page.getByRole("heading", { name: "Marking scheme" });
  await expect(board).toBeVisible();
  await expect(scheme).toHaveCount(1);
  expect(await top(board)).toBeLessThan(await top(add));
  expect(await top(add)).toBeLessThan(await top(scheme));
});

test("Retry N failed sends every failed copy again", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: ["p"], status: "failed", error: "Could not read page 2." });
  db.addSheet("Ravi Kumar", "2", { pages: ["p"], status: "failed", error: "Could not read page 1." });
  db.addSheet("Meera Iyer", "3", { pages: ["p"], ...checkedFields(5) });
  await openCheck(page, db);

  await page.getByRole("button", { name: "Retry 2 failed" }).click();
  await expect.poll(() => db.rpc("enqueue_check_sheets").length).toBe(1);
  expect(db.rpc("enqueue_check_sheets")[0].body).toEqual({ p_sheet_ids: ["sh-1", "sh-2"] });
});

test("a check can be renamed and deleted from the list of checks", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha Verma", "1", { pages: [`${USER}/${SID}/sheets/sh-1/a.jpg`], status: "uploaded" });
  await db.install(page);
  await page.goto("/dashboard/test-generator?tab=check");

  await rowMenu(page, "Biology unit test").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("alertdialog").getByLabel("Name of this check").fill("Bio test (old)");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: /^Bio test \(old\)/ })).toBeVisible();

  await rowMenu(page, "Bio test (old)").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("1 student, their marks and photos will be deleted.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => db.writes("check_sessions", "DELETE").length).toBe(1);
  await expect(page.getByText("No checks yet")).toBeVisible();
});

/** A scanned-copy-like PDF with uncompressed page images (ruled paper + pen strokes): ~12 MB a page. */
function bigScanPdf(pages: number, w = 1700, h = 2400): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Buffer | string) => { const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b; parts.push(buf); size += buf.length; };
  const obj = (n: number, ...body: (Buffer | string)[]) => { offsets[n] = size; push(`${n} 0 obj\n`); body.forEach(push); push("\nendobj\n"); };
  push("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + 3 * i} 0 R`).join(" ")}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) {
    const n = 3 + 3 * i;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    const draw = "q 595 0 0 842 0 0 cm /Im0 Do Q";
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    const img = Buffer.alloc(w * h * 3, 250);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ruled = y % 64 < 2;
        const pen = y % 64 > 20 && y % 64 < 44 && Math.abs(Math.sin((x + i * 37) / 9) * 10 - ((y % 64) - 32)) < 2 && (x >> 7) % 3 !== 2;
        if (ruled || pen) {
          const o = (y * w + x) * 3;
          img[o] = pen ? 20 : 160; img[o + 1] = pen ? 30 : 190; img[o + 2] = pen ? 120 : 230;
        }
      }
    }
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${img.length} >>\nstream\n`, img, "\nendstream");
  }
  const count = 3 + 3 * pages;
  const xref = size;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
    + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

test("a PDF over 15 MB is compressed in the browser before upload", async ({ page }) => {
  const db = readyDb();
  await openCheck(page, db);
  await page.getByRole("button", { name: "Add student" }).click();
  await page.getByLabel("Student name", { exact: true }).fill("Meera Iyer");
  await page.getByRole("button", { name: /Add & open camera/ }).click();
  const copy = page.getByRole("dialog", { name: /Meera Iyer/ });
  await expect(copy).toContainText("a PDF over 15 MB is compressed automatically");

  const pdf = bigScanPdf(2);
  expect(pdf.length).toBeGreaterThan(15 * 1024 * 1024);
  await copy.locator('input[type="file"][multiple]').setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: pdf });

  const fromMb = Math.round(pdf.length / 104857.6) / 10;
  await expect(page.getByText(new RegExp(`^scan\\.pdf compressed: ${fromMb} MB → \\d+(\\.\\d)? MB$`))).toBeVisible({ timeout: 60_000 });
  await expect(copy.getByText("1 page", { exact: true })).toBeVisible();

  // what reached Storage: one PDF under the limit, both pages as JPEGs, the page sizes kept
  expect(db.uploads).toHaveLength(1);
  const up = db.uploads[0];
  expect(up.path).toMatch(new RegExp(`^/object/answer-sheets/${USER}/${SID}/sheets/sh-1/\\d+_\\w+\\.pdf$`));
  expect(up.size).toBeGreaterThan(0);
  expect(up.size).toBeLessThan(15 * 1024 * 1024);
  expect(up.body).toContain("%PDF-");
  expect(up.body.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(2);
  expect(up.body.match(/\/Filter \/DCTDecode/g)).toHaveLength(2);
  expect(up.body).toMatch(/\/MediaBox \[0 0 595\.?\d* 842\.?\d*\]/);   // jsPDF writes "595." (a valid PDF number)
  const saved = db.writes("check_sheets", "PATCH").map(c => c.body).filter(b => b.pages);
  expect(saved.at(-1)).toMatchObject({ status: "uploaded", pages: [expect.stringMatching(/\.pdf$/)] });
});

for (const width of [1366, 375]) {
  test(`math scheme renders saved questions and answers after reload at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const db = readyDb();
    db.session.source = "test";
    db.session.test_id = "test-maths";
    db.session.subject = "Mathematics";
    db.session.rubric = { ...RUBRIC, questions: [{
      ...RUBRIC.questions[0],
      question_text: String.raw`If $\alpha$, $\beta$ are the zeroes of polynomial $p(x) = 6x^2 - 5x - 3$, then find the value of $\frac{1}{\alpha} + \frac{1}{\beta}$.`,
      points: [{ id: "p1", text: "Answer", expected: String.raw`$-\frac{5}{3}$`, marks: 5 }],
    }] };
    await openCheck(page, db);
    for (const pass of [1, 2]) {
      if (pass === 2) {
        await page.reload();
        const open = page.getByRole("button", { name: /^Biology unit test/ });
        await open.or(page.getByRole("heading", { name: "Marking scheme" })).first().waitFor();
        if (await open.isVisible()) await open.click();
      }
      const row = page.getByRole("listitem").filter({ hasText: "zeroes of polynomial" });
      await expect(row.locator(".katex")).toHaveCount(4);
      await expect(row.locator(".mfrac")).toHaveCount(2);
      await expect(row.locator(".katex-html").first()).toHaveText("α");
      await expect(row.locator(".katex-html").nth(1)).toHaveText("β");
      await expect(row).not.toHaveText(/.*\$.*$/);
      await page.evaluate(() => document.fonts.ready);
      expect(await row.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth && Array.from(el.querySelectorAll(".mfrac")).every(f => {
          const box = f.getBoundingClientRect();
          return box.height > 0 && box.top >= bounds.top && box.bottom <= bounds.bottom
            && box.left >= bounds.left && box.right <= bounds.right;
        });
      })).toBe(true);
      await page.getByRole("button", { name: "Show marking points" }).click();
      const details = page.locator("#marking-scheme-details");
      await expect(details.locator(".mfrac")).toHaveCount(3);
      await expect(details.locator("li .mfrac")).toBeVisible();
    }
  });
}

/* Teacher handoff only. Intercept even the popup's first navigation. No real WhatsApp messages. */
function addParentCopy(db: Db, name: string, phone: string | null, fields: Sheet = {}) {
  const id = `student-${db.sheets.length + 1}`;
  db.students.unshift({ id, name, parent_phone: phone });
  return db.addSheet(name, String(db.sheets.length + 1), {
    student_id: id, pages: [`${USER}/${SID}/sheets/sh-${db.sheets.length + 1}/1.jpg`],
    checked_at: now(), ...checkedFields(3, 1), ...fields,
  });
}

async function openParents(page: Page, db: Db, blockPopup = false) {
  const chats: URL[] = [];
  await page.context().route("https://wa.me/**", route => {
    chats.push(new URL(route.request().url()));
    return route.fulfill({ body: "WhatsApp preview", contentType: "text/html" });
  });
  if (blockPopup) await page.addInitScript(() => { window.open = () => null; });
  await openCheck(page, db);
  await page.getByRole("button", { name: "Send to parents" }).click();
  const dialog = page.getByRole("dialog", { name: "Send to parents" });
  await expect(dialog).toBeVisible();
  return { dialog, chats };
}

test("parents: prepare five private copies, open separate chats, and remember only confirmed sends on reload", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 });
  const db = readyDb();
  for (let i = 1; i <= 6; i++) addParentCopy(db, `Pupil ${i}`, `987650000${i}`, checkedFields(i % 6));
  addParentCopy(db, "No number", null);
  const { dialog, chats } = await openParents(page, db);
  const pick = (i: number) => dialog.getByLabel(`Select Pupil ${i}`);
  await dialog.getByRole("button", { name: "Select next 5" }).click();
  await expect(pick(6)).toBeDisabled();
  await expect(dialog.getByLabel("Select No number")).toHaveCount(0);
  await pick(2).uncheck();
  await dialog.getByLabel("Find student").fill("Pupil 6");
  await pick(6).check();
  await dialog.getByLabel("Find student").clear();
  await expect(pick(2)).toBeDisabled();
  await dialog.getByRole("button", { name: "Prepare batch (5/5)" }).click();
  await expect(dialog).toContainText("Batch · 0/5 marked sent");
  await expect(dialog.getByRole("listitem")).toHaveCount(5);
  expect(db.uploads).toHaveLength(5);
  expect(db.linkLifetimes).toHaveLength(0);
  expect(chats).toHaveLength(0);
  const order = [1, 3, 4, 5, 6];
  for (const [index, i] of order.entries()) {
    const name = index ? `Mark sent & open Pupil ${i}` : "WhatsApp Pupil 1's parent";
    await dialog.getByRole("button", { name }).click();
    await expect.poll(() => chats.length).toBe(index + 1);
    const message = chats[index].searchParams.get("text")!;
    expect(chats[index].pathname).toBe(`/91987650000${i}`);
    expect(message.match(/Pupil \d/g)).toEqual([`Pupil ${i}`]);
    expect(message).toContain(`Score *${i % 6}/5*`);
    expect(message).toContain("/p/" + `sh-${i}`.padStart(22, "a"));
    await expect(dialog).toContainText(`${index + 1} chats opened · ${index} marked sent`);
  }
  expect(db.uploads).toHaveLength(5);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const stored = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("a4ai:parent-chat:")));
  expect(stored).toHaveLength(5);
  for (const [key, status] of stored) {
    expect(key).toMatch(/^a4ai:parent-chat:[a-f0-9]{64}$/);
    expect(["opened", "sent"]).toContain(status);
  }
  await page.goto("/dashboard/test-generator?tab=check");
  await page.getByRole("button", { name: /^Biology unit test/ }).click();
  await page.getByRole("button", { name: "Send to parents" }).click();
  await expect(dialog).toContainText("5 chats opened · 4 marked sent");
  const last = dialog.getByRole("listitem").filter({ hasText: "Pupil 6" });
  await last.getByRole("button", { name: "Mark sent" }).click();
  await expect(dialog).toContainText("5 chats opened · 5 marked sent");
  await last.getByRole("button", { name: "Undo" }).click();
  await expect(dialog).toContainText("5 chats opened · 4 marked sent");
  await dialog.getByRole("button", { name: "Select next 5" }).click();
  await expect(pick(2)).toBeChecked();
  await expect(dialog).toContainText("Prepare batch (1/5)");
  db.students.find(s => s.name === "Pupil 1")!.parent_phone = "9123456789";
  await dialog.getByLabel("Refresh parent numbers").click();
  await expect(pick(1)).toBeEnabled();
  await expect(dialog).toContainText("4 chats opened · 3 marked sent");
  expect(chats).toHaveLength(5);
});

test("parents: batch rechecks recipients and scores at handoff and retries individual failures", async ({ page }) => {
  const db = readyDb();
  addParentCopy(db, "Asha", "9876543210");
  const ravi = addParentCopy(db, "Ravi", "9123456789");
  addParentCopy(db, "Joy", "9876567890");
  const { dialog, chats } = await openParents(page, db, true);
  await page.route("**/sheets/sh-3/1.jpg?*", route => route.abort(), { times: 1 });
  await dialog.getByRole("button", { name: "Select next 5" }).click();
  await dialog.getByRole("button", { name: "Prepare batch (3/5)" }).click();
  await expect(dialog).toContainText("PDF preparation failed");
  db.students.find(s => s.name === "Asha")!.parent_phone = "9987654321";
  await dialog.getByRole("button", { name: "WhatsApp Asha's parent" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Parent number changed");
  Object.assign(ravi, checkedFields(2));
  await dialog.getByRole("button", { name: "WhatsApp Ravi's parent" }).click();
  await expect(dialog.getByRole("alert")).toContainText("result changed");
  await dialog.getByRole("button", { name: "WhatsApp Joy's parent" }).click();
  const link = dialog.getByRole("link", { name: "Open WhatsApp" });
  await expect(link).toHaveAttribute("href", /^https:\/\/wa.me\/919876567890\?text=/);
  await expect(dialog).toContainText("0 chats opened");
  await link.click();
  await expect.poll(() => chats.length).toBe(1);
  await expect(dialog).toContainText("1 chats opened · 0 marked sent");
  expect(db.uploads).toHaveLength(3);
});

test("parents: cancellation stops the batch and the next batch skips opened chats even without storage", async ({ page }) => {
  const db = readyDb();
  for (const name of ["Asha", "Ravi", "Joy"]) addParentCopy(db, name, "9876543210");
  await page.addInitScript(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("a4ai:parent-chat:")) throw new DOMException("Full", "QuotaExceededError");
      save.call(this, key, value);
    };
  });
  const { dialog, chats } = await openParents(page, db);
  const path = "**/storage/v1/object/page/**";
  let release: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(path, async route => { await gate; await route.fallback(); }, { times: 1 });
  const requested = page.waitForRequest(path);
  await dialog.getByRole("button", { name: "Select next 5" }).click();
  await dialog.getByRole("button", { name: "Prepare batch (3/5)" }).click();
  await requested;
  await dialog.getByRole("button", { name: "Cancel batch" }).click();
  release!();
  await dialog.getByRole("button", { name: "WhatsApp Asha's parent" }).click();
  await expect(dialog).toContainText("Progress is temporary");
  await dialog.getByLabel("Select Ravi").check();
  await dialog.getByRole("button", { name: "Prepare batch (1/5)" }).click();
  await dialog.getByRole("button", { name: "WhatsApp Ravi's parent" }).click();
  await dialog.getByRole("button", { name: "Mark sent" }).click();
  await expect.poll(() => chats.length).toBe(2);
  expect(db.uploads).toHaveLength(2);
  await dialog.getByRole("button", { name: "Prepare next 1" }).click();
  await expect(dialog.getByRole("button", { name: "WhatsApp Joy's parent" })).toBeEnabled();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(dialog).toContainText("2 chats opened · 1 marked sent");
  expect(chats).toHaveLength(2);
});

test("parents: individual WhatsApp chats use only that student's marked PDF and saved result", async ({ page }) => {
  const db = readyDb();
  Object.assign(db.session, { report_level: "advanced" });
  addParentCopy(db, "Asha Verma", "+91 98765 43210");
  addParentCopy(db, "Ravi Kumar", "08123456789", {
    ...checkedFields(0), pages: [`${USER}/${SID}/sheets/sh-2/file.pdf`],
    ai_result: { ...aiResult(0), norm_pages: [{ index: 0, path: `${USER}/${SID}/sh-2/norm/p0.jpg` }] },
  });
  addParentCopy(db, "Missing", "123");
  addParentCopy(db, "Unassigned", "9123456789");
  db.students.shift(); // RLS did not return this student
  db.addSheet("Unfinished", "5", { status: "failed", ai_result: aiResult(4) });
  const { dialog, chats } = await openParents(page, db);
  const asha = dialog.getByRole("button", { name: "WhatsApp Asha Verma's parent" });
  await expect(asha).toBeEnabled();
  expect(db.storage).toHaveLength(0);
  await expect(dialog).toContainText("••••3210");
  await expect(dialog).not.toContainText("98765");
  await expect(dialog).not.toContainText("Unfinished");
  await expect(dialog).toContainText("Add a valid parent number");
  await expect(dialog).toContainText("Student record unavailable");
  await expect(dialog.getByRole("button", { name: /^WhatsApp .+'s parent/ })).toHaveCount(2);
  await asha.click();
  await expect.poll(() => chats.length).toBe(1);
  const message = chats[0].searchParams.get("text")!;
  expect(chats[0].pathname).toBe("/919876543210");
  expect(message).toContain("Biology unit test");
  expect(message).toContain("Asha Verma");
  expect(message).toContain("4/5");
  expect(message).toContain("80%");
  expect(message).not.toMatch(/grace/i);          // the total already includes it; parents get one number
  expect(message).not.toContain("Ravi");
  expect(message).toContain("http://localhost:4173/p/" + "sh-1".padStart(22, "a"));
  expect(message).not.toMatch(/token=|supabase|rendered/);
  expect(message).not.toMatch(/\.jpg|\/paper\/|\/key\//);
  expect(db.linkLifetimes).toEqual([604800]);
  expect(db.uploads).toHaveLength(1);
  expect(db.uploads[0].body).toContain("%PDF-");
  await expect(asha).toHaveText("Reopen");
  await asha.click();
  await expect.poll(() => chats.length).toBe(2);
  expect(db.uploads).toHaveLength(1);
  await dialog.getByRole("button", { name: "WhatsApp Ravi Kumar's parent" }).click();
  await expect.poll(() => chats.length).toBe(3);
  expect(chats[2].pathname).toBe("/918123456789");
  expect(chats[2].searchParams.get("text")).toContain("0/5");
  expect(chats[2].searchParams.get("text")).toContain("/p/" + "sh-2".padStart(22, "a"));
  expect(chats[2].searchParams.get("text")).not.toContain("Asha");
  expect(db.uploads).toHaveLength(2);
  await dialog.getByLabel("Hide opened").check();
  await expect(asha).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Send to parents" }).click();
  await expect(dialog).toContainText("2 chats opened");
});

test("parents: phone layout, storage retry, blocked popup and changed recipients/results fail closed", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 });
  const db = readyDb();
  const row = addParentCopy(db, "Asha Verma", "+919876543210");
  db.failContacts = true;
  const { dialog, chats } = await openParents(page, db, true);
  await expect(dialog.getByRole("alert")).toContainText("load parent numbers");
  db.failContacts = false;
  await dialog.getByRole("button", { name: "Retry" }).click();
  const btn = dialog.getByRole("button", { name: "WhatsApp Asha Verma's parent" });
  await expect(btn).toBeEnabled();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  db.failSign = true;
  await btn.click();
  await expect(dialog.getByRole("alert")).toContainText("create a PDF link");
  db.failSign = false;
  db.students[0].parent_phone = "9123456789";
  await btn.click();
  await expect(dialog.getByRole("alert")).toContainText("Parent number changed");
  await dialog.getByLabel("Refresh parent numbers").click();
  await expect(dialog).toContainText("••••6789");
  row.status = "checking";
  await btn.click();
  await expect(dialog.getByRole("alert")).toContainText("result changed");
  expect(chats).toHaveLength(0);
  row.status = "approved";
  await btn.click();
  const link = dialog.getByRole("link", { name: "Open WhatsApp" });
  await expect(link).toHaveAttribute("href", /^https:\/\/wa.me\/919123456789\?text=/);
  await expect(dialog).toContainText("0 chats opened");
  expect(db.uploads).toHaveLength(1);
  await link.click();
  await expect.poll(() => chats.length).toBe(1);
  await expect(dialog).toContainText("1 chats opened");
});

test("parents: only the chosen PDF is passed to native file sharing and quick-add requires a mobile", async ({ page }) => {
  const db = readyDb();
  db.addSheet("Asha", "1", { pages: [`${USER}/${SID}/sheets/sh-1/a.jpg`], ...checkedFields(4) });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "canShare", { value: () => true });
    Object.defineProperty(navigator, "share", { value: async ({ files, text }: ShareData) => {
      const file = files![0];
      document.body.dataset.testShare = JSON.stringify([files!.length, file.name, file.type, await file.slice(0, 5).text(), text]);
    } });
  });
  const { dialog, chats } = await openParents(page, db);
  await dialog.getByRole("button", { name: "Share PDF file" }).click();
  const btn = dialog.getByRole("button", { name: "Prepare PDF for Asha's parent" });
  await expect(btn).toBeDisabled();
  await dialog.getByLabel("Parent mobile for Asha").fill("9876543210");
  await btn.click();
  await dialog.getByRole("button", { name: "Share PDF", exact: true }).click();
  await expect.poll(() => page.locator("body").getAttribute("data-test-share")).toBeTruthy();
  expect(JSON.parse((await page.locator("body").getAttribute("data-test-share"))!)).toEqual(
    [1, "Biology unit test_Asha_marked.pdf", "application/pdf", "%PDF-", expect.stringContaining("4/5")]);
  expect(chats).toHaveLength(0);
  expect(db.uploads).toHaveLength(0);
});

test("parents: large class pages the roster and fetches no PDF until a row is clicked", async ({ page }) => {
  const db = readyDb();
  for (let i = 1; i <= 1001; i++) addParentCopy(db, `Student ${i}`, "9876543210");
  const { dialog } = await openParents(page, db, true);
  const buttons = dialog.getByRole("button", { name: /^WhatsApp Student/ });
  await expect(buttons).toHaveCount(50);
  expect(db.contactBatches.map(ids => ids.length)).toEqual([...Array(10).fill(100), 1]);
  await dialog.getByLabel("Find student").fill("Student 1001");
  await expect(buttons).toHaveCount(1);
  expect(db.storage).toHaveLength(0);
  await buttons.click();
  await expect(dialog.getByRole("link", { name: "Open WhatsApp" })).toBeVisible();
  expect(db.uploads).toHaveLength(1);
  expect(db.uploads[0].path).toContain("/sh-1001/rendered/");
});

test("parents: rapid clicks share once, a change in grace creates a fresh marked PDF", async ({ page }) => {
  const db = readyDb();
  addParentCopy(db, "Asha", "9876543210", { ...checkedFields(3) });
  addParentCopy(db, "Ravi", "9123456789");
  const { dialog, chats } = await openParents(page, db);
  const btn = dialog.getByRole("button", { name: "WhatsApp Asha's parent" });
  await btn.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
  await expect.poll(() => chats.length).toBe(1);
  await expect(dialog).toContainText("1 chats opened");
  expect(chats[0].searchParams.get("text")).toContain("3/5");
  expect(db.linkLifetimes).toHaveLength(1);
  await dialog.getByLabel("Close", { exact: true }).click();
  await rowMenu(page, "Asha").click();
  await page.getByRole("menuitem", { name: "Give grace marks" }).click();
  const edit = page.getByRole("alertdialog");
  await edit.getByLabel(/Grace marks/).fill("1.5");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("+1.5 grace").first()).toBeVisible();                                // 3 + 1.5 = 4.5
  await page.getByRole("button", { name: "Send to parents" }).click();
  await expect(btn).toBeEnabled();
  await expect(dialog).toContainText("0 chats opened");
  await btn.click();
  await expect.poll(() => chats.length).toBe(2);
  expect(chats[1].searchParams.get("text")).toContain("4.5/5");
  expect(db.uploads).toHaveLength(2);
  expect(db.uploads[0].path).not.toEqual(db.uploads[1].path);
});

test("parents: closing while a page is loading cancels the handoff and allows a retry", async ({ page }) => {
  const db = readyDb();
  addParentCopy(db, "Asha", "9876543210");
  addParentCopy(db, "Ravi", "9123456789");
  const { dialog, chats } = await openParents(page, db);
  let release: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const path = "**/storage/v1/object/page/**";
  await page.route(path, async route => { await gate; await route.fallback(); }, { times: 1 });
  const btn = dialog.getByRole("button", { name: "WhatsApp Asha's parent" });
  const requested = page.waitForRequest(path);
  await btn.click();
  await requested;
  await expect(dialog.getByRole("button", { name: "WhatsApp Ravi's parent" })).toBeDisabled();
  await dialog.getByLabel("Close", { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  release!();
  await page.getByRole("button", { name: "Send to parents" }).click();
  await expect(btn).toBeEnabled();
  expect(chats).toHaveLength(0);
  expect(db.uploads).toHaveLength(0);
  await btn.click();
  await expect.poll(() => chats.length).toBe(1);
  expect(db.uploads).toHaveLength(1);
});

test("parents: blind mode and assignment-link checks cannot initiate sharing", async ({ page }) => {
  const db = readyDb();
  addParentCopy(db, "Asha", "9876543210");
  await openCheck(page, db);
  await page.getByRole("switch", { name: "Hide student names" }).check();
  const send = page.getByRole("button", { name: "Send to parents" });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "Back to your checks" }).click();
  Object.assign(db.session, { assignment_id: "a1", source: "assignment" });
  await page.getByRole("button", { name: /^Biology unit test/ }).click();
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(send).toHaveCount(0);
  expect(db.contactBatches).toHaveLength(0);
});

test("parents: a missing page stops sharing, retry sends all 30 marked pages plus the summary", async ({ page }) => {
  const db = readyDb();
  const norm_pages = Array.from({ length: 30 }, (_, index) => ({ index, path: `${USER}/${SID}/sh-1/norm/p${index}.jpg` }));
  addParentCopy(db, "Asha", "9876543210", {
    pages: [`${USER}/${SID}/sheets/sh-1/long.pdf`], ai_result: { ...aiResult(3), norm_pages },
  });
  const { dialog } = await openParents(page, db, true);
  const photo = await scannedPage(page);
  await page.route("**/storage/v1/object/page/**", route => route.fulfill({
    status: 200, headers: { ...cors, "content-type": "image/jpeg" }, body: photo,
  }));
  await page.route("**/norm/p1.jpg?*", route => route.abort(), { times: 1 });
  const btn = dialog.getByRole("button", { name: "WhatsApp Asha's parent" });
  await btn.click();
  await expect(dialog.getByRole("alert")).toContainText("load a page");
  expect(db.uploads).toHaveLength(0);
  await btn.click();
  await expect(dialog.getByRole("link", { name: "Open WhatsApp" })).toBeVisible({ timeout: 60_000 });
  expect(db.uploads).toHaveLength(1);
  expect(db.uploads[0].size).toBeLessThan(15 * 1024 * 1024);
  expect(db.uploads[0].body.match(/\/Type \/Page\b/g)).toHaveLength(31);
});

test("parents: branded short link downloads one PDF on request and handles expiry", async ({ page }) => {
  const db = readyDb();
  addParentCopy(db, "Asha", "9876543210");
  const { dialog } = await openParents(page, db, true);
  await dialog.getByRole("button", { name: "WhatsApp Asha's parent" }).click();
  const href = await dialog.getByRole("link", { name: "Open WhatsApp" }).getAttribute("href");
  const url = new URL(href!).searchParams.get("text")!.match(/http:\/\/localhost:4173\/p\/[\w-]{22}/)![0];
  await page.goto(url);
  expect(db.rpc("resolve_parent_pdf_link")).toHaveLength(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download checked PDF" }).click();
  expect((await download).suggestedFilename()).toBe("checked-answer-sheet.pdf");
  await page.goto("/p/" + "x".repeat(22));
  await page.getByRole("button").click();
  await expect(page.getByRole("status")).toContainText("invalid or expired");
});

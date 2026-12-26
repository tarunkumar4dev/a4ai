// Contest mode (large proctored class) end to end, Supabase and the FastAPI contest endpoints mocked in the browser
// (page.route) — no live DB, no backend.
// Checks: this student's question / option order is shown and the answer goes back with its ORIGINAL label; a paste in a
// text answer is blocked and reported to /events; 409 SESSION_REPLACED (on progress or on events) shows the "open on
// another device" screen and stops every sync; the encrypted bundle is opened with the /start key, and a bundle that
// cannot be opened falls back to /start without bundle_version; contest-mode save timing (10 s debounce, session_token);
// face check (lazy model, alerts only); the teacher's live view; and the ordinary contest flow stays as it was.
import { createCipheriv, randomBytes } from "node:crypto";
import { test, expect, type Page, type Route } from "@playwright/test";

// a fake camera for the face-check test (a launch option: it must be set for the whole file)
test.use({ launchOptions: { ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const CODE = "cm0de001";
const CID = "3F2A9C10-7B1D-4E55-9A0C-5D6E7F8A9B01";   // uppercase on purpose: the live-view topic must use the lowercase uuid
const AID = "att-1";
const TOKEN = "tok-1";

const cors = (req?: string | null) => ({
  "access-control-allow-origin": "*",
  "access-control-allow-headers": req || "*",
  "access-control-allow-methods": "*",
  "access-control-expose-headers": "content-range, retry-after",
});
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;

function sessionFor(role: "student" | "teacher", id: string, name: string) {
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, role: "authenticated", aud: "authenticated", exp })}.sig`;
  const user = { id, aud: "authenticated", role: "authenticated", email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
    user_metadata: { full_name: name, role }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
  return { user, session: { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user } };
}

/** Supabase in the browser: only enough for the login gate and the profile reads. */
async function installSupabase(page: Page, role: "student" | "teacher" = "student") {
  const { session } = sessionFor(role, role === "student" ? "stu-1" : "tch-1", role === "student" ? "Asha Verma" : "Ravi Kumar");
  await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
  await page.route(`${MOCK}/**`, async (route: Route) => {
    const req = route.request();
    const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...cors(), "content-type": "application/json" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors() });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/")) return json({});
    const table = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (table === "rpc/get_my_access") return json([{ institute_id: null, institute_name: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] }]);
    if (table.startsWith("rpc/")) return json(null);
    return json(one ? {} : []);
  });
  // everything else on the internet (fonts, analytics ...) is closed; localhost (app + mocked backend) stays open
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
}

// ── the contest ──
const opts = (...texts: string[]) => texts.map((text, i) => ({ label: "ABCD"[i], text }));
const QUESTIONS = [
  { id: "q1", question_number: 1, question_text: "First question about motion", question_type: "MCQ", options: opts("alpha one", "bravo one", "charlie one", "delta one"), marks: 1, difficulty: "Easy" },
  { id: "q2", question_number: 2, question_text: "Second question about light", question_type: "MCQ", options: opts("alpha two", "bravo two", "charlie two", "delta two"), marks: 1, difficulty: "Medium" },
  { id: "q3", question_number: 3, question_text: "Third question: explain refraction", question_type: "Short", options: [], marks: 1, difficulty: "Hard" },
];

const INFO = {
  contest_id: CID, title: "Contest mode test", subject: "Physics", class_grade: "10", board: "CBSE", duration_minutes: 30,
  total_questions: 3, total_marks: 3, enable_camera: false, enable_tab_detection: true, allow_back_navigation: true, max_warnings: 5, status: "active",
  contest_mode: true, face_check: false, single_device: true, bundle_version: null,
};
/** /info sends the two shuffle flags (ContestInfoResponse) */
const SHUFFLE_INFO = { shuffle_questions: true, shuffle_options: true };

const startBody = (over: Record<string, unknown> = {}) => {
  const now = Date.now();
  return {
    contest_id: CID, attempt_id: AID, title: "Contest mode test", subject: "Physics", class_grade: "10", duration_minutes: 30,
    enable_camera: false, enable_tab_detection: true, allow_back_navigation: true, max_warnings: 5,
    answer_mode: "after_test", show_explanation: false, questions: QUESTIONS,
    started_at: new Date(now).toISOString(), deadline_at: new Date(now + 30 * 60_000).toISOString(), server_now: new Date(now).toISOString(), progress: null,
    contest_mode: true, face_check: false, question_order: null, option_order: null, bundle_key: null, session_token: TOKEN, save_every_s: 30,
    ...over,
  };
};
/** the old (non-contest) /start: none of the contest-mode fields */
const oldStartBody = () => {
  const b: Record<string, unknown> = startBody();
  for (const k of ["contest_mode", "face_check", "question_order", "option_order", "bundle_key", "session_token", "save_every_s"]) delete b[k];
  return b;
};

/** AES-256-GCM like the server: 12-byte IV, 16-byte tag appended to the ciphertext */
function seal(version: string, questions: unknown[]) {
  const key = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify({ v: version, questions }), "utf8"), c.final(), c.getAuthTag()]);
  return { bundle: { v: version, alg: "AES-256-GCM", iv: iv.toString("base64"), ct: ct.toString("base64") }, key: key.toString("base64") };
}

const CLIENT_TYPES = ["tab_hidden", "window_blur", "fullscreen_exit", "camera_lost", "face_away", "face_back", "multiple_faces",
  "face_check_unavailable", "paste_blocked", "copy_blocked", "print_attempt"];
/** why the backend would answer 422 to this POST /events body, or null */
function eventsBodyErrors(body: any): string | null {
  if (typeof body?.session_token !== "string" || !body.session_token) return "session_token must be a string";
  if (!Array.isArray(body.events) || body.events.length > 20) return "events must be a list of at most 20";
  for (const e of body.events) {
    if (!CLIENT_TYPES.includes(e?.type)) return `unknown event type ${JSON.stringify(e?.type)}`;
    if (typeof e.at !== "string" || Number.isNaN(Date.parse(e.at))) return "at must be an ISO string";
    if (e.detail !== undefined && (typeof e.detail !== "string" || e.detail.length > 200)) return "detail must be a string of at most 200 characters";
  }
  return null;
}

type Call = { method: string; path: string; query: string; body: any; at: number };
type Reply = { status: number; body: unknown };

class Backend {
  calls: Call[] = [];
  info: Record<string, unknown> = INFO;
  /** (parsed request body, number of /start calls so far including this one) → reply */
  start: (body: any, n: number) => Reply = () => ({ status: 200, body: startBody() });
  progress: Reply = { status: 200, body: { ok: true } };
  /** POST .../events: 202 {accepted: n}; 409 {code: "SESSION_REPLACED", detail}; 404; 422 */
  events: Reply | null = null;
  submit: Reply = { status: 200, body: { attempt_id: AID, status: "submitted", score: 1, total_marks: 3, percentage: 33, answered_count: 1, total_questions: 3 } };
  /** reasons the strict /events mock answered 422 (must stay empty) */
  rejected: string[] = [];
  bundle: unknown = null;
  myContests: unknown[] = [];

  of(path: RegExp) { return this.calls.filter((c) => path.test(`${c.method} ${c.path}`)); }
  get starts() { return this.of(/^POST .*\/start$/); }
  get progresses() { return this.of(/^PUT .*\/progress$/); }
  get eventCalls() { return this.of(/^POST .*\/events$/); }
  get submits() { return this.of(/^POST .*\/submit$/); }
  get bundles() { return this.of(/^GET .*\/bundle$/); }
  /** every proctor event sent so far, flattened */
  get eventList(): { type: string; at: string; detail?: unknown }[] { return this.eventCalls.flatMap((c) => c.body?.events ?? []); }

  async install(page: Page) {
    await page.route(/\/api\/v1\/contests\//, async (route: Route) => {
      const req = route.request();
      const allow = req.headers()["access-control-request-headers"];
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(allow) });
      const url = new URL(req.url());
      const path = url.pathname.split("/api/v1/contests/")[1] ?? "";
      let body: any = null;
      try { body = req.postData() ? JSON.parse(req.postData()!) : null; } catch { body = null; }
      this.calls.push({ method: req.method(), path, query: url.search, body, at: Date.now() });
      const send = (r: Reply) => route.fulfill({ status: r.status, headers: { ...cors(allow), "content-type": "application/json" }, body: JSON.stringify(r.body) });
      if (/^[^/]+\/info$/.test(path)) return send({ status: 200, body: this.info });
      if (/^[^/]+\/bundle$/.test(path)) return this.bundle ? send({ status: 200, body: this.bundle }) : send({ status: 404, body: { detail: "no bundle" } });
      if (/\/start$/.test(path)) return send(this.start(body, this.starts.length));
      if (/\/progress$/.test(path)) return send(this.progress);
      if (/\/events$/.test(path)) {
        // strict like the backend (ProctorEventsRequest): a body it would refuse is a 422, so a regression fails the test
        const bad = eventsBodyErrors(body);
        if (bad) { this.rejected.push(bad); return send({ status: 422, body: { detail: [{ loc: ["body"], msg: bad }] } }); }
        return send(this.events ?? { status: 202, body: { accepted: body.events.length } });
      }
      if (/\/submit$/.test(path)) return send(this.submit);
      if (/\/leaderboard$/.test(path)) return send({ status: 200, body: { contest_id: CID, title: "Contest mode test", total_attempts: 0, attempts: [] } });
      if (/\/proctor$/.test(path)) {
        // GET /proctor?since=ISO&counts=false: counts=false -> attempts [] and counts_included false (events only);
        // the default is the full snapshot with counts_included true
        const events = [{ attempt_id: AID, student_name: "Asha Verma", type: "tab_hidden", at: "2026-12-24T10:05:00+00:00", detail: null }];
        if (url.searchParams.get("counts") === "false") {
          return send({ status: 200, body: { contest_id: path.split("/")[0], attempts: [], counts_included: false, events } });
        }
        return send({ status: 200, body: { contest_id: path.split("/")[0], counts_included: true, attempts: [
          { attempt_id: AID, student_name: "Asha Verma", status: "in_progress", warning_count: 1, device_switches: 0, last_event_at: "2026-12-24T10:05:00+00:00", counts: { tab_hidden: 1 } },
          { attempt_id: "att-2", student_name: null, status: "submitted", warning_count: 0, device_switches: 0, last_event_at: null, counts: {} },
        ], events } });
      }
      if (path === "my") return send({ status: 200, body: { contests: this.myContests } });
      return send({ status: 404, body: { detail: "unmocked " + path } });
    });
  }
}

async function open(page: Page, backend: Backend, role: "student" | "teacher" = "student") {
  await installSupabase(page, role);
  await backend.install(page);
}
async function startTest(page: Page) {
  await page.goto(`/contest/${CODE}`);
  await page.getByRole("button", { name: /^(Start|Continue) test$/ }).click();
  await expect(page.getByTestId("timer")).toBeVisible();
}
const answerOf = (call: Call, qid: string) => call.body.answers.find((a: any) => a.questionId === qid);
async function submitNow(page: Page) {
  await page.getByRole("button", { name: "Submit", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
}

// ── a stand-in for the Fullscreen API (deterministic; one test below uses the real one) ──
// modes: ok | refuse (every request is rejected) | refuse-reentry (the first request works, later ones are rejected) |
// unsupported (no API at all, like iPhone Safari). Records, for every request, whether it ran while the tap's click event
// was being dispatched (the user gesture) and whether the browser saw an active user activation.
type FsMode = "ok" | "refuse" | "refuse-reentry" | "unsupported";
type FsCall = { inClick: boolean; active: boolean };
async function stubFullscreen(page: Page, mode: FsMode = "ok") {
  await page.addInitScript((m) => {
    const w = window as any;
    w.__fs = { calls: [] as { inClick: boolean; active: boolean }[], exits: 0, mode: m };
    let inClick = false;
    window.addEventListener("click", () => { inClick = true; }, true);    // first on the way down ...
    window.addEventListener("click", () => { inClick = false; });         // ... last on the way up (after the page's handlers)
    let fsEl: Element | null = null;
    const fire = () => document.dispatchEvent(new Event("fullscreenchange"));
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fsEl });
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => m !== "unsupported" });
    if (m === "unsupported") {
      delete (Element.prototype as any).requestFullscreen;
    } else {
      Element.prototype.requestFullscreen = function (this: Element) {
        w.__fs.calls.push({ inClick, active: (navigator as any).userActivation?.isActive === true });
        if (m === "refuse" || (m === "refuse-reentry" && w.__fs.calls.length > 1)) return Promise.reject(new TypeError("Permissions check failed"));
        fsEl = this;
        return new Promise<void>((res) => setTimeout(() => { fire(); res(); }, 0));
      };
    }
    document.exitFullscreen = function () {
      w.__fs.exits++;
      fsEl = null;
      return new Promise<void>((res) => setTimeout(() => { fire(); res(); }, 0));
    };
    w.__fsEscape = () => { fsEl = null; fire(); };      // the student presses Esc
    w.__fsLoseSilently = () => { fsEl = null; };        // full screen gone, but the browser sent no event
  }, mode);
}
const fsInfo = (page: Page) => page.evaluate(() => (window as any).__fs as { calls: FsCall[]; exits: number });
const fsEscape = (page: Page) => page.evaluate(() => (window as any).__fsEscape());
const hideTab = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  document.dispatchEvent(new Event("visibilitychange"));
});

test.describe("contest mode", () => {
  test("shows this student's order; the answer goes back with its ORIGINAL label", async ({ page }) => {
    const be = new Backend();
    be.start = () => ({ status: 200, body: startBody({
      question_order: ["q2", "q3", "q1"],
      option_order: { q2: ["D", "C", "B", "A"], q1: ["B", "A", "D", "C"] },
    }) });
    await open(page, be);
    await startTest(page);

    // the lobby told the student what contest mode means
    // (checked before start in the next test); here: the first question is q2, numbered 1
    await expect(page.getByText("Q. 1", { exact: true })).toBeVisible();
    await expect(page.getByText("Second question about light")).toBeVisible();
    const radios = page.getByRole("radio");
    // displayed A is the ORIGINAL D
    await expect(radios.nth(0)).toContainText("A");
    await expect(radios.nth(0)).toContainText("delta two");
    await expect(radios.nth(3)).toContainText("D");
    await expect(radios.nth(3)).toContainText("alpha two");
    await radios.nth(0).click();
    await expect(radios.nth(0)).toHaveAttribute("aria-checked", "true");

    // the palette follows the display order: 2nd is q3 (text answer), 3rd is q1
    await page.getByRole("button", { name: /^Question 3,/ }).click();
    await expect(page.getByText("First question about motion")).toBeVisible();
    await expect(page.getByRole("radio").nth(0)).toContainText("bravo one");   // q1: original B first
    await page.getByRole("radio").nth(1).click();                              // displayed B = original A

    await submitNow(page);
    await expect.poll(() => be.submits.length).toBe(1);
    const sent = be.submits[0];
    expect(sent.body.session_token).toBe(TOKEN);
    expect(answerOf(sent, "q2").selected).toBe("D");   // not "A"
    expect(answerOf(sent, "q1").selected).toBe("A");   // not "B"
    expect(answerOf(sent, "q3").selected).toBeNull();
  });

  test("lobby: contest-mode rules; the prefetched-bundle request is made once the contest is open", async ({ page }) => {
    const be = new Backend();
    be.info = { ...INFO, ...SHUFFLE_INFO, face_check: true, single_device: true, bundle_version: "v1" };
    be.bundle = seal("v1", QUESTIONS).bundle;
    await open(page, be);
    await page.clock.install();
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByText("This is a proctored contest.")).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByText(/questions and options are in a different order from your classmates/)).toBeVisible();
    await expect(page.getByText(/Copy, paste, right-click and printing are blocked/)).toBeVisible();
    await expect(page.getByText(/face stays in view/)).toBeVisible();
    await expect(page.getByText(/Use one device only/)).toBeVisible();
    await expect(page.getByText(/The test opens in full screen/)).toBeVisible();
    expect(be.bundles).toHaveLength(0);                 // waits 0-30 s first
    await page.clock.fastForward(31_000);
    await expect.poll(() => be.bundles.length).toBe(1);
    expect(be.bundles[0].query).toBe("?v=v1");
    await expect(page.locator("body")).not.toContainText(/\bAI\b/);
  });

  test("double-click on Start sends exactly one /start", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await page.route(/\/api\/v1\/contests\/[^/]+\/start$/, async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fallback(); });
    await page.goto(`/contest/${CODE}`);
    await page.getByRole("button", { name: "Start test" }).dblclick();
    await expect(page.getByTestId("timer")).toBeVisible();
    await page.waitForTimeout(500);
    expect(be.starts).toHaveLength(1);
  });

  test("logo_url is shown in the test header; logo_base64 is the fallback", async ({ page }) => {
    const LOGO = "/api/v1/contests/" + CID.toLowerCase() + "/logo?v=abc";
    const be = new Backend();
    be.info = { ...INFO, logo_url: LOGO };
    await open(page, be);
    await startTest(page);
    await expect(page.locator("header img").first()).toHaveAttribute("src", LOGO);

    const be2 = new Backend();
    const DATA = "data:image/png;base64,iVBORw0KGgo=";
    be2.info = { ...INFO, logo_base64: DATA };
    const page2 = await page.context().newPage();
    await open(page2, be2);
    await startTest(page2);
    await expect(page2.locator("header img").first()).toHaveAttribute("src", DATA);
  });

  test("lobby: the 'different order' line only appears when shuffle is on", async ({ page }) => {
    const be = new Backend();
    be.info = { ...INFO };                                  // contest mode, shuffle flags absent / off
    await open(page, be);
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByText("This is a proctored contest.")).toBeVisible();
    await expect(page.getByText(/different order/)).toHaveCount(0);
    be.info = { ...INFO, shuffle_options: true };
    await page.reload();
    await expect(page.getByText(/Your options are in a different order/)).toBeVisible();
  });

  test("Ctrl+A selects the student's own text answer (copy and paste stay blocked)", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await startTest(page);
    await page.getByRole("button", { name: /^Question 3,/ }).click();
    const box = page.getByLabel("Your answer");
    await box.fill("my own words");
    await page.keyboard.press("Control+A");
    const sel = await box.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart);
    expect(sel).toBe("my own words".length);
    await page.keyboard.type("replaced");
    await expect(box).toHaveValue("replaced");
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Control+X");
    await expect(box).toHaveValue("replaced");
  });

  test("a text answer cannot be pasted; the try is blocked and reported to /events", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await startTest(page);
    await page.getByRole("button", { name: /^Question 3,/ }).click();
    const box = page.getByLabel("Your answer");
    await box.click();
    await page.keyboard.press("Control+V");
    await expect(box).toHaveValue("");
    // a real paste event (right-click menu, mobile keyboard) is stopped as well
    const stopped = await box.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "copied from elsewhere");
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(stopped).toBe(true);
    // typing still works
    await box.fill("light bends when it changes medium");
    await expect(box).toHaveValue("light bends when it changes medium");

    // not an alert type: goes out in the 5 s batch
    await expect.poll(() => be.eventList.some((e) => e.type === "paste_blocked"), { timeout: 15_000 }).toBe(true);
    const call = be.eventCalls.find((c) => c.body.events.some((e: any) => e.type === "paste_blocked"))!;
    expect(call.body.session_token).toBe(TOKEN);
    expect(call.path).toBe(`${CID}/attempts/${AID}/events`);
    expect(typeof call.body.events[0].at).toBe("string");
    expect(be.rejected).toEqual([]);
    // a blocked paste is a record for the teacher, not a tab-switch warning
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");
  });

  test("leaving the tab is counted AND reported (tab_hidden goes out at once)", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await startTest(page);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    await expect.poll(() => be.eventList.some((e) => e.type === "tab_hidden"), { timeout: 8_000 }).toBe(true);
    expect(be.rejected).toEqual([]);
  });

  test("contest mode saves 10 s after a change, with the session token (not 2 s)", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await startTest(page);
    const t0 = Date.now();
    await page.getByRole("radio").nth(3).click();   // identity order: D
    await page.waitForTimeout(6000);
    expect(be.progresses, "nothing is sent 6 s after a change in contest mode").toHaveLength(0);
    await expect.poll(() => be.progresses.length, { timeout: 12_000 }).toBeGreaterThan(0);
    expect(be.progresses[0].at - t0).toBeGreaterThanOrEqual(8000);
    const p = be.progresses[0].body;
    expect(p.session_token).toBe(TOKEN);
    expect(p.answers.find((a: any) => a.questionId === "q1").selected).toBe("D");
  });

  test("409 SESSION_REPLACED on a save: 'open on another device' screen; timer, sync and events all stop", async ({ page }) => {
    const be = new Backend();
    be.start = () => ({ status: 200, body: startBody({ save_every_s: 5 }) });
    be.progress = { status: 409, body: { code: "SESSION_REPLACED", detail: "This attempt was opened on another device." } };
    await open(page, be);
    await startTest(page);
    await page.getByRole("radio").nth(0).click();
    await expect(page.getByText("This test is open on another device")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("timer")).toHaveCount(0);
    await expect(page.getByRole("radio")).toHaveCount(0);
    const before = { progress: be.progresses.length, events: be.eventCalls.length, submits: be.submits.length, all: be.calls.length };
    await page.waitForTimeout(12_000);   // would be two more 5 s saves
    expect(be.progresses.length).toBe(before.progress);
    expect(be.eventCalls.length).toBe(before.events);
    expect(be.submits.length).toBe(0);
    expect(be.calls.length).toBe(before.all);
  });

  test("refresh mid-attempt: /start carries this tab's token, so no 'another device' screen and no warning", async ({ page }) => {
    const be = new Backend();
    // like the server: a /start without the current token is a takeover (new token, warning); with it, a plain resume
    be.start = (body) => body.session_token === TOKEN
      ? { status: 200, body: startBody() }
      : { status: 200, body: startBody({ session_token: body.session_token ? "other" : n_ === 0 ? TOKEN : "tok-takeover" }) };
    let n_ = 0;
    const origStart = be.start;
    be.start = (body, n) => { n_ = n - 1; return origStart(body, n); };
    page.on("dialog", (d) => d.accept());   // "Leave page?"
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    expect(be.starts[0].body.session_token).toBeUndefined();   // first start: nothing stored yet
    await page.getByRole("radio").nth(1).click();
    await page.reload();
    await page.getByRole("button", { name: "Continue test" }).click();
    await expect(page.getByTestId("timer")).toBeVisible();
    expect(be.starts).toHaveLength(2);
    expect(be.starts[1].body.session_token).toBe(TOKEN);
    // the Continue tap went to full screen again (a reload leaves it): inside the tap
    expect((await fsInfo(page)).calls).toEqual([{ inClick: true, active: true }]);
    await expect(page.getByTestId("session-replaced")).toHaveCount(0);
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");
    await expect(page.getByRole("button", { name: "I Understand, Continue Test" })).toHaveCount(0);
  });

  test("409 SESSION_REPLACED on a proctor event shows the same screen", async ({ page }) => {
    const be = new Backend();
    be.events = { status: 409, body: { code: "SESSION_REPLACED", detail: "This attempt is open on another device." } };
    await open(page, be);
    await startTest(page);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByText("This test is open on another device")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("timer")).toHaveCount(0);
  });

  test("409 SESSION_REPLACED on submit is not mistaken for 'already submitted'", async ({ page }) => {
    const be = new Backend();
    be.submit = { status: 409, body: { code: "SESSION_REPLACED" } };
    await open(page, be);
    await startTest(page);
    await submitNow(page);
    await expect(page.getByText("This test is open on another device")).toBeVisible();
    expect(be.submits).toHaveLength(1);   // no retries
  });

  test("bundle: prefetched, opened with the key from /start; /start carried bundle_version and returned no questions", async ({ page }) => {
    const be = new Backend();
    const { bundle, key } = seal("v1", QUESTIONS);
    be.info = { ...INFO, bundle_version: "v1" };
    be.bundle = bundle;
    be.start = () => ({ status: 200, body: startBody({ questions: [], bundle_key: key, question_order: ["q3", "q2", "q1"] }) });
    await open(page, be);
    await page.clock.install();
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByRole("button", { name: "Start test" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.clock.fastForward(31_000);
    await expect.poll(() => be.bundles.length).toBe(1);
    await page.waitForTimeout(500);       // the answer is read
    await page.clock.resume();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByTestId("timer")).toBeVisible();
    expect(be.starts).toHaveLength(1);
    expect(be.starts[0].body.bundle_version).toBe("v1");
    // decrypted: the questions are on screen, in the server's order (q3 first: a text answer)
    await expect(page.getByText("Third question: explain refraction")).toBeVisible();
    await expect(page.getByLabel("Your answer")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Question \d,/ })).toHaveCount(3);   // all three decrypted
  });

  test("bundle that cannot be opened: falls back to /start without bundle_version and shows the full questions", async ({ page }) => {
    const be = new Backend();
    const { bundle } = seal("v1", QUESTIONS);
    const wrongKey = randomBytes(32).toString("base64");
    be.info = { ...INFO, bundle_version: "v1" };
    be.bundle = bundle;
    be.start = (body) => body.bundle_version
      ? { status: 200, body: startBody({ questions: [], bundle_key: wrongKey }) }
      : { status: 200, body: startBody() };
    await open(page, be);
    await page.clock.install();
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByRole("button", { name: "Start test" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.clock.fastForward(31_000);
    await expect.poll(() => be.bundles.length).toBe(1);
    await page.waitForTimeout(500);
    await page.clock.resume();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByTestId("timer")).toBeVisible();
    expect(be.starts).toHaveLength(2);
    expect(be.starts[0].body.bundle_version).toBe("v1");
    expect(be.starts[1].body.bundle_version).toBeUndefined();
    await expect(page.getByText("First question about motion")).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(4);
  });

  test("/start without a login: the LOGIN_REQUIRED message", async ({ page }) => {
    const be = new Backend();
    be.start = () => ({ status: 401, body: { code: "LOGIN_REQUIRED", detail: "Login required" } });
    await open(page, be);
    await page.goto(`/contest/${CODE}`);
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByText(/needs you to be logged in/)).toBeVisible();
    await expect(page.getByTestId("timer")).toHaveCount(0);
  });

  test("not started yet (contest mode): ONE check at the opening time, no 15 s polling", async ({ page }) => {
    test.setTimeout(60_000);
    const be = new Backend();
    let open_ = false;
    const infoCalls = () => be.of(/^GET .*\/info$/).length;
    await installSupabase(page);
    await be.install(page);
    // /info answers 403 CONTEST_NOT_STARTED (opens in 6 s on the server clock) until that moment, then 200
    await page.route(/\/api\/v1\/contests\/[^/]+\/info$/, async (route) => {
      const allow = route.request().headers()["access-control-request-headers"];
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(allow) });
      be.calls.push({ method: "GET", path: `${CODE}/info`, query: "", body: null, at: Date.now() });
      const now = Date.now();
      if (!open_ && now < t0 + 6000) {
        return route.fulfill({ status: 403, headers: { ...cors(allow), "content-type": "application/json" },
          body: JSON.stringify({ code: "CONTEST_NOT_STARTED", detail: "Not yet", contest_mode: true, scheduled_at: new Date(t0 + 6000).toISOString(), server_now: new Date(now).toISOString() }) });
      }
      open_ = true;
      return route.fulfill({ status: 200, headers: { ...cors(allow), "content-type": "application/json" }, body: JSON.stringify(INFO) });
    });
    const t0 = Date.now();
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByText(/Opens in/)).toBeVisible();
    expect(infoCalls()).toBe(1);
    // the one re-check lands 6-9.5 s after the first look; it opens the lobby by itself
    await expect(page.getByRole("button", { name: "Start test" })).toBeVisible({ timeout: 20_000 });
    expect(infoCalls()).toBe(2);
    const gap = be.of(/^GET .*\/info$/)[1].at - be.of(/^GET .*\/info$/)[0].at;
    expect(gap).toBeGreaterThanOrEqual(5000);
  });

  test("time is up: the submit waits a random 0-20 s, the screen is blocked meanwhile", async ({ page }) => {
    test.setTimeout(60_000);
    const be = new Backend();
    be.start = () => {
      const now = Date.now();
      return { status: 200, body: startBody({ deadline_at: new Date(now + 3000).toISOString(), server_now: new Date(now).toISOString() }) };
    };
    await open(page, be);
    // jitter = floor(random * 20001): pin it to 4 s for the test
    await page.addInitScript(() => { Math.random = () => 0.2; });
    await page.goto(`/contest/${CODE}`);
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByTestId("time-up")).toBeVisible({ timeout: 10_000 });
    const shown = Date.now();
    expect(be.submits).toHaveLength(0);
    await expect.poll(() => be.submits.length, { timeout: 15_000 }).toBe(1);
    expect(Date.now() - shown).toBeGreaterThanOrEqual(2500);   // ~4 s of jitter, not instant
  });

  test.describe("face check", () => {
    test.use({ permissions: ["camera"] });

    test("face_check on: the model loads only now, events are alerts and never a warning", async ({ page }) => {
      test.setTimeout(80_000);
      const be = new Backend();
      be.info = { ...INFO, enable_camera: true, face_check: true };
      be.start = () => ({ status: 200, body: startBody({ enable_camera: true, face_check: true }) });
      const modelRequests: string[] = [];
      page.on("request", (r) => { if (/\/models\/face\/|faceWatch|faceDetector/.test(r.url())) modelRequests.push(r.url()); });
      await open(page, be);
      await page.goto(`/contest/${CODE}`);
      expect(modelRequests).toHaveLength(0);              // the lobby never loads the face code
      await page.getByRole("button", { name: "Turn on camera" }).click();
      await expect(page.getByText("Camera is working")).toBeVisible();
      await page.getByRole("button", { name: "Start test" }).click();
      await expect(page.getByTestId("timer")).toBeVisible();
      await expect.poll(() => modelRequests.some((u) => /faceWatch/.test(u))).toBe(true);
      // the fake camera shows no face: face_away after ~5 s (or face_check_unavailable if the model cannot run here)
      await expect.poll(() => be.eventList.some((e) => /^(face_away|face_check_unavailable|multiple_faces)$/.test(e.type)), { timeout: 45_000 }).toBe(true);
      await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");
      expect(be.rejected).toEqual([]);   // the face events (object detail) went out as valid strings
    });
  });
});

test.describe("full screen (contest mode)", () => {
  test("the Start tap enters full screen (inside the gesture) and the page stays there", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    const fs = await fsInfo(page);
    expect(fs.calls).toEqual([{ inClick: true, active: true }]);   // once, synchronously in the click, with a user activation
    expect(await page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");
    expect(fs.exits).toBe(0);
  });

  test("leaving full screen: blocking overlay, fullscreen_exit reported, counted like a tab switch; returning hides it", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);

    await fsEscape(page);                                     // Esc
    const overlay = page.getByTestId("fullscreen-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole("heading", { name: "Return to full screen to continue" })).toBeVisible();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    // an alert type: goes out at once, with the token, and the strict mock accepts the body
    await expect.poll(() => be.eventList.filter((e) => e.type === "fullscreen_exit").length, { timeout: 8000 }).toBe(1);
    expect(be.eventCalls[0].body.session_token).toBe(TOKEN);
    expect(be.rejected).toEqual([]);
    // the page is blocked: keyboard shortcuts do nothing behind the overlay
    await page.keyboard.press("1");
    await expect(page.getByRole("radio").nth(0)).toHaveAttribute("aria-checked", "false");

    await overlay.getByRole("button", { name: "Return to full screen" }).click();
    expect((await fsInfo(page)).calls).toHaveLength(2);       // the button asks again, from its own click
    expect((await fsInfo(page)).calls[1]).toEqual({ inClick: true, active: true });
    await expect(overlay).toHaveCount(0);
    // the same warning screen as for a tab switch is underneath
    await expect(page.getByText("Warning 1/5")).toBeVisible();
    await expect(page.getByText(/You left full screen/)).toBeVisible();
    await page.getByRole("button", { name: "I Understand, Continue Test" }).click();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    expect(be.eventList.filter((e) => e.type === "fullscreen_exit")).toHaveLength(1);   // returning is not an event

    // a second exit is a second warning
    await fsEscape(page);
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 2/5");
    await expect.poll(() => be.eventList.filter((e) => e.type === "fullscreen_exit").length, { timeout: 8000 }).toBe(2);
    // the test goes on after returning
    await overlay.getByRole("button", { name: "Return to full screen" }).click();
    await page.getByRole("button", { name: "I Understand, Continue Test" }).click();
    await page.getByRole("radio").nth(1).click();
    await expect(page.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true");
  });

  test("leaving the tab (Chrome leaves full screen with it) is ONE warning; the teacher gets both events", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    await hideTab(page);                                      // tab_hidden: the warning
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    await fsEscape(page);                                     // ... and full screen goes with it
    await expect(page.getByTestId("fullscreen-overlay")).toBeVisible();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    await expect.poll(() => {
      const types = new Set(be.eventList.map((e) => e.type));
      return types.has("fullscreen_exit") && types.has("tab_hidden");
    }, { timeout: 8000 }).toBe(true);
    expect(be.rejected).toEqual([]);
  });

  test("an exit the browser sent no event for is caught on the next blur", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    await page.evaluate(() => (window as any).__fsLoseSilently());
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);   // nothing has told the page yet
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(page.getByTestId("fullscreen-overlay")).toBeVisible();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    await expect.poll(() => be.eventList.some((e) => e.type === "fullscreen_exit"), { timeout: 8000 }).toBe(true);
  });

  test("submitting leaves full screen without a warning or an event", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    await submitNow(page);
    await expect.poll(() => be.submits.length).toBe(1);
    await expect.poll(async () => (await fsInfo(page)).exits).toBe(1);
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    await expect(page.getByText("Tab switches 0/5")).toBeVisible();
    await page.waitForTimeout(500);
    expect(be.eventList.filter((e) => e.type === "fullscreen_exit")).toHaveLength(0);
  });

  test("another device takes over: the replaced screen leaves full screen", async ({ page }) => {
    const be = new Backend();
    be.events = { status: 409, body: { code: "SESSION_REPLACED", detail: "x" } };
    await stubFullscreen(page);
    await open(page, be);
    await startTest(page);
    await hideTab(page);                                      // an alert: the 409 comes back at once
    await expect(page.getByText("This test is open on another device")).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await fsInfo(page)).exits).toBe(1);
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
  });

  test("start fails: the page does not stay in full screen", async ({ page }) => {
    const be = new Backend();
    be.start = () => ({ status: 401, body: { code: "LOGIN_REQUIRED", detail: "Login required" } });
    await stubFullscreen(page);
    await open(page, be);
    await page.goto(`/contest/${CODE}`);
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByText(/needs you to be logged in/)).toBeVisible();
    expect((await fsInfo(page)).calls).toHaveLength(1);
    await expect.poll(async () => (await fsInfo(page)).exits).toBe(1);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  });

  test("the browser refuses full screen: the student is not blocked, nothing is reported", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page, "refuse");
    await open(page, be);
    await startTest(page);
    expect((await fsInfo(page)).calls).toHaveLength(1);       // it was asked for
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    await fsEscape(page);                                     // nothing to leave
    await page.getByRole("radio").nth(2).click();
    await expect(page.getByRole("radio").nth(2)).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");
    await page.waitForTimeout(6000);                          // longer than the 5 s event batch
    expect(be.eventList.filter((e) => /fullscreen/.test(e.type))).toHaveLength(0);
  });

  test("no Fullscreen API at all (iPhone Safari): the test just works", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page, "unsupported");
    await open(page, be);
    await startTest(page);
    expect((await fsInfo(page)).calls).toHaveLength(0);
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    await fsEscape(page);
    await page.getByRole("radio").nth(0).click();
    await expect(page.getByRole("radio").nth(0)).toHaveAttribute("aria-checked", "true");
    await submitNow(page);
    await expect.poll(() => be.submits.length).toBe(1);
    expect((await fsInfo(page)).exits).toBe(0);
  });

  test("the way back is refused: the overlay goes away instead of locking the student in", async ({ page }) => {
    const be = new Backend();
    await stubFullscreen(page, "refuse-reentry");
    await open(page, be);
    await startTest(page);
    await fsEscape(page);
    const overlay = page.getByTestId("fullscreen-overlay");
    await expect(overlay).toBeVisible();
    await overlay.getByRole("button", { name: "Return to full screen" }).click();
    await expect(overlay).toHaveCount(0);
    expect((await fsInfo(page)).calls).toHaveLength(2);
    await page.getByRole("button", { name: "I Understand, Continue Test" }).click();
    await page.getByRole("radio").nth(1).click();
    await expect(page.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true");
    await fsEscape(page);                                     // no longer watched
    await expect(overlay).toHaveCount(0);
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
  });

  test("the real Fullscreen API: Start enters, leaving shows the overlay (no stand-in)", async ({ page }) => {
    const be = new Backend();
    await open(page, be);
    await startTest(page);
    const entered = await page.evaluate(() => document.fullscreenElement === document.documentElement);
    test.skip(!entered, "this browser build does not allow full screen here (it is then treated as unavailable)");
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.getByTestId("fullscreen-overlay")).toBeVisible();
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 1/5");
    await expect.poll(() => be.eventList.some((e) => e.type === "fullscreen_exit"), { timeout: 8000 }).toBe(true);
    await page.getByTestId("fullscreen-overlay").getByRole("button", { name: "Return to full screen" }).click();
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    expect(await page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
  });
});

test.describe("ordinary contest (contest mode off): unchanged", () => {
  test("original order and letters, no session token, 2 s save, no proctor events, no bundle, no face code", async ({ page }) => {
    const be = new Backend();
    be.info = { contest_id: CID, title: "Ordinary", subject: "Physics", class_grade: "10", board: "CBSE", duration_minutes: 30, total_questions: 3, total_marks: 3,
      enable_camera: false, enable_tab_detection: true, allow_back_navigation: true, max_warnings: 5, status: "active" };
    be.start = () => ({ status: 200, body: oldStartBody() });
    const heavy: string[] = [];
    page.on("request", (r) => { if (/\/models\/face\/|faceWatch|faceDetector|blazeface|tfjs/.test(r.url())) heavy.push(r.url()); });
    await stubFullscreen(page);
    await open(page, be);
    await page.goto(`/contest/${CODE}`);
    await expect(page.getByText(/This is a proctored contest/)).toHaveCount(0);
    await expect(page.getByText(/full screen/i)).toHaveCount(0);
    await expect(page.getByText(/Stay on this page/)).toBeVisible();
    await page.getByRole("button", { name: "Start test" }).click();
    await expect(page.getByTestId("timer")).toBeVisible();
    expect(be.starts[0].body.bundle_version).toBeUndefined();
    // no full screen at all: not asked for, not watched, nothing to leave
    expect((await fsInfo(page)).calls).toHaveLength(0);
    await fsEscape(page);
    await expect(page.getByTestId("fullscreen-overlay")).toHaveCount(0);
    await expect(page.getByTestId("tab-switches")).toHaveText("Tab switches: 0/5");

    await expect(page.getByText("Q. 1", { exact: true })).toBeVisible();
    await expect(page.getByText("First question about motion")).toBeVisible();
    const radios = page.getByRole("radio");
    await expect(radios.nth(0)).toContainText("alpha one");
    await expect(radios.nth(3)).toContainText("delta one");
    await radios.nth(2).click();
    // saved 2 s after the change, without a session token
    await expect.poll(() => be.progresses.some((c) => answerOf(c, "q1").selected === "C"), { timeout: 8000 }).toBe(true);
    for (const c of be.progresses) expect("session_token" in c.body).toBe(false);

    // a blocked copy / paste is still blocked, but nobody is told
    await page.getByRole("button", { name: /^Question 3,/ }).click();
    const box = page.getByLabel("Your answer");
    await box.click();
    await page.keyboard.press("Control+V");
    await expect(box).toHaveValue("");

    await submitNow(page);
    await expect.poll(() => be.submits.length).toBe(1);
    expect("session_token" in be.submits[0].body).toBe(false);
    expect(answerOf(be.submits[0], "q1").selected).toBe("C");
    await page.waitForTimeout(6500);   // longer than the 5 s event batch
    expect(be.eventCalls).toHaveLength(0);
    expect(be.bundles).toHaveLength(0);
    expect(heavy).toEqual([]);
    expect((await fsInfo(page)).calls).toHaveLength(0);
    expect((await fsInfo(page)).exits).toBe(0);
  });
});

test.describe("teacher: live view", () => {
  test("Live view only for contest-mode contests; opens the panel with the lowercase uuid", async ({ page }) => {
    test.setTimeout(60_000);
    const be = new Backend();
    const mk = (id: string, code: string, title: string, mode: boolean) => ({
      contest_id: id, title, subject: "Physics", class_grade: "10", short_code: code, share_link: `/contest/${code}`, total_questions: 3, total_marks: 3,
      total_attempts: 0, duration_minutes: 30, answer_mode: "after_test", status: "active", created_at: "2026-12-01T10:00:00Z",
      // exactly the keys GET /contests/my sends (list_teacher_contests)
      attempts_count: 0, scheduled_at: null, expires_at: null, results_published_at: null,
      contest_mode: mode, single_device: mode, face_check: mode,
    });
    be.myContests = [mk(CID, CODE, "Proctored class test", true), mk("aaaaaaaa-0000-4000-8000-000000000002", "plain002", "Ordinary quiz", false)];
    await open(page, be, "teacher");
    await page.goto("/contests/mine");
    const proctored = page.getByTestId(`contest-${CODE}`);
    const plain = page.getByTestId("contest-plain002");
    await expect(proctored).toBeVisible();
    await expect(proctored.getByText("Contest mode")).toBeVisible();
    await expect(plain).toBeVisible();
    await expect(plain.getByRole("button", { name: "Live view" })).toHaveCount(0);
    await expect(page.getByTestId("proctor-live-panel")).toHaveCount(0);
    await proctored.getByRole("button", { name: "Live view" }).click();
    await expect(page.getByTestId("proctor-live-panel")).toBeVisible();
    // the panel reads the server (the realtime channel is not available in this test)
    await expect.poll(() => be.of(/\/proctor$/).length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(be.of(/\/proctor$/)[0].path).toBe(`${CID.toLowerCase()}/proctor`);
    // the rows come from the real body shape (null name -> "Student", null last_event_at -> "No alerts")
    await expect(page.getByTestId(`proctor-row-${AID}`)).toContainText("Asha Verma");
    await expect(page.getByTestId("proctor-row-att-2")).toContainText("Student");
    await expect(page.getByTestId("proctor-row-att-2")).toContainText("No alerts");
    // the first read is the full snapshot (no counts param); then events only every 3 s, which must not wipe the table
    expect(be.of(/\/proctor$/)[0].query).not.toMatch(/counts=/);
    await expect.poll(() => be.of(/\/proctor$/).some((c) => /counts=false/.test(c.query)), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => be.of(/\/proctor$/).filter((c) => /counts=false/.test(c.query)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId(`proctor-row-${AID}`)).toContainText("Left the tab · 1");   // the boundary event is not counted twice
    await expect(page.getByTestId("proctor-row-att-2")).toContainText("No alerts");           // still there
    await expect(page.getByTestId("proctor-live-panel")).toContainText("Updating every few seconds");
    await page.getByRole("button", { name: "Close live view" }).first().click();
    await expect(page.getByTestId("proctor-live-panel")).toHaveCount(0);
    // teacher-facing text never says "AI"
    await expect(proctored).not.toContainText(/\bAI\b/);
  });

  test("start burst: a contest that opened 10 s ago holds the first full snapshot, shows events meanwhile, then the counts", async ({ page }) => {
    test.setTimeout(60_000);
    const be = new Backend();
    // Math.random() = 0.1: this tab's 30 s offset is 1 s and its hold is 3 s
    await page.addInitScript(() => { Math.random = () => 0.1; });
    be.myContests = [{
      contest_id: CID, title: "Proctored class test", subject: "Physics", class_grade: "10", short_code: CODE, share_link: `/contest/${CODE}`,
      total_questions: 3, total_marks: 3, total_attempts: 0, duration_minutes: 30, answer_mode: "after_test", status: "active",
      created_at: "2026-12-01T10:00:00Z", attempts_count: 0, scheduled_at: new Date(Date.now() - 10_000).toISOString(), expires_at: null,
      results_published_at: null, contest_mode: true, single_device: true, face_check: true,
    }];
    await open(page, be, "teacher");
    await page.goto("/contests/mine");
    await page.getByTestId(`contest-${CODE}`).getByRole("button", { name: "Live view" }).click();
    const panel = page.getByTestId("proctor-live-panel");
    await expect(panel).toBeVisible();
    // the first read is events only, the panel already shows the event's student and says the counts are on their way
    await expect.poll(() => be.of(/\/proctor$/).length).toBeGreaterThan(0);
    expect(be.of(/\/proctor$/)[0].query).toMatch(/counts=false/);
    await expect(page.getByTestId("counts-loading")).toBeVisible();
    await expect(page.getByTestId(`proctor-row-${AID}`)).toContainText("Asha Verma");
    await expect(page.getByText("No students have started yet")).toHaveCount(0);
    // after the hold the full snapshot arrives: the other student appears, the note goes
    await expect(page.getByTestId("counts-loading")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("proctor-row-att-2")).toContainText("No alerts");
    expect(be.of(/\/proctor$/).filter((c) => !/counts=false/.test(c.query)).length).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId(`proctor-row-${AID}`)).toContainText("Left the tab · 1");   // the same event is not counted twice
    await expect(panel).not.toContainText(/\bAI\b/);
  });
});

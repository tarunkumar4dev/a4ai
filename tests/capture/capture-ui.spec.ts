/**
 * Design-audit screenshots: every logged-in surface (plus landing + pricing for comparison) at
 * desktop 1440×900 and mobile 390×844. Supabase is mocked here (fixed sample rows, no live DB).
 * Config + how to run: playwright.capture.config.ts. Output: docs/design-audit/<CAPTURE_SET>/.
 *
 * A surface is opened at desktop width, shot, then the viewport shrinks to the phone size and it is
 * shot again — so a tab without a deep link (Attendance, Students…) is reached by its sidebar button once.
 */
import { test, type Page, type Route } from "@playwright/test";
import fs from "fs";
import path from "path";

const SET = process.env.CAPTURE_SET ?? "before";
// CAPTURE_DIR overrides the folder (e.g. a scratch folder for pixel diffs)
const OUT = process.env.CAPTURE_DIR ? path.resolve(process.env.CAPTURE_DIR) : path.resolve(process.cwd(), "docs/design-audit", SET);
const ONLY = (process.env.CAPTURE_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
/** CAPTURE_REDUCED_MOTION=1: prefers-reduced-motion (the landing showcase then starts paused → stable pixels for diffs) */
const REDUCED = !!process.env.CAPTURE_REDUCED_MOTION;
fs.mkdirSync(OUT, { recursive: true });

const MOCK = "http://mock.supabase.local";
const INST = "inst-1";
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
  "access-control-expose-headers": "content-range",
};
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;

type Role = "anon" | "teacher" | "admin" | "student";

function sessionFor(role: Exclude<Role, "anon">) {
  const id = { teacher: "user-t1", admin: "user-admin", student: "user-s1" }[role];
  const meta = {
    teacher: { full_name: "Priya Sharma" },
    admin: { full_name: "Rahul Verma" },
    student: { full_name: "Asha Verma", role: "student" },
  }[role];
  const email = { teacher: "priya@example.com", admin: "rahul@example.com", student: "asha@example.com" }[role];
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, role: "authenticated", aud: "authenticated", exp })}.sig`;
  const user = {
    id, aud: "authenticated", role: "authenticated", email, user_metadata: meta,
    app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z",
  };
  return { user, session: { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user } };
}

const ACCESS: Record<Role, object> = {
  anon: {},
  teacher: { institute_id: INST, institute_name: "Green Valley School", primary_role: "teacher", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: ["b-1", "b-2"] },
  admin: { institute_id: INST, institute_name: "Green Valley School", primary_role: "admin", home_route: "/institute", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] },
  student: { institute_id: null, institute_name: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] },
};

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const STUDENTS = Array.from({ length: 24 }, (_, i) => ({
  id: `stu-${i}`, institute_id: INST, name: ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Sara"][i % 6] + ` ${["Sharma", "Gupta", "Khan", "Iyer"][i % 4]}`,
  roll_no: String(i + 1), class_level: "10", parent_name: "", parent_phone: "", batch_id: i < 12 ? "b-1" : "b-2",
  is_active: true, department_id: "d-1", section_id: null, batches: { name: i < 12 ? "10-A Science" : "10-B Maths" },
  student_access_codes: [{ access_code: `CODE${i}` }],
}));
const LISTS: Record<string, unknown[]> = {
  tests: [
    { id: "t-1", exam_title: "Chapter 3 · Metals and Non-metals", board: "CBSE", class_grade: "10", subject: "Science", status: "saved", total_questions: 20, total_marks: 40, created_at: day(1), request_payload: {} },
    { id: "t-2", exam_title: "Unit test 2 · Quadratic Equations", board: "CBSE", class_grade: "10", subject: "Mathematics", status: "saved", total_questions: 15, total_marks: 30, created_at: day(4), request_payload: {} },
    { id: "t-3", exam_title: "Weekly quiz · Life Processes", board: "CBSE", class_grade: "10", subject: "Science", status: "draft", total_questions: 10, total_marks: 10, created_at: day(9), request_payload: {} },
  ],
  institutes: [{ id: INST, name: "Green Valley School", join_code: "JOIN42", max_teachers: 50, max_students: 500, monthly_test_limit: 100, owner_id: "user-admin" }],
  institute_members: [
    { id: "m-1", user_id: "user-t1", institute_id: INST, role: "teacher", status: "active", joined_at: day(40), user_name: "Priya Sharma", user_email: "priya@example.com", department_id: "d-1" },
    { id: "m-2", user_id: "user-t2", institute_id: INST, role: "teacher", status: "active", joined_at: day(30), user_name: "Anil Kumar", user_email: "anil@example.com", department_id: "d-1" },
  ],
  departments: [{ id: "d-1", institute_id: INST, name: "Class 10", student_code: "A4I-10-STU-AAAA", teacher_code: "A4I-10-TCH-BBBB" }],
  batches: [
    { id: "b-1", institute_id: INST, name: "10-A Science", class_level: "10", subject: "Science", description: "", is_active: true, department_id: "d-1", section_id: null, subject_id: "sub-1", created_at: day(50) },
    { id: "b-2", institute_id: INST, name: "10-B Maths", class_level: "10", subject: "Mathematics", description: "", is_active: true, department_id: "d-1", section_id: null, subject_id: "sub-2", created_at: day(49) },
  ],
  subjects: [
    { id: "sub-1", name: "Science", code: "SCI", department_id: "d-1" },
    { id: "sub-2", name: "Mathematics", code: "MATHS", department_id: "d-1" },
  ],
  teaching_assignments: [
    { teacher_id: "user-t1", batch_id: "b-1", subject_id: "sub-1", is_active: true, subjects: { name: "Science", code: "SCI" } },
    { teacher_id: "user-t1", batch_id: "b-2", subject_id: "sub-2", is_active: true, subjects: { name: "Mathematics", code: "MATHS" } },
  ],
  students: STUDENTS,
  student_batches: STUDENTS.map((s) => ({ student_id: s.id, batch_id: s.batch_id })),
  profiles: [{ id: "user-s1", full_name: "Asha Verma", school_name: "Green Valley School", class_grade: "10", coins: 120, total_coins_earned: 180, role: "student" }],
};
const RPCS: Record<string, unknown> = {
  get_batch_student_counts: [
    { batch_id: "b-1", student_count: 12, distinct_students: 24 },
    { batch_id: "b-2", student_count: 12, distinct_students: 24 },
  ],
  get_user_plan_status: [{ plan_slug: "free", plan_name: "Free Plan", tests_used: 3, test_limit: 10 }],
  // Fees settings (same shapes as tests/e2e/fees.spec.ts)
  fee_find_classes: [{ class_id: "d-1", name: "Class 10", student_count: 24 }],
  fee_ensure_installments: 0,
  fee_reconcile: { ok: true, checked_at: "2026-12-22T10:00:00Z", checks: [{ name: "allocations_equal_payments", ok: true, discrepancy: 0, details: {} }] },
  fee_health: { jobs: [], sent_7d: 0, failed_7d: 0, queued_now: 0, failed: [] },
};

async function install(page: Page, role: Role) {
  if (role !== "anon") {
    const { session } = sessionFor(role);
    await page.addInitScript(([s]) => localStorage.setItem("a4ai.auth.token", s), [JSON.stringify(session)]);
  }
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
  await page.route(`${MOCK}/**`, (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const json = (body: unknown, extra: Record<string, string> = {}) =>
      route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
    if (url.pathname.startsWith("/auth/v1/user")) return role === "anon" ? route.fulfill({ status: 401, headers: cors, body: "{}" }) : json(sessionFor(role).user);
    if (url.pathname.startsWith("/auth/")) return json({});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    if (url.pathname.startsWith("/functions/")) return json({});
    const table = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (table === "rpc/get_my_access") return role === "anon" ? json([]) : json([ACCESS[role]]);
    if (table.startsWith("rpc/")) {
      const body = RPCS[table.slice(4)];
      return json(body ?? (one ? {} : []));
    }
    if (req.method() === "HEAD") {
      const n = (LISTS[table] ?? []).length;
      return route.fulfill({ status: 200, headers: { ...cors, "content-range": `*/${n}` }, body: "" });
    }
    if (req.method() !== "GET") return json(one ? {} : []);
    const rows = LISTS[table] ?? [];
    if (one) return json(rows[0] ?? {});
    return json(rows, { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` });
  });
}

interface Surface {
  name: string;
  role: Role;
  path: string;
  /** sidebar button to click at desktop width before the shots (tabs without a deep link) */
  nav?: string;
  /** also save a full-page shot (<name>-<vp>-full.png) */
  full?: boolean;
  /** extra steps after the page settles (open a modal, press Tab…), run at the first viewport */
  act?: (page: Page) => Promise<void>;
  /** default both; e.g. ["mobile"] for the phone menu */
  viewports?: ("desktop" | "mobile")[];
  /** localStorage set before the app starts (e.g. a saved dashboard colour) */
  storage?: Record<string, string>;
  /** phone width for the "mobile" shot (default 390) */
  phoneWidth?: number;
}

/** Logs where a dialog sits, so "positioned correctly" is a number, not a feeling */
async function dialogBox(page: Page) {
  const box = await page.getByRole("dialog").first().boundingBox();
  const vp = page.viewportSize();
  console.log(`[capture] dialog box ${JSON.stringify(box)} in viewport ${JSON.stringify(vp)}`);
}

const SURFACES: Surface[] = [
  // public, for comparison
  { name: "landing", role: "anon", path: "/", full: true },
  { name: "pricing", role: "anon", path: "/pricing" },
  { name: "about", role: "anon", path: "/about" },
  // teacher (/dashboard)
  { name: "teacher-home", role: "teacher", path: "/dashboard", full: true },
  { name: "teacher-my-tests", role: "teacher", path: "/dashboard?tab=tests" },
  { name: "teacher-attendance", role: "teacher", path: "/dashboard", nav: "Attendance" },
  { name: "teacher-students", role: "teacher", path: "/dashboard", nav: "Students" },
  { name: "teacher-analytics", role: "teacher", path: "/dashboard?tab=analytics" },
  { name: "teacher-assignments", role: "teacher", path: "/dashboard?tab=assignments" },
  { name: "teacher-fees", role: "teacher", path: "/dashboard?tab=fees" },
  { name: "teacher-modules", role: "teacher", path: "/dashboard?tab=modules" },
  { name: "teacher-calendar", role: "teacher", path: "/dashboard", nav: "Calendar" },
  { name: "teacher-ai-tools", role: "teacher", path: "/dashboard", nav: "AI Tools" },
  { name: "teacher-agent", role: "teacher", path: "/dashboard?tab=agent" },
  { name: "test-generator", role: "teacher", path: "/dashboard/test-generator" },
  { name: "check-copies", role: "teacher", path: "/dashboard/test-generator?tab=check" },
  { name: "analytics-page-legacy", role: "teacher", path: "/dashboard/analytics" },
  { name: "community-quiz-new", role: "teacher", path: "/teacher/community-quiz/new" },
  { name: "contests", role: "teacher", path: "/contests" },
  { name: "settings", role: "teacher", path: "/settings" },
  { name: "join-institute", role: "teacher", path: "/join-institute" },
  // institute owner / admin (/institute)
  { name: "institute-overview", role: "admin", path: "/institute" },
  { name: "institute-classes", role: "admin", path: "/institute?tab=classes" },
  { name: "institute-teachers", role: "admin", path: "/institute?tab=teachers" },
  { name: "institute-students", role: "admin", path: "/institute?tab=students" },
  { name: "institute-attendance", role: "admin", path: "/institute?tab=attendance" },
  { name: "institute-fees", role: "admin", path: "/institute?tab=fees" },
  { name: "institute-analytics", role: "admin", path: "/institute?tab=analytics" },
  { name: "student-profile", role: "admin", path: "/institute/students/stu-1" },
  // student account
  { name: "student-dashboard", role: "student", path: "/student/dashboard" },
  { name: "student-practice", role: "student", path: "/practice" },
  { name: "student-flashcards", role: "student", path: "/dashboard/flashcards" },
  { name: "student-notes", role: "student", path: "/notes" },
  { name: "student-rewards", role: "student", path: "/rewards" },
  // no account (access code / link / parent)
  { name: "student-portal", role: "anon", path: "/student" },
  // checks: Fees modals still portal + position correctly inside .dashboard-root, phone menu, keyboard focus
  {
    name: "check-institute-fees-modal", role: "admin", path: "/institute?tab=fees",
    act: async (page) => {
      await page.getByRole("button", { name: /Create fee structure/ }).first().click(); // overview → settings
      await page.getByTestId("fee-create-structure").click({ timeout: 20_000 });
      await page.waitForTimeout(500);
      await dialogBox(page);
    },
  },
  {
    name: "check-teacher-fees-modal", role: "teacher", path: "/dashboard?tab=fees",
    act: async (page) => { await page.getByRole("button", { name: /Record fee payment/i }).first().click(); await page.waitForTimeout(500); await dialogBox(page); },
  },
  {
    name: "check-teacher-menu", role: "teacher", path: "/dashboard", viewports: ["mobile"],
    act: async (page) => { await page.getByRole("button", { name: "Open menu" }).click(); await page.waitForTimeout(400); },
  },
  {
    name: "check-teacher-dark", role: "teacher", path: "/dashboard",
    act: async (page) => {
      await page.getByRole("button", { name: /account menu/i }).click();
      await page.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
      await page.waitForTimeout(300);
    },
  },
  // Home in three picker colours (saved for this teacher before load → also proves no coral flash on first paint)
  ...(["teal", "darkPurple", "darkYellow"] as const).map((key) => ({
    name: `check-teacher-accent-${key}`, role: "teacher" as Role, path: "/dashboard",
    storage: { "a4ai_teacher_accent:user-t1": key },
  })),
  {
    name: "check-teacher-accent-dark-teal", role: "teacher", path: "/dashboard",
    storage: { "a4ai_teacher_accent:user-t1": "teal" },
    act: async (page) => {
      await page.getByRole("button", { name: /account menu/i }).click();
      await page.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
      await page.waitForTimeout(300);
    },
  },
  // 360 px phone, top of Home: the main action must be above the fold
  { name: "check-teacher-home-360", role: "teacher", path: "/dashboard", viewports: ["mobile"], phoneWidth: 360 },
  { name: "check-student-dashboard-360", role: "student", path: "/student/dashboard", viewports: ["mobile"], phoneWidth: 360 },
  // 360 px phone, scrolled to the end of Home: the floating mic / help bubble must not cover the last controls
  {
    name: "check-teacher-home-360-end", role: "teacher", path: "/dashboard", viewports: ["mobile"], phoneWidth: 360,
    act: async (page) => {
      await page.evaluate(() => { const m = document.querySelector("main"); if (m) m.scrollTop = m.scrollHeight; });
      await page.waitForTimeout(300);
    },
  },
  {
    name: "check-teacher-picker-open", role: "teacher", path: "/dashboard",
    act: async (page) => { await page.getByTestId("home-accent-picker").click(); await page.waitForTimeout(300); },
  },
  {
    name: "check-teacher-focus", role: "teacher", path: "/dashboard", viewports: ["desktop"],
    act: async (page) => { for (let i = 0; i < 4; i++) await page.keyboard.press("Tab"); await page.waitForTimeout(200); },
  },
  { name: "upload-link", role: "anon", path: "/s/tok-demo" },
  { name: "fee-receipt", role: "anon", path: "/fee-receipt/AbCdEfGhIjKlMnOpQrStUv" },
];

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  await page.waitForTimeout(700);
}

/** Dashboards scroll inside <main> (the page itself never scrolls), so a full-page shot first lets the
 *  shell grow to its content height. Capture-only CSS, removed right after the shot. */
async function fullShot(page: Page, file: string) {
  await page.addStyleTag({
    content: `.dashboard-root, .dashboard-root > div, .dashboard-root main, [data-app-shell], [data-app-shell] main
      { height: auto !important; max-height: none !important; min-height: 0 !important; overflow: visible !important; }`,
  }).then((h) => h.evaluate((el) => el.setAttribute("data-capture", "1")));
  await page.waitForTimeout(300);
  await page.screenshot({ path: file, fullPage: true });
  await page.evaluate(() => document.querySelectorAll("style[data-capture]").forEach((el) => el.remove()));
}

for (const s of SURFACES) {
  if (ONLY.length && !ONLY.includes(s.name)) continue;
  test(`capture ${s.name}`, async ({ page }) => {
    const vps = s.viewports ?? ["desktop", "mobile"];
    const size = { desktop: { width: 1440, height: 900 }, mobile: { width: s.phoneWidth ?? 390, height: s.phoneWidth === 360 ? 740 : 844 } };
    if (s.storage) await page.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, s.storage);
    await page.setViewportSize(size[vps[0]]);
    if (REDUCED) await page.emulateMedia({ reducedMotion: "reduce" });
    await install(page, s.role);
    await page.goto(s.path);
    await settle(page);
    if (s.nav) {
      await page.locator("aside").getByRole("button", { name: s.nav, exact: true }).first().click();
      await settle(page);
    }
    if (s.act) await s.act(page);
    for (const [i, vp] of vps.entries()) {
      if (i > 0) {
        await page.setViewportSize(size[vp]);
        await settle(page);
        if (!s.act) await page.evaluate(() => window.scrollTo(0, 0));
        if (s.act && /modal/.test(s.name)) await dialogBox(page);
      }
      await page.screenshot({ path: path.join(OUT, `${s.name}-${vp}.png`) });
      if (s.full) await fullShot(page, path.join(OUT, `${s.name}-${vp}-full.png`));
    }
  });
}

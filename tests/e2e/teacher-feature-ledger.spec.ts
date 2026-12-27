// Every row of docs/design-audit/feature-ledger.md (teacher shell + Home) is clicked here, so nothing can disappear
// unnoticed — plus the colour picker's persistence (refresh, tab change, log out / in, a second teacher).
// Supabase is mocked in the browser; no live DB.
import { test, expect, devices, type Page, type Route } from "@playwright/test";
import { TEACHER_QUOTES, teacherQuoteOfDay } from "../../src/lib/dailyQuotes";

const MOCK = "http://mock.supabase.local";
const INST = "inst-1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;

function sessionFor(id: string, name: string) {
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, role: "authenticated", aud: "authenticated", exp })}.sig`;
  const user = { id, aud: "authenticated", role: "authenticated", email: `${id}@example.com`, user_metadata: { full_name: name }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
  return { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
}
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const ACCESS = { institute_id: INST, institute_name: "Green Valley School", primary_role: "teacher", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: ["b-1"] };
const LISTS: Record<string, unknown[]> = {
  tests: [{ id: "t-1", exam_title: "Chapter 3 · Metals and Non-metals", board: "CBSE", class_grade: "10", subject: "Science", status: "saved", total_questions: 20, total_marks: 40, created_at: day(1), request_payload: {} }],
  institutes: [{ id: INST, name: "Green Valley School" }],
  institute_members: [{ role: "teacher", status: "active", department_id: null }],
  batches: [{ id: "b-1", institute_id: INST, name: "10-A Science", class_level: "10", is_active: true, department_id: null, section_id: null }],
  teaching_assignments: [{ batch_id: "b-1", subjects: { name: "Science", code: "SCI" } }],
};
const RPCS: Record<string, unknown> = {
  get_my_access: [ACCESS],
  get_batch_student_counts: [{ batch_id: "b-1", student_count: 12, distinct_students: 12 }],
  get_user_plan_status: { plan_slug: "free", plan_name: "Free Plan", tests_used: 3, test_limit: 10 }, // the RPC returns one jsonb object
};

async function install(page: Page, who = { id: "user-t1", name: "Priya Sharma" }) {
  await page.addInitScript(([s]) => localStorage.setItem("a4ai.auth.token", s), [JSON.stringify(sessionFor(who.id, who.name))]);
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
  await page.route(`${MOCK}/**`, (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (url.pathname.startsWith("/auth/v1/user")) return json(sessionFor(who.id, who.name).user);
    if (url.pathname.startsWith("/auth/")) return json({});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    const table = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (table.startsWith("rpc/")) return json(RPCS[table.slice(4)] ?? (one ? {} : []));
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "*/0" }, body: "" });
    const rows = LISTS[table] ?? [];
    return json(one ? rows[0] ?? {} : rows);
  });
}

const title = (page: Page) => page.locator("header").first().locator("p").first();
const nav = (page: Page, name: string) => page.locator("aside nav").getByRole("button", { name, exact: true });
const accentOf = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-accent"));

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1, userAgent: devices["Desktop Chrome"].userAgent });

  test.beforeEach(async ({ page }) => {
    await install(page);
    await page.goto("/dashboard");
    await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
  });

  test("rows 1–13: logo and every sidebar item open their tab", async ({ page }) => {
    for (const label of ["My Tests", "Attendance", "Students", "Analytics", "Assignments", "Fees", "Modules", "Calendar", "AI Tools", "a4ai Agent", "Dashboard"]) {
      await nav(page, label).click();
      await expect(title(page)).toHaveText(label);
      await expect(nav(page, label)).toHaveAttribute("aria-current", "page");
    }
    await nav(page, "Students").click();
    await page.getByRole("button", { name: "a4ai, go to dashboard home" }).first().click();
    await expect(title(page)).toHaveText("Dashboard");
  });

  test("rows 16–20: plan card, upgrade, help, collapse (remembered)", async ({ page }) => {
    await expect(page.locator("aside").getByText("Free Plan")).toBeVisible();
    await expect(page.locator("aside").getByText("3/10 tests used")).toBeVisible();   // the server meter (main #101)
    await expect(page.locator("aside").getByRole("link", { name: /Help and docs/ })).toHaveAttribute("href", "https://www.a4ai.in/docs");
    await page.locator("aside").getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.locator("aside").getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: "Expand sidebar" })).toBeVisible({ timeout: 30_000 });
    await page.locator("aside").getByRole("button", { name: "Expand sidebar" }).click();
    await page.locator("aside").getByRole("button", { name: "Upgrade" }).click();
    await expect(page).toHaveURL(/\/pricing$/);
  });

  test("rows 21–22: search finds tests and shortcuts", async ({ page }) => {
    const box = page.getByRole("searchbox", { name: "Search tests and tools" });
    await box.fill("Metals");
    await page.locator("header").getByRole("button", { name: /Chapter 3 · Metals and Non-metals/ }).click();
    await expect(title(page)).toHaveText("My Tests");
    await box.fill("Attendance");
    await page.locator("header").getByRole("button", { name: /Daily class attendance/ }).click();
    await expect(title(page)).toHaveText("Attendance");
    await box.fill("Pricing");
    await page.locator("header").getByRole("button", { name: /Buy Premium/ }).click();
    await expect(page).toHaveURL(/\/pricing$/);
  });

  test("rows 23–34: text size, notifications, account menu", async ({ page }) => {
    await page.getByRole("button", { name: "Text size" }).first().click();
    await expect(page.getByRole("radiogroup", { name: "Text size" })).toBeVisible(); // a popover, not a menu
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByText("No notifications yet")).toBeVisible();
    await expect(page.getByText("Welcome to a4ai!")).toHaveCount(0);
    await page.keyboard.press("Escape");

    const menu = () => page.getByRole("button", { name: /account menu/i });
    await menu().click();
    await expect(page.getByRole("menu")).toContainText("user-t1@example.com");
    await page.getByRole("menuitemradio", { name: "हिंदी" }).click();
    await expect(nav(page, "डैशबोर्ड")).toBeVisible();
    await menu().click();
    await page.getByRole("menuitemradio", { name: "English" }).click();
    await menu().click();
    await page.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
    await expect(page.locator(".dashboard-root")).toHaveClass(/\bdark\b/);
    await menu().click();
    await page.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
    await menu().click();
    await page.getByRole("menuitemradio", { name: "Large" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
    await menu().click();
    await page.getByRole("menuitemradio", { name: "Medium" }).click();
    await menu().click();
    await page.getByRole("menuitem", { name: "My profile" }).click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("rows 40–52: every Home action", async ({ page }) => {
    const back = async () => { await page.goto("/dashboard"); await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 }); };
    const opensUrl = async (click: () => Promise<void>, url: RegExp) => { await click(); await expect(page).toHaveURL(url); await back(); };
    const opensTab = async (click: () => Promise<void>, tab: string) => { await click(); await expect(title(page)).toHaveText(tab); await nav(page, "Dashboard").click(); };

    await opensUrl(() => page.getByTestId("home-create-test").click(), /\/dashboard\/test-generator$/);
    await opensUrl(() => page.getByTestId("home-check-copies").click(), /tab=check/);
    await opensTab(() => page.getByTestId("home-attendance").click(), "Attendance");
    await opensTab(() => page.getByTestId("home-students").click(), "Students");
    await opensTab(() => page.getByTestId("home-analytics").click(), "Analytics");
    await opensTab(() => page.getByRole("button", { name: /View all/ }).click(), "My Tests");
    await opensTab(() => page.getByRole("button", { name: /Chapter 3 · Metals and Non-metals/ }).click(), "My Tests");
    await opensTab(() => page.getByRole("button", { name: "All tools" }).click(), "AI Tools");
    await page.getByRole("button", { name: "Worksheet studio" }).click();
    await expect(title(page)).toHaveText("Assignments");
    await expect(page.getByRole("button", { name: /Worksheet Generator/ })).toBeVisible();
    await nav(page, "Dashboard").click();
    for (const [name, url] of [["Video to quiz", /community-quiz\/new/], ["PDF to contest", /tab=contest-pdf/], ["Host a contest", /\/contests$/],
      ["Flashcards", /\/dashboard\/flashcards$/], ["Question bank", /\/practice$/], ["Join an institute", /\/join-institute$/]] as const) {
      await opensUrl(() => page.getByRole("button", { name, exact: true }).click(), url);
    }
    await page.getByRole("button", { name: "Paper", exact: true }).first().click();
    await expect(page.getByText(/Preparing Question Paper PDF/)).toBeVisible();
    await page.getByRole("button", { name: "Answer key", exact: true }).first().click();
    await expect(page.getByText(/Preparing Answer Key PDF/)).toBeVisible();
    await opensTab(() => page.getByTestId("teacher-batch-card").first().click(), "Students");
  });

  test("B1 + B2: one small greeting line with the first name, today's teacher quote", async ({ page }) => {
    await expect(page.getByTestId("home-greeting")).toHaveText(/^Good (morning|afternoon|evening), Priya$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create a test paper"); // the main action is the large text
    const quote = (await page.getByTestId("home-quote").innerText()).replace(/^Today's thought:\s*/, "").trim();
    expect(TEACHER_QUOTES).toContain(quote);
    expect(quote).toBe(teacherQuoteOfDay());
    await page.reload();
    await expect(page.getByTestId("home-quote")).toContainText(quote); // same line after a refresh
  });

  test("row 39: ?tab= deep links still open their tab", async ({ page }) => {
    for (const [tab, label] of [["tests", "My Tests"], ["analytics", "Analytics"], ["assignments", "Assignments"], ["modules", "Modules"], ["fees", "Fees"]] as const) {
      await page.goto(`/dashboard?tab=${tab}`);
      await expect(title(page)).toHaveText(label, { timeout: 30_000 });
    }
  });

  test("row 32: colour picker — keyboard, refresh, tab change, log out / in, a second teacher", async ({ page, context }) => {
    await test.step("starts coral", async () => expect(await accentOf(page)).toBeNull()); // coral = no attribute
    await page.getByTestId("home-accent-picker").click();
    const group = page.getByRole("radiogroup", { name: "Dashboard colour" });
    await group.getByRole("radio", { name: "Coral" }).focus();
    await page.keyboard.press("ArrowRight"); // → Orange (arrow keys choose)
    await expect(group.getByRole("radio", { name: "Orange" })).toHaveAttribute("aria-checked", "true");
    await group.getByRole("radio", { name: "Teal" }).click();
    expect(await accentOf(page)).toBe("teal");
    await page.keyboard.press("Escape");

    await page.reload();
    await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
    expect(await accentOf(page)).toBe("teal");
    await nav(page, "Students").click();
    expect(await accentOf(page)).toBe("teal");

    // log out → the login page is brand coral again
    await page.getByRole("button", { name: /account menu/i }).click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Welcome to a4ai!" })).toBeVisible({ timeout: 30_000 });
    await test.step("login page is coral after log out", async () => expect(await accentOf(page)).toBeNull());

    // the same teacher signs in again → their colour is back
    await page.evaluate((s) => localStorage.setItem("a4ai.auth.token", s), JSON.stringify(sessionFor("user-t1", "Priya Sharma")));
    await page.goto("/dashboard");
    await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
    expect(await accentOf(page)).toBe("teal");

    // reset to default from the account menu
    await page.getByRole("button", { name: /account menu/i }).click();
    await page.getByTestId("menu-accent").click();
    await page.getByRole("menuitem", { name: "Reset to default" }).click();
    await test.step("reset → coral", async () => expect(await accentOf(page)).toBeNull());
    await page.getByTestId("home-accent-picker").click();
    await page.getByRole("radiogroup", { name: "Dashboard colour" }).getByRole("radio", { name: "Teal" }).click();
    await page.keyboard.press("Escape");

    // a second teacher on the same computer → coral
    const other = await context.newPage();
    await install(other, { id: "user-t2", name: "Anil Kumar" });
    await other.goto("/dashboard");
    await expect(other.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
    await test.step("second teacher → coral", async () => expect(await accentOf(other)).toBeNull());

  });
});

test.describe("phone", () => {
  test("rows 14–15, 18: menu drawer opens, navigates, closes; upgrade says Coming soon", async ({ page }) => {
    await install(page);
    await page.goto("/dashboard");
    await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Coming soon" })).toBeDisabled();
    await drawer.getByRole("button", { name: "Students", exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(title(page)).toHaveText("Students");
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
    await page.getByRole("button", { name: "Search tests and tools" }).click();
    await expect(page.getByRole("searchbox", { name: "Search tests and tools" })).toBeFocused();
  });

  test("row 37: the floating mic slides away while scrolling down and comes back when scrolling stops", async ({ page }) => {
    await install(page);
    await page.goto("/dashboard");
    await expect(page.getByTestId("home-create-test")).toBeVisible({ timeout: 30_000 });
    const mic = page.getByTestId("floating-mic");
    await expect(mic).toBeVisible({ timeout: 30_000 });
    const box = mic.locator("xpath=..");
    // scroll <main> down in small steps, as a finger would
    await page.evaluate(async () => {
      const m = document.querySelector("main")!;
      for (let i = 0; i < 6; i++) { m.scrollTop += 60; await new Promise((r) => setTimeout(r, 30)); }
    });
    await expect(box).toHaveAttribute("data-scrolled-away", "true");
    await expect(box).toHaveAttribute("aria-hidden", "true");
    await expect(box).not.toHaveAttribute("data-scrolled-away", "true", { timeout: 3_000 }); // stopped → back
    await expect(mic).toBeVisible();
  });
});

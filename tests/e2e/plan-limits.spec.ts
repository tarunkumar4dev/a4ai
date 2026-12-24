// Plan limits in the teacher's app (Phase 1 metering), Supabase + backend mocked in the browser.
// The counter is the server's meter, never a count of saved papers; a refusal (403 from app/core/quota.py) becomes an
// upgrade card built from its payload on every screen that spends a paper.
import { test, expect, type Page, type Request } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const USER = "user-t1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "t@example.com", user_metadata: { full_name: "Priya Sharma", role: "teacher" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
const access = { institute_id: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] };

const REFUSAL = {
  code: "limit_reached", feature_key: "test_generated", feature: "Test papers & worksheets", unit: "papers", plan: "free",
  limit: 2, used: 2, resets_at: "2027-01-01T00:00:00+00:00", error: "limit_reached", message: "Hinglish / Monthly limit reached",
  upgrade_to: { slug: "starter", name: "Starter", price_paise: 19900, extra_paise: 19900, limit: 10 }, upgrade_url: "/pricing",
};
const MODULE = { id: "m1", title: "Light", subject: "Science", class: "10", status: "ready", page_count: 3, created_at: "2026-12-01T00:00:00Z", original_filename: "light.pdf" };
// 19 saved papers this month (bank-built, duplicates, imports): the old counter showed "19/2"
const TESTS = Array.from({ length: 19 }, (_, i) => ({ id: `t${i}`, title: `Paper ${i}`, exam_title: `Paper ${i}`, status: "draft", created_at: new Date().toISOString() }));

type State = { used: number; limit: number; refuse: boolean; calls: Request[] };

async function install(page: Page, s: Partial<State> = {}): Promise<State> {
  const state: State = { used: 2, limit: 2, refuse: true, calls: [], ...s };
  const json = (body: unknown, status = 200) => ({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  await page.addInitScript(([v]) => { localStorage.setItem("a4ai.auth.token", v); }, [JSON.stringify(session)]);
  await page.route((u) => !(u.hostname === "localhost" && u.port === "4173"), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (path.startsWith("/auth/v1/user")) return route.fulfill(json(user));
    if (path.startsWith("/auth/")) return route.fulfill(json({}));
    if (path.endsWith("/rpc/get_my_access")) return route.fulfill(json([access]));
    if (path.endsWith("/rpc/get_user_plan_status")) return route.fulfill(json({
      plan_slug: "free", plan_name: "Free", test_limit: state.limit, tests_used: state.used,
      tests_remaining: state.limit < 0 ? -1 : Math.max(state.limit - state.used, 0), price_paise: 0, features: [] }));
    if (path.startsWith("/rest/v1/")) {
      if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "0-18/19" }, body: "" });
      const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      return route.fulfill(json(path === "/rest/v1/tests" ? TESTS : one ? {} : []));
    }
    if (/\/modules\/|generate-frontend|chapters/.test(path)) state.calls.push(req);
    if (path.endsWith("/modules/list")) return route.fulfill(json({ success: true, modules: [MODULE] }));
    if (path.endsWith("/modules/m1")) return route.fulfill(json({ success: true, summary: { overview: "About light", topics: [] } }));
    if (/generate-frontend$|generate-test$/.test(path)) return route.fulfill(state.refuse ? json({ detail: REFUSAL }, 403) : json({ success: true, test: { title: "T", questions: [] } }));
    return route.abort();
  });
  return state;
}

const CARD = "Test papers & worksheets: 2 of 2 used this month. Starter gives you 10 a month. Your limit resets on 1 January.";

test("the dashboard counter is the server's meter, not the number of saved papers", async ({ page }) => {
  await install(page);
  await page.goto("/dashboard");
  await expect(page.getByText("2/2 tests used")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/19\/2|19 of 2/)).toHaveCount(0);
});

test("an unlimited plan shows no made-up limit", async ({ page }) => {
  await install(page, { used: 7, limit: -1 });
  await page.goto("/dashboard");
  await expect(page.getByText("7 tests used · no monthly limit")).toBeVisible({ timeout: 30_000 });
});

test("a refused paper shows the upgrade card, and it leads to the plan", async ({ page }) => {
  const s = await install(page);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`a4ai.testgen.draft.v1.${USER}`, JSON.stringify({ v: 1, savedAt: Date.now(), data: {
    examTitle: "Unit Test", board: "CBSE", classGrade: "Class 10", subject: "Science",
    simpleData: [{ id: "r1", topic: "Light", subtopic: "", quantity: 5, marks: 1, difficulty: "Medium", format: "MCQ" }] } })]);
  await page.goto("/dashboard/test-generator");
  await page.getByRole("button", { name: /generate/i }).last().click();
  const card = page.getByRole("alert").filter({ hasText: "Monthly limit reached" });
  await expect(card).toContainText(CARD, { timeout: 30_000 });
  await expect(page.getByText("[object Object]")).toHaveCount(0);
  await expect(page.getByText("Generation Failed")).toHaveCount(0);
  expect(s.calls.filter((r) => r.url().includes("generate-frontend"))).toHaveLength(1);
  await card.getByRole("button", { name: "Upgrade to Starter (₹199/month)" }).click();
  await expect(page).toHaveURL(/\/payment\?plan=starter&cycle=monthly/);
});

test("Modules: every request is signed in, and a refused test shows the card on that module", async ({ page }) => {
  const s = await install(page);
  await page.goto("/dashboard?tab=modules");
  await page.getByText("Light", { exact: true }).first().click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Generate Test Paper" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Monthly limit reached" })).toContainText(CARD);
  expect(s.calls.map((r) => new URL(r.url()).pathname.split("/modules")[1])).toEqual(expect.arrayContaining(["/list", "/m1", "/m1/generate-test"]));
  for (const r of s.calls) expect(r.headers()["authorization"]).toBe(`Bearer ${jwt}`);
});

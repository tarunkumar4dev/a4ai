// /admin/costs end to end. Supabase (session + get_my_access) and GET /api/v1/admin/costs are mocked in the browser;
// the cost reply has EXACTLY the contract shape. The clock is fixed (25 Dec 2026, 3 pm IST) so presets are exact.
import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const USER = "user-owner";
const NOW = new Date("2026-12-25T15:00:00+05:30");
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 5 * 365 * 86_400;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
// platform_admin is what the route guard reads (src/lib/platformAdmin.ts) and what the backend checks. Only the
// service key can write it, so a test that leaves it off is testing a real teacher / institute admin.
const makeUser = (platformAdmin: boolean) => ({
  id: USER, aud: "authenticated", role: "authenticated", email: "owner@example.com",
  user_metadata: { full_name: "Owner" },
  app_metadata: platformAdmin ? { provider: "email", platform_admin: true } : { provider: "email" },
  created_at: "2026-10-01T00:00:00Z",
});
const makeSession = (platformAdmin: boolean) => ({
  access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp,
  user: makeUser(platformAdmin),
});
const access = (role: string, home: string) => ({ institute_id: "inst-1", institute_name: "MSIT", primary_role: role, home_route: home, hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] });

// ── the contract reply: costs in paise so every sum is exact ──
const FEATURES: [string, string, number, number][] = [
  ["paper_generator", "Paper generator", 200025, 5000],
  ["test_checker", "Test checker", 120050, 3000],
  ["regenerate_question", "Regenerate question", 40000, 2000],
  ["answer_key", "Answer key", 30075, 1000],
  ["voice_agent", "Voice agent", 25000, 500],
  ["practice", "Practice", 10000, 400],
  ["pyq_extract", "PYQ extraction", 5000, 300],
  ["other", "Other", 2000, 145],
];
const DAYS = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"];

function costReply(from: string, to: string, over: Record<string, unknown> = {}) {
  const by_day: object[] = [];
  for (const [feature, , paise, calls] of FEATURES) {
    DAYS.forEach((day, i) => {
      const last = i === DAYS.length - 1;
      const share = Math.floor(paise / DAYS.length);
      by_day.push({ day, feature, calls: Math.floor(calls / DAYS.length) + (last ? calls % DAYS.length : 0), cost_inr: (last ? paise - share * (DAYS.length - 1) : share) / 100 });
    });
  }
  return {
    currency: "INR", from, to, generated_at: "2026-12-25T09:30:00+00:00",
    totals: { calls: 12345, input_tokens: 9876543, output_tokens: 2345678, cost_inr: 4321.5 },
    by_feature: FEATURES.map(([feature, label, paise, calls]) => ({
      feature, label, calls, input_tokens: calls * 800, output_tokens: calls * 200, cost_inr: paise / 100, cost_per_call_inr: paise / 100 / calls,
    })),
    by_day,
    by_model: [
      { model: "gemini-3.5-flash-lite", calls: 11000, input_tokens: 8000000, output_tokens: 2000000, cost_inr: 3000.25 },
      { model: "gemini-3.5-flash", calls: 1345, input_tokens: 1876543, output_tokens: 345678, cost_inr: 1321.25 },
      { model: "unknown", calls: 0, input_tokens: 0, output_tokens: 0, cost_inr: 0 },
    ],
    top_institutes: Array.from({ length: 12 }, (_, i) => ({ institute_id: `inst-${i}`, name: `Institute ${String(i + 1).padStart(2, "0")}`, calls: 1000 - i * 10, cost_inr: 1000 - i * 50 })),
    top_teachers: Array.from({ length: 13 }, (_, i) => ({ teacher_id: `t-${i}`, name: `Teacher ${String(i + 1).padStart(2, "0")}`, institute_name: `Institute ${String((i % 3) + 1).padStart(2, "0")}`, calls: 500 - i * 5, cost_inr: 400 - i * 20 })),
    unattributed_cost_inr: 123.75,
    ...over,
  };
}

type Reply = { status: number; body: unknown } | ((from: string, to: string, n: number) => { status: number; body: unknown });

class Mocks {
  costCalls: { from: string; to: string; auth: string | undefined }[] = [];
  otherBackend: string[] = [];
  constructor(
    public reply: Reply = (f, t) => ({ status: 200, body: costReply(f, t) }),
    private role = "admin",
    private home = "/institute",
    private platformAdmin = true,
  ) {}

  async install(page: Page) {
    await page.clock.setFixedTime(NOW);
    const session = makeSession(this.platformAdmin);
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
    await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
    await page.route(`${MOCK}/**`, (route) => this.supabase(route));
    // any backend call; registered after the rule above so it wins for localhost
    await page.route((u) => u.pathname.startsWith("/api/"), (route) => this.backend(route));
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  private supabase(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const p = new URL(req.url()).pathname;
    if (p.startsWith("/auth/v1/user")) return this.json(route, makeUser(this.platformAdmin));
    if (p.startsWith("/auth/")) return this.json(route, {});
    if (p.endsWith("/rpc/get_my_access")) return this.json(route, [access(this.role, this.home)]);
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    return this.json(route, p.startsWith("/rest/") ? (one ? {} : []) : {});
  }

  private backend(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const u = new URL(req.url());
    if (u.pathname !== "/api/v1/admin/costs") { this.otherBackend.push(u.pathname); return this.json(route, {}, 404); }
    const from = u.searchParams.get("from") ?? "", to = u.searchParams.get("to") ?? "";
    this.costCalls.push({ from, to, auth: req.headers()["authorization"] });
    const r = typeof this.reply === "function" ? this.reply(from, to, this.costCalls.length) : this.reply;
    return this.json(route, r.body, r.status);
  }
}

/** the cell is fully inside the screen sideways (no table scrolling needed) */
async function expectAcrossFits(cell: Locator) {
  const r = await cell.evaluate((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, w: window.innerWidth }; });
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(r.w);
}

const open = async (page: Page, m: Mocks, url = "/admin/costs") => { await m.install(page); await page.goto(url); };
const table = (page: Page, name: string) => page.getByRole("table", { name });
const preset = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("admin sees the tiles, the chart and the tables from ONE request", async ({ page }) => {
  const m = new Mocks();
  await open(page, m);
  await expect(page.getByRole("heading", { name: "Model costs", level: 1 })).toBeVisible();

  // tiles
  await expect(page.getByTestId("tile-total")).toHaveText("₹4,321.50");
  await expect(page.getByTestId("tile-calls")).toHaveText("12,345");
  await expect(page.getByTestId("tile-per-call")).toHaveText("₹0.3501");
  await expect(page.getByTestId("tile-top")).toHaveText("Paper generator");
  await expect(page.getByTestId("range-label")).toHaveText("Showing 26 Nov – 25 Dec 2026 (IST)");
  await expect(page.getByText("Updated 25 Dec 2026, 3:00 pm IST")).toBeVisible();

  // chart: named, drawn, one stack per feature
  const chart = page.getByRole("img", { name: /Stacked bar chart of daily cost by feature/ });
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAccessibleName(/Total ₹4,321\.50/);
  await expect(chart.locator(".recharts-bar")).toHaveCount(8);
  // 5 days with cost x 8 features = 40 drawn bars (zero-cost days draw none)
  await expect(chart.locator("path.recharts-rectangle")).toHaveCount(40);
  await expect(chart.locator("path.recharts-rectangle").first()).toBeVisible();

  // by feature: header cells, rows, sort by cost
  const feat = table(page, "Cost by feature");
  await expect(feat.getByRole("columnheader")).toHaveText(["Feature", "Calls", "Cost (₹)", "Per call", "Share", "Input tokens", "Output tokens"]);
  await expect(feat.getByRole("row")).toHaveCount(9);
  await expect(feat.getByRole("row").nth(1)).toContainText("Paper generator");
  await expect(feat.getByRole("row").nth(1)).toContainText("₹2,000.25");
  await expect(feat.getByRole("row").nth(1)).toContainText("46.3%");
  const costHead = feat.getByRole("columnheader", { name: "Cost (₹)" });
  await expect(costHead).toHaveAttribute("aria-sort", "descending");
  await costHead.getByRole("button").click();
  await expect(costHead).toHaveAttribute("aria-sort", "ascending");
  await expect(feat.getByRole("row").nth(1)).toContainText("Other");
  await expect(feat.getByRole("row").nth(8)).toContainText("Paper generator");

  // model, institutes (10 of 12), teachers (10 of 13), unattributed
  await expect(table(page, "Cost by model").getByRole("row")).toHaveCount(3);
  await expect(table(page, "Cost by model")).toContainText("gemini-3.5-flash-lite");
  await expect(table(page, "Cost by model")).not.toContainText("unknown"); // 0 calls and ₹0: hidden
  const inst = table(page, "Top 10 institutes");
  await expect(inst.getByRole("row")).toHaveCount(11);
  await expect(inst).toContainText("Institute 01");
  await expect(inst).not.toContainText("Institute 11");
  const teach = table(page, "Top 10 teachers");
  await expect(teach.getByRole("row")).toHaveCount(11);
  await expect(teach).not.toContainText("Teacher 11");
  await expect(page.getByTestId("unattributed")).toContainText("₹123.75");

  // exactly one cost request, with the token, and nothing else from the backend
  await expect.poll(() => m.costCalls).toEqual([{ from: "2026-11-26", to: "2026-12-25", auth: `Bearer ${jwt}` }]);
  expect(m.otherBackend).toEqual([]);
  // the chosen range is in the URL
  await expect(page).toHaveURL(/range=30d&from=2026-11-26&to=2026-12-25/);
  await page.waitForTimeout(500); // nothing more may arrive: give a stray request time to show up
  expect(m.costCalls).toHaveLength(1); // writing the default range into the URL did not refetch
});

test("changing the range asks with the right from/to, and a range seen before comes from memory", async ({ page }) => {
  const m = new Mocks();
  await open(page, m);
  await expect(page.getByTestId("tile-total")).toBeVisible();
  await expect(preset(page, "Last 30 days")).toHaveAttribute("aria-pressed", "true");

  await preset(page, "Last 7 days").click();
  await expect(page.getByTestId("range-label")).toHaveText("Showing 19 Dec – 25 Dec 2026 (IST)");
  await expect(preset(page, "Last 7 days")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/from=2026-12-19&to=2026-12-25/);
  await expect.poll(() => m.costCalls.map((c) => [c.from, c.to])).toEqual([["2026-11-26", "2026-12-25"], ["2026-12-19", "2026-12-25"]]);

  await preset(page, "This month").click();
  await expect(page.getByTestId("range-label")).toHaveText("Showing 1 Dec – 25 Dec 2026 (IST)");
  await expect.poll(() => m.costCalls.at(-1)).toMatchObject({ from: "2026-12-01", to: "2026-12-25" });

  // back to a range already loaded: no request
  await preset(page, "Last 30 days").click();
  await expect(page.getByTestId("range-label")).toHaveText("Showing 26 Nov – 25 Dec 2026 (IST)");
  await expect(page.getByTestId("tile-total")).toHaveText("₹4,321.50");
  await page.waitForTimeout(500); // nothing more may arrive: give a stray request time to show up
  expect(m.costCalls).toHaveLength(3);

  // Refresh asks again
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => m.costCalls.length).toBe(4);
  await expect.poll(() => m.costCalls.at(-1)).toMatchObject({ from: "2026-11-26", to: "2026-12-25" });

  // custom range
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  const form = page.getByRole("form", { name: "Custom date range" });
  await form.getByLabel("From").fill("2026-12-10");
  await form.getByLabel("To").fill("2026-12-05");
  await form.getByRole("button", { name: "Apply" }).click();
  await expect(form.getByRole("alert")).toContainText("start date must be on or before");
  await page.waitForTimeout(500); // nothing more may arrive: give a stray request time to show up
  expect(m.costCalls).toHaveLength(4);
  await form.getByLabel("To").fill("2026-12-20");
  await form.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("range-label")).toHaveText("Showing 10 Dec – 20 Dec 2026 (IST)");
  await expect(page.getByRole("button", { name: "Custom", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => m.costCalls.at(-1)).toMatchObject({ from: "2026-12-10", to: "2026-12-20" });
  await expect(page).toHaveURL(/from=2026-12-10&to=2026-12-20/);
  expect(new URL(page.url()).searchParams.has("range")).toBe(false);
});

test("a link with a range opens that range; presets work from the keyboard", async ({ page }) => {
  const m = new Mocks();
  await open(page, m, "/admin/costs?from=2026-12-01&to=2026-12-10");
  await expect(page.getByTestId("range-label")).toHaveText("Showing 1 Dec – 10 Dec 2026 (IST)");
  await expect.poll(() => m.costCalls).toEqual([{ from: "2026-12-01", to: "2026-12-10", auth: `Bearer ${jwt}` }]);
  await expect(page.getByRole("button", { name: "Custom", exact: true })).toHaveAttribute("aria-pressed", "true");

  await preset(page, "Last 7 days").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("range-label")).toHaveText("Showing 19 Dec – 25 Dec 2026 (IST)");
  await preset(page, "This month").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("range-label")).toHaveText("Showing 1 Dec – 25 Dec 2026 (IST)");
  await expect.poll(() => m.costCalls.map((c) => c.from)).toEqual(["2026-12-01", "2026-12-19", "2026-12-01"]);
});

test("an unusable range in the link falls back to 30 days and says so", async ({ page }) => {
  const m = new Mocks();
  await open(page, m, "/admin/costs?from=2026-12-25&to=2026-12-01");
  await expect(page.getByText("That date range could not be used")).toBeVisible();
  await expect(page.getByTestId("range-label")).toHaveText("Showing 26 Nov – 25 Dec 2026 (IST)");
  await expect.poll(() => m.costCalls).toHaveLength(1);
});

test("403 shows the not-allowed state and no cost data", async ({ page }) => {
  const m = new Mocks({ status: 403, body: { detail: "Forbidden" } });
  await open(page, m);
  await expect(page.getByRole("alert")).toContainText("Not allowed");
  await expect(page.getByTestId("tile-total")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveCount(0);
  await expect.poll(() => m.costCalls).toHaveLength(1);
});

test("401 asks the owner to log in again", async ({ page }) => {
  const m = new Mocks({ status: 401, body: { detail: "Invalid token" } });
  await open(page, m);
  await expect(page.getByRole("alert")).toContainText("Please log in again");
  await expect(page.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  await expect(page.getByRole("table")).toHaveCount(0);
});

// The flag, not the institute role, is what opens this page. An institute admin is an a4ai CUSTOMER: they must not
// see another customer's spend, and before this they reached the page and were shown a bare 403.
test("an institute admin WITHOUT platform_admin is turned away, and asks the backend nothing", async ({ page }) => {
  const m = new Mocks(undefined, "admin", "/institute", false);
  await open(page, m);
  await expect(page).not.toHaveURL(/admin\/costs/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Model costs" })).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(m.costCalls).toHaveLength(0);
});

// A platform admin with no institute at all (primary_role 'none') still gets in: the flag is the only test.
// The 30 s matches the case above. With the default 5 s this passed when run alone and timed out at position 8 of
// 14 in the full file, which is a cold first paint, not a real failure.
test("a platform admin with no institute still reaches the page", async ({ page }) => {
  const m = new Mocks(undefined, "none", "/dashboard", true);
  await open(page, m);
  await expect(page.getByRole("heading", { name: "Model costs", level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(m.costCalls).toHaveLength(1);
});

test("a teacher never reaches the page and no cost request is made", async ({ page }) => {
  const m = new Mocks(undefined, "teacher", "/dashboard", false);
  await open(page, m);
  await expect(page).not.toHaveURL(/admin\/costs/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Model costs" })).toHaveCount(0);
  await page.waitForTimeout(500); // nothing more may arrive: give a stray request time to show up
  expect(m.costCalls).toHaveLength(0);
});

test("a server error can be retried", async ({ page }) => {
  const m = new Mocks((f, t, n) => (n === 1 ? { status: 500, body: { detail: "boom" } } : { status: 200, body: costReply(f, t) }));
  await open(page, m);
  await expect(page.getByRole("alert")).toContainText("Couldn't load costs");
  await expect(page.getByRole("alert")).not.toContainText("boom");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("tile-total")).toHaveText("₹4,321.50");
  await expect.poll(() => m.costCalls).toHaveLength(2);
});

test("a range with no calls shows an empty state and zero tiles", async ({ page }) => {
  const empty = (f: string, t: string) => ({
    currency: "INR", from: f, to: t, generated_at: "2026-12-25T09:30:00+00:00",
    totals: { calls: 0, input_tokens: 0, output_tokens: 0, cost_inr: 0 },
    by_feature: [], by_day: [], by_model: [], top_institutes: [], top_teachers: [], unattributed_cost_inr: 0,
  });
  const m = new Mocks((f, t) => ({ status: 200, body: empty(f, t) }));
  await open(page, m);
  await expect(page.getByText("No model calls in this range")).toBeVisible();
  await expect(page.getByTestId("tile-total")).toHaveText("₹0.00");
  await expect(page.getByTestId("tile-per-call")).toHaveText("—");
  await expect(page.getByTestId("tile-top")).toHaveText("—");
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("a reply with missing arrays and nulls still renders", async ({ page }) => {
  const m = new Mocks((f, t) => ({ status: 200, body: { currency: "INR", from: f, to: t, totals: null, by_feature: null, by_day: [{ day: null }], unattributed_cost_inr: null } }));
  await open(page, m);
  await expect(page.getByText("No model calls in this range")).toBeVisible();
  await expect(page.getByTestId("tile-total")).toHaveText("₹0.00");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
  test("the page does not scroll sideways; tables scroll inside themselves", async ({ page }) => {
    const m = new Mocks();
    await open(page, m);
    await expect(page.getByTestId("tile-total")).toBeVisible();
    await expect(page.getByRole("img", { name: /Stacked bar chart/ })).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over).toBeLessThanOrEqual(0);
    // Cost comes before the token columns, so it is on screen without scrolling the table
    const head = page.getByRole("table", { name: "Cost by feature" }).getByRole("columnheader", { name: "Cost (₹)" });
    await head.scrollIntoViewIfNeeded();
    await expectAcrossFits(head);
    const model = page.getByRole("table", { name: "Cost by model" }).getByRole("columnheader", { name: "Cost (₹)" });
    await model.scrollIntoViewIfNeeded();
    await expectAcrossFits(model);
  });
});

test("no serious accessibility problems on the loaded page", async ({ page }) => {
  const m = new Mocks();
  await open(page, m);
  await expect(page.getByTestId("tile-total")).toBeVisible();
  const res = await new AxeBuilder({ page }).analyze();
  const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
});

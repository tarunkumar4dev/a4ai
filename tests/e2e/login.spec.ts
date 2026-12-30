// Login and signup end to end: teacher / student choice, the teacher list (72_teacher_access_list.sql), every sign-in
// method, and the teacher pages behind it. Supabase (Auth + RPCs) is mocked in the browser: no live DB, no real OTP.
import { test, expect, type Page, type Route } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });

const MOCK = "http://mock.supabase.local";
const UID = "5b8f0c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

type Opts = { staff?: string; role?: string | null; email?: string | null; phone?: string; signedIn?: boolean; accessDown?: boolean; wrongPassword?: boolean };

class Auth {
  clockOffsetMs = 0;
  calls: { path: string; body: Record<string, unknown> }[] = [];
  role: string | null;
  constructor(public o: Opts = {}) { this.role = o.role === undefined ? "teacher" : o.role; }
  count(path: string) { return this.calls.filter((c) => c.path === path).length; }
  body(path: string) { return this.calls.filter((c) => c.path === path).at(-1)?.body; }

  user() {
    return { id: UID, aud: "authenticated", role: "authenticated", email: this.o.email === undefined ? "asha@school.in" : this.o.email, phone: this.o.phone ?? "",
      user_metadata: { full_name: "Asha", ...(this.role ? { role: this.role } : {}) }, app_metadata: {}, created_at: "2026-10-01T00:00:00Z" };
  }
  session() {
    const exp = Math.floor((Date.now() + this.clockOffsetMs) / 1000) + 3600;
    return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, role: "authenticated", exp })}.sig`,
      refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user: this.user() };
  }
  async install(page: Page) {
    await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false })); // the form asks bots for a check
    if (this.o.signedIn) await page.addInitScript((s) => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("a4ai.auth.token", s); } }, JSON.stringify(this.session()));
    await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
    await page.route(`${MOCK}/**`, (r) => this.handle(r));
  }
  private handle(route: Route) {
    const req = route.request();
    const json = (b: unknown, status = 200) => route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const path = url.pathname.replace("/rest/v1/", "").replace("/auth/v1/", "auth/");
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(req.postData() || "{}"); } catch { /* not json */ }
    this.calls.push({ path, body });
    if (path === "auth/authorize") return route.fulfill({ status: 302, headers: { location: `${url.searchParams.get("redirect_to")}${url.searchParams.get("redirect_to")!.includes("?") ? "&" : "?"}code=abc` } });
    if (path === "auth/token" && url.searchParams.get("grant_type") === "password" && this.o.wrongPassword) return json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
    if (path === "auth/token" || path === "auth/verify") return json(this.session());
    if (path === "auth/signup") { this.role = (body.data as { role?: string })?.role ?? null; return json(this.session()); }
    if (path === "auth/user") { if (req.method() === "PUT") this.role = (body.data as { role?: string }).role ?? this.role; return json(this.user()); }
    if (path === "auth/logout") return route.fulfill({ status: 204, headers: cors });
    if (path.startsWith("auth/")) return json({});
    if (path === "rpc/get_my_access") {
      if (this.o.accessDown) return json({ message: "down" }, 500);
      return json([{ institute_id: null, institute_name: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [],
        ...(this.o.staff === undefined ? {} : { staff_access: this.o.staff }) }]);
    }
    if (path === "rpc/a4_teacher_login_check") {
      const who = String(body.p_phone ?? body.p_email);
      return json(who === "9811111111" || who === "asha@school.in" ? "ok" : who === "9822222222" ? "use_email" : "not_listed");
    }
    if (path === "rpc/a4_otp_quota") return json({ used: 0, left: 5, max: 5, next_in_sec: 0, reset_in_sec: 0 });
    if (path.startsWith("rpc/")) return json(null);
    return (req.headers()["accept"] || "").includes("vnd.pgrst.object") ? json({ id: UID }) : json([]);
  }
}

const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function password(page: Page, as: "teacher" | "student", email = "asha@school.in") {
  await page.goto(`/login?as=${as}`);
  await tab(page, "Email").click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.locator("#login-password").fill("secret-123");
  await page.waitForTimeout(900); // faster than 0.8 s counts as a bot
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

test("first the choice; student form as before, teacher form without a signup", async ({ page }) => {
  await new Auth().install(page);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Welcome to a4ai!" })).toBeVisible();
  await expect(page.getByLabel(/password/i)).toHaveCount(0);

  await page.getByRole("button", { name: /Student account/ }).click();
  await expect(page).toHaveURL(/\/login\?as=student$/);
  for (const m of ["Google", "WhatsApp", "Email"]) await expect(tab(page, m)).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup?role=student");
  await expect(page.getByRole("link", { name: "Open the student portal" })).toBeVisible();

  await page.goBack();
  await page.getByRole("button", { name: /Teacher account/ }).click();
  await expect(page).toHaveURL(/\/login\?as=teacher$/);
  for (const m of ["Google", "WhatsApp", "Email"]) await expect(tab(page, m)).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: /sign up/i })).toHaveCount(0);
  await expect(page.getByText("Only teachers added by a4ai can sign in.")).toBeVisible();
});

test("teacher WhatsApp: a number that isn't listed gets no OTP; a listed one signs in with one access check", async ({ page }) => {
  const a = new Auth({ staff: "teacher", role: null, email: "", phone: "919811111111" });
  await a.install(page);
  await page.goto("/login?as=teacher");
  await tab(page, "WhatsApp").click();
  const phone = page.getByLabel("WhatsApp Number");
  const send = page.getByRole("button", { name: "Send OTP on WhatsApp" });
  await phone.fill("9899999999");
  await send.click();
  await expect(page.locator("#login-error")).toContainText("not on the a4ai teacher list");
  await phone.fill("9822222222");
  await send.click();
  await expect(page.locator("#login-error")).toContainText("Sign in with Google or Email");
  expect(a.count("auth/otp")).toBe(0);

  await phone.fill("9811111111");
  await page.waitForTimeout(600); // looked up while typing…
  const asked = a.count("rpc/a4_teacher_login_check");
  await send.click();
  await expect(page.getByText("Enter the 6-digit OTP")).toBeVisible();
  expect(a.count("rpc/a4_teacher_login_check")).toBe(asked); // …so the button doesn't wait for it
  expect(a.body("auth/otp")).toMatchObject({ phone: "+919811111111", create_user: true });
  await page.locator("input[autocomplete='one-time-code'], input[aria-label*='igit']").first().click();
  await page.keyboard.type("123456");
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(a.count("rpc/get_my_access")).toBe(1);
  expect(a.count("auth/logout")).toBe(0);
});

test("teacher password: on the list → dashboard; not on it → signed out with the reason", async ({ page }) => {
  const a = new Auth({ staff: "teacher" });
  await a.install(page);
  await password(page, "teacher");
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(a.count("rpc/get_my_access")).toBe(1);
});

test("a long idle session refreshes, survives a reload and ends on manual logout", async ({ page }) => {
  const a = new Auth({ staff: "teacher" });
  await page.clock.install();
  await a.install(page);
  await password(page, "teacher");
  const account = page.getByRole("button", { name: /account menu/i });
  await expect(account).toBeVisible();
  const expiry = () => page.evaluate(() => JSON.parse(localStorage.getItem("a4ai.auth.token") ?? "null")?.expires_at);
  const originalExpiry = await expiry();

  // Move the browser and mock token issuer together, beyond the old two-hour timeout.
  a.clockOffsetMs = 401 * 24 * 60 * 60 * 1000;
  await page.clock.fastForward(a.clockOffsetMs);
  await expect.poll(expiry).toBeGreaterThan(originalExpiry);
  expect(a.body("auth/token")?.refresh_token).toBe("r1");
  expect(a.count("auth/logout")).toBe(0);
  await page.reload();
  await expect(account).toBeVisible();

  await account.click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(a.count("auth/logout")).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("a4ai.auth.token"))).toBeNull();
});

for (const [staff, text] of [["none", "asha@school.in is not on the a4ai teacher list"], ["verify", "Confirm that this email is yours first"], ["other_login", "another sign-in method"]] as const) {
  test(`teacher password, server says "${staff}" → signed out, back on the teacher form`, async ({ page }) => {
    const a = new Auth({ staff });
    await a.install(page);
    await password(page, "teacher");
    await expect(page.locator("#login-error")).toContainText(text);
    await expect(page).toHaveURL(/\/login\?as=teacher$/);
    expect(a.count("auth/logout")).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("a4ai.auth.token"))).toBeNull();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?as=teacher$/);
  });
}

test("wrong password stays on the form", async ({ page }) => {
  await new Auth({ wrongPassword: true }).install(page);
  await password(page, "teacher");
  await expect(page.locator("#login-error")).toHaveText("Wrong email or password. Try again.");
});

test("Google as teacher: listed → dashboard", async ({ page }) => {
  const a = new Auth({ staff: "teacher", role: null });
  await a.install(page);
  await page.goto("/login?as=teacher");
  await tab(page, "Google").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(a.count("rpc/get_my_access")).toBe(1);
});

test("Google as teacher: a new, unlisted account is refused and never becomes a teacher", async ({ page }) => {
  const a = new Auth({ staff: "none", role: null, email: "copycat@rival.in" });
  await a.install(page);
  await page.goto("/login?as=teacher");
  await tab(page, "Google").click();
  await expect(page.locator("#login-error")).toContainText("copycat@rival.in is not on the a4ai teacher list");
  expect(a.count("auth/logout")).toBe(1);
  expect(a.role).toBeNull();
});

test("Google as student: a new account becomes a student", async ({ page }) => {
  const a = new Auth({ staff: "none", role: null });
  await a.install(page);
  await page.goto("/login?as=student");
  await tab(page, "Google").click();
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  expect(a.role).toBe("student");
  expect(a.count("auth/logout")).toBe(0);
});

test("first-time teacher: after a failed password, a sign-in link by email, only for listed emails", async ({ page }) => {
  const a = new Auth({ wrongPassword: true });
  await a.install(page);
  await page.goto("/login?as=teacher");
  const link = page.getByRole("button", { name: "Email me a sign-in link" });
  await expect(link).toHaveCount(0);
  await password(page, "teacher", "someone@rival.in");
  await expect(page.locator("#login-error")).toHaveText("Wrong email or password. Try again.");
  await link.click();
  await expect(page.locator("#login-error")).toContainText("not on the a4ai teacher list");
  expect(a.count("auth/otp")).toBe(0);
  await password(page, "teacher", "Asha@school.in");
  await link.click();
  await expect(page.getByText("We sent a sign-in link to")).toBeVisible();
  expect(a.body("auth/otp")).toMatchObject({ email: "asha@school.in", create_user: true });
});

test("already signed in with an old self-made teacher account: every teacher page closes, no redirect loop", async ({ page }) => {
  const a = new Auth({ staff: "none", role: "teacher", signedIn: true });
  await a.install(page);
  for (const path of ["/dashboard", "/institute", "/dashboard/test-generator", "/dashboard/test-builder", "/dashboard/analytics", "/contests/create",
    "/contests/mine", "/students", "/join-institute", "/teacher/community-quiz/new", "/login", "/login?as=teacher", "/signup?role=teacher", "/select-role"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/student\/dashboard$/);
  }
  await expect(page.getByRole("navigation", { name: "Main" }).or(page.getByLabel("Open menu")).first()).toBeVisible();
  expect(a.count("auth/logout")).toBe(0);
});

test("visitor opens a teacher tool → teacher login → back to that tool", async ({ page }) => {
  await new Auth({ staff: "teacher" }).install(page);
  await page.goto("/dashboard/test-generator?tab=check");
  await expect(page).toHaveURL(/\/login\?as=teacher$/);
  await tab(page, "Google").click();
  await expect(page).toHaveURL(/\/dashboard\/test-generator\?tab=check/);
});

test("signup is for students only", async ({ page }) => {
  const a = new Auth({ staff: "none", role: null });
  await a.install(page);
  for (const r of ["teacher", "institute"]) {
    await page.goto(`/signup?role=${r}`);
    await expect(page).toHaveURL(/\/login\?as=teacher$/);
  }
  await page.goto("/signup");
  await page.getByRole("button", { name: /Teacher account/ }).click();
  await expect(page).toHaveURL(/\/login\?as=teacher$/);
  await page.goto("/signup");
  await page.getByRole("button", { name: /Student account/ }).click();
  await page.getByLabel("Full Name").fill("Ravi");
  await page.getByLabel("Email", { exact: true }).fill("ravi@home.in");
  await page.locator("#signup-password").fill("secret-123");
  await page.locator("#signup-confirm").fill("secret-123");
  await page.locator("#acceptTerms").click();
  await page.waitForTimeout(900);
  await page.getByRole("button", { name: "Sign Up", exact: true }).click();
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  expect(a.body("auth/signup")).toMatchObject({ data: { role: "student" } });
});

test("before migration 72 (no staff_access): teachers and students sign in as today", async ({ page }) => {
  await new Auth({ role: "teacher" }).install(page);
  await password(page, "teacher");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("access check down: Retry, not a wrong dashboard", async ({ page }) => {
  const a = new Auth({ staff: "teacher", accessDown: true });
  await a.install(page);
  await password(page, "teacher");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 20_000 });
  a.o.accessDown = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("fits every screen, no sideways scroll", async ({ page }) => {
  await new Auth().install(page);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/login", "/login?as=teacher", "/login?as=student", "/signup"]) {
      await page.goto(path);
      await expect(page.locator("main h1")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} @ ${width}`).toBeLessThanOrEqual(0);
      if (process.env.LOGIN_SHOTS && (width === 390 || width === 1440)) await page.screenshot({ path: `${process.env.LOGIN_SHOTS}/${path.replace(/\W+/g, "_")}_${width}.png` });
    }
  }
});

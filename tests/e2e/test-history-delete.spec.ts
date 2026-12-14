// Teacher dashboard → Test History → ⋯ → Delete test. Supabase + the FastAPI backend are mocked in the browser.
// Checks: the teacher is asked twice before anything is sent, Cancel / "No, keep it" send nothing, a delete calls
// DELETE /api/v1/test-generator/test/{id} with the teacher's token and removes the row, a blocked delete (409) shows
// the server's reason and keeps the row, and drafts can be deleted too.
import { test, expect, type Page, type Route } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const INST = "inst-1", USER = "user-t1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "teacher.ece2@msit.a4ai.in", user_metadata: { full_name: "Priya Sharma" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
const access = { institute_id: INST, institute_name: "MSIT", primary_role: "teacher", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] };

const SAVED = { id: "11111111-1111-4111-8111-111111111111", exam_title: "Electricity Unit Test", board: "CBSE", class_grade: "10", subject: "Science", status: "saved", total_questions: 12, total_marks: 40, created_at: "2026-12-01T09:00:00Z" };
const DRAFT = { id: "22222222-2222-4222-8222-222222222222", exam_title: "Draft Algebra Quiz", board: "CBSE", class_grade: "9", subject: "Mathematics", status: "draft", total_questions: 5, total_marks: 10, created_at: "2026-11-30T09:00:00Z" };

type Reply = { status: number; body: object };
class Mocks {
  deletes: { id: string; auth: string | undefined }[] = [];
  constructor(private reply: Reply = { status: 200, body: { success: true, message: "Test deleted." } }) {}

  async install(page: Page) {
    await page.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session)]);
    await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
    await page.route(`${MOCK}/**`, (route) => this.supabase(route));
    await page.route("**/api/v1/test-generator/test/*", (route) => this.backend(route));
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  private supabase(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/v1/user")) return this.json(route, user);
    if (url.pathname.startsWith("/auth/")) return this.json(route, {});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    const table = url.pathname.replace("/rest/v1/", "");
    if (table === "rpc/get_my_access") return this.json(route, [access]);
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "*/0" }, body: "" });
    if (table === "tests") return this.json(route, [SAVED, DRAFT]);
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    return this.json(route, one ? {} : []);
  }

  private backend(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (req.method() !== "DELETE") return this.json(route, { detail: "Not Found" }, 404);
    this.deletes.push({ id: new URL(req.url()).pathname.split("/").pop()!, auth: req.headers()["authorization"] });
    return this.json(route, this.reply.body, this.reply.status);
  }
}

async function openHistory(page: Page, m: Mocks) {
  await m.install(page);
  await page.goto("/dashboard?tab=tests");
  await expect(page.getByRole("heading", { name: "Test History" })).toBeVisible({ timeout: 30_000 });
  await expect(row(page, SAVED.exam_title)).toBeVisible();
}

const row = (page: Page, title: string) =>
  page.getByTestId("test-row").filter({ has: page.getByRole("heading", { name: title }) });

async function openDelete(page: Page, title: string) {
  await row(page, title).getByTestId("test-more").click();
  await page.getByTestId("test-delete").click();
  return page.getByTestId("delete-test-dialog");
}

test("asks twice, then deletes with the teacher's token and removes the row", async ({ page }) => {
  const m = new Mocks();
  await openHistory(page, m);

  // first prompt → Cancel: nothing sent, row stays
  let dialog = await openDelete(page, SAVED.exam_title);
  await expect(dialog).toContainText("Delete this test?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // second prompt → "No, keep it": still nothing sent
  dialog = await openDelete(page, SAVED.exam_title);
  await dialog.getByTestId("delete-test-next").click();
  await expect(dialog).toContainText("Are you sure?");
  await expect(dialog).toContainText("all its 12 questions");
  await expect(dialog).toContainText("permanently deleted");
  await dialog.getByRole("button", { name: "No, keep it" }).click();
  await expect(dialog).toBeHidden();
  expect(m.deletes).toHaveLength(0);
  await expect(row(page, SAVED.exam_title)).toBeVisible();

  // both prompts confirmed → one DELETE, row gone, the other test stays
  dialog = await openDelete(page, SAVED.exam_title);
  await dialog.getByTestId("delete-test-next").click();
  await dialog.getByTestId("delete-test-confirm").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`"${SAVED.exam_title}" deleted.`)).toBeVisible();
  await expect(row(page, SAVED.exam_title)).toHaveCount(0);
  await expect(row(page, DRAFT.exam_title)).toBeVisible();
  expect(m.deletes).toEqual([{ id: SAVED.id, auth: `Bearer ${jwt}` }]);
});

test("a blocked delete (409) shows the server's reason and keeps the test", async ({ page }) => {
  const reason = "This test is shared as an online quiz. Deleting it would also delete the quiz and the students' attempts, so it was not deleted.";
  const m = new Mocks({ status: 409, body: { detail: reason } });
  await openHistory(page, m);

  const dialog = await openDelete(page, SAVED.exam_title);
  await dialog.getByTestId("delete-test-next").click();
  await dialog.getByTestId("delete-test-confirm").click();
  await expect(page.getByText(reason)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(row(page, SAVED.exam_title)).toBeVisible();
  expect(m.deletes).toHaveLength(1);
});

test("a server error keeps the dialog open so the teacher can retry", async ({ page }) => {
  const m = new Mocks({ status: 500, body: { detail: "Delete failed. Please try again." } });
  await openHistory(page, m);

  const dialog = await openDelete(page, SAVED.exam_title);
  await dialog.getByTestId("delete-test-next").click();
  await dialog.getByTestId("delete-test-confirm").click();
  await expect(page.getByText("Delete failed. Check your connection and try again.")).toBeVisible();
  await expect(dialog).toContainText("Are you sure?");
  await expect(dialog.getByTestId("delete-test-confirm")).toBeEnabled();   // can retry
  // the open dialog hides the page from the accessibility tree: close it, then the row is still there
  await dialog.getByRole("button", { name: "No, keep it" }).click();
  await expect(row(page, SAVED.exam_title)).toBeVisible();
});

test("a draft can be deleted too (menu has Delete, no Checking Link)", async ({ page }) => {
  const m = new Mocks();
  await openHistory(page, m);

  await row(page, DRAFT.exam_title).getByTestId("test-more").click();
  await expect(page.getByRole("menuitem", { name: /Checking Link/ })).toHaveCount(0);
  await page.getByTestId("test-delete").click();
  const dialog = page.getByTestId("delete-test-dialog");
  await dialog.getByTestId("delete-test-next").click();
  await dialog.getByTestId("delete-test-confirm").click();
  await expect(row(page, DRAFT.exam_title)).toHaveCount(0);
  expect(m.deletes.map((d) => d.id)).toEqual([DRAFT.id]);
});

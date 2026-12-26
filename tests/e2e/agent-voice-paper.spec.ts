// "Bolo aur paper ban jaye" (contract 1.6) against the in-browser MOCK adapter (playwright.agent-mock.config.ts):
// a paper request -> blueprint card (draft_id + needs_confirmation) -> NO paper until the teacher presses the confirm
// button -> paper preview (saved, test_id) -> "Edit and download" -> /dashboard/test-generator?tab=ai&test=<id> with the
// saved paper open in the editor. Run for the three panel languages (the confirm button text differs).
// GET /api/v1/test-generator/test/{id} (the saved rows) is answered here; the agent itself is the mock adapter.
import { test, expect, type Page } from "@playwright/test";

if (process.env.PW_CHROMIUM_PATH) test.use({ launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } });
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

const MOCK = "http://mock.supabase.local";
const USER = "user-t1";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", aud: "authenticated", exp })}.sig`;
const user = { id: USER, aud: "authenticated", role: "authenticated", email: "teacher.ece2@msit.a4ai.in", user_metadata: { full_name: "Priya Sharma" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
const session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
const access = { institute_id: "inst-1", institute_name: "MSIT", primary_role: "teacher", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: ["b-1"] };

// Each language sends its own sentence: class 10, Maths, chapter 3, 20 questions, medium. The mock agent reads all three
// (src/lib/agent/mockPaperRequest.ts); the blueprint it shows is checked in the panel language (header + section rows).
const CHAPTER = "Pair of Linear Equations in Two Variables";
const LANGS = [
  { lang: "hinglish", ask: "class 10 maths ka teesra chapter, 20 question ka medium paper bana do", head: [`Ch 3 · ${CHAPTER}`, "20 sawaal", "Medium", "50 marks"],
    confirm: "Haan, paper banao", bubble: "Haan, paper banao", edit: "Edit karke download karein" },
  { lang: "en", ask: "Make a Class 10 Maths paper: Chapter 3, 20 questions, medium difficulty", head: [`Ch 3 · ${CHAPTER}`, "20 questions", "Medium", "50 marks"],
    confirm: "Yes, make the paper", bubble: "Yes, make the paper", edit: "Edit and download" },
  { lang: "hi", ask: "दसवीं कक्षा गणित अध्याय तीन, बीस प्रश्न, मध्यम कठिनाई का पेपर बनाओ", head: [`अध्याय 3 · ${CHAPTER}`, "20 सवाल", "मध्यम", "50 अंक"],
    confirm: "हाँ, पेपर बनाइए", bubble: "हाँ, पेपर बनाइए", edit: "एडिट करके डाउनलोड करें" },
] as const;

const savedPaper = (id: string) => ({
  id, teacher_id: USER, exam_title: "Trigonometry — Unit Test", board: "CBSE", class_grade: "10", subject: "Mathematics",
  status: "saved", total_questions: 2, total_marks: 4, request_payload: { document_type: "test" },
  questions: [
    { id: "sq1", test_id: id, position: 1, text: "The value of tan 45 degrees is", options: ["0", "1", "2", "3"], correct_answer: "B", explanation: "", marks: 1, difficulty: "medium", chapter: "Introduction to Trigonometry", topic: null, format: "mcq", section: "A", validation_status: "verified" },
    { id: "sq2", test_id: id, position: 2, text: "Prove that sin squared plus cos squared is 1", options: [], correct_answer: "Identity", explanation: "", marks: 3, difficulty: "medium", chapter: "Introduction to Trigonometry", format: "short_answer", section: "B", validation_status: "needs_review" },
  ],
});

async function install(page: Page, lang: string) {
  const testGets: string[] = [];
  await page.addInitScript(([s, l]) => {
    localStorage.setItem("a4ai.auth.token", s);
    localStorage.setItem("a4ai.agent.lang", l);
    (window as unknown as { __AGENT_MOCK_LATENCY__: number }).__AGENT_MOCK_LATENCY__ = 40;
  }, [JSON.stringify(session), lang]);
  await page.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());
  await page.route(`${MOCK}/**`, (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (url.pathname.startsWith("/auth/v1/user")) return json(user);
    if (url.pathname.startsWith("/auth/")) return json({});
    if (url.pathname.startsWith("/storage/")) return route.fulfill({ status: 404, headers: cors, body: "" });
    if (url.pathname === "/rest/v1/rpc/get_my_access") return json([access]);
    if (req.method() === "HEAD") return route.fulfill({ status: 200, headers: { ...cors, "content-range": "*/0" }, body: "" });
    return json((req.headers()["accept"] || "").includes("vnd.pgrst.object") ? {} : []);
  });
  await page.route("**/api/v1/test-generator/test/*", (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const id = new URL(req.url()).pathname.split("/").pop()!;
    testGets.push(id);
    return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(savedPaper(id)) });
  });
  return testGets;
}

async function expectSavedPaperOpen(page: Page) {
  await expect(page.getByText("Prove that sin squared plus cos squared is 1").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Trigonometry — Unit Test").first()).toBeVisible();
}

const chat = (page: Page) => page.getByTestId("agent-chat-page");

for (const L of LANGS) {
  test(`voice paper (${L.lang}): blueprint, no paper before confirm, confirm, Edit opens the saved paper`, async ({ page }) => {
    const testGets = await install(page, L.lang);
    await page.goto("/dashboard?tab=agent");
    await expect(page.getByTestId("agent-workspace")).toBeVisible({ timeout: 30_000 });
    const input = chat(page).getByRole("combobox");
    await input.fill(L.ask);
    await input.press("Enter");

    // 1. the blueprint card, with the confirm button in the panel language
    const blueprint = chat(page).getByTestId("blueprint");
    await expect(blueprint).toBeVisible({ timeout: 30_000 });
    // what the request named is in the card: Class 10 Mathematics, chapter 3, 20 questions, medium, 10 + 5 + 5 questions = 50 marks
    await expect(blueprint.locator("header h4")).toHaveText("Blueprint · Class 10 Mathematics");
    for (const piece of L.head) await expect(blueprint.locator("header p")).toContainText(piece);
    for (const [sec, n] of [["A", "10"], ["B", "5"], ["C", "5"]]) await expect(blueprint.getByLabel(`Section ${sec} questions`)).toHaveValue(n);
    await expect(blueprint.getByTestId("blueprint-total")).toContainText("Total 50 / 50");
    const confirm = blueprint.getByRole("button", { name: L.confirm });
    await expect(confirm).toBeEnabled();
    // 2. nothing is generated before the click: no paper, no navigation, no saved-paper request
    await page.waitForTimeout(1500);
    await expect(chat(page).getByTestId("paper-preview")).toHaveCount(0);
    expect(page.url()).not.toContain("test-generator");
    expect(testGets).toEqual([]);

    // 3. confirm: the bubble shows the button text; the saved paper arrives and the live stream opens it in the editor
    await confirm.click();
    await expect(chat(page).getByTestId("msg-user-text").last()).toHaveText(L.bubble);
    await expect(blueprint.getByRole("button", { name: L.confirm })).toHaveCount(0); // a second tap is not possible
    await expect(page).toHaveURL(/\/dashboard\/test-generator\?tab=ai&test=[0-9a-f-]{36}$/, { timeout: 60_000 });
    const id = new URL(page.url()).searchParams.get("test")!;
    await expectSavedPaperOpen(page);
    expect(testGets).toContain(id);

    // 4. back in the chat the paper is a preview of a saved paper (replay never navigates): "Edit and download" opens it again
    testGets.length = 0;
    await page.goBack();
    await expect(page.getByTestId("agent-workspace")).toBeVisible({ timeout: 30_000 });
    const paper = chat(page).getByTestId("paper-preview");
    await expect(paper).toBeVisible({ timeout: 30_000 });
    await expect(paper.getByTestId("paper-live-hint")).toBeVisible();
    await expect(paper.getByTestId("paper-draft-badge")).toHaveCount(0); // a saved paper is not a "Draft"
    expect(page.url()).not.toContain("test-generator");
    await paper.getByRole("button", { name: L.edit }).click();
    await expect(page).toHaveURL(new URL(`/dashboard/test-generator?tab=ai&test=${id}`, page.url()).href);
    await expectSavedPaperOpen(page);
    expect(testGets).toContain(id);
  });
}

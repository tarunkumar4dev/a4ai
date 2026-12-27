// "Book a demo" (/contact) end to end. The page talks to the real book-demo handler (supabase/functions/book-demo) with
// an in-memory table and mailbox: no live DB, no mail is sent.
import { test, expect, type Page } from "@playwright/test";
import { createHandler, type Booking, type Mail } from "../../supabase/functions/book-demo/handler";
import { openDays, slotLabel, slotsOn, timeLabel } from "../../supabase/functions/book-demo/rules";

const SHOTS = process.env.DEMO_SHOTS;

async function install(page: Page, o: { mailDown?: boolean; missing?: boolean; booked?: string[] } = {}) {
  const rows: Booking[] = [];
  const mails: Mail[] = [];
  const booked = o.booked ?? [];
  const handle = createHandler({
    now: () => Date.now(), origins: ["*"], to: "a4ai.team@gmail.com",
    taken: async () => [...booked, ...rows.flatMap((r) => r.slot_at ?? [])],
    recent: async () => 0,
    insert: async (row) => { if (row.slot_at && booked.includes(row.slot_at)) return "taken"; rows.push(row); return { id: "1" }; },
    mailed: async () => undefined,
    send: async (m) => { if (o.mailDown) throw new Error("down"); mails.push(m); },
  });
  await page.route((u) => u.hostname !== "localhost", async (route) => {
    const req = route.request();
    if (!req.url().endsWith("/book-demo")) return route.abort();
    if (o.missing) return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "{}" });
    const res = await handle(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined }));
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: res.status === 204 ? "" : await res.text() });
  });
  return { rows, mails, booked };
}
const topic = (page: Page, name: string) => page.locator("form button[aria-pressed]").filter({ hasText: name });
const time = (page: Page, iso: string) => page.getByRole("button", { name: timeLabel(iso), exact: true });
async function details(page: Page) {
  await page.getByLabel("Your name").fill("Asha Rao");
  await page.getByLabel("School or institute").fill("Green Valley School");
  await page.getByRole("textbox", { name: "Email" }).fill("asha@school.in");
  await page.getByLabel("Phone or WhatsApp").fill("98765 43210");
}
const next = () => slotsOn(openDays(Date.now())[1], Date.now());

test("pick topics and a time: the pass fills in, the team gets the mail, the visitor can add it to a calendar", async ({ page }) => {
  const db = await install(page);
  await page.goto("/contact");
  await topic(page, "Test papers").click();
  await topic(page, "Answer copy checking").click();
  await expect(page.getByTestId("pass-agenda").getByRole("listitem")).toHaveText([/Hello.*0 to 3 min/, /Test papers.*3 to 14 min/, /Answer copy checking.*14 to 25 min/, /questions.*25 to 30 min/]);
  const slot = next()[12];
  await page.getByRole("group", { name: "Day" }).getByRole("button").nth(1).click();
  await time(page, slot).click();
  await expect(page.getByTestId("pass-time")).toHaveText(`${timeLabel(slot)} IST`);
  await details(page);
  await page.getByRole("button", { name: "Confirm my demo" }).click();
  await expect(page.getByRole("heading", { name: "Your demo is booked." })).toBeFocused();
  await expect(page.getByText(slotLabel(slot))).toBeVisible();
  expect(db.rows[0]).toMatchObject({ slot_at: slot, topics: ["tests", "checking"], phone: "9876543210" });
  expect(db.mails.map((m) => m.to)).toEqual(["a4ai.team@gmail.com", "asha@school.in"]);
  await expect(page.getByText(/emailed the details to asha@school\.in\. The joining link will come there/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Add to Google Calendar" })).toHaveAttribute("href", /calendar\.google\.com.*dates=\d{8}T\d{6}Z/);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Other calendar" }).click()]);
  expect(file.suggestedFilename()).toBe("a4ai-demo.ics");
});

test("missing details are named at the field; nothing is sent", async ({ page }) => {
  const db = await install(page);
  await page.goto("/contact");
  await page.getByRole("button", { name: "Confirm my demo" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pick a time" })).toBeVisible();
  await page.getByRole("button", { name: /Contact me first/ }).click();
  await page.getByRole("button", { name: "Send my request" }).click();
  await expect(page.getByLabel("Your name")).toBeFocused();
  await expect(page.getByText("Enter a valid email.")).toBeVisible();
  await expect(page.getByText("Enter a valid phone number.")).toBeVisible();
  expect(db.rows).toHaveLength(0);
  await details(page);
  await expect(page.getByText("Enter a valid email.")).toBeHidden();
  await page.getByRole("button", { name: "Send my request" }).click();
  await expect(page.getByRole("heading", { name: "We've got your request." })).toBeVisible();
  expect(db.rows[0].slot_at).toBeNull();
});

test("booked times are not offered; a time taken meanwhile asks for another and keeps the form", async ({ page }) => {
  const [first, second, third] = slotsOn(openDays(Date.now())[1], Date.now());
  const db = await install(page, { booked: [first] });
  await page.goto("/contact");
  await page.getByRole("group", { name: "Day" }).getByRole("button").nth(1).click();
  await expect(time(page, second)).toBeVisible();
  await expect(time(page, first)).toHaveCount(0);
  await time(page, second).click();
  await details(page);
  db.booked.push(second); // somebody else is faster
  await page.getByRole("button", { name: "Confirm my demo" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Someone just booked this time" })).toBeVisible();
  await expect(time(page, second)).toHaveCount(0);
  await expect(page.getByLabel("Your name")).toHaveValue("Asha Rao");
  await time(page, third).click();
  await page.getByRole("button", { name: "Confirm my demo" }).click();
  await expect(page.getByRole("heading", { name: "Your demo is booked." })).toBeVisible();
});

test("at most 4 topics", async ({ page }) => {
  await install(page);
  await page.goto("/contact");
  for (const t of ["Test papers", "Student analytics", "Live contests", "Assignments"]) await topic(page, t).click();
  await expect(topic(page, "Attendance & marks")).toBeDisabled();
  await topic(page, "Live contests").click();
  await expect(topic(page, "Attendance & marks")).toBeEnabled();
});

test("mail down: booked, and asked to write to us; function missing: the filled form can go by email", async ({ page }) => {
  await install(page, { mailDown: true });
  await page.goto("/contact");
  await page.getByRole("button", { name: /Contact me first/ }).click();
  await details(page);
  await page.getByRole("button", { name: "Send my request" }).click();
  await expect(page.getByRole("link", { name: "Send it to us by email" })).toHaveAttribute("href", /^mailto:a4ai\.team@gmail\.com.*Green%20Valley/);

  await page.unrouteAll();
  await install(page, { missing: true });
  await page.goto("/contact");
  await page.getByRole("button", { name: /Contact me first/ }).click();
  await details(page);
  await page.getByRole("button", { name: "Send my request" }).click();
  await expect(page.getByText("We couldn't save your booking.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Or send it by email" })).toHaveAttribute("href", /98765%2043210/);
  await expect(page.getByLabel("Your name")).toHaveValue("Asha Rao");
});

test("teacher login: one line with a Book Demo button that opens the page", async ({ page }) => {
  await install(page);
  await page.goto("/login?as=teacher");
  await expect(page.getByText("Only teachers added by a4ai can sign in.")).toBeVisible();
  await expect(page.getByText(/sign-in link/)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/login-teacher.png`, fullPage: true });
  await page.getByRole("link", { name: "Book Demo" }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("30-minute demo");
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await install(page);
    await page.goto("/contact");
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/empty-${width}.png`, fullPage: true });
    await topic(page, "Answer copy checking").click();
    await topic(page, "Attendance & marks").click();
    await topic(page, "Student analytics").click();
    await page.getByRole("group", { name: "Day" }).getByRole("button").nth(1).click();
    await time(page, next()[13]).click();
    await details(page);
    expect(await wide()).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/filled-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "Confirm my demo" }).click();
    await expect(page.getByRole("heading", { name: "Your demo is booked." })).toBeVisible();
    expect(await wide()).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/done-${width}.png`, fullPage: true });
  });
}

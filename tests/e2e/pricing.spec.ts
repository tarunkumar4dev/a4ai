// /pricing: the ready plans stay as they were; "Custom plan" adds up a monthly price as the visitor sets it.
import { expect, test, type Page } from "@playwright/test";

const total = (page: Page) => page.getByTestId("plan-total");
const line = (page: Page, id: string) => page.getByTestId(`line-${id}`);
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.route("http://mock.supabase.local/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
});

test("ready plans keep their prices and links", async ({ page }) => {
  await page.goto("/pricing");
  for (const price of ["₹0", "₹199", "₹299"]) await expect(page.getByText(price, { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Institutes" }).click();
  for (const price of ["₹1,499", "₹2,499", "₹3,499"]) await expect(page.getByText(price, { exact: true }).first()).toBeVisible();
  await page.getByRole("switch", { name: "Yearly billing" }).click();
  await expect(page.getByText("₹14,990", { exact: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Teachers" }).click();
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(page).toHaveURL(/\/payment\?plan=starter&cycle=yearly/);
});

test("custom plan: every control changes the total", async ({ page }) => {
  await page.goto("/pricing");
  await page.getByRole("tab", { name: "Custom plan" }).click();
  await expect(total(page)).toContainText("₹309"); // 10 × 2 + 120 × 2 + attendance 49

  await page.getByText("CBSE pattern").click();
  await expect(line(page, "papers")).toContainText("₹50");
  await page.getByRole("button", { name: "More: Test papers a month" }).click();
  await expect(line(page, "papers")).toContainText("11 × ₹5");
  await page.getByRole("slider", { name: "Answer sheets a month" }).press("End");
  await expect(line(page, "sheets")).toContainText("600 × ₹2");
  await box(page, "Answer sheets a month").fill("750"); // past the end of the slider
  await page.getByText("Advanced", { exact: true }).click();
  await expect(line(page, "sheets")).toContainText("₹3,000");

  await expect(line(page, "agent")).toContainText("Off");
  await page.getByRole("switch", { name: "Personal AI agent" }).click();
  await box(page, "Agent questions a month").fill("31");
  await expect(line(page, "agent")).toContainText("₹0.75");
  await page.getByRole("switch", { name: /^Attendance/ }).click();
  await expect(line(page, "addons")).toContainText("Off");
  await expect(total(page)).toContainText("₹3,055.75"); // 55 + 3,000 + 0.75

  await page.getByRole("button", { name: "Exam month" }).click();
  await expect(total(page)).toContainText("₹1,325.75"); // 25 × 5 + 300 × 4 + 0.75
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(total(page)).toContainText("₹309");
});

test("teacher and institute are separate plans; fees only for institutes; class size fills the sheets", async ({ page }) => {
  await page.goto("/pricing?plan=custom");
  await expect(page.getByRole("switch", { name: /^Fees Management/ })).toHaveCount(0);
  await page.getByText("Institute", { exact: true }).click();
  await page.getByRole("switch", { name: /^Fees Management/ }).click();
  await expect(line(page, "addons")).toContainText("₹248");
  await page.getByRole("button", { name: /Work it out from your class size/ }).click();
  await box(page, "Students").fill("300");
  await box(page, "Tests each student writes a month").fill("2");
  await page.getByRole("button", { name: "Use 600 sheets" }).click();
  await expect(line(page, "sheets")).toContainText("600 × ₹2");
  await page.getByText("Individual teacher", { exact: true }).click();
  await expect(total(page)).toContainText("₹309");
  await page.getByText("Institute", { exact: true }).click();
  await expect(line(page, "sheets")).toContainText("600 × ₹2");
});

test("the plan survives refresh, goes to the contact form, and Back returns to it", async ({ page }) => {
  await page.goto("/pricing?plan=custom&for=institute&papers=40&paper=cbse&sheets=600&check=advanced&agent=200&features=attendance.fees");
  await expect(total(page)).toContainText("₹2,975.50");
  await box(page, "Test papers a month").fill("41");
  await expect(page).toHaveURL(/papers=41/);
  await page.reload();
  await expect(total(page)).toContainText("₹2,980.50");
  await box(page, "Test papers a month").fill("42");
  await page.getByRole("button", { name: "Get this plan" }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByLabel("Type")).toHaveValue("Institute");
  await expect(page.getByLabel("Message")).toHaveValue(/Test papers: 42 × ₹5[\s\S]*Estimated total: ₹2,985\.50 \/ month/);
  await page.goBack();
  await expect(total(page)).toContainText("₹2,985.50");
});

test("nothing picked: no price to ask for; the estimate downloads as a PDF", async ({ page }) => {
  await page.goto("/pricing?plan=custom&papers=0&sheets=0&features=");
  await expect(total(page)).toContainText("₹0");
  await expect(page.getByRole("button", { name: "Get this plan" })).toBeDisabled();
  await page.getByRole("button", { name: "Regular" }).click();
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download estimate" }).click()]);
  expect(pdf.suggestedFilename()).toBe("a4ai-custom-plan.pdf");
});

for (const width of [320, 390, 768, 1024, 1366]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/pricing", "/pricing?plan=custom&for=institute&agent=200&sheets=50000&check=advanced"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
  });
}

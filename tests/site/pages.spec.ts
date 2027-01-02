// What must not disappear from the public pages: their sections, the navigation and the footer.
// A change here is a visible change — update this file in the same pull request and list it in the description.
import { expect, test } from "@playwright/test";
import { offline } from "./mock";

const SECTIONS: Record<string, string[]> = {
  "/": [
    "You teach.", "Create exam-ready papers in minutes.", "Spend time teaching, not typing question papers.",
    "Everything you need for your teaching workflow", "How It Works", "Tailored for every educational setting",
    "Institutes across India teach with a4ai", "What Educators Say", "Frequently Asked Questions",
    "Ready to save hours on paper-setting?",
  ],
  "/features": [
    "Everything you teach with, in one place", "Create exam-ready test papers", "Check handwritten copies with AI",
    "Collect assignments with one link", "Attendance and the academic calendar", "See how each class is doing",
    "Live contests and quizzes", "Run a whole institute",
  ],
  "/pricing": ["Test papers in 10 seconds.", "Want something different?", "Frequently Asked Questions"],
  "/about": ["Building Better Tools for Education", "Give teachers their time back", "The people behind a4ai",
    "Institutes across India teach with a4ai", "Try a4ai in your next class"],
  "/contact": ["Build your own 30-minute demo.", "What should we show you?", "When suits you?", "Who are we meeting?"],
  "/login": ["Welcome to a4ai!"],
};

const NAV = [["Home", "/"], ["AI Tools", "/#ai-tools"], ["Features", "/features"], ["Pricing", "/pricing"],
  ["Resources", "/resources"], ["About", "/about"]];

const FOOTER = ["/dashboard/test-generator", "/dashboard/test-generator?tab=check", "/features", "/pricing", "/docs",
  "/help", "/blog", "/faq", "/about", "/careers", "/contact", "/terms", "/privacy", "/cookies"];

test.beforeEach(({ page }) => offline(page));

for (const [path, headings] of Object.entries(SECTIONS)) {
  for (const width of [360, 1440]) {
    test(`${path} at ${width}px: sections, navigation, footer`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);

      for (const text of headings) await expect(page.locator("h1, h2").filter({ hasText: text }).first()).toBeVisible();

      if (width < 1024) await page.getByRole("button", { name: "Toggle Navigation Menu" }).click();
      for (const [name, href] of NAV) {
        await expect(page.locator(`a[href="${href}"]:visible`).filter({ hasText: name }).first()).toBeVisible();
      }

      if (path !== "/login") {
        for (const href of FOOTER) await expect(page.locator(`footer a[href="${href}"]`).first()).toBeAttached();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
    });
  }
}

test("the navigation links go to their pages", async ({ page }) => {
  await page.goto("/");
  for (const [name, href] of NAV.filter(([, h]) => !h.includes("#") && h !== "/")) {
    await page.locator(`a[href="${href}"]:visible`).filter({ hasText: name }).first().click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.locator("h1").first()).toBeVisible();
  }
});

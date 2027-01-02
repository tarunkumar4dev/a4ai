// Full-page screenshots at 360px and 1440px. Baselines are made by CI (see .github/workflows/ci.yml): after an
// intended visual change, delete the affected files in tests/site/__screenshots__ and CI makes them again.
import { expect, test } from "@playwright/test";
import { offline } from "./mock";

test.skip(process.platform !== "linux" && !process.env.SITE_SCREENSHOTS, "baselines exist for the CI machine only");

for (const path of ["/", "/features", "/pricing", "/about", "/contact", "/login"]) {
  for (const width of [360, 1440]) {
    test(`${path} at ${width}px looks the same`, async ({ page }) => {
      await offline(page);
      await page.clock.setFixedTime(new Date("2027-01-04T10:00:00+05:30")); // dates on /contact and the footer
      await page.emulateMedia({ reducedMotion: "reduce" });                 // carousel paused, marquee still
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      // lazy images load only once they have been on screen
      for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += 600) {
        await page.evaluate(to => window.scrollTo(0, to), y);
        await page.waitForTimeout(60);
      }
      await page.evaluate(async () => {
        window.scrollTo(0, 0);
        await document.fonts.ready;
        // a lazy image that is not rendered (the marquee's hidden copy) never loads: waiting for it would hang
        await Promise.all([...document.images].filter(i => i.getClientRects().length).map(i => i.decode().catch(() => undefined)));
      });
      const name = `${path === "/" ? "home" : path.slice(1)}-${width}.png`;
      await expect(page).toHaveScreenshot(name, { fullPage: true, animations: "disabled", maxDiffPixels: 200 });
    });
  }
}

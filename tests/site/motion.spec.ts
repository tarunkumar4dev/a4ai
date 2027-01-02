// The website animates; the Play Store app (lite mode) and reduced-motion visitors do not.
import { expect, test, type Page } from "@playwright/test";
import { offline } from "./mock";

const APP_UA = "Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36";

const track = (page: Page) => page.locator(".a4-marquee-track");
const x = (page: Page) => track(page).evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41);
const css = (page: Page, prop: "animationName" | "animationDuration" | "animationPlayState") =>
  track(page).evaluate((el, p) => getComputedStyle(el)[p], prop);
/** What an element with a one-second transition really gets on this page. */
const transition = (page: Page) => page.evaluate(() => {
  const el = document.body.appendChild(document.createElement("div"));
  el.style.transition = "opacity 1s";
  const d = getComputedStyle(el).transitionDuration;
  el.remove();
  return d;
});
const logos = (page: Page) => page.getByRole("img", { name: / logo$/ });

test.beforeEach(({ page }) => offline(page));

test.describe("website", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
  });

  test("CSS animation is on", async ({ page }) => {
    await expect(page.locator("html")).not.toHaveClass(/a4-lite/);
    expect(await transition(page)).toBe("1s");
  });

  test("partner logos scroll, and stop while the pointer is on them", async ({ page }) => {
    const wrapper = page.locator(".a4-marquee");        // the moving track itself is never "stable"
    await wrapper.scrollIntoViewIfNeeded();
    expect(await css(page, "animationDuration")).toBe("32s");
    const before = await x(page);
    await expect.poll(() => x(page)).not.toBe(before);

    const box = (await wrapper.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => css(page, "animationPlayState")).toBe("paused");
    const held = await x(page);
    await page.waitForTimeout(500);
    expect(await x(page)).toBe(held);

    await page.mouse.move(0, 0);
    await expect.poll(() => css(page, "animationPlayState")).toBe("running");
  });

  test("the marquee leaves no gap on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 900 });
    await expect(track(page).locator("ul")).toHaveCount(2);
    const widths = await track(page).locator("ul").evaluateAll(lists => lists.map(l => l.getBoundingClientRect().width));
    expect(widths[0]).toBeGreaterThanOrEqual(2560 - 20);
    expect(widths[1]).toBeCloseTo(widths[0], 0);
  });

  test("the feature showcase advances on its own", async ({ page }) => {
    const selected = page.locator('[role="tab"][aria-selected="true"]').first();
    const first = await selected.textContent();
    await expect(selected).not.toHaveText(first!, { timeout: 8000 });
  });
});

async function still(page: Page) {
  await expect(logos(page)).toHaveCount(5);
  for (const logo of await logos(page).all()) {
    await logo.scrollIntoViewIfNeeded();
    const box = (await logo.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
}

test("reduced motion: the logos are a still wall with all of them in view", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  expect(await css(page, "animationName")).toBe("none");
  await expect(page.locator(".a4-marquee-dup")).toBeHidden();
  await still(page);
});

test.describe("Play Store app", () => {
  test.use({ userAgent: APP_UA, viewport: { width: 360, height: 800 } });

  test("no animation, and the logos are a still wall", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/a4-lite/);
    expect(await transition(page)).toBe("0s");
    await expect(page.locator(".a4-marquee, .a4-marquee-dup")).toHaveCount(0);
    await still(page);
  });
});

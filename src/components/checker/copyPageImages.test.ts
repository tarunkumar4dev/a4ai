import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderInOrder } from "./copyPageImages";

vi.mock("./copyCheckerApi", () => ({ signedUrls: vi.fn() }));

class Page {
  src = "";
  onload?: () => void;
  onerror?: () => void;
  removeAttribute() { this.src = ""; }
  constructor() { images.push(this); }
}

const images: Page[] = [];
beforeEach(() => {
  images.length = 0;
  vi.stubGlobal("Image", Page);
  vi.useFakeTimers();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("draws even out-of-order responses in page order, with bounded lookahead", async () => {
  const drawn: string[] = [];
  const urls = ["one", "two", "three", "four"];
  const done = renderInOrder(urls, (img, index) => drawn.push(index + img.src));
  expect(images).toHaveLength(3);
  images[2].onload!();
  images[1].onload!();
  await vi.advanceTimersByTimeAsync(1);
  expect(drawn).toEqual([]);
  expect(images).toHaveLength(3);
  images[0].onload!();
  await vi.advanceTimersByTimeAsync(1);
  images[3].onload!();
  await done;
  expect(drawn).toEqual(["0one", "1two", "2three", "3four"]);
  expect(vi.getTimerCount()).toBe(0);
});

it("stops pending loads on a failed page and propagates the failure", async () => {
  const draw = vi.fn();
  const done = renderInOrder(["a", "b", "c"], draw);
  images[1].onerror!();
  images[0].onload!();
  await expect(done).rejects.toThrow(/load a page/);
  expect(draw).toHaveBeenCalledTimes(1);
  expect(images[2].src).toBe("");
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels speculative image downloads when parent sharing is closed", async () => {
  const controller = new AbortController();
  const draw = vi.fn();
  const done = renderInOrder(["a", "b", "c", "d"], draw, controller.signal);
  controller.abort();
  await expect(done).rejects.toMatchObject({ name: "AbortError" });
  expect(draw).not.toHaveBeenCalled();
  expect(images.map(img => img.src)).toEqual(["", "", ""]);
  expect(vi.getTimerCount()).toBe(0);
});

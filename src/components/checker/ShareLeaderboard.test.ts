import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ShareLeaderboard from "./ShareLeaderboard";
import { rankSheets, type RankedRow } from "./leaderboardRanks";
import type { PosterOptions } from "./leaderboardPoster";
import type { CheckSheet } from "./copyCheckerApi";

const poster = vi.hoisted(() => ({ render: vi.fn(), fail: false }));
vi.mock("./leaderboardPoster", () => ({ renderLeaderboardPoster: (o: unknown) => poster.render(o) }));
vi.mock("@/hooks/useBackToClose", () => ({ useBackToClose: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const sheet = (id: string, name: string, marks: number, extra: Partial<CheckSheet> = {}): CheckSheet => ({
  id, session_id: "ck", student_id: `st-${id}`, student_name: name, roll_no: null, pages: [], status: "approved",
  ai_result: null, ai_marks: null, max_marks: 30, final_marks: marks, feedback: null, error: null, created_at: "", updated_at: "", ...extra,
} as CheckSheet);
const nameOf = (s: CheckSheet) => s.student_name;
/** 12 students: 30, 29, 28 ... 19 */
const SHEETS = Array.from({ length: 12 }, (_, i) => sheet(`s${i}`, `Student ${String.fromCharCode(65 + i)}`, 30 - i, i === 4 ? { grace_marks: 2 } : {}));
const rowsOf = (sheets = SHEETS) => rankSheets(sheets, 30, nameOf);

let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const calls = () => poster.render.mock.calls.map(c => c[0] as PosterOptions);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  poster.render.mockReset().mockImplementation(async () => new Blob(["png"], { type: "image/png" }));
  toast.success.mockReset();
  toast.error.mockReset();
  onClose.mockReset();
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:picture-${++n}`);
  URL.revokeObjectURL = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  for (const k of ["canShare", "share", "clipboard"]) delete (navigator as unknown as Record<string, unknown>)[k];
});

async function open(rows: RankedRow[] = rowsOf(), over: Partial<React.ComponentProps<typeof ShareLeaderboard>> = {}) {
  const render = (r: RankedRow[]) => act(async () => {
    root.render(React.createElement(ShareLeaderboard, { rows: r, nameOf, title: "Unit Test 2", meta: "Class 10 · Maths", batch: "10-A", onClose, ...over }));
  });
  await render(rows);
  // the picture is drawn by a module loaded on demand: wait for it to be asked (not a fixed sleep), then let it finish
  const end = Date.now() + 5000;
  while (!poster.render.mock.calls.length && Date.now() < end) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return render;
}
const button = (name: RegExp) => [...document.body.querySelectorAll("button")].find(b => name.test(b.textContent || b.getAttribute("aria-label") || ""))!;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const SHARE = /^\s*Share\s*$/;                                            // the label has an icon and a space before it
const stubShare = (can = true) => {
  const share = vi.fn(async () => {});
  Object.defineProperty(navigator, "canShare", { value: vi.fn(() => can), configurable: true });
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  return share;
};

it("draws the picture of a big class with the top ten first, and says who is in it", async () => {
  await open();
  expect(calls()).toHaveLength(1);
  const o = calls()[0];
  expect(o).toMatchObject({ title: "Unit Test 2", meta: "Class 10 · Maths", batch: "10-A", podium: 3 });
  expect(o).not.toHaveProperty("graceNote");                              // no footnote about grace on a picture parents see
  expect(o.rows).toHaveLength(10);
  expect(o.rows[0]).toMatchObject({ rank: 1, name: "Student A", marks: "30", max: 30, tied: false });
  expect(o.rows[4].marks).toBe("26");                                     // 26 final = 24 from the AI + 2 grace: one number
  for (const r of o.rows) expect(r.marks).not.toMatch(/\+|\*/);
  expect(o.chips).toEqual(["Top 10 of 12", "Class average 81.7%"]);        // the average of all 12, not only the ten shown
  expect(document.body.querySelector("img")!.getAttribute("src")).toBe("blob:picture-1");
});

it("offers the sizes that make sense and redraws when one is chosen", async () => {
  await open();
  const options = [...document.body.querySelectorAll('[role="group"] button')].map(b => b.textContent);
  expect(options).toEqual(["Top 3", "Top 10", "Everyone · 12"]);
  await click(button(/^Top 3$/));
  await flush();
  expect(calls().at(-1)!.rows).toHaveLength(3);
  expect(calls().at(-1)!.chips[0]).toBe("Top 3 of 12");
  expect(calls().at(-1)!.rows.map(r => r.marks)).toEqual(["30", "29", "28"]);
  await click(button(/Everyone/));
  await flush();
  expect(calls().at(-1)!.rows).toHaveLength(12);
  expect(calls().at(-1)!.chips[0]).toBe("12 checked");
  expect(URL.revokeObjectURL).toHaveBeenCalled();                         // the previous picture is let go
});

it("a small class has nothing to choose: everyone", async () => {
  await open(rowsOf(SHEETS.slice(0, 3)));
  expect(document.body.querySelector('[role="group"]')).toBeNull();
  expect(calls()[0].rows).toHaveLength(3);
  expect(calls()[0].chips).toEqual(["3 checked", "Class average 96.7%"]);
});

it("does not draw the picture again when the page behind re-renders with the same results", async () => {
  const render = await open();
  await render(rowsOf());                                                 // new row objects, same content
  await render(rowsOf());
  expect(calls()).toHaveLength(1);
});

it("shares the picture as a PNG file through the phone's share sheet", async () => {
  const share = stubShare();
  await open();
  await click(button(SHARE));
  expect(share).toHaveBeenCalledTimes(1);
  const arg = share.mock.calls[0] as unknown as [{ files: File[]; title: string }];
  expect(arg[0].files).toHaveLength(1);
  expect(arg[0].files[0]).toMatchObject({ name: "Unit_Test_2_10-A_leaderboard.png", type: "image/png" });
  expect(arg[0].title).toBe("Leaderboard — Unit Test 2");
  expect(toast.error).not.toHaveBeenCalled();
});

it("says nothing when the teacher closes the share sheet, and points to Save image when sharing fails", async () => {
  const share = stubShare();
  await open();
  share.mockRejectedValueOnce(Object.assign(new Error("cancelled"), { name: "AbortError" }));
  await click(button(SHARE));
  expect(toast.error).not.toHaveBeenCalled();
  share.mockRejectedValueOnce(new Error("no app"));
  await click(button(SHARE));
  expect(toast.error).toHaveBeenCalledWith("Couldn't share. Use Save image instead.");
});

it("where files cannot be shared, Save image is the main button and downloads the PNG", async () => {
  stubShare(false);
  await open();
  expect(button(SHARE)).toBeUndefined();
  const clicked: HTMLAnchorElement[] = [];
  const spy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this); });
  await click(button(/Save image/));
  expect(clicked).toHaveLength(1);
  expect(clicked[0].download).toBe("Unit_Test_2_10-A_leaderboard.png");
  expect(clicked[0].getAttribute("href")).toBe("blob:picture-1");
  expect(toast.success).toHaveBeenCalledWith("Image saved");
  spy.mockRestore();
});

it("copies the picture for pasting into WhatsApp Web", async () => {
  stubShare(false);
  const write = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
  vi.stubGlobal("ClipboardItem", class { constructor(public data: Record<string, File>) {} });
  await open();
  await click(button(/Copy image/));
  expect(write).toHaveBeenCalledTimes(1);
  const item = (write.mock.calls[0] as unknown as [{ data: Record<string, File> }[]])[0][0];
  expect(Object.keys(item.data)).toEqual(["image/png"]);
  expect(toast.success).toHaveBeenCalledWith("Image copied — paste it in WhatsApp");
});

it("shows what went wrong and lets the teacher try again", async () => {
  poster.render.mockRejectedValueOnce(new Error("This browser can't draw the image."));
  await open();
  expect(document.body.textContent).toContain("This browser can't draw the image.");
  expect(document.body.querySelector("img")).toBeNull();
  await click(button(/Try again/));
  await flush();
  expect(document.body.querySelector("img")).not.toBeNull();
});

it("closes with Escape and with the X", async () => {
  await open();
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(onClose).toHaveBeenCalledTimes(1);
  await click(button(/Close/));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("uses the names on screen, so blind mode never leaks into the picture", async () => {
  await open(rowsOf(), { nameOf: s => `Student ${s.id}` });
  expect(calls()[0].rows[0].name).toBe("Student s0");
  expect(JSON.stringify(calls()[0])).not.toContain("Student A");
});

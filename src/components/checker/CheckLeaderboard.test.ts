import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CheckLeaderboard from "./CheckLeaderboard";
import type { CheckSheet } from "./copyCheckerApi";

vi.mock("@/lib/supabaseClient", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://mock.local", "test", {
    global: { fetch: (input, init) => fetch(input, init) }, auth: { persistSession: false },
  }) };
});
const scope = vi.hoisted(() => ({ current: {} as { loading: boolean; batches: { id: string; name: string }[] } }));
vi.mock("@/hooks/useMyScope", () => ({ useMyScope: () => scope.current }));
// the share dialog (opened from the leaderboard) draws its picture with this, and needs a router for the Back button
const poster = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("./leaderboardPoster", () => ({ renderLeaderboardPoster: (o: unknown) => poster.render(o) }));
vi.mock("@/hooks/useBackToClose", () => ({ useBackToClose: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const TWO_CLASSES = [{ id: "A", name: "10-A" }, { id: "B", name: "10-B" }];

/** a checked copy: marks from final_marks (an approved copy), out of 30 */
const sheet = (id: string, name: string, marks: number | null): CheckSheet => ({
  id, session_id: "ck", student_id: `st-${id}`, student_name: name, roll_no: null, pages: [],
  status: marks == null ? "uploaded" : "approved", ai_result: null, ai_marks: null, max_marks: 30,
  final_marks: marks, feedback: null, error: null, created_at: "", updated_at: "",
} as CheckSheet);

// 10-A: Asha 29, Bilal 27, Chitra 27 (tied), Dev 10 — 10-B: Esha 30, Farid 20, Gita 5
const SHEETS = [
  sheet("a1", "Asha", 29), sheet("a2", "Bilal", 27), sheet("a3", "Chitra", 27), sheet("a4", "Dev", 10),
  sheet("b1", "Esha", 30), sheet("b2", "Farid", 20), sheet("b3", "Gita", 5), sheet("x", "Hari", null),
];
// 10-A through student_batches, 10-B through the legacy main column (and a lab the teacher has no access to)
const LINKS = ["a1", "a2", "a3", "a4"].map(id => ({ student_id: `st-${id}`, batch_id: "A" }));
const DIRECT = ["b1", "b2", "b3"].map(id => ({ id: `st-${id}`, batch_id: "B", lab_batch_id: "lab-not-mine" }));

let root: Root;
let host: HTMLElement;
let requests: string[];
let failing = false;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scope.current = { loading: false, batches: TWO_CLASSES };
  requests = [];
  failing = false;
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
  poster.render.mockReset().mockImplementation(async () => new Blob(["png"], { type: "image/png" }));
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname } = new URL(url);
    requests.push(pathname);
    if (failing) return Response.json({ message: "boom" }, { status: 500 });
    return Response.json(pathname.endsWith("/student_batches") ? LINKS : DIRECT);
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(over: Partial<React.ComponentProps<typeof CheckLeaderboard>> = {}) {
  const onOpen = vi.fn();
  await act(async () => {
    root.render(React.createElement(CheckLeaderboard, {
      sheets: SHEETS, paperMax: 30, nameOf: (s: CheckSheet) => s.student_name, onOpen, actions: () => [], ...over,
    }));
  });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });     // let the class lookup finish
  return onOpen;
}
const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const pods = () => [...host.querySelectorAll<HTMLElement>(".ck-pod")];
const selected = () => tabs().find(t => t.getAttribute("aria-selected") === "true")!;
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });
const tab = (label: string) => tabs().find(t => t.textContent!.startsWith(label))!;

it("gives each class its own tab and its own top three", async () => {
  await mount();
  expect(tabs().map(t => t.textContent)).toEqual(["10-A4", "10-B3", "Overall7"]);   // name + count of checked copies
  expect(selected().textContent).toContain("10-A");
  expect(requests.sort()).toEqual(["/rest/v1/student_batches", "/rest/v1/students"]);

  // 10-A: Asha first; Bilal and Chitra share second (so there is no third place); Dev is below the podium
  expect(pods().map(p => [p.dataset.place, p.textContent])).toEqual([
    ["1", expect.stringContaining("Asha")], ["2", expect.stringContaining("Tied 2nd")], ["2", expect.stringContaining("Tied 2nd")],
  ]);
  expect(pods()[0].textContent).toContain("Gold medal");
  expect(pods()[1].textContent).toContain("Silver medal");
  expect(host.querySelector("ol:not(.ck-podium)")!.textContent).toContain("Dev");
  expect(host.textContent).not.toContain("Esha");                                   // 10-B is not in this ranking
  expect(host.textContent).toContain("4 checked");
});

it("switching class shows that class's own ranking, starting again from first place", async () => {
  await mount();
  await click(tab("10-B"));
  expect(selected().textContent).toContain("10-B");
  expect(pods().map(p => [p.dataset.place, p.textContent!.match(/Esha|Farid|Gita/)![0]])).toEqual([
    ["1", "Esha"], ["2", "Farid"], ["3", "Gita"],     // Gita is third in 10-B although she is last of everyone
  ]);
  expect(host.textContent).not.toContain("Asha");
  expect(host.textContent).toContain("10-B");
  expect(host.textContent).toContain("3 checked");
});

it("keeps the old combined ranking under Overall; medals move into the list when four share the top places", async () => {
  await mount();
  await click(tab("Overall"));
  // Esha 30, Asha 29, Bilal 27 = Chitra 27 → ranks 1, 2, 3, 3: four share the top three places
  expect(pods()).toHaveLength(0);
  const rows = [...host.querySelectorAll("ol > li")].map(li => li.textContent!);
  expect(rows[0]).toContain("Esha");
  expect(rows[0]).toContain("Gold medal, rank 1");
  expect(rows[2]).toContain("Bronze medal, rank 3");
  expect(rows[3]).toContain("Bronze medal, rank 3");
  expect(rows[4]).toContain("Farid");
  expect(host.textContent).toContain("7 checked");
});

it("tabs work from the keyboard", async () => {
  await mount();
  await act(async () => { selected().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(selected().textContent).toContain("10-B");
  await act(async () => { selected().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
  expect(selected().textContent).toContain("Overall");
  await act(async () => { selected().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(selected().textContent).toContain("10-A");                                  // wraps around
  expect(tabs().map(t => t.tabIndex)).toEqual([0, -1, -1]);                          // only the selected tab is in the tab order
});

it("opens the copy of a podium student and of a student in the list", async () => {
  const onOpen = await mount();
  await click(pods()[0].querySelector("button.ck-pod-card")!);
  expect(onOpen).toHaveBeenLastCalledWith("a1");
  await click(host.querySelector("ol:not(.ck-podium) button")!);
  expect(onOpen).toHaveBeenLastCalledWith("a4");
});

it("an individual teacher (no classes) sees one leaderboard, without tabs or a lookup", async () => {
  scope.current = { loading: false, batches: [] };
  await mount({ sheets: SHEETS.filter(s => ["a1", "a4", "b1", "b2", "b3"].includes(s.id)) });   // 30, 29, 20, 10, 5: no ties
  expect(tabs()).toHaveLength(0);
  expect(requests).toEqual([]);
  expect(pods().map(p => [p.dataset.place, p.textContent!.match(/Esha|Asha|Farid/)![0]])).toEqual([
    ["1", "Esha"], ["2", "Asha"], ["3", "Farid"],
  ]);
  expect(host.textContent).toContain("5 checked");
});

it("falls back to one leaderboard when the classes cannot be read", async () => {
  failing = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  await mount();
  expect(tabs()).toHaveLength(0);
  expect(host.textContent).toContain("7 checked");
  expect(host.textContent).toContain("Leaderboard");
});

/** the same leaderboard with one more student (added while the results are open) */
const withNewStudent = (onOpen = vi.fn()) => act(async () => {
  root.render(React.createElement(CheckLeaderboard, {
    sheets: [...SHEETS, sheet("n", "Nila", null)], paperMax: 30, nameOf: (s: CheckSheet) => s.student_name, onOpen, actions: () => [],
  }));
});

it("keeps the leaderboard on screen while the classes of a newly added student are read", async () => {
  await mount();
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  vi.stubGlobal("fetch", async (url: string) => {
    await gate;
    return Response.json(new URL(url).pathname.endsWith("/student_batches") ? [...LINKS, { student_id: "st-n", batch_id: "B" }] : DIRECT);
  });
  await withNewStudent();
  expect(host.querySelector("[aria-busy='true']")).toBeNull();            // no placeholder: the page does not flicker
  expect(tabs()).toHaveLength(3);
  await act(async () => { release(); await new Promise(r => setTimeout(r, 0)); });
  expect(tabs()).toHaveLength(3);
});

it("keeps the classes it already found when a later read fails", async () => {
  await mount();
  vi.spyOn(console, "error").mockImplementation(() => {});
  failing = true;
  await withNewStudent();
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(tabs().map(t => t.textContent)).toEqual(["10-A4", "10-B3", "Overall7"]);
});

/** The share dialog is loaded on demand: wait until it is up and has asked for its picture (not a fixed sleep: loading
 *  it takes longer when the whole test suite runs at once). */
async function dialogReady(ms = 5000) {
  const end = Date.now() + ms;
  const ready = () => !!document.body.querySelector('[role="dialog"]') && poster.render.mock.calls.length > 0;
  while (!ready() && Date.now() < end) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  expect(ready()).toBe(true);
}

it("Share opens the picture dialog for the class being looked at, with the check's name", async () => {
  poster.render.mockClear();
  await mount({ shareTitle: "Unit Test 2", shareMeta: "Class 10 · Maths" });
  await click(tab("10-B"));
  await click(host.querySelector('button[aria-label="Share leaderboard as a picture"]')!);
  await dialogReady();
  expect(poster.render).toHaveBeenCalledTimes(1);
  const o = poster.render.mock.calls[0][0];
  expect(o).toMatchObject({ title: "Unit Test 2", meta: "Class 10 · Maths", batch: "10-B", podium: 3 });
  expect(o.rows.map((r: { name: string }) => r.name)).toEqual(["Esha", "Farid", "Gita"]);       // 10-B only
  await click(document.body.querySelector('[role="dialog"] button[aria-label="Close"]')!);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it("the Overall picture carries no class name, and there is nothing to share before a copy is checked", async () => {
  poster.render.mockClear();
  await mount();
  await click(tab("Overall"));
  await click(host.querySelector('button[aria-label="Share leaderboard as a picture"]')!);
  await dialogReady();
  expect(poster.render.mock.calls[0][0].batch).toBeNull();
  await click(document.body.querySelector('[role="dialog"] button[aria-label="Close"]')!);
  await mount({ sheets: [SHEETS[7]] });                                              // only an unchecked copy
  expect(host.querySelector('button[aria-label="Share leaderboard as a picture"]')).toBeNull();
});

it("names the class when the whole check is from one class", async () => {
  await mount({ sheets: SHEETS.filter(s => s.id.startsWith("a")) });
  expect(tabs()).toHaveLength(0);
  expect(host.textContent).toContain("10-A");
  expect(host.textContent).toContain("4 checked");
});

it("shows a placeholder while the classes are being read", async () => {
  scope.current = { loading: true, batches: [] };
  await mount();
  expect(host.querySelector("[aria-busy='true']")).not.toBeNull();
  expect(pods()).toHaveLength(0);
});

it("shows the final total as the headline, the grace beside it, and blind-mode names", async () => {
  const graced = { ...sheet("a1", "Asha", 29), grace_marks: 2 } as CheckSheet;       // 27 from the AI + 2 grace
  await mount({ sheets: [graced, ...SHEETS.slice(1)], nameOf: (s: CheckSheet) => `Student ${s.id}` });
  expect(host.textContent).toContain("29/");                                          // the headline is the final total
  expect(host.textContent).not.toContain("27+2*");
  expect(host.textContent).toContain("+2 grace");                                     // teacher-only note beside it
  expect(host.textContent).toContain("Totals include the grace marks you added");
  expect([...host.querySelectorAll("[title]")].map(e => e.getAttribute("title"))).toContain("27 + 2 grace = 29");
  expect(host.textContent).toContain("Student a1");
  expect(host.textContent).not.toContain("Asha");
});

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({
  error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(),
}));
const rubric = vi.hoisted(() => ({ fn: vi.fn() }));

vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/supabaseClient", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://mock.local", "test", {
    global: { fetch: (input, init) => fetch(input, init) }, auth: { persistSession: false },
  }) };
});
// stable references: the component's effect depends on `user`, a fresh object per render would loop forever
const authValue = vi.hoisted(() => ({ user: { id: "teacher-1" } }));
const scopeValue = vi.hoisted(() => ({ batches: [] }));
vi.mock("@/providers/AuthProvider", () => ({ useAuth: () => authValue }));
vi.mock("@/hooks/useMyScope", () => ({ useMyScope: () => scopeValue }));
vi.mock("./copyCheckerApi", async () => ({
  ...(await vi.importActual<typeof import("./copyCheckerApi")>("./copyCheckerApi")),
  requestRubric: (...a: unknown[]) => rubric.fn(...a),
}));

import NewCheckSession from "./NewCheckSession";

const TESTS = [
  { id: "empty", exam_title: "Old draft", subject: "Science", class_grade: "10", total_marks: 20, created_at: "2026-12-26T10:00:00Z" },
  { id: "full", exam_title: "Unit Test 2", subject: "Maths", class_grade: "10", total_marks: 30, created_at: "2026-12-20T10:00:00Z" },
];

let root: Root;
let host: HTMLElement;
let posts: string[];
/** what `questions` answers: rows for GET, a count for HEAD */
let questions: { status: number; rows: { test_id: string }[]; count: number };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.values(toastMock).forEach(f => f.mockReset());
  rubric.fn.mockReset();
  posts = [];
  questions = { status: 200, rows: [{ test_id: "full" }], count: 1 };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith("/tests")) return Response.json(TESTS);
    if (pathname.endsWith("/questions")) {
      if (questions.status !== 200) return Response.json({ message: "permission denied" }, { status: questions.status });
      if (init.method === "HEAD") return new Response(null, { status: 200, headers: { "content-range": `*/${questions.count}` } });
      return Response.json(questions.rows);
    }
    if (pathname.endsWith("/check_sessions") && init.method === "POST") {
      posts.push(pathname);
      return Response.json({ id: "session-1" }, { status: 201 });
    }
    return Response.json([]);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = async (onCreated = vi.fn()) => {
  await act(async () => root.render(React.createElement(NewCheckSession, { onCreated, onCancel: vi.fn() })));
  return onCreated;
};
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button.ck-option")];
const cont = () => host.querySelector<HTMLButtonElement>(".ck-dock button")!;
const pick = async (i: number) => { await act(async () => rows()[i].click()); };

it("disables a test with no saved questions, shows why, and lists usable tests first", async () => {
  await mount();
  const r = rows();
  expect(r).toHaveLength(2);
  expect(r[0].textContent).toContain("Unit Test 2");      // usable first although it is older
  expect(r[0].disabled).toBe(false);
  expect(r[1].textContent).toContain("Old draft");
  expect(r[1].disabled).toBe(true);
  expect(r[1].textContent).toContain("No questions saved for this test");
  await act(async () => r[1].click());                    // a disabled row cannot be chosen
  expect(cont().disabled).toBe(true);
});

it("a failed questions lookup does NOT mark tests usable: they are unknown and say so", async () => {
  questions = { status: 500, rows: [], count: 0 };
  await mount();
  const r = rows();
  expect(r.every(b => !b.disabled)).toBe(true);
  expect(r.every(b => b.textContent!.includes("Could not check whether this test has questions"))).toBe(true);
});

it("an empty lookup (every test empty) is unknown, and Continue then stops before any session is created", async () => {
  questions = { status: 200, rows: [], count: 0 };
  const onCreated = await mount();
  expect(rows().every(b => b.textContent!.includes("Could not check"))).toBe(true);
  await pick(0);                                           // "Old draft" (unknown: original order kept)
  await act(async () => cont().click());
  expect(posts).toEqual([]);                               // no check_sessions row was written
  expect(onCreated).not.toHaveBeenCalled();
  expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining("No questions saved for this test"));
  expect(rows().find(b => b.textContent!.includes("Old draft"))!.disabled).toBe(true);   // and now it is shown as such
});

it("shows a message with a retry when the marking scheme request fails, and still opens the session", async () => {
  rubric.fn.mockRejectedValueOnce(new Error("Server is busy"));
  const onCreated = await mount();
  await pick(0);                                           // "Unit Test 2"
  await act(async () => cont().click());
  expect(posts).toHaveLength(1);
  expect(onCreated).toHaveBeenCalledWith("session-1", false);
  expect(toastMock.error).toHaveBeenCalledTimes(1);
  const [msg, opts] = toastMock.error.mock.calls[0];
  expect(msg).toContain("The marking scheme could not be started");
  expect(msg).toContain("Server is busy");
  expect(opts.action.label).toBe("Try again");
  rubric.fn.mockResolvedValueOnce({ status: "building" });
  await act(async () => opts.action.onClick());
  expect(rubric.fn).toHaveBeenLastCalledWith("session-1");
  expect(toastMock.success).toHaveBeenCalled();
});

it("a successful rubric request shows no error", async () => {
  rubric.fn.mockResolvedValueOnce({ status: "building" });
  const onCreated = await mount();
  await pick(0);
  await act(async () => cont().click());
  expect(onCreated).toHaveBeenCalled();
  expect(toastMock.error).not.toHaveBeenCalled();
});

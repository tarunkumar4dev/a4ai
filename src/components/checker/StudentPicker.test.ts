import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import StudentPicker from "./StudentPicker";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";

vi.mock("@/lib/supabaseClient", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://mock.local", "test", {
    global: { fetch: (input, init) => fetch(input, init) }, auth: { persistSession: false },
  }) };
});
vi.mock("@/hooks/useMyScope", () => ({
  useMyScope: () => ({ batches: [{ id: "maths", name: "10 maths" }, { id: "lab", name: "Lab" }] }),
}));

const root = createRoot(document.createElement("div"));
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("requests the attendance roster, adds only new students and clears filters on class change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requests: URLSearchParams[] = [];
  const added: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/check_sheets")) {
      const rows = JSON.parse(String(init.body));
      added.push(...rows.map((row: CheckSheet) => row.student_id));
      return Response.json(rows);
    }
    // the class-size lookup (one query for all classes, batch_id=in.(...)) is not the roster of one class
    if (searchParams.get("batch_id")?.startsWith("in.") || searchParams.get("or")?.startsWith("(batch_id.in.")) return Response.json([]);
    if (pathname.endsWith("/student_batches")) {
      requests.push(searchParams);
      return Response.json(searchParams.get("batch_id") === "eq.maths" ? [
        { student_id: "first", students: { name: "Riya", roll_no: "10" } },
        { student_id: "extra", students: { name: "Aman", roll_no: "2" } },
      ] : [{ student_id: "both", students: { name: "Neha", roll_no: null } }]);
    }
    // Both 10 maths students have their main batch elsewhere. The lab has
    // one mirrored membership and one legacy student with no membership row.
    return Response.json(searchParams.get("or") === "(batch_id.eq.lab,lab_batch_id.eq.lab)" ? [
      { id: "both", name: "Neha", roll_no: null },
      { id: "legacy", name: "Raj", roll_no: "1" },
    ] : []);
  });
  await act(async () => root.render(React.createElement(StudentPicker, {
    session: { id: "test", batch_id: "old-class" } as CheckSession,
    existing: [{ student_id: "first" } as CheckSheet],
    preselectAll: true, onAdded: vi.fn(), onClose: vi.fn(),
  })));
  expect(document.querySelector("select")!.value).toBe("maths");
  expect(requests[0].get("select")).toContain("students!inner(name,roll_no)");
  expect(requests[0].get("batch_id")).toBe("eq.maths");
  expect(requests[0].get("students.is_active")).toBe("not.is.false");
  const boxes = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect([...boxes].map(b => [b.checked, b.disabled])).toEqual([[true, false], [true, true]]);
  await act(async () => document.querySelector<HTMLButtonElement>(".ck-dock button")!.click());
  expect(added).toEqual(["extra"]);

  const search = document.querySelector<HTMLInputElement>('input[aria-label="Search name or roll no"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Aman");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(document.body.textContent).not.toContain("Riya");
  await act(async () => {
    const select = document.querySelector("select")!;
    select.value = "lab";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(requests[1].get("batch_id")).toBe("eq.lab");
  expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  expect(document.body.textContent).toContain("Raj");
  expect(search.value).toBe("");
  expect(document.body.textContent).toContain("Neha");
  expect(document.body.textContent).not.toContain("Aman");
});

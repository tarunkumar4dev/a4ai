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
  useMyScope: () => ({ batches: [{ id: "science", name: "Science" }, { id: "lab", name: "Lab" }] }),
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
    requests.push(searchParams);
    return Response.json(requests.length === 1 ? [
      { id: "main", name: "Riya", roll_no: "10" },
      { id: "extra", name: "Aman", roll_no: "2" },
    ] : [{ id: "lab-only", name: "Neha", roll_no: null }]);
  });
  await act(async () => root.render(React.createElement(StudentPicker, {
    session: { id: "test", batch_id: "science" } as CheckSession,
    existing: [{ student_id: "main" } as CheckSheet],
    preselectAll: true, onAdded: vi.fn(), onClose: vi.fn(),
  })));
  const params = requests[0];
  expect(params.get("select")).toContain("student_batches()");
  expect(params.get("student_batches.batch_id")).toBe("eq.science");
  expect(params.get("or")).toBe("(batch_id.eq.science,lab_batch_id.eq.science,student_batches.not.is.null)");
  expect(params.get("is_active")).toBe("not.is.false");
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
  expect(requests[1].get("student_batches.batch_id")).toBe("eq.lab");
  expect(search.value).toBe("");
  expect(document.body.textContent).toContain("Neha");
  expect(document.body.textContent).not.toContain("Aman");
});

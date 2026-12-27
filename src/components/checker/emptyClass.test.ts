// An institute teacher whose class has no students must never be stuck (found live: 3 checks named an empty class).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/supabaseClient", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://mock.local", "test", {
    global: { fetch: (input, init) => fetch(input, init) }, auth: { persistSession: false },
  }) };
});
const authValue = vi.hoisted(() => ({ user: { id: "teacher-1" } }));
const scopeValue = vi.hoisted(() => ({
  loading: false,
  canManageStudents: false,
  batches: [
    { id: "maths", name: "10 maths" },
    { id: "science", name: "10 science" },
  ] as { id: string; name: string }[],
}));
vi.mock("@/providers/AuthProvider", () => ({ useAuth: () => authValue }));
vi.mock("@/hooks/useMyScope", () => ({ useMyScope: () => scopeValue }));

import NewCheckSession from "./NewCheckSession";
import StudentPicker from "./StudentPicker";
import EmptyClassNotice from "./EmptyClassNotice";
import { classToRecord, countByBatch, emptyClassView, isEmptyClass } from "./classRoster";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";

describe("check screen decision (the three real dead-end sessions)", () => {
  const classes = [{ id: "maths" }, { id: "science" }];
  const counts = new Map([["maths", 0], ["science", 12]]);
  it("session on the empty class with no copies: banner, and the class with students is offered", () => {
    const v = emptyClassView(counts, classes, "maths", 0);
    expect(v.show).toBe(true);
    expect(v.withStudents.map(b => b.id)).toEqual(["science"]);
  });
  it("session on a class with students, or with no class chosen: no banner", () => {
    expect(emptyClassView(counts, classes, "science", 0).show).toBe(false);
    expect(emptyClassView(counts, classes, null, 0).show).toBe(false);
  });
  it("copies already exist: no banner", () => {
    expect(emptyClassView(counts, classes, "maths", 3).show).toBe(false);
  });
  it("every class empty: banner with nothing to switch to, even with no class chosen", () => {
    const v = emptyClassView(new Map([["maths", 0], ["science", 0]]), classes, null, 0);
    expect(v.show).toBe(true);
    expect(v.noClassHasStudents).toBe(true);
    expect(v.withStudents).toEqual([]);
  });
  it("unknown counts never show the banner", () => {
    expect(emptyClassView(null, classes, "maths", 0).show).toBe(false);
  });
});

describe("pure helpers", () => {
  it("counts distinct active students per batch from both sources, and keeps an empty batch at 0", () => {
    const counts = countByBatch(["a", "b", "c"],
      [{ student_id: "s1", batch_id: "a" }, { student_id: "s2", batch_id: "a" }],
      [{ id: "s1", batch_id: "a", lab_batch_id: null }, { id: "s3", batch_id: "x", lab_batch_id: "b" }]);
    expect(Object.fromEntries(counts)).toEqual({ a: 2, b: 1, c: 0 });
  });
  it("calls a class empty only when the count is known to be 0", () => {
    expect(isEmptyClass(new Map([["a", 0]]), "a")).toBe(true);
    expect(isEmptyClass(new Map([["a", 3]]), "a")).toBe(false);
    expect(isEmptyClass(null, "a")).toBe(false);              // lookup failed or still loading: not blocked
    expect(isEmptyClass(new Map(), "a")).toBe(false);         // unknown class
    expect(isEmptyClass(new Map([["a", 0]]), null)).toBe(false);
  });
  it("the check's class follows the students picked, never a class its copies do not belong to", () => {
    expect(classToRecord(null, 0, "b")).toBe("b");            // no class yet
    expect(classToRecord("a", 0, "b")).toBe("b");             // empty class abandoned (session 3a86d5e7)
    expect(classToRecord("a", 5, "b")).toBeNull();            // copies already exist under "a": keep
    expect(classToRecord("a", 0, "a")).toBeNull();            // unchanged
  });
});

let root: Root;
let host: HTMLElement;
let sizes: { links: { student_id: string; batch_id: string }[]; failed: boolean };
let patches: unknown[];
let roster: Record<string, { id: string; name: string; roll_no: string | null }[]>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scopeValue.canManageStudents = false;
  sizes = { links: [{ student_id: "s1", batch_id: "science" }], failed: false };
  roster = { maths: [], science: [{ id: "s1", name: "Riya", roll_no: "1" }] };
  patches = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/check_sessions") && init.method === "PATCH") { patches.push(JSON.parse(String(init.body))); return new Response(null, { status: 204 }); }
    if (pathname.endsWith("/check_sheets")) { const r = JSON.parse(String(init.body)); return Response.json(r, { status: 201 }); }
    const sizeQuery = searchParams.get("batch_id")?.startsWith("in.") || searchParams.get("or")?.startsWith("(batch_id.in.");
    if (sizeQuery) {
      if (sizes.failed) return Response.json({ message: "boom" }, { status: 500 });
      return Response.json(pathname.endsWith("/student_batches") ? sizes.links : []);
    }
    if (pathname.endsWith("/student_batches")) {
      const id = String(searchParams.get("batch_id")).replace("eq.", "");
      return Response.json((roster[id] ?? []).map(s => ({ student_id: s.id, students: { name: s.name, roll_no: s.roll_no } })));
    }
    return Response.json([]);   // tests, students (legacy columns), questions
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("New check: class select", () => {
  const mount = async () => {
    await act(async () => root.render(React.createElement(NewCheckSession, { onCreated: vi.fn(), onCancel: vi.fn() })));
  };
  const options = () => [...host.querySelectorAll<HTMLOptionElement>("#check-batch option")];

  it("labels and disables a class with no students, with the reason; a class with students is unchanged", async () => {
    await mount();
    const [later, maths, science] = options();
    expect(later.disabled).toBe(false);
    expect(maths.textContent).toBe("10 maths — no students yet");
    expect(maths.disabled).toBe(true);
    expect(science.textContent).toBe("10 science");
    expect(science.disabled).toBe(false);
    expect(host.querySelector('[data-testid="empty-class-note"]')?.textContent).toContain("Ask your admin");
  });

  it("when the size lookup fails nothing is blocked (unknown is not empty)", async () => {
    sizes.failed = true;
    await mount();
    expect(options().every(o => !o.disabled)).toBe(true);
    expect(host.querySelector('[data-testid="empty-class-note"]')).toBeNull();
  });

  it("no note when every class has students", async () => {
    sizes.links = [{ student_id: "s1", batch_id: "science" }, { student_id: "s2", batch_id: "maths" }];
    await mount();
    expect(options().every(o => !o.disabled)).toBe(true);
    expect(host.querySelector('[data-testid="empty-class-note"]')).toBeNull();
  });
});

describe("Student picker: empty class", () => {
  const mountPicker = async (session: Partial<CheckSession>, existing: CheckSheet[] = [], onAdded = vi.fn()) => {
    await act(async () => root.render(React.createElement(StudentPicker, {
      session: { id: "sess", ...session } as CheckSession, existing, preselectAll: true, onAdded, onClose: vi.fn(),
    })));
    return onAdded;
  };
  const text = () => document.body.textContent || "";

  it("says the class is empty, offers the other class, and (no admin rights) points to the admin, not a by-name form", async () => {
    await mountPicker({ batch_id: "maths" });
    const note = document.querySelector('[data-testid="empty-class-notice"]')!;
    expect(note.textContent).toContain("“10 maths” has no students yet.");
    expect(note.textContent).toContain("Choose another class above");
    expect(note.textContent).toContain("admin or HOD");
    expect(note.querySelector("a")).toBeNull();
    expect(text()).toContain("10 maths — no students yet");     // the dropdown itself marks it too
  });

  it("an admin / HOD gets a link to the Students page", async () => {
    scopeValue.canManageStudents = true;
    await mountPicker({ batch_id: "maths" });
    expect(document.querySelector('[data-testid="empty-class-notice"] a')?.getAttribute("href")).toBe("/students");
  });

  it("a class with students shows no notice", async () => {
    await mountPicker({ batch_id: "science" });
    expect(document.querySelector('[data-testid="empty-class-notice"]')).toBeNull();
    expect(text()).toContain("Riya");
  });

  it("switching to a class with students and adding them moves the check's class (was stuck on the empty one)", async () => {
    const onAdded = await mountPicker({ batch_id: "maths" });
    await act(async () => {
      const select = document.querySelector("select")!;
      select.value = "science";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>(".ck-dock button")!.click());
    expect(patches).toEqual([{ batch_id: "science" }]);
    expect(onAdded).toHaveBeenCalledWith([expect.objectContaining({ student_id: "s1" })], "science");
  });

  it("does not rewrite the class of a check that already has copies", async () => {
    await mountPicker({ batch_id: "maths" }, [{ student_id: "old" } as CheckSheet]);
    await act(async () => {
      const select = document.querySelector("select")!;
      select.value = "science";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>(".ck-dock button")!.click());
    expect(patches).toEqual([]);
  });
});

describe("EmptyClassNotice", () => {
  const render = async (props: Partial<React.ComponentProps<typeof EmptyClassNotice>>) => {
    await act(async () => root.render(React.createElement(EmptyClassNotice, { batchName: "10 maths", canManageStudents: false, otherClasses: 0, ...props })));
    return host.textContent || "";
  };
  it("no other class: no 'choose another'; nobody has students: says so", async () => {
    expect(await render({})).not.toContain("Choose another class");
    expect(await render({ noClassHasStudents: true, otherClasses: 2 })).toContain("None of your classes has students yet.");
  });
  it("never uses banned teacher-facing words", async () => {
    const t = await render({ otherClasses: 1 });
    expect(t).not.toMatch(/\bAI\b/);
  });
});

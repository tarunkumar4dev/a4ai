// PaperPreview in live mode (contract 1.6): a paper that already has a test_id shows "Edit and download" (calls
// onOpenEditor(test_id) once) and hides the per-question agent menu; without test_id it behaves as before.
// (.test.ts, not .tsx: vitest.config.ts only includes src/**/*.test.ts.)
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICTS, agentLang } from "@/lib/agent/i18n";
import type { PaperPreview as PaperPreviewEvent } from "@/lib/agent/events";
import { PaperPreview } from "./PaperPreview";

vi.mock("@/lib/supabaseClient", () => ({
  supabase: { auth: { onAuthStateChange: vi.fn(), getSession: vi.fn(async () => ({ data: { session: null } })) } },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let fetchSpy: ReturnType<typeof vi.fn>;
const realFetch = globalThis.fetch;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchSpy = vi.fn(async () => new Response("{}"));
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  globalThis.fetch = realFetch;
  try { localStorage.removeItem("a4ai.agent.lang"); } catch { /* */ }
  agentLang.reset();
});

const paper = (o: Partial<PaperPreviewEvent> = {}): PaperPreviewEvent => ({
  seq: 0, request_id: "r", type: "paper_preview", title: "Class 10 Maths", total_marks: 6, duration_min: 45,
  questions: [
    { id: "q1", section: "A", qtype: "mcq", marks: 1, text: "2 + 2 = ?", options: ["3", "4", "5", "6"], answer: "4", status: "ok" },
    { id: "q2", section: "B", qtype: "short_answer", marks: 5, text: "Define a prime number.", answer: "x", status: "ok" },
  ],
  ...o,
} as PaperPreviewEvent);

const mount = (ev: PaperPreviewEvent, onOpenEditor?: (id: string) => void) =>
  act(() => root.render(React.createElement(PaperPreview, { ev, onSend: () => {}, onPrefill: () => {}, onOpenEditor })));
const cta = () => host.querySelector('[data-testid="paper-preview"] footer button') as HTMLButtonElement | null;
const menus = () => host.querySelectorAll('button[aria-label$=" options"]');

describe("PaperPreview: live mode (test_id)", () => {
  it("with test_id: CTA and hint present, per-question menu absent", () => {
    mount(paper({ test_id: "test-123" }), vi.fn());
    expect(cta()!.textContent).toBe("Edit karke download karein");
    expect(host.querySelector('[data-testid="paper-live-hint"]')!.textContent).toBe(DICTS.hinglish["paper.liveEditHint"]);
    expect(menus()).toHaveLength(0);
  });

  it("clicking the CTA calls onOpenEditor(test_id) once, with the id", () => {
    const onOpenEditor = vi.fn();
    mount(paper({ test_id: "test-123" }), onOpenEditor);
    act(() => { cta()!.click(); });
    expect(onOpenEditor).toHaveBeenCalledTimes(1);
    expect(onOpenEditor).toHaveBeenCalledWith("test-123");
  });

  it("the CTA and hint follow the language", () => {
    mount(paper({ test_id: "test-123" }), vi.fn());
    act(() => agentLang.set("en"));
    expect(cta()!.textContent).toBe("Edit and download");
    expect(host.querySelector('[data-testid="paper-live-hint"]')!.textContent).toBe(DICTS.en["paper.liveEditHint"]);
    act(() => agentLang.set("hi"));
    expect(cta()!.textContent).toBe(DICTS.hi["paper.editAndDownload"]);
  });

  it("without an onOpenEditor handler the CTA is disabled and clicking does nothing", () => {
    mount(paper({ test_id: "test-123" }));
    expect(cta()!.disabled).toBe(true);
  });

  it("never calls the network (no /verify-answers, nothing paid), on mount or on click", () => {
    mount(paper({ test_id: "test-123" }), vi.fn());
    act(() => { cta()!.click(); });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("PaperPreview: draft mode (no test_id)", () => {
  it("menu present on every question, no CTA, no hint", () => {
    const onOpenEditor = vi.fn();
    mount(paper(), onOpenEditor);
    expect(menus()).toHaveLength(2);
    expect(cta()).toBeNull();
    expect(host.querySelector('[data-testid="paper-live-hint"]')).toBeNull();
    expect(onOpenEditor).not.toHaveBeenCalled();
  });

  it("an empty or null test_id counts as a draft", () => {
    mount(paper({ test_id: null }));
    expect(menus()).toHaveLength(2);
    expect(cta()).toBeNull();
    mount(paper({ test_id: "" }));
    expect(menus()).toHaveLength(2);
    expect(cta()).toBeNull();
  });
});

describe("PaperPreview: the Draft badge belongs to a paper that is not saved", () => {
  const badge = () => host.querySelector('[data-testid="paper-draft-badge"]');

  it("a saved paper (test_id) has no Draft badge anywhere in the preview", () => {
    mount(paper({ test_id: "test-123" }), vi.fn());
    expect(badge()).toBeNull();
    expect(host.textContent).not.toContain("Draft");
    expect(host.textContent).not.toContain("abhi final nahi");
    expect(host.querySelector("h4")!.textContent).toBe("Class 10 Maths"); // the title is still there
  });

  it("an unsaved draft (no test_id) shows the badge, above the title", () => {
    mount(paper());
    expect(badge()!.textContent).toBe("Draft · abhi final nahi");
    expect(badge()!.nextElementSibling!.tagName).toBe("H4");
  });

  it("a null or empty test_id is a draft too (a 1.5 backend sends none)", () => {
    mount(paper({ test_id: null }));
    expect(badge()!.textContent).toBe("Draft · abhi final nahi");
    mount(paper({ test_id: "" }));
    expect(badge()!.textContent).toBe("Draft · abhi final nahi");
  });

  it("the badge goes when the same paper is saved (draft -> test_id on re-render)", () => {
    mount(paper());
    expect(badge()).not.toBeNull();
    mount(paper({ test_id: "test-123" }), vi.fn());
    expect(badge()).toBeNull();
  });
});

describe("PaperPreview: strings", () => {
  it("the CTA and hint strings never contain the word AI", () => {
    for (const l of ["hinglish", "en", "hi"] as const) {
      for (const k of ["paper.editAndDownload", "paper.liveEditHint"] as const) expect(/\bAI\b/i.test(DICTS[l][k])).toBe(false);
    }
  });
});

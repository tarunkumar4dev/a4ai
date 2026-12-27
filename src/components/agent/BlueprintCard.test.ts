// Blueprint confirm (contract 1.6): "Haan, paper banao" confirms the draft by id (once, even on a double tap), the
// teacher's edited counts go as blueprint_edits, a mismatched total disables it, a 1.5 event keeps the old message flow.
// (.test.ts, not .tsx: vitest.config.ts only includes src/**/*.test.ts.)
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAgentApiForTests } from "@/lib/agent/api";
import { DICTS, agentLang } from "@/lib/agent/i18n";
import type { Blueprint } from "@/lib/agent/events";
import { BLUEPRINT_OK, BlueprintCard, blueprintEdits } from "./BlueprintCard";
import { UiActionCard } from "./UiActionCard";

vi.mock("@/lib/supabaseClient", () => ({
  supabase: { auth: { onAuthStateChange: vi.fn(), getSession: vi.fn(async () => ({ data: { session: null } })) } },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  try { localStorage.removeItem("a4ai.agent.lang"); } catch { /* */ }
  agentLang.reset();
});

const bp = (o: Partial<Blueprint> = {}): Blueprint => ({
  seq: 0, request_id: "r", type: "blueprint", class_grade: 10, subject: "Mathematics",
  chapters: ["Pair of Linear Equations in Two Variables"], total_marks: 20, duration_min: 45,
  sections: [
    { section: "A", qtype: "mcq", count: 4, marks_each: 1 },
    { section: "B", qtype: "short_answer", count: 2, marks_each: 3 },
    { section: "C", qtype: "long_answer", count: 2, marks_each: 5 },
  ],
  draft_id: "drft-1", question_count: 8, difficulty: "medium", chapter_number: 3, needs_confirmation: true, ...o,
} as Blueprint);

const mount = (ev: Blueprint, p: { onConfirm?: (m: string) => void; onConfirmDraft?: (id: string, e?: any) => void; disabled?: boolean } = {}) =>
  act(() => root.render(React.createElement(BlueprintCard, { ev, disabled: p.disabled, onConfirm: p.onConfirm ?? (() => {}), onConfirmDraft: p.onConfirmDraft })));
const button = () => host.querySelector("footer button") as HTMLButtonElement;
const typeInto = (label: string, value: string) => {
  const input = host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
};

describe("BlueprintCard: 1.6 confirm", () => {
  it("shows the chapter with its number, question count, difficulty and total marks", () => {
    mount(bp());
    const head = host.querySelector("header")!.textContent!;
    expect(head).toContain("Ch 3 · Pair of Linear Equations in Two Variables");
    expect(head).toContain("8 sawaal");
    expect(head).toContain("Medium");
    expect(head).toContain("20 marks");
  });

  it("without chapter_number the chapter is shown plain", () => {
    mount(bp({ chapter_number: null }));
    const head = host.querySelector("header")!.textContent!;
    expect(head).toContain("Pair of Linear Equations in Two Variables");
    expect(head).not.toContain("Ch ");
  });

  it("the button reads 'Haan, paper banao' in hinglish, 'Yes, make the paper' in en, in Hindi in hi", () => {
    mount(bp());
    expect(button().textContent).toBe("Haan, paper banao");
    act(() => agentLang.set("en"));
    expect(button().textContent).toBe("Yes, make the paper");
    act(() => agentLang.set("hi"));
    expect(button().textContent).toBe("हाँ, पेपर बनाइए");
  });

  it("two fast clicks call onConfirmDraft once, with the draft id and no edits", () => {
    const onConfirmDraft = vi.fn(), onConfirm = vi.fn();
    mount(bp(), { onConfirmDraft, onConfirm });
    const b = button();
    act(() => { b.click(); b.click(); });
    expect(onConfirmDraft).toHaveBeenCalledTimes(1);
    expect(onConfirmDraft).toHaveBeenCalledWith("drft-1", undefined);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(host.querySelector("footer button")).toBeNull(); // replaced by "Paper ban raha hai"
  });

  it("edited counts are sent as blueprint_edits", () => {
    const onConfirmDraft = vi.fn();
    mount(bp(), { onConfirmDraft });
    typeInto("Section A questions", "3");
    typeInto("Section B questions", "3"); // 3 + 9 + 10 = 22: mismatch
    expect(button().disabled).toBe(true);
    typeInto("Section C questions", "1");  // 3 + 9 + 5 = 17: still a mismatch
    expect(button().disabled).toBe(true);
    typeInto("Section A questions", "6");  // 6 + 9 + 5 = 20
    expect(button().disabled).toBe(false);
    act(() => { button().click(); });
    expect(onConfirmDraft).toHaveBeenCalledTimes(1);
    const [id, edits] = onConfirmDraft.mock.calls[0];
    expect(id).toBe("drft-1");
    expect(edits.map((e: any) => [e.section, e.count, e.marks_each])).toEqual([["A", 6, 1], ["B", 3, 3], ["C", 1, 5]]);
  });

  it("a mismatched total disables the button and nothing is sent", () => {
    const onConfirmDraft = vi.fn();
    mount(bp(), { onConfirmDraft });
    typeInto("Section A questions", "5");
    expect(button().disabled).toBe(true);
    act(() => { button().click(); });
    expect(onConfirmDraft).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="blueprint-total"]')!.className).toContain("text-destructive");
  });

  it("is disabled while the chat is busy", () => {
    mount(bp(), { disabled: true });
    expect(button().disabled).toBe(true);
  });

  it("a 1.5 event without draft_id keeps the old behaviour: the text message", () => {
    const onConfirmDraft = vi.fn(), onConfirm = vi.fn();
    const { draft_id: _d, question_count: _q, difficulty: _f, chapter_number: _c, needs_confirmation: _n, ...old } = bp();
    mount(old as Blueprint, { onConfirmDraft, onConfirm });
    expect(button().textContent).toBe("Looks good — paper banao");
    act(() => { button().click(); button().click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(BLUEPRINT_OK);
    expect(onConfirmDraft).not.toHaveBeenCalled();
  });

  it("needs_confirmation false (even with a draft_id) also keeps the old behaviour", () => {
    const onConfirmDraft = vi.fn(), onConfirm = vi.fn();
    mount(bp({ needs_confirmation: false }), { onConfirmDraft, onConfirm });
    act(() => { button().click(); });
    expect(onConfirm).toHaveBeenCalledWith(BLUEPRINT_OK);
    expect(onConfirmDraft).not.toHaveBeenCalled();
  });

  it("with a draft_id but no onConfirmDraft handler it falls back to the message", () => {
    const onConfirm = vi.fn();
    mount(bp(), { onConfirm });
    act(() => { button().click(); });
    expect(onConfirm).toHaveBeenCalledWith(BLUEPRINT_OK);
  });
});

describe("blueprintEdits", () => {
  const s = bp().sections;
  it("undefined when nothing changed; all rows when something did; at most 6", () => {
    expect(blueprintEdits(s, s.map((x) => ({ ...x })))).toBeUndefined();
    expect(blueprintEdits(s, [s[0], { ...s[1], count: 5 }, s[2]])).toHaveLength(3);
    const many = Array.from({ length: 8 }, (_, i) => ({ section: String.fromCharCode(65 + i), qtype: "mcq" as const, count: 1, marks_each: 1 }));
    const edited = many.map((x, i) => (i === 7 ? { ...x, count: 2 } : x));
    expect(blueprintEdits(many, edited)).toEqual([edited[7]]);
  });
});

describe("UiActionCard: highlight_generate", () => {
  it("renders its own line from i18n, not the navigate card", () => {
    const ev = { seq: 0, request_id: "r", type: "ui_action", action: "highlight_generate", route_key: null, params: {}, label: null } as any;
    act(() => root.render(React.createElement(UiActionCard, { ev })));
    expect(host.querySelector('[data-testid="ui-highlight-generate"]')!.textContent).toBe("Upar 'Haan, paper banao' dabaiye.");
    expect(host.querySelector('[data-testid="ui-navigate"]')).toBeNull();
    act(() => agentLang.set("en"));
    expect(host.textContent).toBe("Press 'Yes, make the paper' above.");
  });
});

describe("i18n for the paper flow", () => {
  it("has the keys in every language and no string contains the word AI", () => {
    for (const l of ["hinglish", "en", "hi"] as const) {
      for (const k of ["blueprint.confirm", "paper.editAndDownload", "paper.liveEditHint", "ui.highlightGenerate"] as const) expect(DICTS[l][k]).toBeTruthy();
      for (const [k, v] of Object.entries(DICTS[l])) for (const s of typeof v === "string" ? [v] : Object.values(v)) expect([k, /\bAI\b/i.test(s)]).toEqual([k, false]);
    }
  });
});

describe("store.confirmBlueprint", () => {
  beforeEach(async () => {
    (window as unknown as { __AGENT_MOCK_LATENCY__: number }).__AGENT_MOCK_LATENCY__ = 0;
    const { mockApi, resetMock } = await import("@/lib/agent/mock");
    resetMock();
    setAgentApiForTests(mockApi);
  });
  afterEach(() => { setAgentApiForTests(null); });

  const until = async (fn: () => boolean, ms = 8000) => {
    const t0 = Date.now();
    while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); }
  };

  it("sends confirm_draft_id (+ blueprint_edits) once; the paper comes back with a test_id; nothing is generated before", async () => {
    const { agentStore, CONFIRM_BUBBLE } = await import("@/lib/agent/store");
    for (const l of ["hinglish", "en", "hi"] as const) expect(CONFIRM_BUBBLE[l]).toBe(DICTS[l]["blueprint.confirm"]);
    agentStore._reset();
    agentStore.init("user-1");
    agentStore.send("10th maths ka paper banao");
    await until(() => !agentStore.getState().chat.busy && agentStore.getState().chat.turns.length === 2);
    const blocks = () => agentStore.getState().chat.turns.flatMap((t) => t.blocks);
    const blueprint = blocks().find((b) => b.kind === "blueprint") as any;
    expect(blueprint.ev.needs_confirmation).toBe(true);
    expect(blocks().some((b) => b.kind === "paper_preview")).toBe(false);

    const api = await import("@/lib/agent/api");
    const sent: unknown[] = [];
    const real = (await api.getAgentApi()).chat;
    setAgentApiForTests({ ...(await api.getAgentApi()), chat: (o: any) => { sent.push(o.body); return real(o); } } as any);

    const edits = blueprint.ev.sections.map((s: any) => ({ ...s }));
    agentStore.confirmBlueprint(blueprint.ev.draft_id, edits);
    agentStore.confirmBlueprint(blueprint.ev.draft_id, edits); // double tap: busy → ignored
    await until(() => !agentStore.getState().chat.busy);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ confirm_draft_id: blueprint.ev.draft_id, session_id: agentStore.getState().chat.sessionId });
    expect((sent[0] as any).message).toBeUndefined();
    expect((sent[0] as any).blueprint_edits).toHaveLength(blueprint.ev.sections.length);
    const turns = agentStore.getState().chat.turns;
    expect(turns[2].text).toBe("Haan, paper banao");
    const paper = blocks().find((b) => b.kind === "paper_preview") as any;
    expect(typeof paper.ev.test_id).toBe("string");
  });

  it("does nothing without a session or a draft id", async () => {
    const { agentStore } = await import("@/lib/agent/store");
    localStorage.clear(); // the previous test left a "last session" pref for user-1
    agentStore._reset();
    agentStore.init("user-1");
    agentStore.confirmBlueprint("drft-1");
    agentStore.confirmBlueprint("");
    expect(agentStore.getState().chat.turns).toHaveLength(0);
  });
});

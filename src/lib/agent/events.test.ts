import { beforeEach, describe, it, expect } from "vitest";
import { chatBody } from "./api";
import { CONTRACT_FIXTURES, HIGHLIGHT_GENERATE, LEGACY_1_5_WIRE } from "./contract/fixtures";
import { createSseParser, decodeSseData, parseAgentEvent, parseAgentMeta, parseSessionList } from "./events";
import type { AgentEvent, BlueprintSection } from "./types";

describe("createSseParser", () => {
  it("splits events across chunk boundaries", () => {
    const p = createSseParser();
    expect(p.push('data: {"a":')).toEqual([]);
    expect(p.push('1}\n\ndata: {"b":2}\n')).toEqual(['{"a":1}']);
    expect(p.push("\n")).toEqual(['{"b":2}']);
  });
  it("handles CRLF, comments, other fields and multi-line data", () => {
    const p = createSseParser();
    const out = p.push(": ping\r\n\r\nevent: x\r\nid: 3\r\ndata: line1\r\ndata: line2\r\n\r\n");
    expect(out).toEqual(["line1\nline2"]);
  });
  it("flushes a trailing event on end()", () => {
    const p = createSseParser();
    expect(p.push('data: {"z":1}')).toEqual([]);
    expect(p.end()).toEqual(['{"z":1}']);
    expect(p.end()).toEqual([]);
  });
});

describe("parseAgentEvent", () => {
  const base = { seq: 1, request_id: "r1" };
  it("parses known types", () => {
    const e = decodeSseData(JSON.stringify({ ...base, type: "text_delta", text: "hi" }));
    expect(e?.type).toBe("text_delta");
  });
  it("drops unknown types, bad JSON and missing base fields", () => {
    expect(parseAgentEvent({ ...base, type: "mystery" })).toBeNull();
    expect(decodeSseData("{not json")).toBeNull();
    expect(parseAgentEvent({ type: "text_delta", text: "x" })).toBeNull();
    expect(parseAgentEvent(null)).toBeNull();
  });
  it("fills defaults and filters bad chips", () => {
    const c = parseAgentEvent({ ...base, type: "clarify", question: "Which?", chips: [{ label: "A", value: "a" }, { label: 1 }] });
    expect(c?.type === "clarify" && c.chips).toEqual([{ label: "A", value: "a", hint: null }]);
    const v = parseAgentEvent({ ...base, type: "verification_summary", objective_verified: 1, objective_total: 2,
      rubric_checked: 0, rubric_total: 1, manual_review: ["q3"], marks_sum_ok: true });
    expect(v?.type === "verification_summary" && v.duplicates).toEqual([]);
    const s = parseAgentEvent({ ...base, type: "stat_card", title: "Att", source: "tool:x", as_of: "t" });
    expect(s?.type === "stat_card" && s.value).toBeNull();
  });
});

describe("contract 1.1 additions", () => {
  const base = { seq: 1, request_id: "r1" };
  it("stat_card period/delta are optional strings (null when missing or bad)", () => {
    const a = parseAgentEvent({ ...base, type: "stat_card", title: "Att", value: "83.8", source: "tool:x", as_of: "t", period: "1–5 Nov 2026", delta: "+2.1 pts vs Oct" });
    expect(a?.type === "stat_card" && [a.period, a.delta]).toEqual(["1–5 Nov 2026", "+2.1 pts vs Oct"]);
    const b = parseAgentEvent({ ...base, type: "stat_card", title: "Att", value: "1", source: "tool:x", as_of: "t", delta: 3 });
    expect(b?.type === "stat_card" && [b.period, b.delta]).toEqual([null, null]);
  });
  it("GET /agent/meta (contract 1.3: scope, features, limits)", () => {
    const full = parseAgentMeta({ data_source: "live", read_only: true, role: "hod", first_name: "Priya", institute_name: "MSIT", scope: { level: "department", batch_count: 3, student_count: 45 } });
    expect(full).toMatchObject({ contract_version: "1.3", enabled: true, data_source: "live", read_only: true, role: "hod", first_name: "Priya", institute_name: "MSIT" });
    expect(full?.scope).toMatchObject({ level: "department", batch_count: 3, student_count: 45 });
    expect(full?.features).toMatchObject({ paper_generation: false, cancel: true });
    expect(full?.limits).toMatchObject({ chat_turns_per_10min: 20, institute_daily_tokens: null });
    expect(parseAgentMeta({ data_source: "prod" })).toBeNull();
    expect(parseAgentMeta({ data_source: "demo", role: "root" })?.role).toBe("teacher");
  });
  it("GET /agent/sessions drops bad rows", () => {
    const s = parseSessionList({ items: [{ id: "s1", title: "Aaj ki attendance", created_at: "2026-11-06T10:00:00+05:30", last_message_at: "2026-11-06T10:01:00+05:30", message_count: 2, pinned: false }, { title: "x" }, null] });
    expect(s.items).toHaveLength(1);
    expect(parseSessionList(null).items).toEqual([]);
  });
});

describe("contract 1.6: confirm before generating", () => {
  const edits: BlueprintSection[] = [{ section: "A", qtype: "mcq", count: 5, marks_each: 1 }];
  const wire = (e: unknown) => decodeSseData(JSON.stringify(e)) as AgentEvent;

  it("chatBody: a confirm turn is {session_id, confirm_draft_id}: no message, no language when hinglish", () => {
    expect(chatBody({ session_id: "s1", confirm_draft_id: "d1" })).toEqual({ session_id: "s1", confirm_draft_id: "d1" });
    expect(chatBody({ session_id: "s1", confirm_draft_id: "d1", language: "hinglish" })).toEqual({ session_id: "s1", confirm_draft_id: "d1" });
    expect("message" in chatBody({ session_id: "s1", confirm_draft_id: "d1", message: "stray" })).toBe(false);
  });
  it("chatBody: blueprint_edits only when there are some; the language is kept when not hinglish", () => {
    expect(chatBody({ session_id: "s1", confirm_draft_id: "d1", blueprint_edits: edits })).toEqual({ session_id: "s1", confirm_draft_id: "d1", blueprint_edits: edits });
    expect(chatBody({ session_id: "s1", confirm_draft_id: "d1", blueprint_edits: [] })).toEqual({ session_id: "s1", confirm_draft_id: "d1" });
    expect(chatBody({ session_id: "s1", confirm_draft_id: "d1", blueprint_edits: null, language: "hi" })).toEqual({ session_id: "s1", confirm_draft_id: "d1", language: "hi" });
  });
  it("chatBody: ordinary messages are unchanged (no confirm fields leak in)", () => {
    expect(chatBody({ message: "hi" })).toEqual({ session_id: null, message: "hi" });
    expect(chatBody({ message: "hi", confirm_draft_id: null, blueprint_edits: null })).toEqual({ session_id: null, message: "hi" });
    expect(chatBody({ message: "x", session_id: "s", regenerate_from_seq: 4 })).toEqual({ session_id: "s", regenerate_from_seq: 4 });
  });

  it("a 1.6 blueprint and paper_preview keep their new fields", () => {
    expect(wire(CONTRACT_FIXTURES.blueprint)).toMatchObject({ draft_id: "0f8fad5b-d9cb-469f-a165-70867728950e", question_count: 8, difficulty: "medium", chapter_number: 8, needs_confirmation: true });
    expect(wire(CONTRACT_FIXTURES.paper_preview)).toMatchObject({ test_id: "3c9d2a41-7e55-4b8e-9a10-5d2f6b7c8e90" });
  });
  it("a 1.5 blueprint / paper_preview (none of the new fields) still parses: needs_confirmation false, nothing invented", () => {
    const b = wire(LEGACY_1_5_WIRE.blueprint);
    expect(b).toMatchObject({ type: "blueprint", needs_confirmation: false, subject: "Mathematics" });
    expect(b).not.toHaveProperty("draft_id");
    const p = wire(LEGACY_1_5_WIRE.paper_preview);
    expect(p.type).toBe("paper_preview");
    expect(p).not.toHaveProperty("test_id");
  });
  it("bad 1.6 values are cleaned, not trusted", () => {
    const b = wire({ ...LEGACY_1_5_WIRE.blueprint, draft_id: 7, question_count: "8", difficulty: "", chapter_number: null, needs_confirmation: "yes" });
    expect(b).toMatchObject({ draft_id: null, question_count: null, difficulty: null, chapter_number: null, needs_confirmation: false });
  });
  it("ui_action highlight_generate is accepted (route_key null); an unknown action is still dropped", () => {
    expect(wire(HIGHLIGHT_GENERATE)).toEqual(HIGHLIGHT_GENERATE);
    expect(parseAgentEvent({ seq: 1, request_id: "r", type: "ui_action", action: "highlight_generate" })).toMatchObject({ action: "highlight_generate", route_key: null, params: {} });
    expect(parseAgentEvent({ seq: 1, request_id: "r", type: "ui_action", action: "open_pdf" })).toBeNull();
  });
});

describe("mock adapter: confirm before generating (1.6)", () => {
  beforeEach(async () => { (window as unknown as { __AGENT_MOCK_LATENCY__: number }).__AGENT_MOCK_LATENCY__ = 0; (await import("./mock")).resetMock(); });
  const run = async (body: Parameters<typeof chatBody>[0]) => {
    const { mockApi } = await import("./mock");
    const got: AgentEvent[] = [];
    await mockApi.chat({ body, onEvent: (e) => got.push(e) });
    return got;
  };

  it("a paper request returns a blueprint with draft_id + needs_confirmation and no paper yet; Confirm returns the paper + navigate", async () => {
    const first = await run({ message: "Class 10 trigonometry test banao, 40 marks" });
    const bp = first.find((e) => e.type === "blueprint");
    expect(bp).toMatchObject({ needs_confirmation: true, question_count: 8 });
    const draftId = bp?.type === "blueprint" ? bp.draft_id : null;
    expect(typeof draftId).toBe("string");
    expect(first.some((e) => e.type === "paper_preview")).toBe(false);
    expect(first.at(-1)?.type).toBe("final");
    const sessionId = (first[0] as Extract<AgentEvent, { type: "session" }>).session_id;

    const second = await run({ session_id: sessionId, confirm_draft_id: draftId });
    const preview = second.find((e) => e.type === "paper_preview");
    expect(preview).toMatchObject({ type: "paper_preview", draft_id: draftId });
    const testId = preview?.type === "paper_preview" ? preview.test_id : null;
    expect(typeof testId).toBe("string");
    expect(second.find((e) => e.type === "ui_action")).toMatchObject({ action: "navigate", route_key: "test_generator.ai", params: { test_id: testId } });
    expect(second.at(-1)?.type).toBe("final");
  });
  it("a confirm for a draft the session never had is a 404", async () => {
    const first = await run({ message: "paper banao" });
    const sessionId = (first[0] as Extract<AgentEvent, { type: "session" }>).session_id;
    await expect(run({ session_id: sessionId, confirm_draft_id: "not-a-draft" })).rejects.toMatchObject({ status: 404 });
    await expect(run({ session_id: null, confirm_draft_id: "x" })).rejects.toMatchObject({ status: 404 });
  });
});

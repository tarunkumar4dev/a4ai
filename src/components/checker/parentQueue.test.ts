import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { barLabel, buildQueue, prefetchFresh, PREFETCH_TTL_MS, type QueueRow } from "./parentQueue";

const row = (id: string, o: Partial<QueueRow> = {}): QueueRow => ({
  sheet: { id, student_name: `Student ${id}` }, issue: null, phone: "9876543210", done: false, resend: null, key: `k-${id}`, ...o,
});

describe("Send to all queue", () => {
  it("takes the copies that can go, in list order, and skips the rest with the reason", () => {
    const rows = [
      row("a"), row("b", { issue: "Add a valid parent number in the student profile.", phone: null }),
      row("c"), row("d", { issue: "The name written on this copy is different. Open the copy and confirm it first." }),
      row("e", { issue: "Graded with an older answer key." }), row("f"),
    ];
    const { pending, skipped } = buildQueue(rows);
    expect(pending.map(r => r.sheet.id)).toEqual(["a", "c", "f"]);
    expect(skipped.map(k => k.id)).toEqual(["b", "d", "e"]);
    expect(skipped[0]).toEqual({ id: "b", name: "Student b", reason: "Add a valid parent number in the student profile." });
  });

  it("a copy with no number typed yet is skipped, with a reason", () => {
    const { pending, skipped } = buildQueue([row("a", { phone: "" })]);
    expect(pending).toHaveLength(0);
    expect(skipped[0].reason).toMatch(/mobile number/);
  });

  it("does not offer a chat that was already opened — and does not list it as skipped", () => {
    const { pending, skipped } = buildQueue([row("a", { done: true }), row("b", { done: true, issue: "stale" }), row("c")]);
    expect(pending.map(r => r.sheet.id)).toEqual(["c"]);
    expect(skipped).toHaveLength(0);
  });

  it("a copy whose link was taken back is in the queue even though its old chat counts as opened", () => {
    const { pending } = buildQueue([row("a", { done: true, resend: "Marks changed, send again" }), row("b", { done: true }), row("c")]);
    expect(pending.map(r => r.sheet.id)).toEqual(["a", "c"]);
  });

  it("a send-again copy with an issue is skipped, not queued", () => {
    const { pending, skipped } = buildQueue([row("a", { done: true, resend: "Name changed, send again", issue: "Check the score." })]);
    expect(pending).toHaveLength(0);
    expect(skipped[0].reason).toBe("Check the score.");
  });

  it("a copy that failed this session goes to the end, so one bad copy never blocks the rest", () => {
    const { pending } = buildQueue([row("a"), row("b"), row("c")], new Set(["a"]));
    expect(pending.map(r => r.sheet.id)).toEqual(["b", "c", "a"]);
  });

  it("bar label: Send to all (N) → Next: name · N left → all opened", () => {
    expect(barLabel(3, false, "Student a")).toBe("Send to all (3) →");
    expect(barLabel(3, true, "Student a")).toBe("Next: Student a · 3 left →");
    expect(barLabel(1, true, "Student c")).toBe("Next: Student c · 1 left →");
    expect(barLabel(0, true)).toBe("All chats opened ✓");
    expect(barLabel(0, false)).toBe("Nothing to send");
  });

  it("says Opened, never Sent", () => {
    for (const n of [0, 1, 5]) for (const started of [true, false]) expect(barLabel(n, started, "X")).not.toMatch(/\bsent\b/i);
    const dialog = readFileSync("src/components/checker/ParentCopiesDialog.tsx", "utf8");
    // user-facing status words: "Opened" for a chat, and nothing claims a message went out
    expect(dialog).toMatch(/Opened/);
    expect(dialog).not.toMatch(/>\s*Sent\b|"Sent"|\bSent to\b|\bsent!/);
    expect(dialog).toMatch(/nothing is sent by a4ai/);
  });

  it("a prepared copy is used only while fresh", () => {
    const now = 1_000_000;
    expect(prefetchFresh(now - 1000, now)).toBe(true);
    expect(prefetchFresh(now - PREFETCH_TTL_MS - 1, now)).toBe(false);
  });
});

describe("Send to all wiring", () => {
  const dialog = readFileSync("src/components/checker/ParentCopiesDialog.tsx", "utf8");
  const copy = readFileSync("src/components/checker/parentCopy.ts", "utf8");

  it("reuses the existing sending path: no new send, no new window code", () => {
    expect(dialog).toMatch(/void prepare\(next\.sheet, phone, next\.key,/);
    expect((dialog.match(/window\.open\(/g) || []).length).toBe(1);            // only reserveChat opens a tab
    expect(dialog).not.toMatch(/fetch\(|functions\.invoke|\/api\/.*whatsapp/i);
  });

  it("a copy whose link was taken back is only staged ahead: its link (and the server's mark) is made at the tap", () => {
    expect(dialog).toMatch(/const full = !head\.resend/);
    expect(dialog).toMatch(/stageParentCopy\(session, head\.sheet/);
    const stage = copy.slice(copy.indexOf("export async function stageParentCopy"), copy.indexOf("export async function prepareParentCopy"));
    expect(stage).toMatch(/stagePdf\(/);
    expect(stage).not.toMatch(/create_parent_pdf_link|createSignedUrl|pdfLink\(/);
  });

  it("the bar is only for WhatsApp chats, not for file sharing", () => {
    expect(dialog).toMatch(/\{!fileMode && contacts && !loadError && \(\s*<footer/);
  });
});

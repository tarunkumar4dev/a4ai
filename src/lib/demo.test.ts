// Demo booking: the shared rules and the book-demo Edge Function's handler (run here without Deno, DB or mail).
import { describe, expect, it } from "vitest";
import { createHandler, type Booking, type Deps, type Mail } from "../../supabase/functions/book-demo/handler";
import { agenda, icsFile, isOpenSlot, openDays, slotLabel, slotsOn, TOPICS } from "../../supabase/functions/book-demo/rules";

const NOW = Date.parse("2026-12-26T14:30:00Z"); // Saturday 8:00 PM IST
const SLOT = "2026-12-28T11:00:00.000Z";        // Monday 4:30 PM IST
const GOOD = { slot_at: SLOT, topics: ["checking", "tests", "nope"], name: "Asha Rao", email: "Asha@School.in", phone: "+91 98765-43210",
  organization: "Green Valley <School>", organization_type: "School", student_count: "1,200", message: "CBSE\nClass 10" };

function setup(over: Partial<Deps> = {}) {
  const rows: (Booking & { id: string })[] = [];
  const mails: { mail: Mail; key: string }[] = [];
  const status: (string | null)[][] = [];
  const handle = createHandler({
    now: () => NOW, origins: ["https://www.a4ai.in"], to: "a4ai.team@gmail.com",
    taken: async (from, to) => rows.map((r) => r.slot_at!).filter((s) => s >= from && s <= to),
    recent: async (by, value) => rows.filter((r) => by === "all" || r[by] === value).length,
    insert: async (row) => {
      if (row.slot_at && rows.some((r) => r.slot_at === row.slot_at)) return "taken";
      rows.push({ ...row, id: `id-${rows.length + 1}` });
      return { id: `id-${rows.length}` };
    },
    mailed: async (_id, team, visitor) => { status.push([team, visitor]); },
    send: async (mail, key) => { mails.push({ mail, key }); },
    ...over,
  });
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await handle(new Request("https://x/book-demo", { method: "POST", body: JSON.stringify(body), headers: { origin: "https://www.a4ai.in", ...headers } }));
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { rows, mails, status, handle, post };
}

describe("rules", () => {
  it("offers Mon to Sat, 10:00 AM to 6:30 PM IST, with 2 hours' notice, 14 days ahead", () => {
    const days = openDays(NOW);
    expect(days[0]).toBe("2026-12-28"); // Saturday evening is over, Sunday is closed
    expect(days.at(-1)).toBe("2027-01-09");
    expect(days).toHaveLength(12);
    const all = slotsOn("2026-12-28", NOW);
    expect(all).toHaveLength(18);
    expect(slotLabel(all[0])).toBe("Mon, 28 Dec, 10:00 AM IST");
    expect(slotLabel(all.at(-1)!)).toBe("Mon, 28 Dec, 6:30 PM IST");
    const mondayNoon = Date.parse("2026-12-28T06:30:00Z");
    expect(slotLabel(slotsOn("2026-12-28", mondayNoon)[0])).toBe("Mon, 28 Dec, 2:00 PM IST");
  });
  it("refuses past, Sunday, off-grid, far and broken times", () => {
    expect(isOpenSlot(SLOT, NOW)).toBe(true);
    for (const bad of ["2026-12-26T14:45:00Z", "2026-12-27T11:00:00Z", "2026-12-28T11:10:00Z", "2026-12-28T20:00:00Z", "2027-01-11T11:00:00Z", "x", ""])
      expect(isOpenSlot(bad, NOW), bad).toBe(false);
  });
  it("the agenda is always 30 minutes", () => {
    for (let n = 0; n <= 4; n++) expect(agenda(TOPICS.slice(0, n).map((t) => t.id)).reduce((a, p) => a + p.min, 0)).toBe(30);
  });
  it("calendar file: right time, escaped text, short lines", () => {
    const ics = icsFile({ uid: "1", title: "Demo, now; ok", slot: SLOT, details: `a\nb ${"x".repeat(200)}`, now: NOW });
    expect(ics).toContain("DTSTART:20261228T110000Z\r\nDTEND:20261228T113000Z");
    expect(ics).toContain("SUMMARY:Demo\\, now\\; ok");
    expect(ics.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
});

describe("book-demo", () => {
  it("saves the booking and mails the team", async () => {
    const t = setup();
    const r = await t.post(GOOD, { "cf-connecting-ip": "1.2.3.4" });
    expect(r).toMatchObject({ status: 200, body: { ok: true, mailed: true, confirmed: true } });
    expect(r.headers.get("access-control-allow-origin")).toBe("https://www.a4ai.in");
    expect(t.rows[0]).toMatchObject({ slot_at: SLOT, email: "asha@school.in", phone: "+919876543210", student_count: 1200, topics: ["tests", "checking"], ip: "1.2.3.4" });
    const { mail, key } = t.mails[0];
    expect(key).toBe("id-1.team");
    expect(mail).toMatchObject({ to: "a4ai.team@gmail.com", replyTo: "asha@school.in", subject: "Demo booked: Green Valley <School>, Mon, 28 Dec, 4:30 PM IST" });
    expect(mail.html).toContain("Green Valley &#60;School&#62;");
    expect(mail.html).not.toContain("<School>");
    expect(mail.text).toContain("Wants to see: Test papers, Answer copy checking");
    expect(mail.text).toContain("add=asha%40school.in");
    expect(mail.ics).toContain("DTSTART:20261228T110000Z");
    expect(t.status).toEqual([[null, null]]);
  });
  it("the visitor gets a confirmation: time, plan, calendar, answers go to the team", async () => {
    const t = setup();
    await t.post(GOOD);
    const { mail, key } = t.mails[1];
    expect(key).toBe("id-1.visitor");
    expect(mail).toMatchObject({ to: "asha@school.in", replyTo: "a4ai.team@gmail.com", subject: "Your a4ai demo: Mon, 28 Dec, 4:30 PM IST" });
    expect(mail.text).toContain("Hello Asha,");
    expect(mail.text).toContain("- Test papers: 11 min\n- Answer copy checking: 11 min");
    expect(mail.html).toContain("Add to Google Calendar");
    expect(mail.ics).toContain("DTSTART:20261228T110000Z");
  });
  it("the form can't send somebody a stranger's text or link from our mailbox", async () => {
    const t = setup();
    await t.post({ ...GOOD, name: "www.evil.example win", organization: "http://evil.example", message: "Click evil.example" });
    const { mail } = t.mails[1];
    expect(mail.text.startsWith("Hello,\n")).toBe(true);
    expect(mail.subject + mail.text + mail.html + mail.ics).not.toContain("evil");
  });
  it("on a flood the confirmations stop, bookings and the team's mails go on", async () => {
    let all = 99;
    const t = setup({ recent: async (by) => (by === "all" ? all : 0) });
    expect((await t.post({ ...GOOD, slot_at: null })).body.confirmed).toBe(true);
    all = 100;
    expect((await t.post({ ...GOOD, slot_at: null })).body).toEqual({ ok: true, mailed: true, confirmed: false });
    expect(t.mails.map((m) => m.key)).toEqual(["id-1.team", "id-1.visitor", "id-2.team"]);
    expect(t.status[1][1]).toContain("too many");
  });
  it("only one of the two mails fails: the other still goes, each result is kept", async () => {
    const t = setup({ send: async (m) => { if (m.to !== "a4ai.team@gmail.com") throw new Error("550 no such user"); } });
    expect((await t.post(GOOD)).body).toEqual({ ok: true, mailed: true, confirmed: false });
    expect(t.status).toEqual([[null, "550 no such user"]]);
  });
  it("one visitor per time; the taken time is listed without personal details", async () => {
    const t = setup();
    await t.post(GOOD);
    expect(await t.post({ ...GOOD, email: "b@b.in" })).toMatchObject({ status: 409, body: { code: "taken" } });
    expect(t.mails).toHaveLength(2); // the first visitor's two mails only
    const res = await t.handle(new Request("https://x/book-demo"));
    expect(await res.json()).toEqual({ ok: true, taken: [SLOT] });
  });
  it("no fixed time: saved, mailed, no calendar file", async () => {
    const t = setup();
    await t.post({ ...GOOD, slot_at: null });
    expect(t.rows[0].slot_at).toBeNull();
    expect(t.mails[0].mail.subject).toBe("Demo request: Green Valley <School>");
    expect(t.mails[1].mail.subject).toBe("We've got your a4ai demo request");
    expect(t.mails.map((m) => m.mail.ics)).toEqual([undefined, undefined]);
  });
  it("mail down: tried twice, booking kept, page is told, error recorded", async () => {
    let tries = 0;
    const t = setup({ send: async () => { tries++; throw new Error("Gmail 500"); } });
    expect(await t.post(GOOD)).toMatchObject({ status: 200, body: { ok: true, mailed: false, confirmed: false } });
    expect([tries, t.rows.length, t.status[0]]).toEqual([4, 1, ["Gmail 500", "Gmail 500"]]);
  });
  it("refuses bad input with a clear reason", async () => {
    const t = setup();
    for (const [bad, why] of [[{ name: " " }, "name"], [{ email: "a@b" }, "email"], [{ email: "a,b@c.in" }, "email"], [{ email: "(x)a@b.in" }, "email"], [{ phone: "123" }, "phone"],
      [{ organization: "" }, "school"], [{ slot_at: "2026-12-27T11:00:00Z" }, "time"]] as const) {
      const r = await t.post({ ...GOOD, ...bad });
      expect(r.status, why).toBe(400);
      expect(r.body.error.toLowerCase()).toContain(why);
    }
    expect((await t.post(null)).status).toBe(400);
    expect(t.rows).toHaveLength(0);
  });
  it("no line breaks in the mail subject", async () => {
    const t = setup();
    await t.post({ ...GOOD, organization: "ABC\r\nBcc: x@y.in" });
    expect(t.mails[0].mail.subject).not.toMatch(/[\r\n]/);
  });
  it("bots and floods: hidden field ignored quietly, 3 per email and 6 per IP a day", async () => {
    const t = setup();
    expect((await t.post({ ...GOOD, website: "spam" })).status).toBe(200);
    expect(t.rows).toHaveLength(0);
    const ip = { "cf-connecting-ip": "9.9.9.9" };
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await t.post({ ...GOOD, slot_at: null }, ip)).status);
    for (let i = 0; i < 4; i++) codes.push((await t.post({ ...GOOD, slot_at: null, email: `p${i}@s.in` }, ip)).status);
    expect(codes).toEqual([200, 200, 200, 429, 200, 200, 200, 429]);
  });
  it("another site gets no CORS access; a DB error is a plain 500", async () => {
    const t = setup({ insert: async () => { throw new Error("secret detail"); } });
    const r = await t.post(GOOD, { origin: "https://evil.example" });
    expect(r.headers.get("access-control-allow-origin")).toBe("null");
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("secret");
  });
});

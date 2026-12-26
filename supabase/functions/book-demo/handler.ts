// The whole book-demo function without Deno or Supabase imports, so src/lib/demo.test.ts can run it as is.
// index.ts connects it to the database and to Gmail.
import {
  agenda, googleCalendarUrl, icsFile, isOpenSlot, MAX_TOPICS, openDays, ORG_TYPES, slotLabel, slotsOn, TEAM_PHONE, TOPICS,
  topicLabels, visitorEvent,
} from "./rules.ts";

export type Booking = {
  slot_at: string | null; name: string; email: string; phone: string; organization: string; organization_type: string;
  student_count: number | null; topics: string[]; message: string | null; ip: string | null; user_agent: string;
};
export type Mail = { to: string; replyTo: string; subject: string; html: string; text: string; ics?: string };
export type Deps = {
  now: () => number;
  origins: string[];
  /** The team's inbox. */
  to: string;
  /** Booked start times between two moments. */
  taken: (from: string, to: string) => Promise<string[]>;
  /** Requests since a moment, by email, by IP or all of them. */
  recent: (by: "email" | "ip" | "all", value: string, since: string) => Promise<number>;
  /** "taken" when somebody else has the slot (unique index). */
  insert: (row: Booking) => Promise<{ id: string } | "taken">;
  /** What happened to the two mails: null = sent, else the reason. */
  mailed: (id: string, team: string | null, visitor: string | null) => Promise<void>;
  /** Throws when the mail wasn't accepted. `key` becomes the Message-ID, the same on a retry. */
  send: (mail: Mail, key: string) => Promise<void>;
};

const LIMIT = { email: 3, ip: 6 }; // requests in 24 hours (a school shares one IP)
// Gmail stops an account that sends about 500 mails a day, the team's own mails included. On a flood the visitors'
// confirmations stop first; bookings and the team's mails go on.
const CONFIRMATIONS_A_DAY = 100;

const clean = (v: unknown, max: number, lines = false) =>
  // deno-lint-ignore no-control-regex
  String(v ?? "").replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]+/g, lines ? "" : " ").trim().slice(0, max);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BUTTON = "display:inline-block;background:#111111;color:#ffffff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:bold";

export function parse(body: Record<string, unknown>, now: number): Booking | string {
  const name = clean(body.name, 100), email = clean(body.email, 200).toLowerCase(), organization = clean(body.organization, 160);
  const phone = clean(body.phone, 30).replace(/[^\d+]/g, "");
  if (name.length < 2) return "Please enter your name.";
  if (!/^[^\s@,<>"'();:\\[\]]+@[^\s@,<>"'();:\\[\]]+\.[^\s@,<>"'();:\\[\]]+$/.test(email)) return "Please enter a valid email.";
  if (!/^\+?\d{8,15}$/.test(phone)) return "Please enter a valid phone number.";
  if (organization.length < 2) return "Please enter your school or institute's name.";
  const students = Number(String(body.student_count ?? "").replace(/\D/g, ""));
  const slot = body.slot_at ? String(body.slot_at) : null;
  if (slot && !isOpenSlot(slot, now)) return "This time is no longer open. Please pick another one.";
  const topics = Array.isArray(body.topics) ? body.topics : [];
  return {
    slot_at: slot && new Date(slot).toISOString(), name, email, phone, organization,
    organization_type: ORG_TYPES.includes(String(body.organization_type)) ? String(body.organization_type) : "Institute",
    student_count: students > 0 && students < 10_000_000 ? students : null,
    topics: TOPICS.map((t) => t.id as string).filter((id) => topics.includes(id)).slice(0, MAX_TOPICS),
    message: clean(body.message, 3000, true) || null, ip: null, user_agent: "",
  };
}

/** To the a4ai team: who, when, what they want to see. */
export function teamMail(b: Booking, id: string, now: number, to: string): Mail {
  const when = b.slot_at ? slotLabel(b.slot_at) : "No fixed time, contact them first";
  const rows: [string, string][] = [
    ["When", when], ["Name", b.name], ["Organisation", `${b.organization} (${b.organization_type})`],
    ["Students", b.student_count ? b.student_count.toLocaleString("en-IN") : "Not given"],
    ["Email", b.email], ["Phone", b.phone],
    ["Wants to see", topicLabels(b.topics).join(", ") || "A quick tour"], ["Message", b.message || "None"],
  ];
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n");
  const title = `a4ai demo: ${b.organization}`;
  // One tap creates the event with the visitor as guest: Google then sends them the invite (and the Meet link, if added).
  const calendar = b.slot_at && googleCalendarUrl({ title, slot: b.slot_at, guest: b.email, details: text.slice(0, 900) });
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#1B1B1B">
<h2 style="margin:0 0 4px">${b.slot_at ? "New demo booked" : "New demo request"}</h2>
<p style="margin:0 0 16px;font-size:18px;font-weight:bold;color:#D93F4D">${esc(when)}</p>
<table style="border-collapse:collapse;width:100%">${rows.slice(1).map(([k, v]) =>
    `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #E5E7EB;color:#5D6570;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:8px 0;border-top:1px solid #E5E7EB">${esc(v).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>
${calendar ? `<p style="margin:20px 0"><a href="${esc(calendar)}" style="${BUTTON}">Add to Google Calendar and invite them</a></p>` : ""}
<p style="font-size:14px"><a href="mailto:${esc(b.email)}?subject=${encodeURIComponent("Your a4ai demo")}" style="color:#D93F4D;font-weight:bold">Write to ${esc(b.name)}</a> &nbsp; <a href="tel:${esc(b.phone)}" style="color:#D93F4D;font-weight:bold">Call ${esc(b.phone)}</a></p></div>`;
  return {
    to, replyTo: b.email, html, text: calendar ? `${text}\n\nAdd to calendar and invite them: ${calendar}` : text,
    subject: `${b.slot_at ? "Demo booked" : "Demo request"}: ${b.organization}${b.slot_at ? `, ${when}` : ""}`,
    ...(b.slot_at ? { ics: icsFile({ uid: id, title, slot: b.slot_at, details: text, now }) } : {}),
  };
}

/** To the visitor. Anyone can type anyone's address into the form, so nothing they typed is repeated here except a
 *  plain first name: the form can't be used to send somebody a message or a link from our mailbox. */
export function visitorMail(b: Booking, id: string, now: number, team: string): Mail {
  const first = b.name.split(" ")[0];
  const hello = /^[\p{L}\p{M}'-]{2,25}$/u.test(first) ? `Hello ${first},` : "Hello,";
  const event = b.slot_at ? visitorEvent(b.slot_at, b.topics) : null;
  const intro = event
    ? "Your a4ai demo is booked. We'll send the joining link to this email address before it starts."
    : "Thank you for asking for an a4ai demo. We'll write or call soon to fix a time that suits you.";
  const change = `To change something, reply to this email or call ${TEAM_PHONE.label}.`;
  const ignore = "If you didn't ask for a demo, you can ignore this email.";
  const plan = agenda(b.topics);
  const calendar = event && googleCalendarUrl(event);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#1B1B1B;font-size:15px;line-height:1.5">
<p>${esc(hello)}</p><p>${esc(intro)}</p>
${b.slot_at ? `<p style="margin:16px 0;font-size:20px;font-weight:bold;color:#D93F4D">${esc(slotLabel(b.slot_at))}</p>` : ""}
<p style="margin:20px 0 6px;font-weight:bold">Your 30 minutes</p>
<table style="border-collapse:collapse;width:100%">${plan.map((p) =>
    `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #E5E7EB">${esc(p.label)}</td><td style="padding:8px 0;border-top:1px solid #E5E7EB;color:#5D6570;text-align:right;white-space:nowrap">${p.min} min</td></tr>`).join("")}</table>
${calendar ? `<p style="margin:20px 0"><a href="${esc(calendar)}" style="${BUTTON}">Add to Google Calendar</a></p>` : ""}
<p>${esc(change)}</p><p>Team a4ai<br><a href="https://www.a4ai.in" style="color:#D93F4D">www.a4ai.in</a></p>
<p style="color:#5D6570;font-size:12px">${esc(ignore)}</p></div>`;
  const text = [
    hello, intro, b.slot_at && slotLabel(b.slot_at), `Your 30 minutes:\n${plan.map((p) => `- ${p.label}: ${p.min} min`).join("\n")}`,
    calendar && `Add to Google Calendar: ${calendar}`, change, "Team a4ai\nhttps://www.a4ai.in", ignore,
  ].filter(Boolean).join("\n\n");
  return {
    to: b.email, replyTo: team, html, text,
    subject: b.slot_at ? `Your a4ai demo: ${slotLabel(b.slot_at)}` : "We've got your a4ai demo request",
    ...(event ? { ics: icsFile({ ...event, uid: id, now }) } : {}),
  };
}

export function createHandler(d: Deps) {
  /** Two tries. null = sent, else the reason. */
  const deliver = async (mail: Mail, key: string): Promise<string | null> => {
    let failed: string | null = null;
    for (let i = 0; i < 2; i++) {
      try { await d.send(mail, key); return null; } catch (e) { failed = String((e as Error)?.message || e).slice(0, 300); }
    }
    console.error(`demo ${key}: mail not sent: ${failed}`);
    return failed;
  };

  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get("Origin");
    const headers: Record<string, string> = {
      "Access-Control-Allow-Origin": d.origins.includes("*") || (origin && d.origins.includes(origin)) ? origin ?? "*" : "null",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, authorization, x-client-info, apikey",
      "Cache-Control": "no-store",
      Vary: "Origin",
    };
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const now = d.now();
    try {
      if (req.method === "GET") { // only times, never who booked them
        const days = openDays(now);
        if (!days.length) return json(200, { ok: true, taken: [] });
        const taken = await d.taken(slotsOn(days[0], now)[0], slotsOn(days[days.length - 1], now).slice(-1)[0]);
        return json(200, { ok: true, taken: taken.map((t) => new Date(t).toISOString()) });
      }
      if (req.method !== "POST") return json(405, { ok: false, error: "Only GET and POST." });

      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object") return json(400, { ok: false, error: "Something in the form isn't right." });
      if (body.website) return json(200, { ok: true, mailed: true, confirmed: true }); // hidden field: only bots fill it
      const b = parse(body, now);
      if (typeof b === "string") return json(400, { ok: false, error: b });

      b.ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || null;
      b.user_agent = clean(req.headers.get("user-agent"), 300);
      const since = new Date(now - 86_400_000).toISOString();
      const [byEmail, byIp, all] = await Promise.all([
        d.recent("email", b.email, since), b.ip ? d.recent("ip", b.ip, since) : 0, d.recent("all", "", since),
      ]);
      if (byEmail >= LIMIT.email || byIp >= LIMIT.ip) {
        return json(429, { ok: false, error: `We already have your request. To change it, write to ${d.to}.` });
      }

      const row = await d.insert(b);
      if (row === "taken") return json(409, { ok: false, code: "taken", error: "Someone just booked this time. Please pick another one." });

      // The booking is saved: a mail problem is recorded and told to the page, never an error for the visitor.
      const [team, visitor] = await Promise.all([
        deliver(teamMail(b, row.id, now, d.to), `${row.id}.team`),
        all < CONFIRMATIONS_A_DAY ? deliver(visitorMail(b, row.id, now, d.to), `${row.id}.visitor`) : "not sent: too many requests today",
      ]);
      await d.mailed(row.id, team, visitor).catch((e) => console.error(`demo ${row.id}: mail status not saved`, e));
      return json(200, { ok: true, mailed: !team, confirmed: !visitor });
    } catch (e) {
      console.error("book-demo failed:", e);
      return json(500, { ok: false, error: "Could not save your booking. Please try again." });
    }
  };
}

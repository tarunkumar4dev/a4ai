/// <reference lib="deno.unstable" />
// supabase/functions/book-demo — the "Book a demo" page (/contact).
//   GET  → { taken: [start times] }
//   POST → saves the booking (demo_bookings, migration 73), then sends two mails from the team's own Gmail:
//          one to the team, one confirmation to the visitor.
/* ========= ENV (supabase secrets set ...) =========
   GMAIL_APP_PASSWORD  16 letters from https://myaccount.google.com/apppasswords, signed in as GMAIL_USER with
                       2-Step Verification on. Changing the Google password deletes it: make a new one and set it again.
   GMAIL_USER          default a4ai.team@gmail.com (the account the mails are sent from)
   DEMO_MAIL_TO        default GMAIL_USER (where the team reads bookings)
   ALLOWED_ORIGINS     shared with submit-contact
   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — provided by Supabase automatically
===================================================== */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@10.6.7";
import { createHandler } from "./handler.ts";
import { TEAM_EMAIL } from "./rules.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const user = Deno.env.get("GMAIL_USER") || TEAM_EMAIL;
const pass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s/g, ""); // Google shows it with spaces
const SEND_MS = 10_000; // two tries must fit in the page's 25 s
const gmail = nodemailer.createTransport({
  host: "smtp.gmail.com", port: 465, secure: true, // Supabase blocks 25 and 587
  auth: { user, pass }, connectionTimeout: SEND_MS, greetingTimeout: SEND_MS, socketTimeout: SEND_MS,
});

Deno.serve(createHandler({
  now: () => Date.now(),
  origins: (Deno.env.get("ALLOWED_ORIGINS") || "*").split(",").map((s) => s.trim()),
  to: Deno.env.get("DEMO_MAIL_TO") || user,

  async taken(from, to) {
    const { data, error } = await db.from("demo_bookings").select("slot_at").gte("slot_at", from).lte("slot_at", to).neq("status", "cancelled");
    if (error) throw error;
    return data.map((r) => r.slot_at as string);
  },
  async recent(by, value, since) {
    const q = db.from("demo_bookings").select("id", { head: true, count: "exact" }).gte("created_at", since);
    const { count, error } = await (by === "all" ? q : q.eq(by, value));
    if (error) throw error;
    return count ?? 0;
  },
  async insert(row) {
    const { data, error } = await db.from("demo_bookings").insert(row).select("id").single();
    if (error?.code === "23505") return "taken";
    if (error) throw error;
    return data;
  },
  async mailed(id, team, visitor) {
    const at = new Date().toISOString();
    const r = await db.from("demo_bookings").update({
      mail_sent_at: team ? null : at, mail_error: team, confirm_sent_at: visitor ? null : at, confirm_error: visitor,
    }).eq("id", id);
    if (r.error) throw r.error;
  },
  async send(mail, key) {
    if (!pass) throw new Error("GMAIL_APP_PASSWORD is not set");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("Gmail did not answer in time")), SEND_MS); });
    const sent = gmail.sendMail({
      from: { name: "a4ai", address: user }, to: { name: "", address: mail.to }, replyTo: { name: "", address: mail.replyTo },
      subject: mail.subject, text: mail.text, html: mail.html, messageId: `<${key}@a4ai.in>`,
      attachments: mail.ics ? [{ filename: "a4ai-demo.ics", content: mail.ics, contentType: "text/calendar; charset=utf-8" }] : [],
    });
    try { await Promise.race([sent, late]); } finally { clearTimeout(timer); }
  },
}));

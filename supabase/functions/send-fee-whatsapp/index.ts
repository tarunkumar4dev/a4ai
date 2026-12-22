/// <reference lib="deno.unstable" />
// supabase/functions/send-fee-whatsapp/index.ts
//
// Sends queued fee WhatsApp messages (reminders, receipts, reversal notes, the owner's weekly summary) from the
// fee_messages outbox (migration 62) through the Meta Cloud API — the same provider, number and token as
// send-whatsapp-otp. Business-started messages need APPROVED utility templates; until the FEE_WA_TEMPLATE_*
// secrets name approved templates every message fails as "not configured" (final, visible in Fees → Settings),
// and staff use the manual WhatsApp button instead.
//
// Woken by: pg_net right after a commit (a4_fee_dispatch_kick, header X-Job-Secret), pg_cron every minute
// (fee_cron_dispatch → same kick), and the app after a send (signed-in user's JWT). Each call drains up to
// MAX_PER_CALL messages: claim (fee_message_claim, SKIP LOCKED — two calls never send the same row) → send →
// fee_message_finish (retry after 1 min / 5 min, then failed). Deliveries: fee_message_status from Meta's webhook.
//
/* ========= ENV (supabase secrets set ...) =========
   WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_GRAPH_VERSION — shared with send-whatsapp-otp
   FEE_DISPATCH_SECRET        = vault secret fee_whatsapp_secret (pg_net sends it as X-Job-Secret)
   FEE_WA_TEMPLATE_REMINDER   body {{1}} parent name {{2}} dues {{3}} total {{4}} institute
   FEE_WA_TEMPLATE_RECEIPT    body {{1}} parent {{2}} student {{3}} amount {{4}} receipt no. {{5}} date {{6}} institute;
                              URL button https://www.a4ai.in/fee-receipt/{{1}} (the link token)
   FEE_WA_TEMPLATE_REVERSAL   body {{1}} parent {{2}} receipt no. {{3}} amount {{4}} reason {{5}} institute
   FEE_WA_TEMPLATE_WEEKLY_SUMMARY  body {{1}} pending students {{2}} outstanding {{3}} 30+ days overdue {{4}} institute
   FEE_WA_LANG                default "hi" (template language code exactly as in WhatsApp Manager)
   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — provided by Supabase automatically
===================================================== */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { buildRequest, isRetryable, mask, type FeeMessage } from "./logic.ts";

const WA_TOKEN = Deno.env.get("WHATSAPP_TOKEN") || "";
const WA_PHONE_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const GRAPH_VERSION = Deno.env.get("WHATSAPP_GRAPH_VERSION") || "v21.0";
const SECRET = Deno.env.get("FEE_DISPATCH_SECRET") || "";
const TEMPLATES = {
  reminder: Deno.env.get("FEE_WA_TEMPLATE_REMINDER") || undefined,
  receipt: Deno.env.get("FEE_WA_TEMPLATE_RECEIPT") || undefined,
  reversal: Deno.env.get("FEE_WA_TEMPLATE_REVERSAL") || undefined,
  weekly_summary: Deno.env.get("FEE_WA_TEMPLATE_WEEKLY_SUMMARY") || undefined,
  lang: Deno.env.get("FEE_WA_LANG") || "hi",
  siteUrl: "https://www.a4ai.in",
};
const MAX_PER_CALL = 60;
const META_TIMEOUT_MS = 8000;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Constant-time string compare (the secret must not leak through response timing). */
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** pg_net / cron with the shared secret, or any signed-in user (they can only make the queue move sooner). */
async function allowed(req: Request): Promise<boolean> {
  const s = req.headers.get("x-job-secret");
  if (SECRET && s && safeEqual(s, SECRET)) return true;
  const auth = req.headers.get("authorization") || "";
  const jwt = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!jwt) return false;
  const { data, error } = await admin.auth.getUser(jwt);
  return !error && !!data?.user;
}

async function send(m: FeeMessage): Promise<{ ok: true; id: string } | { ok: false; error: string; retry: boolean }> {
  const built = buildRequest(m, TEMPLATES);
  if ("error" in built) return { ok: false, error: built.error, retry: false };
  if (!WA_TOKEN || !WA_PHONE_ID) return { ok: false, error: "WhatsApp sender is not configured (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID)", retry: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), META_TIMEOUT_MS);
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${WA_PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(built.body),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body?.messages?.[0]?.id) return { ok: true, id: String(body.messages[0].id) };
    const code: number | undefined = body?.error?.code;
    return { ok: false, error: `HTTP ${res.status}${code ? ` code ${code}` : ""}: ${body?.error?.message ?? "no message id"}`.slice(0, 900),
             retry: isRetryable(res.status, code) };
  } catch (e) {
    return { ok: false, error: `network: ${(e as Error).message}`.slice(0, 900), retry: true };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!(await allowed(req))) return json(401, { error: "Not allowed" });

  let sent = 0, failed = 0, retried = 0;
  while (sent + failed + retried < MAX_PER_CALL) {
    const { data, error } = await admin.rpc("fee_message_claim", { p_limit: 20 });
    if (error) { console.error("send-fee-whatsapp: claim failed", error.message); return json(500, { error: "claim failed" }); }
    const batch = (data ?? []) as FeeMessage[];
    if (batch.length === 0) break;
    for (const m of batch) {
      const r = await send(m);
      const fin = await admin.rpc("fee_message_finish", r.ok
        ? { p_id: m.id, p_ok: true, p_provider_message_id: r.id }
        : { p_id: m.id, p_ok: false, p_error: r.error, p_retryable: r.retry });
      if (fin.error) console.error("send-fee-whatsapp: finish failed", m.id, fin.error.message);
      if (r.ok) { sent++; console.log(`send-fee-whatsapp: ${m.kind} sent to=${mask(m.to_phone)}`); }
      else if (fin.data === "queued") retried++;
      else { failed++; console.warn(`send-fee-whatsapp: ${m.kind} failed to=${mask(m.to_phone)}: ${r.error}`); }
    }
  }
  return json(200, { sent, failed, retried });
});

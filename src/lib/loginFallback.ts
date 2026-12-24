// src/lib/loginFallback.ts
// Sign-in must not depend only on WhatsApp (LOGIN_EMAIL_FALLBACK, migration 69).
//
// The WhatsApp OTP is delivered by a Supabase Send SMS Hook (supabase/functions/send-whatsapp-otp → Meta Cloud API).
// When that fails — billing, a banned number, a quality-rating drop, a Meta outage — the account can get its code by
// email instead: Supabase Auth's own email OTP (signInWithOtp({ email }) + verifyOtp({ type: "email" })), the same
// mailer as the signup confirmation emails. No new vendor.
//
// Everything here is plain functions over an injected Supabase client, so the login page stays thin and the
// paths (WhatsApp, email, the failover between them) are tested without a browser.
//
// Abuse protection equals the WhatsApp path:
//   browser   RateLimiter.checkEmailOtpLimit — the same 5 a day / 20 s as WhatsApp, per address (the page also runs
//             the same WAF / honeypot, lockout and captcha checks before calling requestEmailCode)
//   server    a4_email_otp_check → the SAME a4_otp_rate_check as the WhatsApp hook, on a hash of the address, plus at
//             most 10 different addresses an hour from one IP
//   Supabase  per-address email frequency, per-IP sign-in limits, the project's emails-per-hour cap

import type { SupabaseClient } from "@supabase/supabase-js";
import { RateLimiter } from "@/lib/security/rateLimiter";

type Db = Pick<SupabaseClient, "rpc" | "auth">;

/** Built-in default when the server switch cannot be read (migration 69 not applied). */
export const EMAIL_FALLBACK_ENV =
  String(import.meta.env.VITE_LOGIN_EMAIL_FALLBACK ?? "false").toLowerCase() === "true";

/** Missing function (migration not applied) vs a real error. */
const missingRpc = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message || ""));

let flagPromise: Promise<boolean> | null = null;

/** LOGIN_EMAIL_FALLBACK, read once per page load from the login_settings row (no deploy to switch it). */
export function loadEmailFallbackFlag(db: Db): Promise<boolean> {
  if (!flagPromise) {
    flagPromise = (async () => {
      try {
        const { data, error } = await db.rpc("a4_login_config");
        if (error) return EMAIL_FALLBACK_ENV;
        const v = (data as { email_fallback?: unknown } | null)?.email_fallback;
        return typeof v === "boolean" ? v : EMAIL_FALLBACK_ENV;
      } catch {
        return EMAIL_FALLBACK_ENV;
      }
    })();
  }
  return flagPromise;
}

/** Tests only: forget the cached flag. */
export function resetEmailFallbackFlag(): void {
  flagPromise = null;
}

/** Does the account with this number have an email to send a code to? null = unknown (throttled, error). */
export async function emailOnFileForPhone(db: Db, phone: string): Promise<boolean | null> {
  try {
    const { data, error } = await db.rpc("a4_login_email_on_file", { p_phone: phone });
    if (error) return null;
    return typeof data === "boolean" ? data : null;
  } catch {
    return null;
  }
}

// ── WhatsApp failed: what kind of failure, and is email the way out? ──

export type WhatsAppFailure =
  | "outage" | "slow" | "limit" | "not_on_whatsapp" | "no_account" | "invalid_number" | "other";

/** The hook's / Supabase's message (send-whatsapp-otp explainMetaError, GoTrue) → what went wrong. */
export function classifyWhatsAppFailure(message: string | undefined): WhatsAppFailure {
  const m = message || "";
  if (/signups not allowed|sign up first/i.test(m)) return "no_account";
  if (/valid 10-digit|sahi 10-digit|invalid phone/i.test(m)) return "invalid_number";
  if (/not on whatsapp|whatsapp nahi mila/i.test(m)) return "not_on_whatsapp";
  if (/slow|time(d)? ?out|504|abort/i.test(m)) return "slow";
  if (/\d+ seconds?\b|hour|today|tomorrow|24 hours|limit|too many|rate/i.test(m)) return "limit";
  if (/unavailable|hook|sms|provider|could not send|not configured|whatsapp/i.test(m)) return "outage";
  return "other";
}

export type EmailOffer = "offer" | "no_email" | "none";

/** After a failed WhatsApp send: offer the email code (the account has, or may have, an email), say there is no
 *  email on the account, or say nothing (fallback off, a typo in the number, an unknown number). */
export function emailOffer(kind: WhatsAppFailure, emailOnFile: boolean | null, enabled: boolean): EmailOffer {
  if (!enabled || kind === "invalid_number" || kind === "no_account") return "none";
  return emailOnFile === false ? "no_email" : "offer";
}

/** The WhatsApp send can hang on a dead network; after this long the page treats it as failed and offers email. */
export const WHATSAPP_SEND_TIMEOUT_MS = 15_000;

export class TimeoutError extends Error {
  constructor() {
    super("WhatsApp is responding slowly (timed out).");
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new TimeoutError()), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// ── the email code ──

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isValidEmail = (email: string) =>
  normalizeEmail(email).length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizeEmail(email));

/** Supabase's email-OTP errors → what the teacher reads. */
export function friendlyEmailOtpError(message: string | undefined): string {
  const m = message || "";
  const wait = m.match(/(\d+) seconds?\b/i);
  if (wait) return `You can request a new code in ${wait[1]} seconds.`;
  if (/signups not allowed|user not found|no user/i.test(m)) {
    return "No a4ai account uses this email. Check the address, or sign in with Google or your password.";
  }
  if (/expired|invalid|token/i.test(m)) return "The code is wrong or has expired. Tap Resend and enter the new code.";
  if (/rate limit|too many|exceeded/i.test(m)) return "Too many codes were requested. Try again in a few minutes.";
  if (/smtp|sending|mail|confirmation/i.test(m)) {
    return "Email codes can't be sent right now. Sign in with Google or your password, or try again shortly.";
  }
  return m || "Could not send the code. Please try again shortly.";
}

/** ok, or why not (message) and when to retry (seconds). One shape: the app is not built with strict null checks,
 *  where a discriminated union would not narrow. */
export interface CodeResult { ok: boolean; message?: string; retryAfterSec?: number }

const SERVER_REASON: Record<string, (sec: number) => string> = {
  too_soon: sec => `You can request a new code in ${sec} seconds.`,
  hourly_limit: () => "Too many codes were sent to this email. Try again in an hour or sign in another way.",
  daily_limit: () => "This email has used today's codes. Try again later or sign in with Google or your password.",
  ip_limit: () => "Too many codes were requested from this network. Try again in an hour.",
  invalid: () => "Enter a valid email address.",
};

/** Ask for a sign-in code by email. The page has already run its WAF / honeypot / lockout / captcha checks. */
export async function requestEmailCode(db: Db, emailRaw: string, redirectTo: string): Promise<CodeResult> {
  const email = normalizeEmail(emailRaw);
  if (!isValidEmail(email)) return { ok: false, message: "Enter a valid email address." };

  const local = RateLimiter.checkEmailOtpLimit(email);
  if (!local.allowed) return { ok: false, message: local.reason || "Please wait before asking for another code.", retryAfterSec: local.retryAfterSec };

  // Server-side limit, the same one the WhatsApp hook uses. Fails closed on a real error, like the hook does;
  // a missing function (migration 69 not applied) leaves the browser and Supabase limits.
  try {
    const { data, error } = await db.rpc("a4_email_otp_check", { p_email: email });
    if (error && !missingRpc(error)) return { ok: false, message: "Could not send the code. Please try again shortly." };
    const row = (error ? null : data) as { allowed?: boolean; reason?: string; retry_after_sec?: number } | null;
    if (row && row.allowed === false) {
      const sec = Number(row.retry_after_sec) || 60;
      const say = SERVER_REASON[row.reason || ""] || SERVER_REASON.daily_limit;
      return { ok: false, message: say(sec), retryAfterSec: row.reason === "too_soon" ? sec : undefined };
    }
  } catch {
    return { ok: false, message: "Could not send the code. Please try again shortly." };
  }

  const { error } = await db.auth.signInWithOtp({
    email,
    // Sign-in only: an unknown address must not silently become a new (role-less) account — as on the phone path.
    // The email also carries a link; tapping it signs in on this device too.
    options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
  });
  if (error) {
    const wait = Number(error.message?.match(/(\d+) seconds?\b/i)?.[1]);
    return { ok: false, message: friendlyEmailOtpError(error.message), retryAfterSec: wait > 0 && wait <= 600 ? wait : undefined };
  }
  RateLimiter.recordEmailOtpSent(email);
  return { ok: true };
}

/** Sign in with the code from the email. */
export async function verifyEmailCode(db: Db, emailRaw: string, code: string) {
  return db.auth.verifyOtp({ email: normalizeEmail(emailRaw), token: code, type: "email" });
}

// ── "add an email" for accounts that only have a phone ──

const PROMPT_KEY = "a4ai_add_email_snooze_until";
export const PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

interface UserLike { email?: string | null; phone?: string | null; new_email?: string | null }

/** Show "add an email" when the account signs in by phone only and the teacher has not snoozed it. */
export function shouldPromptAddEmail(user: UserLike | null | undefined, enabled: boolean, now = Date.now()): boolean {
  if (!enabled || !user) return false;
  if ((user.email || "").trim()) return false;
  if (!(user.phone || "").trim()) return false;
  let until = 0;
  try { until = Number(localStorage.getItem(PROMPT_KEY)) || 0; } catch { /* storage blocked: show it */ }
  return now >= until;
}

export function snoozeAddEmailPrompt(now = Date.now()): void {
  try { localStorage.setItem(PROMPT_KEY, String(now + PROMPT_SNOOZE_MS)); } catch { /* storage blocked */ }
}

/** Add an email to a phone-only account. Supabase mails the new address a confirmation link; once it is clicked the
 *  address is on the account and the email code works. */
export async function addEmailToAccount(db: Db, emailRaw: string, redirectTo: string): Promise<CodeResult> {
  const email = normalizeEmail(emailRaw);
  if (!isValidEmail(email)) return { ok: false, message: "Enter a valid email address." };
  const { error } = await db.auth.updateUser({ email }, { emailRedirectTo: redirectTo });
  if (error) {
    if (/already|registered|exists/i.test(error.message || "")) {
      return { ok: false, message: "This email is already used by another a4ai account. Use a different email." };
    }
    return { ok: false, message: friendlyEmailOtpError(error.message) };
  }
  return { ok: true };
}

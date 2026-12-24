// LOGIN_EMAIL_FALLBACK: the WhatsApp path's failures, the email path, and the failover from one to the other —
// on a fake Supabase client (no network). The SQL side (limits, IP caps, "email on file") is tested on a real
// Postgres by supabase/tests/login_email_fallback/run_local.py.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addEmailToAccount, classifyWhatsAppFailure, emailOffer, emailOnFileForPhone, friendlyEmailOtpError, isValidEmail,
  loadEmailFallbackFlag, requestEmailCode, resetEmailFallbackFlag, shouldPromptAddEmail, snoozeAddEmailPrompt,
  TimeoutError, verifyEmailCode, withTimeout, PROMPT_SNOOZE_MS,
} from "./loginFallback";
import { RateLimiter, OTP_MAX_PER_DAY } from "./security/rateLimiter";

type RpcAnswer = { data?: unknown; error?: { code?: string; message: string } | null };

function fakeDb(rpc: Record<string, RpcAnswer | (() => RpcAnswer)> = {}, auth: Partial<Record<string, unknown>> = {}) {
  const calls: { rpc: [string, unknown][]; otp: unknown[]; verify: unknown[]; update: unknown[] } =
    { rpc: [], otp: [], verify: [], update: [] };
  const db = {
    rpc: vi.fn(async (name: string, args?: unknown) => {
      calls.rpc.push([name, args]);
      const a = rpc[name];
      const r = typeof a === "function" ? a() : a;
      return { data: r?.data ?? null, error: r?.error ?? null };
    }),
    auth: {
      signInWithOtp: vi.fn(async (args: unknown) => { calls.otp.push(args); return (auth.signInWithOtp as object) ?? { error: null }; }),
      verifyOtp: vi.fn(async (args: unknown) => { calls.verify.push(args); return (auth.verifyOtp as object) ?? { data: { user: { id: "u" } }, error: null }; }),
      updateUser: vi.fn(async (...args: unknown[]) => { calls.update.push(args); return (auth.updateUser as object) ?? { error: null }; }),
    },
  };
  return { db: db as never, calls };
}

beforeEach(() => { localStorage.clear(); resetEmailFallbackFlag(); });
afterEach(() => { vi.useRealTimers(); });

// ─── the switch ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe("LOGIN_EMAIL_FALLBACK", () => {
  it("follows the server row, read once per page load", async () => {
    const { db, calls } = fakeDb({ a4_login_config: { data: { email_fallback: true } } });
    expect(await loadEmailFallbackFlag(db)).toBe(true);
    expect(await loadEmailFallbackFlag(db)).toBe(true);
    expect(calls.rpc.filter(([n]) => n === "a4_login_config")).toHaveLength(1);
  });

  it("is off when the row can't be read (migration not applied) and no build default is set", async () => {
    const { db } = fakeDb({ a4_login_config: { error: { code: "PGRST202", message: "Could not find the function" } } });
    expect(await loadEmailFallbackFlag(db)).toBe(false);
  });
});

// ─── the WhatsApp path's failures ───────────────────────────────────────────────────────────────────────────────────
describe("a failed WhatsApp send", () => {
  // the exact messages send-whatsapp-otp (explainMetaError / hookError) and Supabase return
  it.each([
    ["WhatsApp OTP is unavailable right now. Please sign in with Google or Email.", "outage"],
    ["OTP service is not configured.", "outage"],
    ["Could not send the OTP. Please try again shortly or sign in with Google or Email.", "outage"],
    ["WhatsApp is responding slowly. Please try again.", "slow"],
    ["WhatsApp is responding slowly (timed out).", "slow"],
    ["Too many requests right now. Please try again in a minute.", "limit"],
    ["You can request a new OTP in 45 seconds.", "limit"],
    ["This number has reached today's OTP limit. Try again tomorrow or sign in with Google or Email.", "limit"],
    ["This number is not on WhatsApp. Use your WhatsApp number or sign in with Google or Email.", "not_on_whatsapp"],
    ["Signups not allowed for otp", "no_account"],
    ["Enter a valid 10-digit Indian mobile number.", "invalid_number"],
    ["Failed to fetch", "other"],
  ])("%s → %s", (message, kind) => {
    expect(classifyWhatsAppFailure(message)).toBe(kind);
  });

  it("offers the email code when the account has (or may have) an email", () => {
    for (const kind of ["outage", "slow", "limit", "not_on_whatsapp", "other"] as const) {
      expect(emailOffer(kind, true, true)).toBe("offer");
      expect(emailOffer(kind, null, true)).toBe("offer");          // lookup throttled / failed: still offered
      expect(emailOffer(kind, false, true)).toBe("no_email");
    }
  });

  it("says nothing new for a typo, an unknown number, or with the fallback off", () => {
    expect(emailOffer("invalid_number", true, true)).toBe("none");
    expect(emailOffer("no_account", true, true)).toBe("none");
    expect(emailOffer("outage", true, false)).toBe("none");
  });

  it("a send that hangs times out so the email option can be offered", async () => {
    vi.useFakeTimers();
    const hang = new Promise(() => undefined);
    const p = withTimeout(hang, 15_000);
    vi.advanceTimersByTime(15_000);
    await expect(p).rejects.toBeInstanceOf(TimeoutError);
    await expect(p).rejects.toThrow(/timed out/);
  });

  it("a send that answers in time is passed through", async () => {
    await expect(withTimeout(Promise.resolve({ error: null }), 15_000)).resolves.toEqual({ error: null });
  });

  it("asks the server whether the number's account has an email (never the address)", async () => {
    const { db, calls } = fakeDb({ a4_login_email_on_file: { data: true } });
    expect(await emailOnFileForPhone(db, "9876500001")).toBe(true);
    expect(calls.rpc).toEqual([["a4_login_email_on_file", { p_phone: "9876500001" }]]);
    const throttled = fakeDb({ a4_login_email_on_file: { data: null } });
    expect(await emailOnFileForPhone(throttled.db, "9876500001")).toBeNull();
    const broken = fakeDb({ a4_login_email_on_file: { error: { message: "boom" } } });
    expect(await emailOnFileForPhone(broken.db, "9876500001")).toBeNull();
  });
});

// ─── the email path ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("a sign-in code by email", () => {
  it("checks the server limit, then asks Supabase for a code — sign-in only, never a new account", async () => {
    const { db, calls } = fakeDb({ a4_email_otp_check: { data: { allowed: true } } });
    expect(await requestEmailCode(db, "  Teacher@Example.com ", "https://a4ai.in/auth/callback")).toEqual({ ok: true });
    expect(calls.rpc).toEqual([["a4_email_otp_check", { p_email: "teacher@example.com" }]]);
    expect(calls.otp).toEqual([{ email: "teacher@example.com",
      options: { shouldCreateUser: false, emailRedirectTo: "https://a4ai.in/auth/callback" } }]);
  });

  it("verifies with the email OTP type", async () => {
    const { db, calls } = fakeDb();
    const { error } = await verifyEmailCode(db, "Teacher@Example.com", "123456");
    expect(error).toBeNull();
    expect(calls.verify).toEqual([{ email: "teacher@example.com", token: "123456", type: "email" }]);
  });

  it("the server's limit stops the send and says when to retry", async () => {
    const { db, calls } = fakeDb({ a4_email_otp_check: { data: { allowed: false, reason: "too_soon", retry_after_sec: 42 } } });
    expect(await requestEmailCode(db, "t@example.com", "/")).toEqual(
      { ok: false, message: "You can request a new code in 42 seconds.", retryAfterSec: 42 });
    expect(calls.otp).toEqual([]);
    for (const reason of ["daily_limit", "hourly_limit", "ip_limit"]) {
      const { db: d, calls: c } = fakeDb({ a4_email_otp_check: { data: { allowed: false, reason, retry_after_sec: 3600 } } });
      const r = await requestEmailCode(d, "t@example.com", "/");
      expect(r.ok).toBe(false);
      expect(c.otp).toEqual([]);
    }
  });

  it("fails closed when the server limit errors, like the WhatsApp hook", async () => {
    const { db, calls } = fakeDb({ a4_email_otp_check: { error: { code: "XX000", message: "db down" } } });
    expect((await requestEmailCode(db, "t@example.com", "/")).ok).toBe(false);
    expect(calls.otp).toEqual([]);
  });

  it("without migration 69 the browser and Supabase limits still apply", async () => {
    const { db, calls } = fakeDb({ a4_email_otp_check: { error: { code: "PGRST202", message: "Could not find the function" } } });
    expect(await requestEmailCode(db, "t@example.com", "/")).toEqual({ ok: true });
    expect(calls.otp).toHaveLength(1);
  });

  it("the browser limit is the WhatsApp one: 20 s between codes, 5 a day, per address", async () => {
    vi.useFakeTimers();
    const { db, calls } = fakeDb({ a4_email_otp_check: { data: { allowed: true } } });
    expect((await requestEmailCode(db, "t@example.com", "/")).ok).toBe(true);
    const again = await requestEmailCode(db, "T@example.com", "/");
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.retryAfterSec).toBeGreaterThan(0);
    for (let i = 1; i < OTP_MAX_PER_DAY; i++) {
      vi.advanceTimersByTime(21_000);
      expect((await requestEmailCode(db, "t@example.com", "/")).ok).toBe(true);
    }
    vi.advanceTimersByTime(21_000);
    const sixth = await requestEmailCode(db, "t@example.com", "/");
    expect(sixth.ok).toBe(false);
    expect(calls.otp).toHaveLength(OTP_MAX_PER_DAY);
    expect((await requestEmailCode(db, "other@example.com", "/")).ok).toBe(true);   // per address
  });

  it("does not touch the phone limiter (separate keys)", async () => {
    const { db } = fakeDb({ a4_email_otp_check: { data: { allowed: true } } });
    await requestEmailCode(db, "t@example.com", "/");
    expect(RateLimiter.getOtpRemainingToday("9876500001")).toBe(OTP_MAX_PER_DAY);
    expect(RateLimiter.checkOtpLimit("").reason).toBe("Invalid phone number");
  });

  it("rejects an invalid address before any call", async () => {
    const { db, calls } = fakeDb();
    expect(await requestEmailCode(db, "not-an-email", "/")).toEqual({ ok: false, message: "Enter a valid email address." });
    expect(calls.rpc).toEqual([]);
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail(`${"a".repeat(250)}@b.co`)).toBe(false);
  });

  it.each([
    ["Signups not allowed for otp", /No a4ai account uses this email/],
    ["For security purposes, you can only request this after 37 seconds.", /37 seconds/],
    ["Token has expired or is invalid", /wrong or has expired/],
    ["Email rate limit exceeded", /Too many codes/],
    ["Error sending magic link email", /can't be sent right now/],
  ])("Supabase says %s", async (message, shown) => {
    const { db } = fakeDb({ a4_email_otp_check: { data: { allowed: true } } }, { signInWithOtp: { error: { message } } });
    const r = await requestEmailCode(db, "t@example.com", "/");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(shown);
    expect(friendlyEmailOtpError(message)).toMatch(shown);
  });
});

// ─── the failover, end to end ───────────────────────────────────────────────────────────────────────────────────────
describe("failover: WhatsApp down → code by email → signed in", () => {
  it("walks the whole path the login page takes", async () => {
    const { db, calls } = fakeDb({
      a4_login_config: { data: { email_fallback: true } },
      a4_login_email_on_file: { data: true },
      a4_email_otp_check: { data: { allowed: true } },
    });
    const enabled = await loadEmailFallbackFlag(db);
    const hasEmail = await emailOnFileForPhone(db, "9876500001");
    // the WhatsApp send: the hook answers 502 with its own message (Meta token expired / billing / ban)
    const whatsapp = Promise.reject(new Error("WhatsApp OTP is unavailable right now. Please sign in with Google or Email."));
    const err = await withTimeout(whatsapp, 15_000).catch(e => e as Error);
    expect(emailOffer(classifyWhatsAppFailure((err as Error).message), hasEmail, enabled)).toBe("offer");
    // the teacher taps "Get code on email instead", types the address, gets the code, enters it
    expect(await requestEmailCode(db, "teacher@example.com", "https://a4ai.in/")).toEqual({ ok: true });
    const { error } = await verifyEmailCode(db, "teacher@example.com", "654321");
    expect(error).toBeNull();
    expect(calls.otp).toHaveLength(1);
    expect(calls.verify).toEqual([{ email: "teacher@example.com", token: "654321", type: "email" }]);
  });

  it("an account with no email is told so, and nothing is sent", async () => {
    const { db, calls } = fakeDb({ a4_login_config: { data: { email_fallback: true } }, a4_login_email_on_file: { data: false } });
    const enabled = await loadEmailFallbackFlag(db);
    const hasEmail = await emailOnFileForPhone(db, "9876500002");
    expect(emailOffer(classifyWhatsAppFailure("WhatsApp is responding slowly. Please try again."), hasEmail, enabled)).toBe("no_email");
    expect(calls.otp).toEqual([]);
  });
});

// ─── "add an email" for phone-only accounts ─────────────────────────────────────────────────────────────────────────
describe("the add-email prompt", () => {
  const phoneOnly = { phone: "919876500002", email: "" };

  it("shows for a phone-only account with the fallback on", () => {
    expect(shouldPromptAddEmail(phoneOnly, true)).toBe(true);
    expect(shouldPromptAddEmail(phoneOnly, false)).toBe(false);
    expect(shouldPromptAddEmail({ phone: "919876500001", email: "t@example.com" }, true)).toBe(false);
    expect(shouldPromptAddEmail({ phone: "", email: "" }, true)).toBe(false);   // Google / email accounts
    expect(shouldPromptAddEmail(null, true)).toBe(false);
  });

  it("'Not now' hides it for 7 days on this device", () => {
    const now = 1_000_000;
    snoozeAddEmailPrompt(now);
    expect(shouldPromptAddEmail(phoneOnly, true, now + 1)).toBe(false);
    expect(shouldPromptAddEmail(phoneOnly, true, now + PROMPT_SNOOZE_MS)).toBe(true);
  });

  it("adds the email through Supabase (which mails a confirmation link)", async () => {
    const { db, calls } = fakeDb();
    expect(await addEmailToAccount(db, " Teacher@Example.com ", "https://a4ai.in/")).toEqual({ ok: true });
    expect(calls.update).toEqual([[{ email: "teacher@example.com" }, { emailRedirectTo: "https://a4ai.in/" }]]);
    const taken = fakeDb({}, { updateUser: { error: { message: "A user with this email address has already been registered" } } });
    const r = await addEmailToAccount(taken.db, "x@example.com", "/");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/already used by another a4ai account/);
  });
});

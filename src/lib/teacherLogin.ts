// "Teacher" or "Student" on the login page, and the teacher list check (72_teacher_access_list.sql).
import { supabase } from "@/lib/supabaseClient";

export type LoginAs = "teacher" | "student";
export const isLoginAs = (v: string | null): v is LoginAs => v === "teacher" || v === "student";

// The choice survives the trip to Google and back. Written only when a sign-in starts, read once when it ends.
const KEY = "a4ai_login_as";
export function rememberLoginAs(as: LoginAs): void {
  try { sessionStorage.setItem(KEY, as); } catch { /* storage blocked: the account decides */ }
}
export function takeLoginAs(): LoginAs | null {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return isLoginAs(v) ? v : null;
  } catch { return null; }
}

export type TeacherCheck = "ok" | "not_listed" | "use_email" | "use_phone" | "try_later" | "unknown";
const CACHE_MS = 30_000; // short: someone the team adds right now can try again without a reload
const cache = new Map<string, { at: number; result: Promise<TeacherCheck> }>();

/** Asked before an OTP or a link is sent. "unknown" = no answer (offline, 72 not applied): the caller sends without creating an account. */
export function checkTeacherLogin(by: { email: string } | { phone: string }): Promise<TeacherCheck> {
  const args = "phone" in by ? { p_phone: by.phone } : { p_email: by.email.trim().toLowerCase() };
  const key = JSON.stringify(args);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const result = (async (): Promise<TeacherCheck> => {
    try {
      const { data, error } = await supabase.rpc("a4_teacher_login_check", args);
      return error || typeof data !== "string" ? "unknown" : (data as TeacherCheck);
    } catch { return "unknown"; }
  })();
  cache.set(key, { at: Date.now(), result });
  void result.then((r) => { if (r === "unknown" || r === "try_later") cache.delete(key); });
  return result;
}

/** Why a teacher sign-in was refused, for the check above and for get_my_access().staff_access. */
export function teacherRefusal(reason: string | null | undefined, who?: string | null): string {
  switch (reason) {
    case "verify":
      return "Confirm that this email is yours first: sign in with Google, or use \"Email me a sign-in link\".";
    case "use_email":
      return "Your teacher account opens with your email. Sign in with Google or Email.";
    case "use_phone":
      return "Your teacher account opens with your WhatsApp number. Sign in with WhatsApp.";
    case "other_login":
      return "Your teacher account opens with another sign-in method. Use the one you used before (Google, WhatsApp or Email).";
    case "try_later":
      return "Too many tries from this connection. Please try again in 10 minutes.";
    default:
      return `${who || "This account"} is not on the a4ai teacher list. Ask the a4ai team to add you, then sign in again.`;
  }
}

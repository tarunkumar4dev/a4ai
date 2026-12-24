// "Add an email" for teachers who sign in only with a WhatsApp number (LOGIN_EMAIL_FALLBACK).
//
// If WhatsApp stops delivering login codes (billing, number ban, quality rating, Meta outage), the sign-in page can
// send the code by email instead — but only to an account that has an email. This card asks phone-only accounts to
// add one. Supabase mails a confirmation link to the new address; once clicked, the email is on the account.
// "Not now" hides it for 7 days on this device.

import { useEffect, useState } from "react";
import { Mail, X } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { authRedirectUrl } from "@/lib/authHelpers";
import { addEmailToAccount, loadEmailFallbackFlag, shouldPromptAddEmail, snoozeAddEmailPrompt } from "@/lib/loginFallback";

export default function AddEmailPrompt() {
  const { user } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadEmailFallbackFlag(supabase).then(on => { if (live) setEnabled(on); });
    return () => { live = false; };
  }, []);

  const pending = sentTo || user?.new_email || null;
  if (hidden || !shouldPromptAddEmail(user, enabled)) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await addEmailToAccount(supabase, email, authRedirectUrl());
    setBusy(false);
    if (res.ok) setSentTo(email.trim().toLowerCase());
    else setError(res.message);
  }

  return (
    <section role="region" aria-label="Add an email to your account"
      className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <div className="flex items-start gap-3">
        <Mail className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">Add an email to your account</p>
          {pending ? (
            <p className="mt-1 text-[13px] leading-5">
              We sent a confirmation link to <b className="break-all">{pending}</b>. Open it to finish. After that you can
              sign in with a code on email whenever WhatsApp is not working.
            </p>
          ) : (
            <>
              <p className="mt-1 text-[13px] leading-5">
                You sign in with WhatsApp only. If WhatsApp stops sending codes, you would be locked out. Add an email
                and you can get the code there instead.
              </p>
              <form onSubmit={save} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input type="email" required inputMode="email" autoComplete="email" value={email}
                  onChange={e => { setEmail(e.target.value); if (error) setError(""); }}
                  aria-label="Your email" placeholder="name@school.com"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-amber-300 bg-white px-3 text-base text-slate-900 outline-none focus:ring-2 focus:ring-amber-400 sm:text-sm" />
                <button type="submit" disabled={busy || !email.trim()}
                  className="h-11 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white disabled:opacity-60">
                  {busy ? "Saving…" : "Add email"}
                </button>
              </form>
              {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-red-700">{error}</p>}
            </>
          )}
        </div>
        <button type="button" aria-label="Not now" onClick={() => { snoozeAddEmailPrompt(); setHidden(true); }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-amber-100 dark:hover:bg-amber-500/20">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

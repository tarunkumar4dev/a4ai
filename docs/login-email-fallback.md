# Login without WhatsApp: email code fallback

Branch `feat/login-email-fallback` (frontend repo, from `origin/main` `6bc8b46`). Flag `LOGIN_EMAIL_FALLBACK`, off by
default. Migration `69_login_email_fallback.sql` (independent of 67 / 68, any order).

## 1. How login works today

| Method | Where | What happens |
|---|---|---|
| Google | `LoginPage` → `signInWithOAuth` | Supabase Google provider. Hidden inside the Android WebView app (Google blocks OAuth in WebViews). |
| Email + password | `LoginPage` → `signInWithPassword` | Supabase email provider. Unconfirmed email → a new confirmation link is mailed. |
| WhatsApp OTP | `LoginPage` / `LoginModal` → `signInWithOtp({ phone, shouldCreateUser: false })`, then `verifyOtp({ type: "sms" })` | Supabase generates, expires and verifies the code. Delivery goes through the **Send SMS Hook**, Edge Function `supabase/functions/send-whatsapp-otp`. |

`send-whatsapp-otp`, step by step:
1. It verifies the hook signature.
2. It normalises the number to `91XXXXXXXXXX`.
3. It runs the per-number limit (`a4_otp_rate_check`).
4. It POSTs the authentication template to **Meta's Cloud API directly**
   (`graph.facebook.com/<version>/<phone number id>/messages`). There is no BSP.

Failures return a hook error, and the page shows its message.

**Config (names only), as Supabase Edge Function secrets of project `dcmnzvjftmdbywrjkust`:**
- Login OTP: `SEND_SMS_HOOK_SECRET`, `WHATSAPP_TOKEN` (system-user token), `WHATSAPP_PHONE_NUMBER_ID`,
  `WHATSAPP_OTP_TEMPLATE` (default `a4ai_login_otp`), `WHATSAPP_OTP_LANG`, `WHATSAPP_GRAPH_VERSION`, `OTP_HASH_PEPPER`.
- No WABA id is used anywhere in code; it lives only in Meta Business Manager.
- The hook itself is set in Dashboard → Authentication → Hooks.

**Live state found (24 Dec 2026, read-only):** the server limiter is still migration **08**'s: 60 s between codes,
5 an hour, 10 a day. Migration 27 (20 s, 5 a day) was never applied, but the page already shows 27's numbers.

## 2. Everything else on the same WhatsApp number

| Feature | Code | Config |
|---|---|---|
| Login OTP | `supabase/functions/send-whatsapp-otp` | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` |
| Fee receipts / reminders / reversals / weekly summary | `supabase/functions/send-fee-whatsapp` (migration 62) | **the same two secrets**, plus `FEE_WA_TEMPLATE_*` and `FEE_DISPATCH_SECRET` |
| Teacher paper bot (inbound webhook + replies) | backend `app/api/v1/endpoints/whatsapp.py`, `services/whatsapp_service.py`, `whatsapp_flow_service.py` | Vercel env `WHATSAPP_PHONE_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WORKER_SECRET`. Different names; the 23 Dec audit found the same number. Compare the two Phone Number IDs in Meta to be certain. |

Some features look like WhatsApp but do **not** use this number:
- Attendance messages, parent result sends (`ParentCopiesDialog`) and parent notify all use `wa.me` links that open
  the teacher's own WhatsApp.
- Leaderboard sharing uses the phone's share sheet.

A billing stop or a ban therefore takes down login OTP, fee messages and the bot together.

## 3. Who is affected

From `auth.users`, read-only, counts only:
- **21** accounts can sign in only by WhatsApp: a phone, no email.
  - 4 have `role = teacher` in their signup metadata.
  - 3 have made tests and 1 has used the checker.
  - 5 were active in the last 90 days.
- Every other account has an email: Google, or email + password.
- 8 teacher accounts have an unconfirmed email. The email code still works for them, because signing in with it
  confirms the address.

## 4. What was built

### Login page
- **"Get code on email instead"** under the WhatsApp number. It shows once 10 digits are typed and the number's
  account has an email (`a4_login_email_on_file`). If the lookup cannot answer (throttled, error), the link is shown
  anyway.
- **Automatic offer.** When the WhatsApp send fails, an amber card offers the email code. Failures that count: the
  hook errors, Meta errors, the per-number limit, "not on WhatsApp", or the send hanging for 15 s (the send is
  raced against a timeout when the flag is on).
  - If the account has no email, the card says so instead and suggests Google, password, or adding an email after
    sign-in.
  - It says nothing new for a mistyped number or an unknown number. The existing "Sign up first" stays.
- **Email code form:**
  - The teacher types the email on their account. The address is never shown or returned by the server.
  - `requestEmailCode` runs: the server limit, then `signInWithOtp({ email, shouldCreateUser: false, emailRedirectTo })`.
  - The teacher enters the 6 digits and `verifyOtp({ type: "email" })` signs them in.
  - The email's link signs in too.
  - "Use WhatsApp instead" goes back.
- **"Email me a sign-in code instead"** is also under the password form, for accounts that never set a password.

### Elsewhere
- **`LoginModal`** (the guest download/share gate): after a failed WhatsApp send, "Get a sign-in code on email
  instead" opens `/login?method=email-code`. The page the teacher was on is remembered and reopened after sign-in.
- **Teacher dashboard: "Add an email to your account"** for phone-only accounts, when the flag is on.
  - It calls `supabase.auth.updateUser({ email })`, and Supabase mails a confirmation link.
  - It shows "check your inbox" while the change is pending.
  - "Not now" hides it for 7 days on that device.
- **The switch** is the `login_settings` row `LOGIN_EMAIL_FALLBACK`, read through `a4_login_config()` (anon), so no
  deploy is needed. `VITE_LOGIN_EMAIL_FALLBACK=true` is only the default used when the row cannot be read.

### Abuse protection, compared with the WhatsApp path

| | WhatsApp OTP | Email code |
|---|---|---|
| Browser | `RateLimiter.checkOtpLimit` (20 s, 5/24 h per number), WAF + honeypot, lockout, captcha after failures | `RateLimiter.checkEmailOtpLimit`: same numbers, per address; same WAF / honeypot / lockout / captcha |
| Server, per subject | `a4_otp_rate_check` in the hook (cannot be bypassed) | `a4_email_otp_check` calls the **same** `a4_otp_rate_check` on a hash of the address, so it follows whichever version (08 or 27) is live |
| Server, per IP | Supabase per-IP limits | at most 10 different addresses an hour per IP, plus Supabase per-IP limits |
| Supabase | `sms_max_frequency` | email max frequency per address, and the project's emails-per-hour cap |
| Account creation | `shouldCreateUser: false` | `shouldCreateUser: false` |
| On a server error | fails closed | fails closed (a missing function, i.e. 69 not applied, leaves the browser + Supabase limits) |

**The one difference.** A script can call Supabase's public `/otp` endpoint directly and skip `a4_email_otp_check`.
- That endpoint already works for every email account today; this branch adds no new surface.
- Supabase's own per-address and per-IP limits still apply to it.
- Making the per-address daily cap unbypassable would need a Send Email hook. That means delivering mail ourselves,
  through a mail vendor, which is out of scope.
- An email costs nothing per message, unlike a WhatsApp OTP, so the money risk the WhatsApp limiter guards against
  does not exist here.

**`a4_login_email_on_file`:**
- It answers only true or false, never the address.
- It is limited to 30 lookups an hour per IP; past that it answers null ("unknown").
- The WhatsApp path already tells an unknown number to sign up, so the only new information is whether that
  account has an email.
- IPs are stored as hashes only, and rows are deleted after 2 days.

## 5. Before turning it on (Supabase Dashboard → Authentication)

1. **Emails → SMTP settings:** custom SMTP must be on. The built-in sender mails only project members, about 2 an
   hour. Signup confirmation mails already go out, so it is probably set; check it.
2. **Email Templates → Magic Link:** add `{{ .Token }}` to the body, e.g. "Your a4ai sign-in code: {{ .Token }}".
   Keep `{{ .ConfirmationURL }}`. Without the token, the email carries only a link. That link still signs the
   teacher in, but the page asks for a code.
3. **Providers → Email:** Email OTP length = **6** (the boxes take 6 digits). Expiry of 600 s is plenty.
4. **Rate limits → emails per hour:** above the fallback volume during an outage, e.g. 60.
5. Apply `69_login_email_fallback.sql`, then:
   ```sql
   update public.login_settings set value = '{"enabled": true}', updated_at = now() where key = 'LOGIN_EMAIL_FALLBACK';
   ```
   To turn it off, set `false`. The login page reads the row once per page load.

Recommended:
- Turn it on as soon as steps 1–4 are checked, not only during an outage. The "add an email" prompt needs time to
  reach the 21 phone-only accounts before 1 Jan.
- Separately, apply migration 27 if its numbers (20 s / 5 a day) are the intended ones. The page already promises
  them.

## 6. Tests

- `src/lib/loginFallback.test.ts` (37 tests), all on a fake Supabase client:
  - the WhatsApp failure classification for every hook / Supabase message, and when email is offered;
  - the send timeout;
  - the email path: server limit, fail-closed, migration missing, browser limit, error wording;
  - the failover end to end;
  - the add-email prompt.
- `supabase/tests/login_email_fallback/run_local.py`: migration 69 on a throw-away Postgres (pgserver), twice:
  - once with 08 as the live limiter, once with 27;
  - covers the switch, anon permissions, the email limit equal to the WhatsApp limiter (and recorded in the same
    log), the IP spray cap, "email on file" (deleted / banned / blank email / invalid number), the lookup throttle,
    and that IPs are hashed;
  - re-running 69 and the rollback are both exercised.

Not covered: a browser test of the page itself (the repo has no component-test library). The page's logic is in
`loginFallback.ts` and is tested there.

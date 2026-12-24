-- 69_login_email_fallback.sql — sign-in must not depend only on WhatsApp (feat/login-email-fallback).
-- Human runs it. Safe to re-run. Independent of 67 (key confirm) and 68 (result links): any order.
--
-- Login OTPs go over WhatsApp (Supabase Send SMS Hook → send-whatsapp-otp → Meta Cloud API). A billing change, a
-- number ban, a quality-rating drop or a Meta outage stops every phone sign-in. The fallback is Supabase Auth's own
-- email OTP (signInWithOtp({ email }) / verifyOtp({ type: 'email' })): no new vendor, same mailer as the signup
-- confirmation emails. This migration adds what the login page needs around it:
--
--   * login_settings                 one row, LOGIN_EMAIL_FALLBACK = {"enabled": false}. Read by the login page
--                                    (anon, via a4_login_config) so the fallback is switched on or off without a
--                                    deploy. No client access to the table itself.
--   * a4_login_config()              {"email_fallback": bool} — anon-callable.
--   * a4_login_email_on_file(phone)  does the account with this number have an email to send a code to? true /
--                                    false; null when throttled or the number is invalid (the page then simply shows
--                                    the option). Never returns the address. The WhatsApp path already tells an
--                                    unknown number to sign up, so the only new bit is "has an email".
--   * a4_email_otp_check(email)      the email path's server-side limit, run before the page asks Supabase for the
--                                    code: the SAME a4_otp_rate_check as the WhatsApp hook (whatever version is live:
--                                    08 = 60 s / 5 per hour / 10 per day, 27 = 20 s / 5 per day), on a hash of the
--                                    address in otp_send_log — plus a per-IP cap on distinct addresses.
--   * login_lookup_log               per-IP counters for the two anon functions above (hash of the IP only).
--
-- What this cannot stop: a script calling Supabase's own /otp endpoint directly skips a4_email_otp_check. That
-- endpoint is public today already (email sign-in exists for every email account); Supabase's own limits apply to it:
-- one email per address per "email max frequency", per-IP sign-in limits and the project's emails-per-hour cap
-- (Dashboard → Authentication → Rate Limits). An unbypassable per-address daily cap would need a Send Email hook,
-- i.e. delivering the email ourselves = a mail vendor, which is out of scope.
--
-- ALSO (not SQL), before switching the flag on — Dashboard → Authentication:
--   1. Emails → SMTP Settings: custom SMTP must be on (the built-in sender only mails project members, ~2/hour).
--   2. Email Templates → Magic Link: put {{ .Token }} in the body (the 6-digit code), keep {{ .ConfirmationURL }}.
--   3. Providers → Email: "Email OTP Length" = 6; "Email OTP Expiration" = 600 s is plenty.
--   4. Rate Limits → "Rate limit for sending emails": above the expected fallback volume (e.g. 60/hour).
-- Then:  update public.login_settings set value = '{"enabled": true}', updated_at = now() where key = 'LOGIN_EMAIL_FALLBACK';
-- Rollback: 69_login_email_fallback_rollback.sql.

begin;

-- ── 1. the switch ──
create table if not exists public.login_settings (
  key        text primary key check (key ~ '^[A-Z][A-Z0-9_]{2,60}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.login_settings enable row level security;      -- no policies: functions only
revoke all on public.login_settings from anon, authenticated;

insert into public.login_settings (key, value) values ('LOGIN_EMAIL_FALLBACK', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.a4_login_config()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('email_fallback',
    coalesce((select (value ->> 'enabled')::boolean from login_settings where key = 'LOGIN_EMAIL_FALLBACK'), false));
$$;
revoke all on function public.a4_login_config() from public;
grant execute on function public.a4_login_config() to anon, authenticated;

-- ── 2. per-IP counters for the anon lookups ──
create table if not exists public.login_lookup_log (
  id      bigserial primary key,
  kind    text not null check (kind in ('email_on_file', 'email_otp')),
  ip_hash text not null,
  subject text,                                      -- hash of the address (email_otp), to count distinct ones
  at      timestamptz not null default now()
);
create index if not exists login_lookup_log_ip_idx on public.login_lookup_log (kind, ip_hash, at desc);
alter table public.login_lookup_log enable row level security;    -- no policies: functions only
revoke all on public.login_lookup_log from anon, authenticated;

-- The caller's IP as the API gateway passes it on (PostgREST exposes request headers), hashed with the same
-- optional pepper as the OTP log. '' when there are no headers (SQL editor, tests).
create or replace function public.a4_login_caller_hash(p_text text default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  h      json;
  ip     text;
  pepper text := '';
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    begin
      execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'otp_hash_pepper' limit 1$q$
        into pepper;
    exception when others then pepper := ''; end;
  end if;
  if p_text is not null then                           -- hash an arbitrary value (an email address)
    return encode(sha256(convert_to(coalesce(pepper, '') || ':email:' || p_text, 'UTF8')), 'hex');
  end if;
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then h := null; end;
  ip := coalesce(h ->> 'cf-connecting-ip', split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), h ->> 'x-real-ip', '');
  ip := btrim(ip);
  return encode(sha256(convert_to(coalesce(pepper, '') || ':ip:' || ip, 'UTF8')), 'hex');
end $$;
revoke all on function public.a4_login_caller_hash(text) from public, anon, authenticated;

-- ── 3. "does this number's account have an email?" ──
create or replace function public.a4_login_email_on_file(p_phone text)
returns boolean language plpgsql volatile security definer set search_path = public, auth as $$
declare
  d   text;
  ip  text;
  n   int;
begin
  d := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(d) = 11 and left(d, 1) = '0'  then d := substr(d, 2); end if;
  if length(d) = 12 and left(d, 2) = '91' then d := substr(d, 3); end if;
  if length(d) <> 10 or left(d, 1) !~ '[6-9]' then return null; end if;

  ip := a4_login_caller_hash();
  perform pg_advisory_xact_lock(hashtext('login_lookup:' || ip));
  select count(*) into n from login_lookup_log
   where kind = 'email_on_file' and ip_hash = ip and at > now() - interval '1 hour';
  if n >= 30 then
    return null;                                       -- throttled: "unknown", the page shows the option anyway
  end if;
  insert into login_lookup_log (kind, ip_hash) values ('email_on_file', ip);
  delete from login_lookup_log where at < now() - interval '2 days';

  return exists (select 1 from auth.users u
                  where u.phone = '91' || d and u.deleted_at is null
                    and coalesce(u.banned_until, now() - interval '1 second') < now()
                    and nullif(btrim(coalesce(u.email, '')), '') is not null);
end $$;
revoke all on function public.a4_login_email_on_file(text) from public;
grant execute on function public.a4_login_email_on_file(text) to anon, authenticated;

-- ── 4. the email path's limit = the WhatsApp path's limit ──
create or replace function public.a4_email_otp_check(p_email text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  e      text := lower(btrim(coalesce(p_email, '')));
  ip     text;
  subj   text;
  n_addr int;
  res    jsonb;
begin
  if length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('allowed', false, 'reason', 'invalid', 'retry_after_sec', 0);
  end if;
  subj := a4_login_caller_hash(e);
  ip := a4_login_caller_hash();

  -- one IP spraying many addresses (inbox spam, or filling the log): at most 10 different addresses an hour
  perform pg_advisory_xact_lock(hashtext('login_email_ip:' || ip));
  select count(distinct subject) into n_addr from login_lookup_log
   where kind = 'email_otp' and ip_hash = ip and at > now() - interval '1 hour' and subject <> subj;
  if n_addr >= 10 then
    return jsonb_build_object('allowed', false, 'reason', 'ip_limit', 'retry_after_sec', 3600);
  end if;

  res := a4_otp_rate_check(subj);                      -- same limits, same table as the WhatsApp hook
  if coalesce((res ->> 'allowed')::boolean, false) then
    insert into login_lookup_log (kind, ip_hash, subject) values ('email_otp', ip, subj);
    delete from login_lookup_log where at < now() - interval '2 days';
  end if;
  return res;
end $$;
revoke all on function public.a4_email_otp_check(text) from public;
grant execute on function public.a4_email_otp_check(text) to anon, authenticated;

commit;

-- TEST (SQL editor; no request headers there, so every call counts as one IP):
--   select public.a4_login_config();                              -- {"email_fallback": false}
--   select public.a4_email_otp_check('someone@example.com');      -- {"allowed": true}
--   select public.a4_email_otp_check('someone@example.com');      -- {"allowed": false, "reason": "too_soon", …}
--   select public.a4_login_email_on_file('9876543210');           -- true / false
--   delete from public.otp_send_log where phone_hash = public.a4_login_caller_hash('someone@example.com');
--   delete from public.login_lookup_log;

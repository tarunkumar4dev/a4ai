-- 69_login_email_fallback_rollback.sql — undoes 69_login_email_fallback.sql.
-- The login page treats a missing a4_login_config as "fallback off" (unless VITE_LOGIN_EMAIL_FALLBACK=true is
-- built in), so this can run while the page is live. Email OTP rows already in otp_send_log stay; they age out in
-- 2 days like every other row.

begin;
drop function if exists public.a4_email_otp_check(text);
drop function if exists public.a4_login_email_on_file(text);
drop function if exists public.a4_login_caller_hash(text);
drop function if exists public.a4_login_config();
drop table if exists public.login_lookup_log;
drop table if exists public.login_settings;
commit;

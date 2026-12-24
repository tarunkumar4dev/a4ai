-- 69_login_email_fallback_test.sql — assertions for 69_login_email_fallback.sql on a throw-away Postgres
-- (run_local.py next to this file; never the live DB). Each block raises on a wrong answer.

-- auth.users as Supabase has it, for the columns the functions read
alter table auth.users add column if not exists phone text;
alter table auth.users add column if not exists deleted_at timestamptz;
alter table auth.users add column if not exists banned_until timestamptz;

insert into auth.users (id, email, phone) values
  ('00000000-0000-0000-0000-00000000e001', 'teacher@example.com', '919876500001'),   -- phone + email
  ('00000000-0000-0000-0000-00000000e002', null,                  '919876500002'),   -- phone only
  ('00000000-0000-0000-0000-00000000e003', '   ',                 '919876500003');   -- blank email = none
insert into auth.users (id, email, phone, deleted_at) values
  ('00000000-0000-0000-0000-00000000e004', 'gone@example.com', '919876500004', now());
insert into auth.users (id, email, phone, banned_until) values
  ('00000000-0000-0000-0000-00000000e005', 'banned@example.com', '919876500005', now() + interval '1 day');

-- ── the switch ──
do $$ begin
  assert (select public.a4_login_config()) = '{"email_fallback": false}'::jsonb, 'fallback must start off';
  update public.login_settings set value = '{"enabled": true}' where key = 'LOGIN_EMAIL_FALLBACK';
  assert (select public.a4_login_config()) = '{"email_fallback": true}'::jsonb, 'switch on';
  update public.login_settings set value = '{"enabled": false}' where key = 'LOGIN_EMAIL_FALLBACK';
end $$;

-- ── what a signed-out visitor (anon) may do ──
set role anon;
do $$
declare ok boolean;
begin
  perform public.a4_login_config();                                       -- callable
  begin
    perform count(*) from public.login_settings;
    raise exception 'anon read login_settings';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from public.login_lookup_log;
    raise exception 'anon read login_lookup_log';
  exception when insufficient_privilege then null; end;
  begin
    perform public.a4_otp_rate_check(repeat('a', 64));
    raise exception 'anon called the WhatsApp limiter directly';
  exception when insufficient_privilege then null; end;
  begin
    perform public.a4_login_caller_hash('x');
    raise exception 'anon called the hash helper';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ── the email code limit is the WhatsApp limit (08: one per 60 s), per address, case-insensitive ──
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.7"}', false);
do $$
declare r jsonb; before int; after int;
begin
  select count(*) into before from public.otp_send_log;
  r := public.a4_email_otp_check('Teacher@Example.com');
  assert (r ->> 'allowed')::boolean, format('first code allowed: %s', r);
  select count(*) into after from public.otp_send_log;
  assert after = before + 1, 'recorded in the same log as the WhatsApp hook';
  r := public.a4_email_otp_check('  teacher@example.COM ');
  assert r ->> 'reason' = 'too_soon' and (r ->> 'retry_after_sec')::int between 1 and 60, format('same address again: %s', r);
  r := public.a4_email_otp_check('not-an-email');
  assert r ->> 'reason' = 'invalid', format('invalid address: %s', r);
  r := public.a4_email_otp_check(repeat('a', 250) || '@x.io');
  assert r ->> 'reason' = 'invalid', 'over-long address';
end $$;

-- ── one IP may not spray more than 10 different addresses an hour; another IP is unaffected ──
do $$
declare r jsonb; i int;
begin
  for i in 1..9 loop                                         -- 1 already used above → 10 distinct in all
    r := public.a4_email_otp_check(format('spray%s@example.com', i));
    assert (r ->> 'allowed')::boolean, format('address %s allowed: %s', i, r);
  end loop;
  r := public.a4_email_otp_check('spray10@example.com');
  assert r ->> 'reason' = 'ip_limit', format('11th distinct address from one IP: %s', r);
  perform set_config('request.headers', '{"x-forwarded-for": "198.51.100.9, 10.0.0.1"}', false);
  r := public.a4_email_otp_check('spray10@example.com');
  assert (r ->> 'allowed')::boolean, format('another IP: %s', r);
end $$;

-- ── does this number's account have an email? ──
select set_config('request.headers', '{"cf-connecting-ip": "192.0.2.50"}', false);
do $$ begin
  assert public.a4_login_email_on_file('9876500001') is true,  'phone + email';
  assert public.a4_login_email_on_file('+91 98765 00001') is true, 'formats normalise';
  assert public.a4_login_email_on_file('09876500001') is true, 'leading 0';
  assert public.a4_login_email_on_file('9876500002') is false, 'phone only';
  assert public.a4_login_email_on_file('9876500003') is false, 'blank email';
  assert public.a4_login_email_on_file('9876500004') is false, 'deleted account';
  assert public.a4_login_email_on_file('9876500005') is false, 'banned account';
  assert public.a4_login_email_on_file('9876509999') is false, 'no account';
  assert public.a4_login_email_on_file('12345') is null,        'invalid number';
end $$;

-- ── …and it is throttled per IP (30 an hour), then answers "unknown" ──
do $$
declare i int;
begin
  for i in 1..30 loop perform public.a4_login_email_on_file('9876500001'); end loop;   -- 8 already above
  assert public.a4_login_email_on_file('9876500001') is null, 'throttled lookups answer null';
  perform set_config('request.headers', '{"cf-connecting-ip": "192.0.2.51"}', false);
  assert public.a4_login_email_on_file('9876500001') is true, 'another IP still gets answers';
end $$;

-- ── the IP is stored only as a hash ──
do $$ begin
  assert not exists (select 1 from public.login_lookup_log where ip_hash like '%192.0.2%' or ip_hash like '%203.0.113%'),
    'raw IP stored';
  assert (select bool_and(length(ip_hash) = 64) from public.login_lookup_log), 'sha256 hex';
end $$;

select 'login email fallback: all assertions passed' as result;

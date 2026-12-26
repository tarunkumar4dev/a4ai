-- 72_teacher_access_list.sql — only people the a4ai team has added can use a4ai as a teacher / institute (26 Dec 2026)
-- Human runs it. Safe to re-run. Rollback: 72_teacher_access_list_rollback.sql
--
-- Before: anyone could be a teacher. get_my_access() says 'none' for a user without an institute and the app treated that
-- as "independent teacher"; anyone signed in could also create an institute, or join one with a leaked join code.
--
-- Now:  teacher_access_list = who may be a teacher. Add a person (Table Editor or SQL), any spelling of the number works:
--         insert into teacher_access_list (email, phone, full_name) values ('asha@school.in', '98765 43210', 'Asha');
--         insert into teacher_access_list (email, account_type) values ('owner@school.in', 'institute');  -- may create an institute
--       Remove a person:  update teacher_access_list set is_active = false where email = 'asha@school.in';
--
-- WHY A ROW IS "CLAIMED" (user_id): on live, email signups are auto-confirmed (mailer_autoconfirm = true, checked 26 Dec),
-- so an account with asha@school.in proves nothing: anyone could register it with a password of their own. A row therefore
-- belongs to an account only after the owner PROVED the address once: Google sign-in with that email, a WhatsApp OTP on
-- that number, or a link sent to that inbox. From then on every sign-in method of that account works. When a row is
-- claimed, a password set before the proof is removed and the account's other sessions end (they may be someone else's).
--
-- 1. table + normaliser            2. a4_staff_access_of(user)     'teacher' | 'institute' | 'none'
-- 3. a4_claim_staff_access()       4. get_my_access() + staff_access (the old body is kept as a4_my_access_base)
-- 5. a4_teacher_login_check()      anon: "may this number / email sign in as a teacher?" before an OTP / link is sent
-- 6. triggers                      institutes, institute_members, profiles.role: listed people only
-- 7. first fill                    institute owners, active members and paying users keep their access
--
-- ════════ PREVIEW, run BEFORE this file (read-only): self-signed-up teachers who will LOSE teacher access ════════
-- select u.email, u.phone, u.raw_user_meta_data->>'role' as signup_role, u.last_sign_in_at::date as last_seen
--   from auth.users u
--  where coalesce(u.raw_user_meta_data->>'role', 'teacher') <> 'student'
--    and not exists (select 1 from institutes i where i.owner_id = u.id)
--    and not exists (select 1 from institute_members m where m.user_id = u.id and m.status = 'active')
--    and not exists (select 1 from subscriptions s join plans p on p.id = s.plan_id
--                     where s.user_id = u.id and s.status = 'active' and p.slug <> 'free' and s.expires_at > now())
--  order by u.last_sign_in_at desc nulls last;

begin;

-- ── 1. The list ──────────────────────────────────────────────────────────────
create table if not exists public.teacher_access_list (
  id           uuid primary key default gen_random_uuid(),
  email        text,
  phone        text,                       -- stored like auth.users.phone: 91XXXXXXXXXX
  full_name    text,
  account_type text not null default 'teacher' check (account_type in ('teacher', 'institute')),
  is_active    boolean not null default true,
  note         text,
  user_id      uuid references auth.users(id) on delete set null,   -- set by the system, leave empty
  claimed_at   timestamptz,
  created_at   timestamptz not null default now(),
  constraint teacher_access_list_contact check (email is not null or phone is not null)
);
create unique index if not exists teacher_access_list_email on public.teacher_access_list (email);
create unique index if not exists teacher_access_list_phone on public.teacher_access_list (phone);
create index if not exists teacher_access_list_user on public.teacher_access_list (user_id);
alter table public.teacher_access_list enable row level security;   -- no policies: dashboard, service key and functions only
revoke all on public.teacher_access_list from anon, authenticated;

-- '98765 43210', '+91-9876543210', '09876543210' → 919876543210; null when it isn't an Indian mobile number
create or replace function public.a4_phone_91(p text)
returns text language sql immutable set search_path = public as $$
  select '91' || right(d, 10) from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x
   where d ~ '^(0|91)?[6-9][0-9]{9}$';
$$;

create or replace function public.a4_teacher_list_normalise()
returns trigger language plpgsql set search_path = public as $$
begin
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  if nullif(btrim(coalesce(new.phone, '')), '') is null then
    new.phone := null;
  elsif public.a4_phone_91(new.phone) is null then
    raise exception 'Not a valid Indian mobile number: %', new.phone;
  else
    new.phone := public.a4_phone_91(new.phone);
  end if;
  -- the row now names another person: whoever claimed it before loses it
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id
     and (case when old.email is not null then new.email is distinct from old.email
               else new.phone is distinct from old.phone end) then
    new.user_id := null;
    new.claimed_at := null;
  end if;
  return new;
end $$;
drop trigger if exists a4_teacher_list_normalise on public.teacher_access_list;
create trigger a4_teacher_list_normalise before insert or update on public.teacher_access_list
  for each row execute function public.a4_teacher_list_normalise();

-- ── 2. Access of an account (claimed rows only) ──
create or replace function public.a4_staff_access_of(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select l.account_type from teacher_access_list l
                    where l.user_id = p_user and l.is_active
                    order by l.account_type limit 1), 'none');       -- 'institute' sorts before 'teacher'
$$;

-- ── 3. The signed-in user's access; claims their row on the first proven sign-in ──
-- 'teacher' | 'institute' | 'none' (not on the list) | 'verify' (listed email, not proven yet) | 'other_login'
-- (the row already belongs to this person's other account)
create or replace function public.a4_claim_staff_access()
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_jwt     jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_session uuid;
  v_access  text;
  v_email   text;
  v_phone   text;        -- confirmed numbers only
  v_has_phone boolean;
  r         teacher_access_list;
begin
  if v_uid is null then return 'none'; end if;
  v_access := public.a4_staff_access_of(v_uid);
  if v_access <> 'none' then return v_access; end if;

  select nullif(lower(u.email), ''),
         case when u.phone_confirmed_at is not null then public.a4_phone_91(u.phone) end,
         coalesce(u.phone, '') <> ''
    into v_email, v_phone, v_has_phone
    from auth.users u where u.id = v_uid;

  select l.* into r from teacher_access_list l
   where l.is_active and (l.email = v_email or l.phone = v_phone)
   order by (l.user_id is null) desc, (l.phone is not distinct from v_phone) desc limit 1;
  if not found then return 'none'; end if;
  if r.user_id is not null then return 'other_login'; end if;

  if r.phone is distinct from v_phone or v_phone is null then
    -- matched by email: Google vouches for it, or this session came from a link sent to that inbox. 'otp' alone is also
    -- what a phone code gives, so it counts only for accounts without a number. A password never counts.
    if not exists (select 1 from auth.identities i
                    where i.user_id = v_uid and i.provider = 'google' and lower(i.identity_data ->> 'email') = r.email)
       and not exists (select 1 from jsonb_array_elements(
                          case when jsonb_typeof(v_jwt -> 'amr') = 'array' then v_jwt -> 'amr' else '[]'::jsonb end) a
                        where a ->> 'method' in ('magiclink', 'recovery', 'invite', 'email/signup')
                           or (a ->> 'method' = 'otp' and not v_has_phone)) then
      return 'verify';
    end if;
  end if;

  update teacher_access_list set user_id = v_uid, claimed_at = now() where id = r.id and user_id is null;
  if not found then return 'other_login'; end if;            -- two accounts at the same moment: the first one has it

  -- anything set up before the proof may be somebody else's
  update auth.users set encrypted_password = '' where id = v_uid and coalesce(encrypted_password, '') <> '';
  v_session := nullif(v_jwt ->> 'session_id', '')::uuid;
  if v_session is not null then
    delete from auth.sessions where user_id = v_uid and id <> v_session;
  end if;
  update profiles set role = r.account_type where id = v_uid and role is null;
  return r.account_type;
end $$;

-- ── 4. get_my_access() + staff_access: still ONE call after login ──
do $$ begin
  if to_regprocedure('public.a4_my_access_base()') is null then
    alter function public.get_my_access() rename to a4_my_access_base;       -- the live body, untouched
  end if;
end $$;

create or replace function public.get_my_access()
returns table (
  institute_id uuid, institute_name text, primary_role text, home_route text,
  hod_department_ids uuid[], proctor_section_ids uuid[], teaching_batch_ids uuid[],
  staff_access text
) language plpgsql volatile security definer set search_path = public as $$
declare v text := public.a4_claim_staff_access();
begin
  return query select b.*, v from public.a4_my_access_base() b;
end $$;

-- ── 5. Before an OTP / sign-in link is sent (nobody is signed in yet) ──
-- 'ok' | 'not_listed' | 'use_email' / 'use_phone' (the account was opened the other way) | 'try_later'.
-- 20 wrong tries per IP in 10 minutes, so the list can't be read out by guessing.
create table if not exists public.teacher_login_misses (
  ip_hash text not null,
  at      timestamptz not null default now()
);
create index if not exists teacher_login_misses_ip on public.teacher_login_misses (ip_hash, at);
create index if not exists teacher_login_misses_at on public.teacher_login_misses (at);
alter table public.teacher_login_misses enable row level security;
revoke all on public.teacher_login_misses from anon, authenticated;

create or replace function public.a4_teacher_login_check(p_email text default null, p_phone text default null)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := public.a4_phone_91(p_phone);
  h       jsonb;
  v_ip    text;
  r       teacher_access_list;
begin
  if v_email is null and v_phone is null then return 'not_listed'; end if;
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then h := null; end;
  v_ip := encode(sha256(convert_to('a4tl:' || coalesce(nullif(btrim(h ->> 'cf-connecting-ip'), ''),
            nullif(btrim(h ->> 'x-real-ip'), ''), nullif(btrim(split_part(h ->> 'x-forwarded-for', ',', 1)), ''), 'no-ip'), 'UTF8')), 'hex');
  if (select count(*) from teacher_login_misses m where m.ip_hash = v_ip and m.at > now() - interval '10 minutes') >= 20 then
    return 'try_later';
  end if;

  select l.* into r from teacher_access_list l
   where l.is_active and case when v_phone is not null then l.phone = v_phone else l.email = v_email end;
  if not found then
    insert into teacher_login_misses (ip_hash) values (v_ip);
    delete from teacher_login_misses where at < now() - interval '1 day';
    return 'not_listed';
  end if;
  -- claimed by an account without this number / email: signing in here would open a second, empty account
  if r.user_id is not null and not exists (
       select 1 from auth.users u where u.id = r.user_id
          and case when v_phone is not null then public.a4_phone_91(u.phone) = v_phone else lower(u.email) = v_email end) then
    return case when v_phone is not null then 'use_email' else 'use_phone' end;
  end if;
  return 'ok';
end $$;

-- ── 6. No side doors (requests from the app; the SQL editor and the service key pass) ──
create or replace function public.a4_require_listed_staff()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then return new; end if;
  if tg_table_name = 'institutes' then
    v_user := new.owner_id;
  else
    if new.status is distinct from 'active' then return new; end if;
    if tg_op = 'UPDATE' and old.status = 'active' and old.user_id is not distinct from new.user_id then return new; end if;
    v_user := new.user_id;
  end if;
  if public.a4_staff_access_of(v_user) = 'none' then
    raise exception 'This account is not on the a4ai teacher list. Ask the a4ai team to add it.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists a4_require_listed_staff on public.institutes;
create trigger a4_require_listed_staff before insert on public.institutes
  for each row execute function public.a4_require_listed_staff();
drop trigger if exists a4_require_listed_staff on public.institute_members;
create trigger a4_require_listed_staff before insert or update on public.institute_members
  for each row execute function public.a4_require_listed_staff();

-- profiles.role 'teacher' / 'institute' only for listed accounts. No error (it would break the signup itself): the role
-- stays what it was, NULL for a new profile. Covers handle_new_user, which copies the role out of the signup request.
create or replace function public.a4_profile_role_listed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role in ('teacher', 'institute') and (tg_op = 'INSERT' or new.role is distinct from old.role)
     and public.a4_staff_access_of(new.id) = 'none' then
    new.role := case when tg_op = 'UPDATE' then old.role end;
  end if;
  return new;
end $$;
drop trigger if exists a4_profile_role_listed on public.profiles;
create trigger a4_profile_role_listed before insert or update of role on public.profiles
  for each row execute function public.a4_profile_role_listed();

-- ── 7. First fill (only while the list is empty, so a re-run never brings a removed person back) ──
insert into public.teacher_access_list (email, phone, full_name, account_type, user_id, claimed_at, note)
select u.email, case when u.phone_confirmed_at is not null then public.a4_phone_91(u.phone) end,
       coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'),
       case when x.owner or u.raw_user_meta_data ->> 'role' = 'institute' then 'institute' else 'teacher' end,
       u.id, now(), 'first fill: ' || case when x.owner then 'institute owner' when x.member then 'institute member' else 'paid plan' end
  from auth.users u
  cross join lateral (select
    exists (select 1 from institutes i where i.owner_id = u.id) as owner,
    exists (select 1 from institute_members m where m.user_id = u.id and m.status = 'active') as member,
    exists (select 1 from subscriptions s join plans p on p.id = s.plan_id
             where s.user_id = u.id and s.status = 'active' and p.slug <> 'free' and s.expires_at > now()) as paid) x
 where (x.owner or x.member or x.paid)
   and (nullif(u.email, '') is not null or (u.phone_confirmed_at is not null and public.a4_phone_91(u.phone) is not null))
   and not exists (select 1 from public.teacher_access_list)
on conflict do nothing;

-- ── Who may call what (functions are executable by everyone unless revoked) ──
revoke execute on function public.a4_staff_access_of(uuid), public.a4_claim_staff_access(), public.a4_my_access_base(),
  public.a4_teacher_list_normalise(), public.a4_require_listed_staff(), public.a4_profile_role_listed(),
  public.get_my_access(), public.a4_teacher_login_check(text, text) from public, anon, authenticated;
grant execute on function public.get_my_access() to authenticated, service_role;
grant execute on function public.a4_teacher_login_check(text, text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';

-- ════════ VERIFY (read-only; every row must say true) ════════
-- select 'list is private' as check, not has_table_privilege('anon', 'public.teacher_access_list', 'select')
--        and not has_table_privilege('authenticated', 'public.teacher_access_list', 'select') as ok
-- union all select 'anon may only ask the login check', has_function_privilege('anon', 'public.a4_teacher_login_check(text,text)', 'execute')
--        and not has_function_privilege('anon', 'public.get_my_access()', 'execute')
-- union all select 'users cannot look up others', not has_function_privilege('authenticated', 'public.a4_staff_access_of(uuid)', 'execute')
-- union all select 'claim may clear a password', has_table_privilege(p.proowner, 'auth.users', 'update')
--        and has_table_privilege(p.proowner, 'auth.sessions', 'delete') from pg_proc p where p.proname = 'a4_claim_staff_access'
-- union all select '3 guards', (select count(*) = 3 from pg_trigger where tgname in ('a4_require_listed_staff', 'a4_profile_role_listed'))
-- union all select 'every active member is listed', not exists (select 1 from institute_members m join auth.users u on u.id = m.user_id
--        where m.status = 'active' and a4_staff_access_of(m.user_id) = 'none');
-- Who is on the list:  select email, phone, account_type, is_active, note, claimed_at from teacher_access_list order by created_at, email;

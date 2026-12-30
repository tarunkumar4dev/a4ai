-- 73_contest_mode.sql — schema for Contest mode (2-3k students at once): per-contest switches, one active device per
-- student, a proctor event log, an encryption key per contest, atomic counters, live-proctor realtime access.
-- NOTE: 73_demo_bookings.sql has the same number. The two are unrelated (different tables and functions); run them in either order.
-- (Numbered 73: 66-72 are taken on main: 66 roll_no_per_class, 67 key_confirm, 70 entitlements_metering and
-- parent_link_revoke_columns, 71 checker_leniency, 72 teacher_access_list. None of them touches the objects below.)
--
-- What it adds (additive only: new columns, tables, functions, one policy and one unique index; no existing column, row,
-- policy or function is changed or removed, no data is deleted, and contest_save_progress v1 is not touched):
--   contests          + contest_mode, shuffle_questions, shuffle_options, single_device, face_check (bool, default false)
--   contest_attempts  + device_session_hash, device_session_at, device_switches, correct_count, wrong_count, left_count
--                     + unique (contest_id, student_id) where status = 'in_progress'  (one running attempt per student)
--   contest_secrets          per-contest bundle key. Its own table because "Anyone can read active contests" exposes
--                            every column of `contests` to anon. RLS on, no policy, no grant to anon / authenticated.
--   contest_proctor_events   one row per proctoring event (tab hidden, face away, ...). Same lock-down.
--   contest_proctor_counts   per-attempt, per-type event totals for the live panel, as ONE jsonb value (service_role only)
--   contest_save_progress_v2 = v1 + "this device must still be the attempt's device" (single_device contests)
--   contest_bump_attempts    one atomic `total_attempts = total_attempts + 1`
--   realtime.messages policy a teacher may receive topic 'contest-proctor:<contest id>' only for their own contest
--
-- Everything is called by the backend with the service_role key; the browser never calls these functions.
-- The unique index is guarded: if a student already has two in_progress attempts in one contest the script stops
-- with a message and changes NOTHING (it never deletes rows). Fix the rows, then run it again.
-- Re-runnable. Rollback: 73_contest_mode_rollback.sql (renames the two new tables, never drops data).
-- After it: notify pgrst, 'reload schema';  (done at the end of this file too).

begin;

-- 1. Guard first, so a failure leaves nothing half-applied ------------------------------------------------------
do $$
declare v_n int;
begin
  select count(*) into v_n from (
    select 1 from public.contest_attempts
     where status = 'in_progress' and student_id is not null
     group by contest_id, student_id
    having count(*) > 1) d;
  if v_n > 0 then
    raise exception '73: % (contest, student) pair(s) have more than one in_progress attempt; the one-active-attempt unique index cannot be built. Nothing was changed. List them with: select contest_id, student_id, count(*) from public.contest_attempts where status = ''in_progress'' and student_id is not null group by 1, 2 having count(*) > 1;', v_n;
  end if;
end $$;

-- 2. Columns (constant defaults: no table rewrite) --------------------------------------------------------------
alter table public.contests
  add column if not exists contest_mode       boolean not null default false,
  add column if not exists shuffle_questions  boolean not null default false,
  add column if not exists shuffle_options    boolean not null default false,
  add column if not exists single_device      boolean not null default false,
  add column if not exists face_check         boolean not null default false;

alter table public.contest_attempts
  add column if not exists device_session_hash text,         -- sha256 hex of the device token (never the token)
  add column if not exists device_session_at   timestamptz,
  add column if not exists device_switches     integer not null default 0,
  add column if not exists correct_count       integer,
  add column if not exists wrong_count         integer,
  add column if not exists left_count          integer;

-- 3. One running attempt per student per contest -----------------------------------------------------------------
-- (existing indexes already cover (contest_id), (contest_id, status, started_at), (student_id, contest_id) ...)
create unique index if not exists contest_attempts_one_active_per_student
  on public.contest_attempts (contest_id, student_id)
  where status = 'in_progress' and student_id is not null;

-- 4. contest_secrets ---------------------------------------------------------------------------------------------
create table if not exists public.contest_secrets (
  contest_id uuid primary key references public.contests(id) on delete cascade,
  bundle_key text not null,                       -- base64 of 32 random bytes
  created_at timestamptz default now()
);
alter table public.contest_secrets enable row level security;     -- no policy on purpose: service_role only
revoke all on public.contest_secrets from public, anon, authenticated;
grant all on public.contest_secrets to service_role;

-- 5. contest_proctor_events --------------------------------------------------------------------------------------
create table if not exists public.contest_proctor_events (
  id bigint generated always as identity primary key,
  contest_id uuid not null references public.contests(id) on delete cascade,
  attempt_id uuid not null references public.contest_attempts(id) on delete cascade,
  type text not null check (type in ('tab_hidden','window_blur','fullscreen_exit','camera_lost','face_away','face_back',
        'multiple_faces','face_check_unavailable','paste_blocked','copy_blocked','print_attempt','device_switch')),
  at timestamptz not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
alter table public.contest_proctor_events enable row level security;   -- no policy on purpose: service_role only
revoke all on public.contest_proctor_events from public, anon, authenticated;
grant all on public.contest_proctor_events to service_role;

create index if not exists contest_proctor_events_contest_at_idx on public.contest_proctor_events (contest_id, at);
create index if not exists contest_proctor_events_contest_id_idx on public.contest_proctor_events (contest_id, id);
create index if not exists contest_proctor_events_attempt_idx    on public.contest_proctor_events (attempt_id);

-- 6. contest_save_progress_v2 ------------------------------------------------------------------------------------
-- The body of contest_save_progress (v1) verbatim, plus ONE more rejection right before the write: in a
-- single_device contest, once the attempt has a device hash, p_session (the token string) must hash to it.
-- Every answer v1 gives (not_found, forbidden, submitted, late) is given first and unchanged; v2 only turns a
-- would-be {ok:true} into {ok:false, reason:'session_replaced'}. A missing p_session counts as a mismatch.
-- Hash = sha256 hex of the UTF-8 token, same as the backend's contest_session.hash_token.
create or replace function public.contest_save_progress_v2(
  p_contest_id uuid, p_attempt_id uuid, p_user_id uuid, p_progress jsonb,
  p_warning_count integer, p_warning_log jsonb, p_session text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare a record; v_now timestamptz := now(); v_deadline timestamptz; v_count int;
begin
  select ca.status, ca.student_id, ca.started_at, ca.warning_count, ca.warning_log, ca.device_session_hash,
         c.duration_minutes, c.expires_at, c.max_warnings, c.single_device
    into a from contest_attempts ca join contests c on c.id = ca.contest_id
   where ca.id = p_attempt_id and ca.contest_id = p_contest_id for update of ca;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if a.student_id is not null and p_user_id is not null and a.student_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  v_deadline := a.started_at + make_interval(mins => a.duration_minutes);
  if a.expires_at is not null and a.expires_at < v_deadline then v_deadline := a.expires_at; end if;
  if a.status <> 'in_progress' then
    return jsonb_build_object('ok', false, 'reason', 'submitted', 'deadline_at', v_deadline, 'server_now', v_now); end if;
  if v_now > v_deadline + interval '120 seconds' then
    return jsonb_build_object('ok', false, 'reason', 'late', 'deadline_at', v_deadline, 'server_now', v_now); end if;
  -- v2: another device took this attempt over (or the caller sent no token): it must not write
  if coalesce(a.single_device, false) and a.device_session_hash is not null
     and encode(sha256(convert_to(coalesce(p_session, ''), 'UTF8')), 'hex') <> a.device_session_hash then
    return jsonb_build_object('ok', false, 'reason', 'session_replaced', 'deadline_at', v_deadline, 'server_now', v_now); end if;
  v_count := greatest(coalesce(a.warning_count, 0), coalesce(p_warning_count, 0));
  update contest_attempts set progress = p_progress, progress_updated_at = v_now, warning_count = v_count,
         -- the log only grows: a stale tab can't shorten it
         warning_log = case when jsonb_typeof(p_warning_log) = 'array'
                              and jsonb_array_length(p_warning_log) >= jsonb_array_length(coalesce(a.warning_log, '[]'::jsonb))
                            then p_warning_log else coalesce(a.warning_log, '[]'::jsonb) end
   where id = p_attempt_id;
  return jsonb_build_object('ok', true, 'warning_count', v_count, 'max_warnings', a.max_warnings,
                            'limit_reached', v_count >= a.max_warnings, 'deadline_at', v_deadline, 'server_now', v_now);
end
$fn$;

-- 7. contest_bump_attempts: one atomic increment (no read-then-write race at 3k students) ---------------------------
create or replace function public.contest_bump_attempts(p_contest_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare v_total integer;
begin
  update contests set total_attempts = total_attempts + 1 where id = p_contest_id returning total_attempts into v_total;
  return v_total;                       -- null when the contest does not exist
end
$fn$;

-- 7b. contest_proctor_counts: the live panel's per-attempt, per-type totals in ONE value ------------------------------
-- The backend used to page through every event row (150k rows = 150 round trips) to count them. A table-returning
-- function would give one row per (attempt, type) = ~24,000 rows at 3,000 students, and PostgREST caps every result
-- at max-rows (1000), silently. So it returns ONE jsonb value:
--   {"<attempt_id>": {"counts": {"<type>": n, ...}, "last_at": "<timestamptz>"}, ...}      '{}' when there are no events
-- A return type cannot be changed with create or replace, hence the drop (the grants are given again in section 8).
drop function if exists public.contest_proctor_counts(uuid);
create or replace function public.contest_proctor_counts(p_contest_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $fn$
  select coalesce(jsonb_object_agg(g.attempt_id::text, jsonb_build_object('counts', g.counts, 'last_at', g.last_at)), '{}'::jsonb)
    from (
      select t.attempt_id, jsonb_object_agg(t.type, t.n) as counts, max(t.last_at) as last_at
        from (select e.attempt_id, e.type, count(*) as n, max(e.at) as last_at
                from contest_proctor_events e
               where e.contest_id = p_contest_id
               group by e.attempt_id, e.type) t
       group by t.attempt_id
    ) g
$fn$;

-- 8. Who may call them: the backend (service_role) only (v1 is not touched here: its grants stay as they are) ---------------------------------------------------------
revoke all on function public.contest_save_progress_v2(uuid, uuid, uuid, jsonb, integer, jsonb, text) from public, anon, authenticated;
revoke all on function public.contest_bump_attempts(uuid) from public, anon, authenticated;
revoke all on function public.contest_proctor_counts(uuid) from public, anon, authenticated;
grant execute on function public.contest_save_progress_v2(uuid, uuid, uuid, jsonb, integer, jsonb, text) to service_role;
grant execute on function public.contest_bump_attempts(uuid) to service_role;
grant execute on function public.contest_proctor_counts(uuid) to service_role;

-- 9. Realtime: a teacher may listen to the live-proctor channel of their OWN contest ----------------------------------
-- Topic 'contest-proctor:<contest uuid>'. Compared as text against 'contest-proctor:' || contests.id, so a malformed
-- topic simply matches nothing (denied, never an error from a uuid cast). RLS is already on for realtime.messages.
do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice '73: realtime.messages not found; the realtime policy was skipped';
    return;
  end if;
  execute 'drop policy if exists contest_proctor_teacher_receive on realtime.messages';
  execute $p$
    create policy contest_proctor_teacher_receive on realtime.messages
      for select to authenticated
      using (
        split_part(realtime.topic(), ':', 1) = 'contest-proctor'
        and exists (
          select 1 from public.contests c
           where c.teacher_id = (select auth.uid())
             and realtime.topic() = 'contest-proctor:' || c.id::text)
      )
  $p$;
end $$;

commit;

notify pgrst, 'reload schema';

-- ─── VERIFY (read-only; run after; expected values in comments) ─────────────────────────────────────────────────
-- select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
--  where table_schema = 'public' and (
--        (table_name = 'contests' and column_name in ('contest_mode','shuffle_questions','shuffle_options','single_device','face_check'))
--     or (table_name = 'contest_attempts' and column_name in ('device_session_hash','device_session_at','device_switches','correct_count','wrong_count','left_count')))
--  order by 1, 2;                                                                    -- 11 rows; the 5 bools and device_switches are NOT NULL default false / 0
-- select indexdef from pg_indexes where indexname = 'contest_attempts_one_active_per_student';   -- 1 row, UNIQUE ... WHERE status = 'in_progress' ...
-- select count(*) from pg_indexes where tablename = 'contest_proctor_events';        -- 4 (pkey + 3)
-- select relname, relrowsecurity from pg_class
--  where relname in ('contest_secrets','contest_proctor_events');                    -- both true
-- select policyname from pg_policies where tablename in ('contest_secrets','contest_proctor_events');   -- 0 rows
-- select table_name, grantee, privilege_type from information_schema.role_table_grants
--  where table_name in ('contest_secrets','contest_proctor_events') and grantee in ('anon','authenticated','public');   -- 0 rows
-- select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authed,
--        has_function_privilege('service_role', p.oid, 'execute') as service
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.proname in ('contest_save_progress','contest_save_progress_v2','contest_bump_attempts');
--                                                                                    -- 3 rows: false, false, true each
-- select policyname, cmd, roles from pg_policies where schemaname = 'realtime' and tablename = 'messages';
--                                                                                    -- contest_proctor_teacher_receive, SELECT, {authenticated}
-- select count(*) from public.contest_attempts where status = 'in_progress' and student_id is not null
--  group by contest_id, student_id having count(*) > 1;                              -- 0 rows

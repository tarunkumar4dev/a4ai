-- 57_student_engine_hardening.sql
-- Additive Student Engine Security, Anti-Cheating, Timer, Served-Question Tracking,
-- Bookmark Snapshot Safety, Abuse Telemetry & Performance Index Hardening.
--
-- SAFETY GUARANTEES:
--   - Idempotent & additive ONLY (no DROP TABLE, no TRUNCATE, no DELETE of user/question data).
--   - Do NOT execute directly against production without staging verification.
--   - Backwards compatible with migrations 30, 31, 42, 43, and 43b.
--   - Rollback companion: 57_student_engine_hardening_rollback.sql
--
-- DEPLOY ORDER NOTE:
--   1. Apply this migration to staging -> verify with smoke queries at bottom.
--   2. Deploy FastAPI backend (/api/v1/practice/* + role-scoped /ncert-questions).
--   3. Deploy React frontend (uses /api/v1/practice/* with strict answer-free DTOs).
--   4. ONLY AFTER step 3 is live, run the commented Section 8 lockdown to revoke
--      direct anon/authenticated SELECT on public.ncert_questions answer columns.

begin;

-- ════════════════════════════════════════════════════════════════════════════════
-- 1. Additive columns on ncert_practice_sessions (randomization + timed modes + tz lock)
-- ════════════════════════════════════════════════════════════════════════════════

alter table public.ncert_practice_sessions
  add column if not exists shuffle_seed bigint not null default (floor(random() * 9007199254740991)::bigint),
  add column if not exists randomize_order boolean not null default true,
  add column if not exists timed_mode boolean not null default false,
  add column if not exists per_question_seconds integer,
  add column if not exists session_deadline_at timestamptz,
  add column if not exists stats_timezone text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'ncert_practice_sessions_per_q_seconds_check'
       and conrelid = 'public.ncert_practice_sessions'::regclass
  ) then
    alter table public.ncert_practice_sessions
      add constraint ncert_practice_sessions_per_q_seconds_check
      check (per_question_seconds is null or (per_question_seconds between 15 and 900));
  end if;
end $$;

-- Track student's last timezone change time so callers cannot flip UTC+14 <-> UTC-11 to farm streaks.
alter table public.student_practice_stats
  add column if not exists tz_updated_at timestamptz;

-- ════════════════════════════════════════════════════════════════════════════════
-- 2. Served-question tracking (membership + option permutation + authoritative deadline)
-- ════════════════════════════════════════════════════════════════════════════════

create table if not exists public.ncert_practice_served_questions (
  session_id           uuid   not null references public.ncert_practice_sessions(id) on delete cascade,
  user_id              uuid   not null references auth.users(id) on delete cascade,
  question_id          bigint not null references public.ncert_questions(id) on delete cascade,
  display_order        integer not null default 0,
  option_order         integer[],
  served_at            timestamptz not null default now(),
  question_deadline_at timestamptz,
  constraint ncert_practice_served_questions_pkey primary key (session_id, question_id)
);

alter table public.ncert_practice_served_questions enable row level security;
revoke all on public.ncert_practice_served_questions from anon, authenticated;
grant select on public.ncert_practice_served_questions to authenticated;
drop policy if exists ncert_served_own_select on public.ncert_practice_served_questions;
create policy ncert_served_own_select on public.ncert_practice_served_questions
  for select to authenticated using (user_id = auth.uid());

create index if not exists ncert_practice_served_questions_user_sess_idx
  on public.ncert_practice_served_questions (user_id, session_id, display_order);

-- Track timeout flag on attempts (0 coins awarded when deadline exceeded)
alter table public.ncert_practice_attempts
  add column if not exists timed_out boolean not null default false,
  add column if not exists time_taken_ms integer;

-- ════════════════════════════════════════════════════════════════════════════════
-- 3. Privacy-safe abuse / anomaly telemetry table (admin / service_role only)
-- ════════════════════════════════════════════════════════════════════════════════

create table if not exists public.student_practice_security_events (
  id         bigserial primary key,
  user_id    uuid references auth.users(id) on delete set null,
  session_id uuid references public.ncert_practice_sessions(id) on delete set null,
  event_type text not null,
  severity   text not null default 'low' check (severity in ('low', 'medium', 'high')),
  reason     text not null,
  metadata   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.student_practice_security_events enable row level security;
revoke all on public.student_practice_security_events from anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'student_practice_security_events_type_check'
       and conrelid = 'public.student_practice_security_events'::regclass
  ) then
    alter table public.student_practice_security_events
      add constraint student_practice_security_events_type_check
      check (event_type in (
        'unserved_question_submit',
        'cross_session_replay',
        'finalized_session_submit',
        'expired_deadline_submit',
        'rapid_answer_burst',
        'excessive_fetch',
        'unauthorized_session_access',
        'invalid_option_probe',
        'timezone_drift_blocked',
        'bookmark_archive_hit'
      ));
  end if;
end $$;

create index if not exists student_practice_security_events_user_time_idx
  on public.student_practice_security_events (user_id, created_at desc);
create index if not exists student_practice_security_events_type_time_idx
  on public.student_practice_security_events (event_type, created_at desc);

-- ════════════════════════════════════════════════════════════════════════════════
-- 4. Bookmark snapshot safety (survives moderated/archived/deleted questions)
-- ════════════════════════════════════════════════════════════════════════════════

alter table public.ncert_practice_bookmarks
  add column if not exists question_text_snapshot text,
  add column if not exists question_type_snapshot text,
  add column if not exists difficulty_snapshot text,
  add column if not exists options_snapshot jsonb,
  add column if not exists language_snapshot text,
  add column if not exists archived_at timestamptz;

create index if not exists ncert_practice_bookmarks_user_created_idx
  on public.ncert_practice_bookmarks (user_id, created_at desc);

-- ════════════════════════════════════════════════════════════════════════════════
-- 5. Performance indexes justified by actual query plans
-- ════════════════════════════════════════════════════════════════════════════════

-- 365-day heatmap & streak scans only verified correct attempts by user + date.
create index if not exists ncert_practice_attempts_user_correct_date_idx
  on public.ncert_practice_attempts (user_id, activity_date)
  where status = 'answered' and is_correct = true;

-- Rapid-answer burst detection & recent activity ordering.
create index if not exists ncert_practice_attempts_user_recent_idx
  on public.ncert_practice_attempts (user_id, attempted_at desc);

-- ════════════════════════════════════════════════════════════════════════════════
-- 6. Internal helpers (deterministic permutation, tz stability, event logging)
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_log_practice_security_event(
  p_user_id uuid,
  p_session_id uuid,
  p_event_type text,
  p_severity text,
  p_reason text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_practice_security_events (
    user_id, session_id, event_type, severity, reason, metadata
  ) values (
    p_user_id,
    p_session_id,
    p_event_type,
    case when p_severity in ('low', 'medium', 'high') then p_severity else 'low' end,
    left(coalesce(p_reason, ''), 240),
    coalesce(p_metadata, '{}'::jsonb)
  );
exception when others then
  -- Never fail a legitimate student write solely because telemetry insert errored.
  null;
end $$;

create or replace function public.a4_options_safe_to_shuffle(p_options text[])
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_options is null or coalesce(array_length(p_options, 1), 0) < 2 then false
    when exists (
      select 1
        from unnest(p_options) as opt
       where lower(coalesce(opt, '')) ~ '(all of the above|none of the above|all of these|none of these|both\s*\(?[a-d]\)?\s*(and|&)\s*\(?[a-d]\)?|neither\s*\(?[a-d]\)?\s*nor\s*\(?[a-d]\)?|\([a-d]\)\s*(and|or)\s*\([a-d]\))'
    ) then false
    else true
  end
$$;

create or replace function public.a4_deterministic_option_order(
  p_count integer,
  p_seed bigint,
  p_question_id bigint,
  p_shuffle boolean
)
returns integer[]
language sql
immutable
set search_path = public
as $$
  select case
    when coalesce(p_count, 0) <= 0 then '{}'::integer[]
    when p_count = 1 or not coalesce(p_shuffle, true) then
      coalesce((select array_agg(i order by i) from generate_series(0, p_count - 1) as i), '{}'::integer[])
    else
      (select array_agg(i order by md5(p_seed::text || ':' || p_question_id::text || ':' || i::text), i)
         from generate_series(0, p_count - 1) as i)
  end
$$;

create or replace function public.a4_map_canonical_to_display(
  p_canonical_idx integer,
  p_option_order integer[]
)
returns integer
language sql
immutable
set search_path = public
as $$
  select case
    when p_canonical_idx is null then null
    when p_option_order is null or array_length(p_option_order, 1) is null then p_canonical_idx
    else (select (ord - 1)::integer
            from unnest(p_option_order) with ordinality as t(val, ord)
           where val = p_canonical_idx
           limit 1)
  end
$$;

create or replace function public.a4_map_display_to_canonical(
  p_display_idx integer,
  p_option_order integer[]
)
returns integer
language sql
immutable
set search_path = public
as $$
  select case
    when p_display_idx is null then null
    when p_option_order is null or array_length(p_option_order, 1) is null then p_display_idx
    when p_display_idx < 0 or p_display_idx >= array_length(p_option_order, 1) then null
    else p_option_order[p_display_idx + 1]
  end
$$;

-- Returns a timezone locked for 24h on student_practice_stats to block UTC+14 <-> UTC-11 streak farming.
create or replace function public.a4_effective_student_tz(
  p_uid uuid,
  p_requested_tz text
)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_req text := public.a4_resolve_tz(p_requested_tz);
  v_cur text;
  v_upd timestamptz;
begin
  select stats_timezone, tz_updated_at
    into v_cur, v_upd
    from public.student_practice_stats
   where user_id = p_uid;

  if v_cur is not null and v_cur <> v_req and v_upd is not null and v_upd > now() - interval '24 hours' then
    perform public.a4_log_practice_security_event(
      p_uid, null, 'timezone_drift_blocked', 'low',
      'Blocked timezone switch within 24h window',
      jsonb_build_object('kept_tz', v_cur, 'requested_tz', v_req)
    );
    return v_cur;
  end if;

  if v_cur is distinct from v_req then
    update public.student_practice_stats
       set stats_timezone = v_req,
           tz_updated_at = now()
     where user_id = p_uid;
  end if;

  return v_req;
end $$;

-- Read-only coin ledger reconciliation check (admin / service_role only)
create or replace function public.reconcile_student_coins(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.role() not in ('service_role') and not public.a4_is_platform_admin() then
    raise exception 'admin access required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', r.user_id,
    'profile_coins', r.profile_coins,
    'ledger_net', r.ledger_net,
    'profile_total_earned', r.profile_total_earned,
    'ledger_earned', r.ledger_earned,
    'delta_balance', r.profile_coins - r.ledger_net,
    'delta_earned', r.profile_total_earned - r.ledger_earned
  )), '[]'::jsonb)
    into v_rows
    from (
      select p.id as user_id,
             coalesce(p.coins, 0)::int as profile_coins,
             coalesce(p.total_coins_earned, 0)::int as profile_total_earned,
             coalesce(sum(t.amount), 0)::int as ledger_net,
             coalesce(sum(t.amount) filter (where t.amount > 0), 0)::int as ledger_earned
        from public.profiles p
        left join public.coin_transactions t on t.user_id = p.id
       where (p_user_id is null or p.id = p_user_id)
       group by p.id, p.coins, p.total_coins_earned
      having coalesce(p.coins, 0) <> coalesce(sum(t.amount), 0)
          or coalesce(p.total_coins_earned, 0) <> coalesce(sum(t.amount) filter (where t.amount > 0), 0)
       limit 200
    ) r;

  return jsonb_build_object(
    'ok', (jsonb_array_length(v_rows) = 0),
    'mismatch_count', jsonb_array_length(v_rows),
    'mismatches', v_rows
  );
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 7. Hardened Student Practice RPCs
-- ════════════════════════════════════════════════════════════════════════════════

drop function if exists public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text);
create or replace function public.start_or_resume_practice_session(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_new_session boolean default false,
  p_language text default 'en',
  p_timed_mode boolean default false,
  p_per_question_seconds integer default null,
  p_randomize boolean default true
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_lang text := public.a4_normalize_practice_language(p_language);
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_sess public.ncert_practice_sessions%rowtype;
  v_total integer;
  v_per_q integer := case
    when coalesce(p_timed_mode, false) then least(greatest(coalesce(p_per_question_seconds, 90), 15), 900)
    else null
  end;
  v_seed bigint := floor(random() * 9007199254740991)::bigint;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if v_diff is not null and v_diff not in ('easy', 'medium', 'hard') then
    v_diff := null;
  end if;

  perform public.a4_ensure_profile(v_uid);
  if p_class in ('6', '7', '8', '9', '10', '11', '12') then
    update public.profiles
       set class_grade = coalesce(class_grade, p_class)
     where id = v_uid and class_grade is null;
  end if;

  if p_session_id is not null then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.id = p_session_id and s.user_id = v_uid;
    if not found then
      perform public.a4_log_practice_security_event(
        v_uid, null, 'unauthorized_session_access', 'medium',
        'Attempted resume of non-owned session',
        jsonb_build_object('requested_session', p_session_id::text)
      );
      raise exception 'forbidden session' using errcode = '42501';
    end if;
  end if;

  if v_sess.id is null and not coalesce(p_new_session, false) then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.user_id = v_uid
       and s.class_grade = p_class
       and lower(s.subject) = lower(btrim(p_subject))
       and s.chapter = p_chapter
       and s.language = v_lang
       and coalesce(s.question_type, '') = coalesce(v_type, '')
       and coalesce(s.difficulty, '') = coalesce(v_diff, '')
       and s.timed_mode = coalesce(p_timed_mode, false)
       and s.status = 'in_progress'
       and s.total_questions > 0
     order by s.last_activity_at desc
     limit 1;
  end if;

  if v_sess.id is not null then
    select count(*)::int into v_total
      from public.ncert_questions q
     where q.class_grade = v_sess.class_grade
       and q.subject = any(public.a4_subject_spellings(v_sess.subject))
       and q.chapter = v_sess.chapter
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
       and public.a4_question_matches_language(q.language, v_sess.language)
       and (v_sess.question_type is null or q.question_type = v_sess.question_type)
       and (v_sess.difficulty is null or lower(coalesce(q.difficulty, '')) = v_sess.difficulty);
    if coalesce(v_total, 0) <> coalesce(v_sess.total_questions, 0) then
      update public.ncert_practice_sessions
         set total_questions = coalesce(v_total, 0)
       where id = v_sess.id;
    end if;
    return public.a4_recompute_practice_session(v_sess.id) || jsonb_build_object(
      'timed_mode', v_sess.timed_mode,
      'per_question_seconds', v_sess.per_question_seconds,
      'randomize_order', v_sess.randomize_order,
      'server_now', now()
    );
  end if;

  select count(*)::int into v_total
    from public.ncert_questions q
   where q.class_grade = p_class
     and q.subject = any(v_spells)
     and q.chapter = p_chapter
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
     and public.a4_question_matches_language(q.language, v_lang)
     and (v_type is null or q.question_type = v_type)
     and (v_diff is null or lower(coalesce(q.difficulty, '')) = v_diff);

  if coalesce(v_total, 0) <= 0 then
    return jsonb_build_object(
      'empty', true,
      'id', null,
      'class_grade', p_class,
      'subject', btrim(p_subject),
      'chapter', p_chapter,
      'language', v_lang,
      'question_type', v_type,
      'difficulty', v_diff,
      'total_questions', 0
    );
  end if;

  insert into public.ncert_practice_sessions (
    user_id, class_grade, subject, chapter, language, question_type, difficulty,
    total_questions, shuffle_seed, randomize_order, timed_mode, per_question_seconds
  ) values (
    v_uid, p_class, btrim(p_subject), p_chapter, v_lang, v_type, v_diff,
    v_total, v_seed, coalesce(p_randomize, true), coalesce(p_timed_mode, false), v_per_q
  )
  returning * into v_sess;

  return public.a4_recompute_practice_session(v_sess.id) || jsonb_build_object(
    'timed_mode', v_sess.timed_mode,
    'per_question_seconds', v_sess.per_question_seconds,
    'randomize_order', v_sess.randomize_order,
    'server_now', now()
  );
end $$;

-- VOLATILE because it records served questions + deterministic option permutation + deadlines.
-- CRITICAL SECURITY FIX: ZERO answer/explanation/solution_steps/marking_points/correct_index
-- are ever returned before status='answered' or is_revealed=true (fixes unkeyed leak from 43b).
drop function if exists public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer, text);
create or replace function public.get_practice_questions(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_bookmarked_only boolean default false,
  p_limit integer default 10,
  p_offset integer default 0,
  p_language text default 'en'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_lang text := public.a4_normalize_practice_language(p_language);
  v_sess public.ncert_practice_sessions%rowtype;
  v_has_sess boolean := false;
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_total integer;
  v_questions jsonb;
  v_rec record;
  v_opt_count integer;
  v_order integer[];
  v_deadline timestamptz;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if p_session_id is not null then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.id = p_session_id and s.user_id = v_uid;
    if not found then
      perform public.a4_log_practice_security_event(
        v_uid, null, 'unauthorized_session_access', 'medium',
        'Attempted question fetch for non-owned session',
        jsonb_build_object('requested_session', p_session_id::text)
      );
      raise exception 'forbidden session' using errcode = '42501';
    end if;
    v_has_sess := true;
    v_lang := public.a4_normalize_practice_language(v_sess.language);
  end if;

  -- Record served questions + deterministic option permutation + deadline once per (session, question)
  if v_has_sess then
    for v_rec in
      select f.id,
             f.rn,
             f.parsed_options,
             coalesce(array_length(f.parsed_options, 1), 0) as opt_count,
             f.answer_mode
        from (
          select q.id,
                 public.a4_parse_options(q.options, q.question_text, q.question_type) as parsed_options,
                 (public.a4_resolve_answer_key_spec(
                    q.options, q.answer, q.question_type, q.question_text,
                    ak.id, ak.answer_type, ak.correct_option, ak.correct_options, ak.correct_answer,
                    ak.accepted_answers, ak.unit, ak.tolerance, ak.explanation, ak.solution_steps,
                    ak.marking_points, ak.confidence, ak.verification_status, ak.review_required,
                    ak.review_reason, ak.source_basis
                  )->>'answer_mode') as answer_mode,
                 row_number() over (
                   order by case
                     when v_sess.randomize_order and not coalesce(p_bookmarked_only, false)
                     then md5(v_sess.id::text || ':' || v_sess.shuffle_seed::text || ':' || q.id::text)
                     else lpad(q.id::text, 20, '0')
                   end
                 )::int - 1 as rn
            from public.ncert_questions q
            left join public.ncert_question_answer_keys ak on ak.question_id = q.id
           where q.class_grade = p_class
             and q.subject = any(v_spells)
             and q.chapter = p_chapter
             and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
             and public.a4_question_matches_language(q.language, v_lang)
             and (v_type is null or q.question_type = v_type)
             and (v_diff is null or lower(coalesce(q.difficulty, '')) = v_diff)
             and (not coalesce(p_bookmarked_only, false) or exists (
                  select 1 from public.ncert_practice_bookmarks b
                   where b.user_id = v_uid and b.question_id = q.id
             ))
           order by rn
           limit v_limit offset v_offset
        ) f
    loop
      v_order := public.a4_deterministic_option_order(
        v_rec.opt_count,
        v_sess.shuffle_seed,
        v_rec.id,
        (
          v_sess.randomize_order
          and v_rec.answer_mode in ('mcq', 'mcq_multi')
          and public.a4_options_safe_to_shuffle(v_rec.parsed_options)
        )
      );
      v_deadline := case
        when v_sess.timed_mode and v_sess.per_question_seconds is not null
        then now() + make_interval(secs => v_sess.per_question_seconds)
        else null
      end;

      insert into public.ncert_practice_served_questions (
        session_id, user_id, question_id, display_order, option_order, served_at, question_deadline_at
      ) values (
        v_sess.id, v_uid, v_rec.id, v_rec.rn, v_order, now(), v_deadline
      )
      on conflict (session_id, question_id) do nothing;
    end loop;
  end if;

  with filtered as (
    select q.id, q.question_number, q.question_text, q.question_type, q.difficulty,
           q.answer, q.options, q.image_url, q.figure_ref, q.question_table, q.section,
           q.language, q.pair_id,
           public.a4_parse_options(q.options, q.question_text, q.question_type) as parsed_options
      from public.ncert_questions q
     where q.class_grade = p_class
       and q.subject = any(v_spells)
       and q.chapter = p_chapter
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
       and public.a4_question_matches_language(q.language, v_lang)
       and (v_type is null or q.question_type = v_type)
       and (v_diff is null or lower(coalesce(q.difficulty, '')) = v_diff)
       and (not coalesce(p_bookmarked_only, false) or exists (
            select 1 from public.ncert_practice_bookmarks b
             where b.user_id = v_uid and b.question_id = q.id
       ))
  ),
  counted as (
    select count(*)::int as total from filtered
  ),
  paged as (
    select f.*,
           public.a4_resolve_answer_key_spec(
             f.options, f.answer, f.question_type, f.question_text,
             ak.id, ak.answer_type, ak.correct_option, ak.correct_options, ak.correct_answer,
             ak.accepted_answers, ak.unit, ak.tolerance, ak.explanation, ak.solution_steps,
             ak.marking_points, ak.confidence, ak.verification_status, ak.review_required,
             ak.review_reason, ak.source_basis
           ) as spec,
           sq.option_order,
           sq.display_order,
           sq.question_deadline_at,
           a.status as attempt_status,
           a.selected_option,
           a.selected_options,
           a.submitted_answer,
           a.is_correct,
           a.is_verified as attempt_is_verified_col,
           coalesce(a.is_revealed, false) as is_revealed,
           coalesce(a.timed_out, false) as timed_out,
           coalesce(a.coins_awarded, 0) as session_coins_awarded,
           exists (
             select 1 from public.ncert_practice_rewards r
              where r.user_id = v_uid and r.question_id = f.id
           ) as already_rewarded,
           exists (
             select 1 from public.ncert_practice_bookmarks b
              where b.user_id = v_uid and b.question_id = f.id
           ) as is_bookmarked,
           m.result as mark_result,
           row_number() over (
             order by case
               when v_has_sess and v_sess.randomize_order and not coalesce(p_bookmarked_only, false)
               then md5(v_sess.id::text || ':' || v_sess.shuffle_seed::text || ':' || f.id::text)
               else lpad(f.id::text, 20, '0')
             end
           )::int as page_sort
      from filtered f
      left join public.ncert_question_answer_keys ak on ak.question_id = f.id
      left join public.ncert_practice_served_questions sq
        on v_has_sess and sq.session_id = p_session_id and sq.question_id = f.id
      left join public.ncert_practice_attempts a
        on a.session_id = p_session_id and a.question_id = f.id and a.user_id = v_uid
      left join public.ncert_practice_marks m
        on m.user_id = v_uid and m.question_id = f.id
     order by page_sort
     limit v_limit offset v_offset
  )
  select
    (select total from counted),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'question_number', p.question_number,
        'question_text', p.question_text,
        'question_type', p.question_type,
        'difficulty', p.difficulty,
        'options', case
          when (p.spec->>'answer_mode') = 'true_false' and coalesce(array_length(p.parsed_options, 1), 0) = 0
          then jsonb_build_array('True', 'False')
          when p.option_order is not null and array_length(p.option_order, 1) = array_length(p.parsed_options, 1)
          then coalesce((
            select jsonb_agg(p.parsed_options[orig_idx + 1] order by ord)
              from unnest(p.option_order) with ordinality as t(orig_idx, ord)
          ), '[]'::jsonb)
          else to_jsonb(p.parsed_options)
        end,
        'option_shuffled', (
          p.option_order is not null
          and exists (
            select 1 from unnest(p.option_order) with ordinality as t(orig_idx, ord)
             where orig_idx <> ord - 1
          )
        ),
        'image_url', p.image_url,
        'figure_missing', (p.image_url is null and nullif(btrim(coalesce(p.figure_ref, '')), '') is not null),
        'question_table', p.question_table,
        'section', p.section,
        'language', p.language,
        'pair_id', p.pair_id,
        'answer_mode', p.spec->>'answer_mode',
        'source_answer_type', p.spec->>'source_answer_type',
        'is_verifiable', (p.spec->>'is_gradable')::boolean,
        'has_answer_key', (p.spec->>'has_answer_key')::boolean,
        'key_verification_status', p.spec->>'key_verification_status',
        'coin_eligible', (p.spec->>'coin_eligible')::boolean,
        'review_required', (p.spec->>'review_required')::boolean,
        'review_reason', p.spec->'review_reason',
        'unit', p.spec->'unit',
        'question_deadline_at', p.question_deadline_at,
        -- STRICT SECURITY GATE: NEVER expose answer/explanation/steps/correct_index pre-submit/reveal!
        'answer', case when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'effective_answer' else null end,
        'explanation', case when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'explanation' else null end,
        'solution_steps', case when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'solution_steps' else '[]'::jsonb end,
        'marking_points', case when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'marking_points' else '[]'::jsonb end,
        'tolerance', case when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'tolerance' else null end,
        'correct_index', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then to_jsonb(public.a4_map_canonical_to_display((p.spec->>'correct_index')::integer, p.option_order))
          else null
        end,
        'correct_indices', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'mcq_multi', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then coalesce((
            select jsonb_agg(public.a4_map_canonical_to_display((x)::integer, p.option_order) order by public.a4_map_canonical_to_display((x)::integer, p.option_order))
              from jsonb_array_elements_text(p.spec->'correct_indices') as j(x)
          ), '[]'::jsonb)
          else null
        end,
        'attempt', case when p.attempt_status is not null then jsonb_build_object(
          'status', p.attempt_status,
          'selected_option', public.a4_map_canonical_to_display(p.selected_option, p.option_order),
          'selected_options', coalesce((
            select jsonb_agg(public.a4_map_canonical_to_display(x, p.option_order) order by public.a4_map_canonical_to_display(x, p.option_order))
              from unnest(coalesce(p.selected_options, case when p.selected_option is not null then array[p.selected_option] else '{}'::integer[] end)) as x
          ), '[]'::jsonb),
          'submitted_answer', p.submitted_answer,
          'is_verified', coalesce(p.attempt_is_verified_col, (p.spec->>'is_verified')::boolean),
          'is_correct', p.is_correct,
          'is_revealed', p.is_revealed,
          'timed_out', p.timed_out,
          'coins_awarded', p.session_coins_awarded
        ) else null end,
        'already_rewarded', p.already_rewarded,
        'is_bookmarked', p.is_bookmarked,
        'mark', p.mark_result
      ) order by p.page_sort)
      from paged p
    ), '[]'::jsonb)
  into v_total, v_questions;

  return jsonb_build_object(
    'language', v_lang,
    'total', coalesce(v_total, 0),
    'hasMore', (v_offset + v_limit) < coalesce(v_total, 0),
    'timed_mode', case when v_has_sess then v_sess.timed_mode else false end,
    'per_question_seconds', case when v_has_sess then v_sess.per_question_seconds else null end,
    'server_now', now(),
    'questions', coalesce(v_questions, '[]'::jsonb)
  );
end $$;

create or replace function public.toggle_practice_bookmark(p_question_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_q record;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if exists (select 1 from public.ncert_practice_bookmarks where user_id = v_uid and question_id = p_question_id) then
    delete from public.ncert_practice_bookmarks where user_id = v_uid and question_id = p_question_id;
    return jsonb_build_object('ok', true, 'bookmarked', false);
  end if;

  select class_grade, subject, chapter, question_text, question_type, difficulty, options, language
    into v_q
    from public.ncert_questions
   where id = p_question_id
     and (quality_status is null or quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  insert into public.ncert_practice_bookmarks (
    user_id, question_id, class_grade, subject, chapter,
    question_text_snapshot, question_type_snapshot, difficulty_snapshot, options_snapshot, language_snapshot
  ) values (
    v_uid, p_question_id, coalesce(v_q.class_grade, ''), coalesce(v_q.subject, ''), coalesce(v_q.chapter, ''),
    left(coalesce(v_q.question_text, ''), 1200), v_q.question_type, v_q.difficulty,
    case when v_q.options is not null then to_jsonb(public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type)) else null end,
    nullif(lower(btrim(coalesce(v_q.language, ''))), '')
  )
  on conflict (user_id, question_id) do nothing;

  return jsonb_build_object('ok', true, 'bookmarked', true);
end $$;

-- Bookmark read: LEFT JOIN keeps archived/moderated questions visible safely with zero answer leakage.
create or replace function public.get_practice_bookmarks(
  p_class text default null,
  p_subject text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cls text := nullif(btrim(coalesce(p_class, '')), '');
  v_subj text := nullif(btrim(coalesce(p_subject, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total integer;
  v_items jsonb;
  v_subjects jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  with mine as (
    select b.question_id, b.class_grade, b.subject, b.chapter, b.created_at,
           coalesce(q.question_number, '') as question_number,
           coalesce(q.question_text, b.question_text_snapshot, 'This question is no longer available.') as question_text,
           coalesce(q.question_type, b.question_type_snapshot) as question_type,
           coalesce(q.difficulty, b.difficulty_snapshot) as difficulty,
           case when q.id is not null then to_jsonb(public.a4_parse_options(q.options, q.question_text, q.question_type))
                else coalesce(b.options_snapshot, '[]'::jsonb) end as opts,
           coalesce(nullif(lower(btrim(coalesce(q.language, ''))), ''), b.language_snapshot) as q_language,
           (q.id is null or q.quality_status in ('duplicate', 'junk')) as is_archived,
           (q.id is not null and public.a4_clean_answer(q.answer) is not null) as has_answer,
           exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = b.question_id) as already_rewarded
      from public.ncert_practice_bookmarks b
      left join public.ncert_questions q on q.id = b.question_id
     where b.user_id = v_uid
       and (v_cls is null or b.class_grade = v_cls)
       and (v_subj is null or lower(b.subject) = lower(v_subj))
  )
  select
    (select count(*)::int from mine),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'question_id', m.question_id,
        'class_grade', m.class_grade,
        'subject', m.subject,
        'chapter', m.chapter,
        'question_number', m.question_number,
        'question_text', m.question_text,
        'question_type', m.question_type,
        'difficulty', m.difficulty,
        'language', m.q_language,
        'options', m.opts,
        'has_answer', m.has_answer,
        'is_archived', m.is_archived,
        'already_rewarded', m.already_rewarded,
        'saved_at', m.created_at
      ) order by m.created_at desc)
      from (select * from mine order by created_at desc limit v_limit offset v_offset) m
    ), '[]'::jsonb)
  into v_total, v_items;

  select coalesce(jsonb_agg(distinct b.subject order by b.subject), '[]'::jsonb)
    into v_subjects
    from public.ncert_practice_bookmarks b
   where b.user_id = v_uid
     and (v_cls is null or b.class_grade = v_cls);

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'items', coalesce(v_items, '[]'::jsonb),
    'subjects', coalesce(v_subjects, '[]'::jsonb)
  );
end $$;

-- Hardened submit_practice_answer:
--   - Blocks finalized/abandoned session submissions
--   - Checks served-question membership + session chapter scope
--   - Fixes idempotency_key cross-session/cross-question replay leak
--   - Un-maps displayed shuffled option indices to canonical indices before grading
--   - Enforces server-authoritative timed deadline (5s network grace; 0 coins on timeout)
--   - Locks student timezone for 24h via a4_effective_student_tz
--   - Logs rapid-answer bursts (>10 answers in 10s) without auto-banning
create or replace function public.submit_practice_answer(
  p_session_id uuid,
  p_question_id bigint,
  p_selected_option integer default null,
  p_submitted_answer text default null,
  p_idempotency_key text default null,
  p_selected_options integer[] default null,
  p_tz text default 'Asia/Kolkata'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text;
  v_today date;
  v_sess public.ncert_practice_sessions%rowtype;
  v_served public.ncert_practice_served_questions%rowtype;
  v_has_served boolean := false;
  v_sess_has_any_served boolean := false;
  v_opt_order integer[] := null;
  v_q record;
  v_ak public.ncert_question_answer_keys%rowtype;
  v_has_ak boolean := false;
  v_spec jsonb;
  v_opts text[];
  v_opt_count integer := 0;
  v_mode text;
  v_gradable boolean := false;
  v_is_verified boolean := false;
  v_coin_eligible boolean := false;
  v_review_req boolean := false;
  v_key_ver text := 'missing';
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
  v_clean_ans text;
  v_accepted text[] := '{}'::text[];
  v_existing public.ncert_practice_attempts%rowtype;
  v_existing_id uuid := null;
  v_idem text := nullif(left(btrim(coalesce(p_idempotency_key, '')), 128), '');
  v_is_correct boolean := null;
  v_verification_status text := 'unverified';
  v_was_revealed boolean := false;
  v_timed_out boolean := false;
  v_time_taken_ms integer := null;
  v_already_rewarded boolean := false;
  v_rule_coins integer := 0;
  v_rule_active boolean := false;
  v_coins_awarded integer := 0;
  v_attempt_id uuid;
  v_reward_uid uuid;
  v_new_balance integer := 0;
  v_total_earned integer := 0;
  v_sub_text text := nullif(left(btrim(coalesce(p_submitted_answer, '')), 500), '');
  v_sel_opt integer := p_selected_option;
  v_sel_opts integer[] := '{}'::integer[];
  v_raw_idx integer;
  v_mapped_idx integer;
  v_stats_json jsonb := null;
  v_unlocked jsonb := '[]'::jsonb;
  v_sess_json jsonb;
  v_recent_count integer := 0;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  v_tz := public.a4_effective_student_tz(v_uid, p_tz);
  v_today := (now() at time zone v_tz)::date;

  perform pg_advisory_xact_lock(hashtext('practice_answer:' || v_uid::text || ':' || p_question_id::text));

  select * into v_sess
    from public.ncert_practice_sessions s
   where s.id = p_session_id and s.user_id = v_uid
   for update;
  if not found then
    perform public.a4_log_practice_security_event(
      v_uid, null, 'unauthorized_session_access', 'high',
      'Attempted answer submission to non-owned session',
      jsonb_build_object('requested_session', p_session_id::text, 'question_id', p_question_id)
    );
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;

  if v_sess.status in ('completed', 'abandoned') then
    perform public.a4_log_practice_security_event(
      v_uid, p_session_id, 'finalized_session_submit', 'medium',
      'Submission rejected: session already finalized',
      jsonb_build_object('status', v_sess.status, 'question_id', p_question_id)
    );
    return jsonb_build_object('ok', false, 'code', 'session_finalized');
  end if;

  -- Check served question record & enforce membership if session tracks served questions
  select * into v_served
    from public.ncert_practice_served_questions sq
   where sq.session_id = p_session_id and sq.question_id = p_question_id and sq.user_id = v_uid;
  v_has_served := found;
  if v_has_served then
    v_opt_order := v_served.option_order;
    v_time_taken_ms := greatest(0, least(3600000, floor(extract(epoch from (now() - v_served.served_at)) * 1000)::int));
  else
    select exists (
      select 1 from public.ncert_practice_served_questions where session_id = p_session_id
    ) into v_sess_has_any_served;
    if v_sess_has_any_served then
      perform public.a4_log_practice_security_event(
        v_uid, p_session_id, 'unserved_question_submit', 'high',
        'Attempted to submit question never served in session',
        jsonb_build_object('question_id', p_question_id)
      );
      return jsonb_build_object('ok', false, 'code', 'question_not_served');
    end if;
  end if;

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  -- Enforce question belongs to session scope
  if v_q.class_grade <> v_sess.class_grade
     or lower(v_q.subject) <> lower(v_sess.subject)
     or v_q.chapter <> v_sess.chapter then
    perform public.a4_log_practice_security_event(
      v_uid, p_session_id, 'unserved_question_submit', 'high',
      'Question does not belong to session class/subject/chapter',
      jsonb_build_object('question_id', p_question_id)
    );
    return jsonb_build_object('ok', false, 'code', 'question_out_of_scope');
  end if;

  select * into v_ak
    from public.ncert_question_answer_keys ak
   where ak.question_id = p_question_id;
  v_has_ak := found;

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_opt_count := coalesce(array_length(v_opts, 1), 0);

  if v_has_ak then
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      v_ak.id, v_ak.answer_type, v_ak.correct_option, v_ak.correct_options, v_ak.correct_answer,
      v_ak.accepted_answers, v_ak.unit, v_ak.tolerance, v_ak.explanation, v_ak.solution_steps,
      v_ak.marking_points, v_ak.confidence, v_ak.verification_status, v_ak.review_required,
      v_ak.review_reason, v_ak.source_basis
    );
    v_accepted := coalesce(v_ak.accepted_answers, '{}'::text[]);
  else
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      null, null, null, null, null, null, null, null, null, null, null, null, null, false, null, null
    );
  end if;

  v_mode := v_spec->>'answer_mode';
  v_gradable := (v_spec->>'is_gradable')::boolean;
  v_is_verified := (v_spec->>'is_verified')::boolean;
  v_coin_eligible := (v_spec->>'coin_eligible')::boolean;
  v_review_req := (v_spec->>'review_required')::boolean;
  v_key_ver := v_spec->>'key_verification_status';
  v_clean_ans := v_spec->>'effective_answer';
  v_correct_idx := (v_spec->>'correct_index')::integer;
  if jsonb_typeof(v_spec->'correct_indices') = 'array' then
    select coalesce(array_agg((x)::integer), '{}'::integer[])
      into v_correct_indices
      from jsonb_array_elements_text(v_spec->'correct_indices') as t(x);
  end if;

  perform public.a4_ensure_profile(v_uid);
  select coalesce(coins, 0), coalesce(total_coins_earned, 0)
    into v_new_balance, v_total_earned
    from public.profiles
   where id = v_uid
   for update;

  -- 1. Strict request-level idempotency replay (MUST match session_id AND question_id)
  if v_idem is not null then
    select * into v_existing
      from public.ncert_practice_attempts a
     where a.user_id = v_uid and a.idempotency_key = v_idem;
    if found then
      if v_existing.session_id <> p_session_id or v_existing.question_id <> p_question_id then
        perform public.a4_log_practice_security_event(
          v_uid, p_session_id, 'cross_session_replay', 'high',
          'Replayed idempotency key across different session or question',
          jsonb_build_object('question_id', p_question_id)
        );
        return jsonb_build_object('ok', false, 'code', 'idempotency_key_conflict');
      end if;
      v_sess_json := public.a4_recompute_practice_session(p_session_id);
      return jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'locked', true,
        'timed_out', coalesce(v_existing.timed_out, false),
        'attempt_id', v_existing.id,
        'answer_mode', v_mode,
        'is_verifiable', v_gradable,
        'coin_eligible', v_coin_eligible,
        'key_verification_status', v_key_ver,
        'review_required', v_review_req,
        'review_reason', v_spec->'review_reason',
        'verification_status', case
          when v_review_req then 'review_required'
          when v_existing.is_correct is true then 'correct'
          when v_existing.is_correct is false then 'incorrect'
          else 'unverified'
        end,
        'is_correct', v_existing.is_correct,
        'correct_index', case when v_gradable or v_existing.is_revealed then public.a4_map_canonical_to_display(v_correct_idx, v_opt_order) else null end,
        'correct_indices', case when v_gradable or v_existing.is_revealed then coalesce((
          select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
            from unnest(v_correct_indices) as x
        ), '[]'::jsonb) else '[]'::jsonb end,
        'selected_options', coalesce((
          select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
            from unnest(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)) as x
        ), '[]'::jsonb),
        'answer', case when v_gradable or v_has_ak or v_existing.is_revealed then v_clean_ans else null end,
        'explanation', v_spec->'explanation',
        'solution_steps', v_spec->'solution_steps',
        'marking_points', v_spec->'marking_points',
        'unit', v_spec->'unit',
        'tolerance', v_spec->'tolerance',
        'coins_awarded', 0,
        'original_coins_awarded', v_existing.coins_awarded,
        'already_rewarded', exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = p_question_id),
        'revealed_before_submit', v_existing.is_revealed,
        'new_balance', v_new_balance,
        'total_coins_earned', v_total_earned,
        'newly_unlocked_badges', '[]'::jsonb,
        'session', v_sess_json
      );
    end if;
  end if;

  -- 2. Existing locked attempt for (session_id, question_id)
  select * into v_existing
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id and a.question_id = p_question_id;
  if found then
    v_existing_id := v_existing.id;
  end if;

  if v_existing_id is not null and v_existing.status = 'answered' then
    v_sess_json := public.a4_recompute_practice_session(p_session_id);
    return jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'locked', true,
      'timed_out', coalesce(v_existing.timed_out, false),
      'attempt_id', v_existing.id,
      'answer_mode', v_mode,
      'is_verifiable', v_gradable,
      'coin_eligible', v_coin_eligible,
      'key_verification_status', v_key_ver,
      'review_required', v_review_req,
      'review_reason', v_spec->'review_reason',
      'verification_status', case
        when v_review_req then 'review_required'
        when v_existing.is_correct is true then 'correct'
        when v_existing.is_correct is false then 'incorrect'
        else 'unverified'
      end,
      'is_correct', v_existing.is_correct,
      'correct_index', case when v_gradable or v_existing.is_revealed then public.a4_map_canonical_to_display(v_correct_idx, v_opt_order) else null end,
      'correct_indices', case when v_gradable or v_existing.is_revealed then coalesce((
        select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
          from unnest(v_correct_indices) as x
      ), '[]'::jsonb) else '[]'::jsonb end,
      'selected_options', coalesce((
        select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
          from unnest(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)) as x
      ), '[]'::jsonb),
      'answer', case when v_gradable or v_has_ak or v_existing.is_revealed then v_clean_ans else null end,
      'explanation', v_spec->'explanation',
      'solution_steps', v_spec->'solution_steps',
      'marking_points', v_spec->'marking_points',
      'unit', v_spec->'unit',
      'tolerance', v_spec->'tolerance',
      'coins_awarded', 0,
      'original_coins_awarded', v_existing.coins_awarded,
      'already_rewarded', exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = p_question_id),
      'revealed_before_submit', v_existing.is_revealed,
      'new_balance', v_new_balance,
      'total_coins_earned', v_total_earned,
      'newly_unlocked_badges', '[]'::jsonb,
      'session', v_sess_json
    );
  end if;

  -- Check authoritative server deadline (5s grace window for slow mobile networks)
  if v_has_served and v_sess.timed_mode and v_served.question_deadline_at is not null
     and now() > v_served.question_deadline_at + interval '5 seconds' then
    v_timed_out := true;
    perform public.a4_log_practice_security_event(
      v_uid, p_session_id, 'expired_deadline_submit', 'low',
      'Submitted after per-question deadline; reward forfeited',
      jsonb_build_object('question_id', p_question_id)
    );
  end if;

  -- 3. Validate & un-map displayed option indices to canonical option indices
  if v_mode in ('mcq', 'true_false') and v_opt_count >= 2 then
    if v_sel_opt is null and p_selected_options is not null and coalesce(array_length(p_selected_options, 1), 0) = 1 then
      v_sel_opt := p_selected_options[1];
    end if;
    if v_sel_opt is null or v_sel_opt < 0 or v_sel_opt >= v_opt_count then
      perform public.a4_log_practice_security_event(
        v_uid, p_session_id, 'invalid_option_probe', 'low',
        'Out-of-range option index submitted',
        jsonb_build_object('question_id', p_question_id)
      );
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_mapped_idx := public.a4_map_display_to_canonical(v_sel_opt, v_opt_order);
    if v_mapped_idx is null or v_mapped_idx < 0 or v_mapped_idx >= v_opt_count then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opt := v_mapped_idx;
    v_sel_opts := array[v_sel_opt];
    if v_gradable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'true_false' and v_opt_count = 0 then
    if v_sel_opt is not null then
      if v_sel_opt not in (0, 1) then return jsonb_build_object('ok', false, 'code', 'invalid_option'); end if;
      v_sel_opts := array[v_sel_opt];
    elsif v_sub_text is not null then
      if lower(v_sub_text) in ('true', 't') then v_sel_opt := 0; v_sel_opts := array[0];
      elsif lower(v_sub_text) in ('false', 'f') then v_sel_opt := 1; v_sel_opts := array[1];
      else return jsonb_build_object('ok', false, 'code', 'invalid_option'); end if;
    else
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    if v_gradable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'mcq_multi' then
    if p_selected_options is not null then
      foreach v_raw_idx in array p_selected_options loop
        if v_raw_idx is null or v_raw_idx < 0 or v_raw_idx >= v_opt_count then
          return jsonb_build_object('ok', false, 'code', 'invalid_option');
        end if;
        v_mapped_idx := public.a4_map_display_to_canonical(v_raw_idx, v_opt_order);
        if v_mapped_idx is null then return jsonb_build_object('ok', false, 'code', 'invalid_option'); end if;
        if not (v_mapped_idx = any(v_sel_opts)) then
          v_sel_opts := array_append(v_sel_opts, v_mapped_idx);
        end if;
      end loop;
    elsif v_sel_opt is not null then
      v_mapped_idx := public.a4_map_display_to_canonical(v_sel_opt, v_opt_order);
      if v_mapped_idx is null then return jsonb_build_object('ok', false, 'code', 'invalid_option'); end if;
      v_sel_opts := array[v_mapped_idx];
    end if;
    if coalesce(array_length(v_sel_opts, 1), 0) = 0 then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := (select array_agg(x order by x) from unnest(v_sel_opts) x);
    v_sel_opt := v_sel_opts[1];
    if v_gradable then
      v_is_correct := (v_sel_opts = v_correct_indices);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'numerical' then
    if v_sub_text is null then return jsonb_build_object('ok', false, 'code', 'empty_answer'); end if;
    if v_gradable then
      v_is_correct := public.a4_check_numerical_answer(v_sub_text, v_clean_ans, v_accepted, v_ak.unit, v_ak.tolerance);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode in ('short', 'self_study') then
    if v_sub_text is null then return jsonb_build_object('ok', false, 'code', 'empty_answer'); end if;
    if v_gradable and v_mode = 'short' then
      if v_has_ak then
        v_is_correct := public.a4_check_text_variants(v_sub_text, v_clean_ans, v_accepted, (v_ak.answer_type = 'equation'));
      else
        v_is_correct := public.a4_check_short_answer(v_sub_text, v_clean_ans);
      end if;
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  else
    return jsonb_build_object('ok', false, 'code', 'not_auto_gradable');
  end if;

  -- Telemetry-only burst detection (never auto-bans a student on one signal)
  select count(*)::int into v_recent_count
    from public.ncert_practice_attempts a
   where a.user_id = v_uid and a.attempted_at >= now() - interval '10 seconds';
  if v_recent_count >= 10 then
    perform public.a4_log_practice_security_event(
      v_uid, p_session_id, 'rapid_answer_burst', 'medium',
      'More than 10 answers submitted within 10 seconds',
      jsonb_build_object('recent_10s_count', v_recent_count)
    );
  end if;

  v_was_revealed := case when v_existing_id is not null then coalesce(v_existing.is_revealed, false) else false end;
  v_already_rewarded := exists (
    select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = p_question_id
  );

  if v_existing_id is not null then
    update public.ncert_practice_attempts
       set status = 'answered',
           selected_option = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
           selected_options = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
           submitted_answer = case when v_mode in ('short', 'numerical', 'self_study') then v_sub_text else null end,
           is_verified = v_is_verified,
           is_correct = v_is_correct,
           answer_key_id = case when v_has_ak then v_ak.id else null end,
           key_verification_status = v_key_ver,
           coin_eligible = v_coin_eligible,
           timed_out = v_timed_out,
           time_taken_ms = v_time_taken_ms,
           activity_date = v_today,
           idempotency_key = coalesce(v_idem, idempotency_key),
           attempted_at = now()
     where id = v_existing_id
     returning id into v_attempt_id;
  else
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter,
      status, selected_option, selected_options, submitted_answer,
      is_verified, is_correct, is_revealed, coins_awarded,
      answer_key_id, key_verification_status, coin_eligible,
      timed_out, time_taken_ms, activity_date, idempotency_key
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter),
      'answered',
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
      case when v_mode in ('short', 'numerical', 'self_study') then v_sub_text else null end,
      v_is_verified, v_is_correct, false, 0,
      case when v_has_ak then v_ak.id else null end, v_key_ver, v_coin_eligible,
      v_timed_out, v_time_taken_ms, v_today, v_idem
    )
    returning id into v_attempt_id;
  end if;

  -- 4. Server-authoritative reward (+1 ONLY if verified, not revealed, not timed out, not rewarded before)
  select coins, is_active into v_rule_coins, v_rule_active
    from public.coin_reward_rules
   where rule_key = 'PRACTICE_CORRECT';

  if v_coin_eligible and v_gradable and v_is_correct is true
     and not v_was_revealed and not v_timed_out and not v_already_rewarded
     and coalesce(v_rule_active, false) and coalesce(v_rule_coins, 0) > 0 then
    v_reward_uid := null;
    insert into public.ncert_practice_rewards (user_id, question_id, session_id, attempt_id, coins)
    values (v_uid, p_question_id, p_session_id, v_attempt_id, v_rule_coins)
    on conflict (user_id, question_id) do nothing
    returning user_id into v_reward_uid;

    if v_reward_uid is not null then
      v_coins_awarded := v_rule_coins;
      update public.ncert_practice_attempts set coins_awarded = v_coins_awarded where id = v_attempt_id;

      perform set_config('a4.trusted_coin_tx', '1', true);
      update public.profiles
         set coins = greatest(0, coalesce(coins, 0) + v_coins_awarded),
             total_coins_earned = greatest(0, coalesce(total_coins_earned, 0) + v_coins_awarded),
             updated_at = now()
       where id = v_uid
      returning coins, total_coins_earned into v_new_balance, v_total_earned;
      perform set_config('a4.trusted_coin_tx', '', true);

      insert into public.coin_transactions (
        user_id, type, event_type, source, amount, question_id, session_id, idempotency_key, description, metadata
      ) values (
        v_uid, 'earn', 'PRACTICE_CORRECT', 'practice', v_coins_awarded, p_question_id, p_session_id,
        'practice:' || v_uid::text || ':' || p_question_id::text,
        'Solved NCERT practice question (' || coalesce(v_q.subject, 'Practice') || ' · ' || coalesce(v_q.chapter, 'Chapter') || ')',
        jsonb_build_object('class_grade', v_q.class_grade, 'subject', v_q.subject, 'chapter', v_q.chapter, 'key_verification_status', v_key_ver)
      )
      on conflict (idempotency_key) where idempotency_key is not null do nothing;
      v_already_rewarded := true;
    else
      v_already_rewarded := true;
    end if;
  end if;

  -- 5. Daily activity rollup & materialized streak / badge update
  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  ) values (
    v_uid, v_today, 1,
    case when v_is_verified and v_is_correct is true then 1 else 0 end,
    v_coins_awarded, now()
  )
  on conflict (user_id, activity_date) do update
     set attempted_count = public.ncert_practice_daily_activity.attempted_count + 1,
         correct_count = public.ncert_practice_daily_activity.correct_count + excluded.correct_count,
         coins_earned = public.ncert_practice_daily_activity.coins_earned + excluded.coins_earned,
         updated_at = now();

  if v_is_verified then
    v_stats_json := public.a4_recompute_student_stats(v_uid, v_tz);
    v_unlocked := coalesce(v_stats_json->'newly_unlocked_badges', '[]'::jsonb);
  end if;

  v_sess_json := public.a4_recompute_practice_session(p_session_id);

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'locked', true,
    'timed_out', v_timed_out,
    'attempt_id', v_attempt_id,
    'answer_mode', v_mode,
    'is_verifiable', v_gradable,
    'coin_eligible', v_coin_eligible,
    'key_verification_status', v_key_ver,
    'review_required', v_review_req,
    'review_reason', v_spec->'review_reason',
    'verification_status', v_verification_status,
    'is_correct', v_is_correct,
    'correct_index', case when v_gradable then public.a4_map_canonical_to_display(v_correct_idx, v_opt_order) else null end,
    'correct_indices', case when v_gradable then coalesce((
      select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
        from unnest(v_correct_indices) as x
    ), '[]'::jsonb) else '[]'::jsonb end,
    'selected_options', coalesce((
      select jsonb_agg(public.a4_map_canonical_to_display(x, v_opt_order) order by public.a4_map_canonical_to_display(x, v_opt_order))
        from unnest(v_sel_opts) as x
    ), '[]'::jsonb),
    'answer', case when v_gradable or v_has_ak then v_clean_ans else null end,
    'explanation', v_spec->'explanation',
    'solution_steps', v_spec->'solution_steps',
    'marking_points', v_spec->'marking_points',
    'unit', v_spec->'unit',
    'tolerance', v_spec->'tolerance',
    'coins_awarded', v_coins_awarded,
    'already_rewarded', v_already_rewarded,
    'revealed_before_submit', v_was_revealed,
    'new_balance', v_new_balance,
    'total_coins_earned', v_total_earned,
    'newly_unlocked_badges', v_unlocked,
    'stats', v_stats_json,
    'session', v_sess_json
  );
end $$;

create or replace function public.reveal_practice_answer(p_session_id uuid, p_question_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sess public.ncert_practice_sessions%rowtype;
  v_opt_order integer[] := null;
  v_q record;
  v_ak public.ncert_question_answer_keys%rowtype;
  v_has_ak boolean := false;
  v_spec jsonb;
  v_existing public.ncert_practice_attempts%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select * into v_sess
    from public.ncert_practice_sessions s
   where s.id = p_session_id and s.user_id = v_uid;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;

  select sq.option_order into v_opt_order
    from public.ncert_practice_served_questions sq
   where sq.session_id = p_session_id and sq.question_id = p_question_id and sq.user_id = v_uid;

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select * into v_ak
    from public.ncert_question_answer_keys ak
   where ak.question_id = p_question_id;
  v_has_ak := found;

  if v_has_ak then
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      v_ak.id, v_ak.answer_type, v_ak.correct_option, v_ak.correct_options, v_ak.correct_answer,
      v_ak.accepted_answers, v_ak.unit, v_ak.tolerance, v_ak.explanation, v_ak.solution_steps,
      v_ak.marking_points, v_ak.confidence, v_ak.verification_status, v_ak.review_required,
      v_ak.review_reason, v_ak.source_basis
    );
  else
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      null, null, null, null, null, null, null, null, null, null, null, null, null, false, null, null
    );
  end if;

  select * into v_existing
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id and a.question_id = p_question_id;

  if not found then
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter, status, is_revealed, coins_awarded
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter), 'revealed', true, 0
    );
  elsif v_existing.status <> 'answered' then
    update public.ncert_practice_attempts
       set is_revealed = true,
           status = case when status = 'skipped' then 'revealed' else status end
     where id = v_existing.id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'answer', v_spec->'effective_answer',
    'explanation', v_spec->'explanation',
    'solution_steps', v_spec->'solution_steps',
    'marking_points', v_spec->'marking_points',
    'unit', v_spec->'unit',
    'tolerance', v_spec->'tolerance',
    'key_verification_status', v_spec->>'key_verification_status',
    'review_required', (v_spec->>'review_required')::boolean,
    'review_reason', v_spec->'review_reason',
    'coin_eligible', (v_spec->>'coin_eligible')::boolean,
    'correct_index', public.a4_map_canonical_to_display((v_spec->>'correct_index')::integer, v_opt_order),
    'correct_indices', case when jsonb_typeof(v_spec->'correct_indices') = 'array' then coalesce((
      select jsonb_agg(public.a4_map_canonical_to_display((x)::integer, v_opt_order) order by public.a4_map_canonical_to_display((x)::integer, v_opt_order))
        from jsonb_array_elements_text(v_spec->'correct_indices') as j(x)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'reward_forfeited', coalesce(v_existing.status, 'revealed') <> 'answered'
  );
end $$;

-- Explicit permissions
revoke all on function public.a4_log_practice_security_event(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.a4_options_safe_to_shuffle(text[]) from public, anon, authenticated;
revoke all on function public.a4_deterministic_option_order(integer, bigint, bigint, boolean) from public, anon, authenticated;
revoke all on function public.a4_map_canonical_to_display(integer, integer[]) from public, anon, authenticated;
revoke all on function public.a4_map_display_to_canonical(integer, integer[]) from public, anon, authenticated;
revoke all on function public.a4_effective_student_tz(uuid, text) from public, anon, authenticated;

revoke all on function public.reconcile_student_coins(uuid) from public, anon;
grant execute on function public.reconcile_student_coins(uuid) to authenticated;

revoke all on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text, boolean, integer, boolean) from public, anon;
grant execute on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text, boolean, integer, boolean) to authenticated;

revoke all on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer, text) from public, anon;
grant execute on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer, text) to authenticated;

revoke all on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) from public, anon;
grant execute on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) to authenticated;

revoke all on function public.reveal_practice_answer(uuid, bigint) from public, anon;
grant execute on function public.reveal_practice_answer(uuid, bigint) to authenticated;

revoke all on function public.toggle_practice_bookmark(bigint) from public, anon;
grant execute on function public.toggle_practice_bookmark(bigint) to authenticated;

revoke all on function public.get_practice_bookmarks(text, text, integer, integer) from public, anon;
grant execute on function public.get_practice_bookmarks(text, text, integer, integer) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════════════════
-- 8. POST-DEPLOY ONLY (RUN AFTER FRONTEND & BACKEND DEPLOY STEP 3 IS VERIFIED)
-- ════════════════════════════════════════════════════════════════════════════════
-- Do NOT uncomment until all clients use /api/v1/practice/* (students) and
-- authenticated TestBuilderPage (/api/v1/test-generator/ncert-questions):
--
-- alter table public.ncert_questions enable row level security;
-- revoke select on public.ncert_questions from anon, authenticated;
-- -- Or column-level revoke for answer fields only if a legacy client still reads prompts:
-- -- revoke select (answer) on public.ncert_questions from anon, authenticated;
--
-- ─── SMOKE CHECKS (run after applying migration 57 on staging) ────────────────
-- select relname, relrowsecurity from pg_class where relname in ('ncert_practice_served_questions', 'student_practice_security_events'); -- both true
-- select has_table_privilege('authenticated', 'public.student_practice_security_events', 'select'); -- false
-- select has_table_privilege('authenticated', 'public.ncert_practice_served_questions', 'insert'); -- false

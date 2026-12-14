-- 43_ncert_answer_keys_rollback.sql
-- Cleanly reverts migration 43 objects, drops answer-key tables & attempt metadata columns,
-- and restores migration 42's versions of a4_student_streak, a4_recompute_student_stats,
-- get_practice_questions, submit_practice_answer, and reveal_practice_answer.
begin;

drop function if exists public.admin_set_ncert_answer_key_verification(bigint[], text, boolean, text);
drop function if exists public.admin_import_ncert_answer_keys(jsonb, jsonb, boolean, boolean);
drop function if exists public.admin_get_ncert_answer_key_stats();
drop function if exists public.admin_preview_ncert_answer_keys(bigint[]);
drop function if exists public.get_my_answer_key_admin_status();

drop function if exists public.a4_resolve_answer_key_spec(
  jsonb, text, text, text, uuid, text, text, text[], text, text[], text, numeric, text, jsonb, text[], numeric, text, boolean, text, text
);
drop function if exists public.a4_check_numerical_answer(text, text, text[], text, numeric);
drop function if exists public.a4_check_text_variants(text, text, text[], boolean);
drop function if exists public.a4_is_single_scalar_numerical(text, text[], text);
drop function if exists public.a4_parse_numeric_quantity(text);
drop function if exists public.a4_convert_unit_factor(text, text);
drop function if exists public.a4_parse_unit_canonical(text);
drop function if exists public.a4_normalize_math_text(text);

alter table public.ncert_practice_attempts
  drop column if exists coin_eligible,
  drop column if exists key_verification_status,
  drop column if exists answer_key_id;

drop trigger if exists a4_touch_answer_key_updated_at on public.ncert_question_answer_keys;
drop function if exists public.a4_touch_answer_key_updated_at();

drop index if exists public.ncert_ak_answer_type_idx;
drop index if exists public.ncert_ak_batch_idx;
drop index if exists public.ncert_ak_verification_idx;
drop index if exists public.ncert_answer_key_batches_created_idx;

drop table if exists public.ncert_question_answer_keys;
drop table if exists public.ncert_answer_key_batches;
drop function if exists public.a4_is_platform_admin();

-- Restore migration 42 practice functions so student practice continues working identically post-rollback
create or replace function public.a4_student_streak(p_uid uuid, p_tz text default 'Asia/Kolkata')
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_dates date[];
  v_anchor date;
  v_streak integer := 0;
  v_expected date;
  d date;
begin
  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = p_uid
         and a.status = 'answered'
         and a.is_correct = true
         and a.attempted_at >= (now() - interval '400 days')
    ) t;

  if v_dates is null or array_length(v_dates, 1) is null then
    return 0;
  end if;

  v_anchor := v_dates[1];
  if v_anchor < v_today - 1 then
    return 0;
  end if;

  v_expected := v_anchor;
  foreach d in array v_dates loop
    if d = v_expected then
      v_streak := v_streak + 1;
      v_expected := v_expected - 1;
    else
      exit;
    end if;
  end loop;

  return v_streak;
end $$;

create or replace function public.a4_recompute_student_stats(p_uid uuid, p_tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_dates date[];
  v_total_days integer := 0;
  v_current_streak integer := 0;
  v_longest_streak integer := 0;
  v_run integer := 0;
  v_prev_date date := null;
  v_expected date;
  d date;
  v_last_active date := null;
  v_prev_active date := null;
  v_today_completed boolean := false;
  v_unique_correct integer := 0;
  v_verified_attempted integer := 0;
  v_verified_correct integer := 0;
  v_highest_tier text := null;
  v_unlocked_keys text[] := '{}'::text[];
  v_newly_unlocked jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('student_stats:' || p_uid::text));

  select
    coalesce(count(distinct a.question_id) filter (where a.is_correct = true), 0)::int,
    coalesce(count(*) filter (where a.is_correct is not null), 0)::int,
    coalesce(count(*) filter (where a.is_correct = true), 0)::int
    into v_unique_correct, v_verified_attempted, v_verified_correct
    from public.ncert_practice_attempts a
   where a.user_id = p_uid
     and a.status = 'answered';

  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = p_uid
         and a.status = 'answered'
         and a.is_correct = true
    ) t;

  if v_dates is not null and array_length(v_dates, 1) is not null then
    v_total_days := array_length(v_dates, 1);
    v_last_active := v_dates[1];
    v_today_completed := (v_last_active = v_today);

    if v_today_completed and v_total_days >= 2 then
      v_prev_active := v_dates[2];
    elsif not v_today_completed then
      v_prev_active := v_last_active;
    end if;

    if v_last_active >= v_today - 1 then
      v_expected := v_last_active;
      foreach d in array v_dates loop
        if d = v_expected then
          v_current_streak := v_current_streak + 1;
          v_expected := v_expected - 1;
        else
          exit;
        end if;
      end loop;
    end if;

    foreach d in array v_dates loop
      if v_prev_date is not null and (v_prev_date - d) = 1 then
        v_run := v_run + 1;
      else
        v_run := 1;
      end if;
      if v_run > v_longest_streak then
        v_longest_streak := v_run;
      end if;
      v_prev_date := d;
    end loop;
  end if;

  with ins as (
    insert into public.student_achievement_badges (user_id, badge_key, unique_solved_at_unlock)
    select p_uid, d.badge_key, v_unique_correct
      from public.achievement_badge_definitions d
     where d.is_active = true
       and d.threshold <= v_unique_correct
    on conflict (user_id, badge_key) do nothing
    returning badge_key
  )
  select coalesce(array_agg(badge_key), '{}'::text[])
    into v_unlocked_keys
    from ins;

  if coalesce(array_length(v_unlocked_keys, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'badge_key', d.badge_key,
      'tier', d.tier,
      'title', d.name,
      'subtitle', d.description,
      'milestone_count', d.threshold
    ) order by d.sort_order asc), '[]'::jsonb)
      into v_newly_unlocked
      from public.achievement_badge_definitions d
     where d.badge_key = any(v_unlocked_keys);
  end if;

  select d.tier
    into v_highest_tier
    from public.student_achievement_badges b
    join public.achievement_badge_definitions d on d.badge_key = b.badge_key
   where b.user_id = p_uid
   order by d.sort_order desc
   limit 1;

  insert into public.student_practice_stats (
    user_id, current_streak, longest_streak, total_active_days, last_active_date,
    unique_correct_count, verified_attempted_count, verified_correct_count,
    highest_badge_tier, stats_timezone, updated_at
  ) values (
    p_uid, v_current_streak, v_longest_streak, v_total_days, v_last_active,
    v_unique_correct, v_verified_attempted, v_verified_correct,
    v_highest_tier, v_tz, now()
  )
  on conflict (user_id) do update
     set current_streak = excluded.current_streak,
         longest_streak = excluded.longest_streak,
         total_active_days = excluded.total_active_days,
         last_active_date = excluded.last_active_date,
         unique_correct_count = excluded.unique_correct_count,
         verified_attempted_count = excluded.verified_attempted_count,
         verified_correct_count = excluded.verified_correct_count,
         highest_badge_tier = excluded.highest_badge_tier,
         stats_timezone = excluded.stats_timezone,
         updated_at = now();

  return jsonb_build_object(
    'current_streak', v_current_streak,
    'longest_streak', v_longest_streak,
    'total_active_days', v_total_days,
    'today_completed', v_today_completed,
    'last_active_date', v_last_active,
    'previous_active_day', v_prev_active,
    'unique_correct_count', v_unique_correct,
    'verified_attempted_count', v_verified_attempted,
    'verified_correct_count', v_verified_correct,
    'highest_badge_tier', v_highest_tier,
    'newly_unlocked_badges', v_newly_unlocked
  );
end $$;

create or replace function public.get_practice_questions(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_bookmarked_only boolean default false,
  p_limit integer default 10,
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
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_total integer;
  v_questions jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if p_session_id is not null and not exists (
    select 1 from public.ncert_practice_sessions s where s.id = p_session_id and s.user_id = v_uid
  ) then
    raise exception 'forbidden session' using errcode = '42501';
  end if;

  with filtered as (
    select q.id, q.question_number, q.question_text, q.question_type, q.difficulty,
           q.answer, q.options, q.image_url, q.figure_ref, q.question_table, q.section,
           public.a4_parse_options(q.options, q.question_text, q.question_type) as parsed_options,
           public.a4_question_answer_mode(q.options, q.answer, q.question_type, q.question_text) as answer_mode,
           public.a4_is_question_verifiable(q.options, q.answer, q.question_type, q.question_text) as is_verifiable
      from public.ncert_questions q
     where q.class_grade = p_class
       and q.subject = any(v_spells)
       and q.chapter = p_chapter
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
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
           a.status as attempt_status,
           a.selected_option,
           a.selected_options,
           a.submitted_answer,
           a.is_correct,
           coalesce(a.is_verified, f.is_verifiable) as attempt_is_verified,
           coalesce(a.is_revealed, false) as is_revealed,
           coalesce(a.coins_awarded, 0) as session_coins_awarded,
           exists (
             select 1 from public.ncert_practice_rewards r
              where r.user_id = v_uid and r.question_id = f.id
           ) as already_rewarded,
           exists (
             select 1 from public.ncert_practice_bookmarks b
              where b.user_id = v_uid and b.question_id = f.id
           ) as is_bookmarked,
           m.result as mark_result
      from filtered f
      left join public.ncert_practice_attempts a
        on a.session_id = p_session_id and a.question_id = f.id and a.user_id = v_uid
      left join public.ncert_practice_marks m
        on m.user_id = v_uid and m.question_id = f.id
     order by f.id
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
        'options', to_jsonb(p.parsed_options),
        'image_url', p.image_url,
        'figure_missing', (p.image_url is null and nullif(btrim(coalesce(p.figure_ref, '')), '') is not null),
        'question_table', p.question_table,
        'section', p.section,
        'answer_mode', p.answer_mode,
        'is_verifiable', p.is_verifiable,
        'explanation', null::text,
        'answer', case
          when p.is_verifiable and p.attempt_status is distinct from 'answered' and not p.is_revealed
          then null
          else public.a4_clean_answer(p.answer)
        end,
        'correct_index', case
          when p.is_verifiable and p.answer_mode in ('mcq', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then public.a4_match_option_index(p.answer, p.parsed_options)
          else null
        end,
        'correct_indices', case
          when p.is_verifiable and p.answer_mode in ('mcq', 'mcq_multi', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then to_jsonb(public.a4_match_option_indices(p.answer, p.parsed_options))
          else null
        end,
        'attempt', case when p.attempt_status is not null then jsonb_build_object(
          'status', p.attempt_status,
          'selected_option', p.selected_option,
          'selected_options', to_jsonb(coalesce(p.selected_options, case when p.selected_option is not null then array[p.selected_option] else '{}'::integer[] end)),
          'submitted_answer', p.submitted_answer,
          'is_verified', p.attempt_is_verified,
          'is_correct', p.is_correct,
          'is_revealed', p.is_revealed,
          'coins_awarded', p.session_coins_awarded
        ) else null end,
        'already_rewarded', p.already_rewarded,
        'is_bookmarked', p.is_bookmarked,
        'mark', p.mark_result
      ) order by p.id)
      from paged p
    ), '[]'::jsonb)
  into v_total, v_questions;

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'hasMore', (v_offset + v_limit) < coalesce(v_total, 0),
    'questions', coalesce(v_questions, '[]'::jsonb)
  );
end $$;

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
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_sess public.ncert_practice_sessions%rowtype;
  v_q record;
  v_opts text[];
  v_opt_count integer := 0;
  v_mode text;
  v_verifiable boolean := false;
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
  v_clean_ans text;
  v_existing public.ncert_practice_attempts%rowtype;
  v_existing_id uuid := null;
  v_idem text := nullif(left(btrim(coalesce(p_idempotency_key, '')), 128), '');
  v_is_correct boolean := null;
  v_verification_status text := 'unverified';
  v_was_revealed boolean := false;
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
  v_stats_json jsonb := null;
  v_unlocked jsonb := '[]'::jsonb;
  v_sess_json jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('practice_answer:' || v_uid::text || ':' || p_question_id::text));

  select * into v_sess
    from public.ncert_practice_sessions s
   where s.id = p_session_id and s.user_id = v_uid
   for update;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_opt_count := coalesce(array_length(v_opts, 1), 0);
  v_clean_ans := public.a4_clean_answer(v_q.answer);
  v_mode := public.a4_question_answer_mode(v_q.options, v_q.answer, v_q.question_type, v_q.question_text);
  v_verifiable := public.a4_is_question_verifiable(v_q.options, v_q.answer, v_q.question_type, v_q.question_text);

  if v_verifiable and v_mode in ('mcq', 'true_false') then
    v_correct_idx := public.a4_match_option_index(v_clean_ans, v_opts);
    if v_correct_idx is not null then
      v_correct_indices := array[v_correct_idx];
    end if;
  elsif v_verifiable and v_mode = 'mcq_multi' then
    v_correct_indices := public.a4_match_option_indices(v_clean_ans, v_opts);
    if coalesce(array_length(v_correct_indices, 1), 0) = 1 then
      v_correct_idx := v_correct_indices[1];
    end if;
  end if;

  perform public.a4_ensure_profile(v_uid);
  select coalesce(coins, 0), coalesce(total_coins_earned, 0)
    into v_new_balance, v_total_earned
    from public.profiles
   where id = v_uid
   for update;

  if v_idem is not null then
    select * into v_existing
      from public.ncert_practice_attempts a
     where a.user_id = v_uid and a.idempotency_key = v_idem;
    if found then
      v_sess_json := public.a4_recompute_practice_session(p_session_id);
      return jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'locked', true,
        'attempt_id', v_existing.id,
        'is_verifiable', v_verifiable,
        'verification_status', case
          when v_existing.is_correct is true then 'correct'
          when v_existing.is_correct is false then 'incorrect'
          else 'unverified'
        end,
        'is_correct', v_existing.is_correct,
        'correct_index', case when v_verifiable or v_existing.is_revealed then v_correct_idx else null end,
        'correct_indices', case when v_verifiable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
        'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
        'answer', case when v_verifiable or v_existing.is_revealed then v_clean_ans else null end,
        'explanation', null::text,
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
      'attempt_id', v_existing.id,
      'is_verifiable', v_verifiable,
      'verification_status', case
        when v_existing.is_correct is true then 'correct'
        when v_existing.is_correct is false then 'incorrect'
        else 'unverified'
      end,
      'is_correct', v_existing.is_correct,
      'correct_index', case when v_verifiable or v_existing.is_revealed then v_correct_idx else null end,
      'correct_indices', case when v_verifiable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
      'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
      'answer', case when v_verifiable or v_existing.is_revealed then v_clean_ans else null end,
      'explanation', null::text,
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

  if v_mode in ('mcq', 'true_false') then
    if v_sel_opt is null and p_selected_options is not null and coalesce(array_length(p_selected_options, 1), 0) = 1 then
      v_sel_opt := p_selected_options[1];
    end if;
    if v_sel_opt is null or v_sel_opt < 0 or v_sel_opt >= v_opt_count then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := array[v_sel_opt];
    if v_verifiable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
    end if;
  elsif v_mode = 'mcq_multi' then
    if p_selected_options is not null then
      foreach v_raw_idx in array p_selected_options loop
        if v_raw_idx is null or v_raw_idx < 0 or v_raw_idx >= v_opt_count then
          return jsonb_build_object('ok', false, 'code', 'invalid_option');
        end if;
        if not (v_raw_idx = any(v_sel_opts)) then
          v_sel_opts := array_append(v_sel_opts, v_raw_idx);
        end if;
      end loop;
    elsif v_sel_opt is not null then
      if v_sel_opt < 0 or v_sel_opt >= v_opt_count then
        return jsonb_build_object('ok', false, 'code', 'invalid_option');
      end if;
      v_sel_opts := array[v_sel_opt];
    end if;
    if coalesce(array_length(v_sel_opts, 1), 0) = 0 then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := (select array_agg(x order by x) from unnest(v_sel_opts) x);
    v_sel_opt := v_sel_opts[1];
    if v_verifiable then
      v_is_correct := (v_sel_opts = v_correct_indices);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
    end if;
  elsif v_mode in ('short', 'self_study') then
    if v_sub_text is null then
      return jsonb_build_object('ok', false, 'code', 'empty_answer');
    end if;
    if v_verifiable then
      v_is_correct := public.a4_check_short_answer(v_sub_text, v_clean_ans);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
    end if;
  else
    return jsonb_build_object('ok', false, 'code', 'not_auto_gradable');
  end if;

  v_was_revealed := case when v_existing_id is not null then coalesce(v_existing.is_revealed, false) else false end;
  v_already_rewarded := exists (
    select 1 from public.ncert_practice_rewards r
     where r.user_id = v_uid and r.question_id = p_question_id
  );

  if v_existing_id is not null then
    update public.ncert_practice_attempts
       set status = 'answered',
           selected_option = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
           selected_options = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
           submitted_answer = case when v_mode in ('short', 'self_study') then v_sub_text else null end,
           is_verified = v_verifiable,
           is_correct = v_is_correct,
           activity_date = v_today,
           idempotency_key = coalesce(v_idem, idempotency_key),
           attempted_at = now()
     where id = v_existing_id
     returning id into v_attempt_id;
  else
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter,
      status, selected_option, selected_options, submitted_answer,
      is_verified, is_correct, is_revealed, coins_awarded, activity_date, idempotency_key
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter),
      'answered',
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
      case when v_mode in ('short', 'self_study') then v_sub_text else null end,
      v_verifiable, v_is_correct, false, 0, v_today, v_idem
    )
    returning id into v_attempt_id;
  end if;

  select coins, is_active into v_rule_coins, v_rule_active
    from public.coin_reward_rules
   where rule_key = 'PRACTICE_CORRECT';

  if v_verifiable and v_is_correct is true and not v_was_revealed and not v_already_rewarded and coalesce(v_rule_active, false) and coalesce(v_rule_coins, 0) > 0 then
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
        jsonb_build_object('class_grade', v_q.class_grade, 'subject', v_q.subject, 'chapter', v_q.chapter)
      )
      on conflict (idempotency_key) where idempotency_key is not null do nothing;

      v_already_rewarded := true;
    else
      v_already_rewarded := true;
    end if;
  end if;

  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  ) values (
    v_uid, v_today, 1,
    case when v_verifiable and v_is_correct is true then 1 else 0 end,
    v_coins_awarded, now()
  )
  on conflict (user_id, activity_date) do update
     set attempted_count = public.ncert_practice_daily_activity.attempted_count + 1,
         correct_count = public.ncert_practice_daily_activity.correct_count + excluded.correct_count,
         coins_earned = public.ncert_practice_daily_activity.coins_earned + excluded.coins_earned,
         updated_at = now();

  if v_verifiable then
    v_stats_json := public.a4_recompute_student_stats(v_uid, v_tz);
    v_unlocked := coalesce(v_stats_json->'newly_unlocked_badges', '[]'::jsonb);
  end if;

  v_sess_json := public.a4_recompute_practice_session(p_session_id);

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'locked', true,
    'attempt_id', v_attempt_id,
    'is_verifiable', v_verifiable,
    'verification_status', v_verification_status,
    'is_correct', v_is_correct,
    'correct_index', case when v_verifiable then v_correct_idx else null end,
    'correct_indices', case when v_verifiable then to_jsonb(v_correct_indices) else '[]'::jsonb end,
    'selected_options', to_jsonb(v_sel_opts),
    'answer', case when v_verifiable then v_clean_ans else null end,
    'explanation', null::text,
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
  v_q record;
  v_existing public.ncert_practice_attempts%rowtype;
  v_clean_ans text;
  v_opts text[];
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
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

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_clean_ans := public.a4_clean_answer(v_q.answer);
  v_correct_idx := public.a4_match_option_index(v_clean_ans, v_opts);
  v_correct_indices := public.a4_match_option_indices(v_clean_ans, v_opts);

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
    'answer', v_clean_ans,
    'explanation', null::text,
    'correct_index', v_correct_idx,
    'correct_indices', to_jsonb(v_correct_indices),
    'reward_forfeited', coalesce(v_existing.status, 'revealed') <> 'answered'
  );
end $$;

revoke all on function public.a4_student_streak(uuid, text) from public, anon, authenticated;
revoke all on function public.a4_recompute_student_stats(uuid, text) from public, anon, authenticated;
revoke all on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) from public, anon;
revoke all on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) from public, anon;
revoke all on function public.reveal_practice_answer(uuid, bigint) from public, anon;
grant execute on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) to authenticated;
grant execute on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) to authenticated;
grant execute on function public.reveal_practice_answer(uuid, bigint) to authenticated;

commit;

notify pgrst, 'reload schema';

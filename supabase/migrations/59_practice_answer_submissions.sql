-- 59_practice_answer_submissions.sql
-- Enables genuine, persistent answer submission for ALL question types, including
-- long-answer / step-by-step maths solutions (up to 4,000 chars) and questions
-- WITHOUT an answer key (stored as submitted + evaluation_unavailable, 0 coins,
-- never falsely marked correct/incorrect).
--
-- SAFETY:
--   - Additive & backward-compatible (preserves existing attempts, coins, rewards, streaks).
--   - Do NOT execute against production without staging verification.
--   - Rollback companion: 59_practice_answer_submissions_rollback.sql

begin;

-- 1. Separate evaluation status from submission status (status = 'answered' vs evaluation_status)
alter table public.ncert_practice_attempts
  add column if not exists evaluation_status text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'ncert_practice_attempts_eval_status_check'
       and conrelid = 'public.ncert_practice_attempts'::regclass
  ) then
    alter table public.ncert_practice_attempts
      add constraint ncert_practice_attempts_eval_status_check
      check (evaluation_status is null or evaluation_status in (
        'correct',
        'incorrect',
        'evaluation_unavailable',
        'pending_review',
        'self_review',
        'unverified'
      ));
  end if;
end $$;

-- 2. Upgrade submit_practice_answer:
--    - Allows up to 4000 chars for step-by-step / long answers
--    - Accepts mode = 'none' and subjective questions without answer keys (never rejects with not_auto_gradable)
--    - Persists submitted_answer + evaluation_status separately from confidence marks
--    - Awards 0 coins whenever key is missing, unverified, revealed, or timed out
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
  v_eval_status text := 'evaluation_unavailable';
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
  v_sub_text text := nullif(left(btrim(coalesce(p_submitted_answer, '')), 4000), '');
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

  v_mode := coalesce(v_spec->>'answer_mode', 'none');
  v_gradable := coalesce((v_spec->>'is_gradable')::boolean, false);
  v_is_verified := coalesce((v_spec->>'is_verified')::boolean, false);
  v_coin_eligible := coalesce((v_spec->>'coin_eligible')::boolean, false);
  v_review_req := coalesce((v_spec->>'review_required')::boolean, false);
  v_key_ver := coalesce(v_spec->>'key_verification_status', 'missing');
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

  -- 1. Idempotency replay (MUST match session_id AND question_id)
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
        'submitted_answer', v_existing.submitted_answer,
        'answer_mode', v_mode,
        'is_verifiable', v_gradable,
        'coin_eligible', v_coin_eligible,
        'key_verification_status', v_key_ver,
        'review_required', v_review_req,
        'review_reason', v_spec->'review_reason',
        'evaluation_status', coalesce(v_existing.evaluation_status, case
          when v_review_req then 'pending_review'
          when v_existing.is_correct is true then 'correct'
          when v_existing.is_correct is false then 'incorrect'
          when v_has_ak or v_clean_ans is not null then 'self_review'
          else 'evaluation_unavailable'
        end),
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
      'submitted_answer', v_existing.submitted_answer,
      'answer_mode', v_mode,
      'is_verifiable', v_gradable,
      'coin_eligible', v_coin_eligible,
      'key_verification_status', v_key_ver,
      'review_required', v_review_req,
      'review_reason', v_spec->'review_reason',
      'evaluation_status', coalesce(v_existing.evaluation_status, case
        when v_review_req then 'pending_review'
        when v_existing.is_correct is true then 'correct'
        when v_existing.is_correct is false then 'incorrect'
        when v_has_ak or v_clean_ans is not null then 'self_review'
        else 'evaluation_unavailable'
      end),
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

  -- Authoritative server deadline check (5s grace window)
  if v_has_served and v_sess.timed_mode and v_served.question_deadline_at is not null
     and now() > v_served.question_deadline_at + interval '5 seconds' then
    v_timed_out := true;
    perform public.a4_log_practice_security_event(
      v_uid, p_session_id, 'expired_deadline_submit', 'low',
      'Submitted after per-question deadline; reward forfeited',
      jsonb_build_object('question_id', p_question_id)
    );
  end if;

  -- 3. Validate & evaluate according to question type — ALWAYS allow text submission when no key exists!
  if v_mode in ('mcq', 'true_false') and v_opt_count >= 2 then
    if v_sel_opt is null and p_selected_options is not null and coalesce(array_length(p_selected_options, 1), 0) = 1 then
      v_sel_opt := p_selected_options[1];
    end if;
    if v_sel_opt is null or v_sel_opt < 0 or v_sel_opt >= v_opt_count then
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
      v_eval_status := v_verification_status;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
      v_eval_status := case when v_review_req then 'pending_review' else 'evaluation_unavailable' end;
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
      v_eval_status := v_verification_status;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
      v_eval_status := case when v_review_req then 'pending_review' else 'evaluation_unavailable' end;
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
      v_eval_status := v_verification_status;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
      v_eval_status := case when v_review_req then 'pending_review' else 'evaluation_unavailable' end;
    end if;
  elsif v_mode = 'numerical' then
    if v_sub_text is null then return jsonb_build_object('ok', false, 'code', 'empty_answer'); end if;
    if v_gradable then
      v_is_correct := public.a4_check_numerical_answer(v_sub_text, v_clean_ans, v_accepted, v_ak.unit, v_ak.tolerance);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
      v_eval_status := v_verification_status;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
      v_eval_status := case when v_review_req then 'pending_review' else 'evaluation_unavailable' end;
    end if;
  elsif v_mode in ('short', 'self_study', 'long', 'none') or v_mode is not null then
    -- CRITICAL: Questions with NO answer key ('none') or long/subjective answers
    -- are ALWAYS persisted safely as submitted + ungraded (0 coins, never fake-graded).
    if v_sub_text is null then return jsonb_build_object('ok', false, 'code', 'empty_answer'); end if;
    if v_gradable and v_mode = 'short' then
      if v_has_ak then
        v_is_correct := public.a4_check_text_variants(v_sub_text, v_clean_ans, v_accepted, (v_ak.answer_type = 'equation'));
      else
        v_is_correct := public.a4_check_short_answer(v_sub_text, v_clean_ans);
      end if;
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
      v_eval_status := v_verification_status;
    elsif v_review_req then
      v_is_correct := null;
      v_verification_status := 'review_required';
      v_eval_status := 'pending_review';
    elsif v_has_ak or v_clean_ans is not null then
      v_is_correct := null;
      v_verification_status := 'unverified';
      v_eval_status := 'self_review';
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
      v_eval_status := 'evaluation_unavailable';
    end if;
  end if;

  -- Telemetry-only burst detection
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
           submitted_answer = case when v_mode not in ('mcq', 'mcq_multi') then v_sub_text else null end,
           is_verified = v_is_verified and (v_eval_status in ('correct', 'incorrect')),
           is_correct = v_is_correct,
           evaluation_status = v_eval_status,
           answer_key_id = case when v_has_ak then v_ak.id else null end,
           key_verification_status = v_key_ver,
           coin_eligible = v_coin_eligible and (v_eval_status in ('correct', 'incorrect')),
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
      is_verified, is_correct, evaluation_status, is_revealed, coins_awarded,
      answer_key_id, key_verification_status, coin_eligible,
      timed_out, time_taken_ms, activity_date, idempotency_key
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter),
      'answered',
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
      case when v_mode not in ('mcq', 'mcq_multi') then v_sub_text else null end,
      v_is_verified and (v_eval_status in ('correct', 'incorrect')),
      v_is_correct,
      v_eval_status,
      false, 0,
      case when v_has_ak then v_ak.id else null end, v_key_ver,
      v_coin_eligible and (v_eval_status in ('correct', 'incorrect')),
      v_timed_out, v_time_taken_ms, v_today, v_idem
    )
    returning id into v_attempt_id;
  end if;

  -- 4. Server-authoritative reward (+1 ONLY for verified correct solves)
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

  -- 5. Daily activity rollup (attempted increments for EVERY saved submission; correct only for verified correct)
  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  ) values (
    v_uid, v_today, 1,
    case when v_eval_status = 'correct' then 1 else 0 end,
    v_coins_awarded, now()
  )
  on conflict (user_id, activity_date) do update
     set attempted_count = public.ncert_practice_daily_activity.attempted_count + 1,
         correct_count = public.ncert_practice_daily_activity.correct_count + excluded.correct_count,
         coins_earned = public.ncert_practice_daily_activity.coins_earned + excluded.coins_earned,
         updated_at = now();

  if v_eval_status in ('correct', 'incorrect') then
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
    'submitted_answer', v_sub_text,
    'answer_mode', v_mode,
    'is_verifiable', v_gradable,
    'coin_eligible', v_coin_eligible and (v_eval_status in ('correct', 'incorrect')),
    'key_verification_status', v_key_ver,
    'review_required', v_review_req,
    'review_reason', v_spec->'review_reason',
    'evaluation_status', v_eval_status,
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

revoke all on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) from public, anon;
grant execute on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) to authenticated;

commit;

notify pgrst, 'reload schema';

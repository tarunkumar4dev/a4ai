-- 43b_bilingual_pyq_language_filter.sql
-- Fixes bilingual EN/HI CBSE PYQ duplication in student practice without altering historical
-- migrations 42 or 43, modifying public.ncert_questions, or changing coin/reward logic.
--
-- Behavior Contract:
--   1. Default language ('en', or NULL/empty/unrecognized): serves NCERT rows (language IS NULL)
--      plus English rows (lower(btrim(language)) = 'en'); strictly excludes Hindi ('hi').
--   2. Explicit Hindi ('hi', 'hindi', 'hi-*'): serves strictly Hindi rows only
--      (lower(btrim(coalesce(language, ''))) = 'hi'); never mixes English or NULL rows.
--   3. Sessions persist language ('en' | 'hi', default 'en'). Explicit p_session_id resume locks
--      get_practice_questions to the persisted session language so EN/HI never mix mid-session.
--   4. Prior 2-arg / 7-arg / 9-arg RPC signatures are dropped transactionally before recreating
--      with p_language default 'en' so PostgREST never hits PGRST203 overload ambiguity.

begin;

-- 1. Persist language per practice session
alter table public.ncert_practice_sessions
  add column if not exists language text not null default 'en';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'ncert_practice_sessions_language_check'
       and conrelid = 'public.ncert_practice_sessions'::regclass
  ) then
    alter table public.ncert_practice_sessions
      add constraint ncert_practice_sessions_language_check
      check (language in ('en', 'hi'));
  end if;
end $$;

drop index if exists public.ncert_practice_sessions_user_lookup_idx;
create index if not exists ncert_practice_sessions_user_lookup_idx
  on public.ncert_practice_sessions (user_id, class_grade, subject, chapter, language, status, last_activity_at desc);

-- 2. Internal language normalization & matching helpers (revoked from clients)
create or replace function public.a4_normalize_practice_language(p_lang text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when lower(btrim(coalesce(p_lang, ''))) in ('hi', 'hindi', 'hi-in')
      or lower(btrim(coalesce(p_lang, ''))) like 'hi-%'
    then 'hi'
    else 'en'
  end
$$;

create or replace function public.a4_question_matches_language(p_q_lang text, p_target_lang text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case public.a4_normalize_practice_language(p_target_lang)
    when 'hi' then lower(btrim(coalesce(p_q_lang, ''))) = 'hi'
    else (p_q_lang is null or lower(btrim(p_q_lang)) = 'en')
  end
$$;

-- 3. Preserve session language in internal recompute payload
create or replace function public.a4_recompute_practice_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.ncert_practice_sessions%rowtype;
  v_att integer := 0;
  v_cor integer := 0;
  v_inc integer := 0;
  v_skp integer := 0;
  v_coins integer := 0;
  v_verified_total integer := 0;
begin
  select
    coalesce(count(*) filter (where a.status = 'answered'), 0)::int,
    coalesce(count(*) filter (where a.status = 'answered' and a.is_correct = true), 0)::int,
    coalesce(count(*) filter (where a.status = 'answered' and a.is_correct = false), 0)::int,
    coalesce(count(*) filter (where a.status = 'skipped'), 0)::int,
    coalesce(sum(a.coins_awarded), 0)::int
    into v_att, v_cor, v_inc, v_skp, v_coins
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id;

  update public.ncert_practice_sessions s
     set attempted_count = v_att,
         correct_count   = v_cor,
         incorrect_count = v_inc,
         skipped_count   = v_skp,
         coins_earned    = v_coins,
         last_activity_at = now()
   where s.id = p_session_id
  returning * into v_row;

  v_verified_total := coalesce(v_row.correct_count, 0) + coalesce(v_row.incorrect_count, 0);

  return jsonb_build_object(
    'id', v_row.id,
    'class_grade', v_row.class_grade,
    'subject', v_row.subject,
    'chapter', v_row.chapter,
    'language', public.a4_normalize_practice_language(v_row.language),
    'question_type', v_row.question_type,
    'difficulty', v_row.difficulty,
    'status', v_row.status,
    'total_questions', v_row.total_questions,
    'attempted_count', v_row.attempted_count,
    'correct_count', v_row.correct_count,
    'incorrect_count', v_row.incorrect_count,
    'unverified_count', greatest(0, coalesce(v_row.attempted_count, 0) - v_verified_total),
    'skipped_count', v_row.skipped_count,
    'coins_earned', v_row.coins_earned,
    'accuracy', case when v_verified_total > 0 then round((v_row.correct_count::numeric / v_verified_total) * 100)::int else null end,
    'current_page', v_row.current_page,
    'current_index', v_row.current_index,
    'started_at', v_row.started_at,
    'last_activity_at', v_row.last_activity_at,
    'completed_at', v_row.completed_at
  );
end $$;

-- 4. Drop old signatures first to prevent PostgREST PGRST203 overload ambiguity,
--    then recreate RPCs with p_language text default 'en'.

drop function if exists public.get_practice_chapter_stats(text, text);
create or replace function public.get_practice_chapter_stats(
  p_class text,
  p_subject text,
  p_language text default 'en'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_lang text := public.a4_normalize_practice_language(p_language);
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  return (
    with visible_q as (
      select q.id,
             q.chapter as chapter,
             coalesce(nullif(lower(btrim(q.question_type)), ''), 'question') as qtype,
             nullif(lower(btrim(q.difficulty)), '') as diff
        from public.ncert_questions q
       where q.class_grade = p_class
         and q.subject = any(v_spells)
         and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
         and public.a4_question_matches_language(q.language, v_lang)
         and nullif(btrim(coalesce(q.chapter, '')), '') is not null
    ),
    ch_agg as (
      select v.chapter,
             count(*)::int as total,
             (regexp_match(v.chapter, '^\s*(\d+)[.\s]'))[1]::int as chapter_no
        from visible_q v
       group by v.chapter
    ),
    type_agg as (
      select v.chapter, v.qtype as name, count(*)::int as cnt
        from visible_q v
       group by v.chapter, v.qtype
    ),
    diff_agg as (
      select v.chapter, v.diff as name, count(*)::int as cnt
        from visible_q v
       where v.diff in ('easy', 'medium', 'hard')
       group by v.chapter, v.diff
    ),
    solved_agg as (
      select v.chapter, count(distinct r.question_id)::int as solved_count
        from visible_q v
        join public.ncert_practice_rewards r
          on r.question_id = v.id and r.user_id = v_uid
       group by v.chapter
    ),
    bm_agg as (
      select v.chapter, count(distinct b.question_id)::int as bookmarked_count
        from visible_q v
        join public.ncert_practice_bookmarks b
          on b.question_id = v.id and b.user_id = v_uid
       group by v.chapter
    )
    select jsonb_build_object(
      'language', v_lang,
      'chapters', coalesce((
        select jsonb_agg(jsonb_build_object(
          'chapter', c.chapter,
          'chapter_no', c.chapter_no,
          'total', c.total,
          'solved_count', coalesce(s.solved_count, 0),
          'bookmarked_count', coalesce(bm.bookmarked_count, 0),
          'types', coalesce((
            select jsonb_agg(jsonb_build_object('name', t.name, 'count', t.cnt) order by t.cnt desc, t.name)
              from type_agg t where t.chapter = c.chapter
          ), '[]'::jsonb),
          'difficulties', coalesce((
            select jsonb_agg(jsonb_build_object('name', d.name, 'count', d.cnt) order by d.name)
              from diff_agg d where d.chapter = c.chapter
          ), '[]'::jsonb)
        ) order by coalesce(c.chapter_no, 999), c.chapter)
        from ch_agg c
        left join solved_agg s on s.chapter = c.chapter
        left join bm_agg bm on bm.chapter = c.chapter
      ), '[]'::jsonb)
    )
  );
end $$;

drop function if exists public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean);
create or replace function public.start_or_resume_practice_session(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_new_session boolean default false,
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
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_lang text := public.a4_normalize_practice_language(p_language);
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_sess public.ncert_practice_sessions%rowtype;
  v_total integer;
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

  -- Explicit resume by session ID preserves stored session language unchanged;
  -- implicit resume matches stored language so EN and HI sessions stay strictly separated.
  if p_session_id is not null then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.id = p_session_id and s.user_id = v_uid;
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
       and s.status = 'in_progress'
       and s.total_questions > 0
     order by s.last_activity_at desc
     limit 1;
  end if;

  -- Refresh total_questions cleanly when resuming (e.g., pre-43b mixed sessions -> EN count)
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
    return public.a4_recompute_practice_session(v_sess.id);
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

  -- Never create ghost 0-question sessions (e.g., non-PYQ chapter opened in Hindi mode).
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
    user_id, class_grade, subject, chapter, language, question_type, difficulty, total_questions
  ) values (
    v_uid, p_class, btrim(p_subject), p_chapter, v_lang, v_type, v_diff, v_total
  )
  returning * into v_sess;

  return public.a4_recompute_practice_session(v_sess.id);
end $$;

drop function if exists public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer);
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
  v_lang text := public.a4_normalize_practice_language(p_language);
  v_sess_lang text := null;
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_total integer;
  v_questions jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if p_session_id is not null then
    select s.language into v_sess_lang
      from public.ncert_practice_sessions s
     where s.id = p_session_id and s.user_id = v_uid;
    if not found then
      raise exception 'forbidden session' using errcode = '42501';
    end if;
    -- Lock question language to persisted session language to prevent mid-session mixing.
    v_lang := public.a4_normalize_practice_language(v_sess_lang);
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
           a.status as attempt_status,
           a.selected_option,
           a.selected_options,
           a.submitted_answer,
           a.is_correct,
           a.is_verified as attempt_is_verified_col,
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
      left join public.ncert_question_answer_keys ak
        on ak.question_id = f.id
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
        'options', case
          when (p.spec->>'answer_mode') = 'true_false' and coalesce(array_length(p.parsed_options, 1), 0) = 0
          then jsonb_build_array('True', 'False')
          else to_jsonb(p.parsed_options)
        end,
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
        -- Preserve Migration 43 Security Gate: never expose imported answer/explanation pre-submit/reveal.
        'answer', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'effective_answer'
          when not (p.spec->>'has_answer_key')::boolean and not (p.spec->>'is_gradable')::boolean then p.spec->'effective_answer'
          else null
        end,
        'explanation', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'explanation'
          else null
        end,
        'solution_steps', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'solution_steps'
          else '[]'::jsonb
        end,
        'marking_points', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'marking_points'
          else '[]'::jsonb
        end,
        'tolerance', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'tolerance'
          else null
        end,
        'correct_index', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then p.spec->'correct_index'
          else null
        end,
        'correct_indices', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'mcq_multi', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then p.spec->'correct_indices'
          else null
        end,
        'attempt', case when p.attempt_status is not null then jsonb_build_object(
          'status', p.attempt_status,
          'selected_option', p.selected_option,
          'selected_options', to_jsonb(coalesce(p.selected_options, case when p.selected_option is not null then array[p.selected_option] else '{}'::integer[] end)),
          'submitted_answer', p.submitted_answer,
          'is_verified', coalesce(p.attempt_is_verified_col, (p.spec->>'is_verified')::boolean),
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
    'language', v_lang,
    'total', coalesce(v_total, 0),
    'hasMore', (v_offset + v_limit) < coalesce(v_total, 0),
    'questions', coalesce(v_questions, '[]'::jsonb)
  );
end $$;

-- 5. Include language on bookmarks, history & summary last_session objects (exact signatures preserved)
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
           q.question_number, q.question_text, q.question_type, q.difficulty, q.answer, q.options,
           q.language as q_language,
           exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = b.question_id) as already_rewarded
      from public.ncert_practice_bookmarks b
      join public.ncert_questions q on q.id = b.question_id
     where b.user_id = v_uid
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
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
        'language', nullif(lower(btrim(m.q_language)), ''),
        'options', to_jsonb(public.a4_parse_options(m.options)),
        'has_answer', public.a4_clean_answer(m.answer) is not null,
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

create or replace function public.get_practice_history(
  p_status text default null,
  p_subject text default null,
  p_days integer default null,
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
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_subj text := nullif(btrim(coalesce(p_subject, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_since timestamptz := case when p_days is not null and p_days > 0 then now() - make_interval(days => p_days) else null end;
  v_total integer;
  v_items jsonb;
  v_subjects jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  with mine as (
    select s.*
      from public.ncert_practice_sessions s
     where s.user_id = v_uid
       and s.total_questions > 0
       and (s.attempted_count > 0 or s.skipped_count > 0 or s.status = 'completed')
       and (v_status is null or s.status = v_status)
       and (v_subj is null or lower(s.subject) = lower(v_subj))
       and (v_since is null or s.last_activity_at >= v_since)
  )
  select
    (select count(*)::int from mine),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'class_grade', m.class_grade,
        'subject', m.subject,
        'chapter', m.chapter,
        'language', public.a4_normalize_practice_language(m.language),
        'question_type', m.question_type,
        'difficulty', m.difficulty,
        'status', m.status,
        'total_questions', m.total_questions,
        'attempted_count', m.attempted_count,
        'correct_count', m.correct_count,
        'incorrect_count', m.incorrect_count,
        'skipped_count', m.skipped_count,
        'coins_earned', m.coins_earned,
        'accuracy', case when m.attempted_count > 0 then round((m.correct_count::numeric / m.attempted_count) * 100)::int else null end,
        'current_page', m.current_page,
        'current_index', m.current_index,
        'started_at', m.started_at,
        'last_activity_at', m.last_activity_at,
        'completed_at', m.completed_at
      ) order by m.last_activity_at desc)
      from (select * from mine order by last_activity_at desc limit v_limit offset v_offset) m
    ), '[]'::jsonb)
  into v_total, v_items;

  select coalesce(jsonb_agg(distinct s.subject order by s.subject), '[]'::jsonb)
    into v_subjects
    from public.ncert_practice_sessions s
   where s.user_id = v_uid
     and s.total_questions > 0
     and (s.attempted_count > 0 or s.skipped_count > 0 or s.status = 'completed');

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'items', coalesce(v_items, '[]'::jsonb),
    'subjects', coalesce(v_subjects, '[]'::jsonb)
  );
end $$;

create or replace function public.get_my_practice_summary(p_tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_streak integer;
  v_sps public.student_practice_stats%rowtype;
  v_sps_found boolean := false;
  v_last_sess jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select * into v_sps
    from public.student_practice_stats
   where user_id = v_uid;
  v_sps_found := found;

  if v_sps_found and v_sps.stats_timezone = v_tz then
    v_streak := case
      when v_sps.last_active_date is not null and v_sps.last_active_date >= v_today - 1
      then coalesce(v_sps.current_streak, 0)
      else 0
    end;
  else
    v_streak := public.a4_student_streak(v_uid, v_tz);
  end if;

  select jsonb_build_object(
    'id', s.id,
    'class_grade', s.class_grade,
    'subject', s.subject,
    'chapter', s.chapter,
    'language', public.a4_normalize_practice_language(s.language),
    'question_type', s.question_type,
    'difficulty', s.difficulty,
    'current_page', s.current_page,
    'current_index', s.current_index,
    'attempted_count', s.attempted_count,
    'total_questions', s.total_questions,
    'last_activity_at', s.last_activity_at
  )
    into v_last_sess
    from public.ncert_practice_sessions s
   where s.user_id = v_uid and s.status = 'in_progress' and s.total_questions > 0
   order by s.last_activity_at desc
   limit 1;

  return (
    with marks as (select * from public.ncert_practice_marks where user_id = v_uid),
         att as (select * from public.ncert_practice_attempts where user_id = v_uid and status = 'answered'),
         rew as (select * from public.ncert_practice_rewards where user_id = v_uid)
    select jsonb_build_object(
      'got',              (select count(*) from marks where result = 'got'),
      'review',           (select count(*) from marks where result = 'review'),
      'today_marks',      (select count(*) from marks where (updated_at at time zone v_tz)::date = v_today),
      'today_solved',     (select count(*) from att where is_correct = true and (attempted_at at time zone v_tz)::date = v_today),
      'today_attempted',  (select count(*) from att where (attempted_at at time zone v_tz)::date = v_today),
      'today_completed',  exists (select 1 from att where is_correct = true and (attempted_at at time zone v_tz)::date = v_today),
      'today',            greatest(
                            (select count(*) from att where (attempted_at at time zone v_tz)::date = v_today),
                            (select count(*) from marks where (updated_at at time zone v_tz)::date = v_today)
                          ),
      'solved_total',     (select count(distinct question_id) from att where is_correct = true),
      'rewarded_total',   (select count(*) from rew),
      'attempted_total',  (select count(*) from att),
      'correct_total',    (select count(*) from att where is_correct = true),
      'accuracy',         (
                            select case
                              when count(*) filter (where is_correct is not null) > 0
                              then round((count(*) filter (where is_correct = true)::numeric / count(*) filter (where is_correct is not null)) * 100)::int
                              else null
                            end
                              from att
                          ),
      'practice_coins',   coalesce((select sum(coins) from rew), 0),
      'bookmarks_count',  (select count(*) from public.ncert_practice_bookmarks where user_id = v_uid),
      'streak',           v_streak,
      'longest_streak',   greatest(coalesce(case when v_sps_found then v_sps.longest_streak else 0 end, 0), v_streak),
      'total_active_days', coalesce(
                            case when v_sps_found then v_sps.total_active_days else null end,
                            (select count(distinct (attempted_at at time zone v_tz)::date)::int from att where is_correct = true)
                          ),
      'highest_badge_tier', case when v_sps_found then v_sps.highest_badge_tier else null end,
      'last_session',     v_last_sess,
      'week',             (select jsonb_agg(jsonb_build_object(
                             'day', d::date,
                             'count', greatest(
                               (select count(*) from att where (attempted_at at time zone v_tz)::date = d::date),
                               (select count(*) from marks where (updated_at at time zone v_tz)::date = d::date)
                             ),
                             'solved', (select count(*) from att where is_correct = true and (attempted_at at time zone v_tz)::date = d::date)
                           ) order by d)
                           from generate_series(v_today - 6, v_today, interval '1 day') d),
      'by_subject',       coalesce((select jsonb_agg(jsonb_build_object(
                             'subject', subject, 'got', g, 'review', r, 'solved', sv, 'attempted', at_cnt
                           ) order by sv + g + r desc)
                           from (
                             select coalesce(m.subject, a.subject) as subject,
                                    coalesce(m.g, 0) as g,
                                    coalesce(m.r, 0) as r,
                                    coalesce(a.sv, 0) as sv,
                                    coalesce(a.at_cnt, 0) as at_cnt
                               from (
                                 select subject,
                                        count(*) filter (where result = 'got') as g,
                                        count(*) filter (where result = 'review') as r
                                   from marks group by subject
                               ) m
                               full outer join (
                                 select subject,
                                        count(*) filter (where is_correct = true) as sv,
                                        count(*) as at_cnt
                                   from att group by subject
                               ) a on lower(a.subject) = lower(m.subject)
                           ) s), '[]'::jsonb),
      'last_at',          greatest((select max(attempted_at) from att), (select max(updated_at) from marks))
    )
  );
end $$;

-- 6. Idempotent backfill for pre-43b in_progress sessions with stale mixed-language total_questions
update public.ncert_practice_sessions s
   set total_questions = sub.cnt
  from (
    select
      s2.id,
      count(q.id)::int as cnt
    from public.ncert_practice_sessions s2
    left join public.ncert_questions q
      on q.class_grade = s2.class_grade
     and q.subject = any(public.a4_subject_spellings(s2.subject))
     and q.chapter = s2.chapter
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
     and public.a4_question_matches_language(q.language, s2.language)
     and (nullif(btrim(coalesce(s2.question_type, '')), '') is null or q.question_type = nullif(btrim(coalesce(s2.question_type, '')), ''))
     and (nullif(lower(btrim(coalesce(s2.difficulty, ''))), '') is null or lower(coalesce(q.difficulty, '')) = nullif(lower(btrim(coalesce(s2.difficulty, ''))), ''))
    where s2.status = 'in_progress'
      and s2.total_questions > 0
    group by s2.id
  ) sub
 where s.id = sub.id
   and sub.cnt > 0
   and s.total_questions is distinct from sub.cnt;

-- 7. Explicit Function Execute Permissions
revoke all on function public.a4_normalize_practice_language(text) from public, anon, authenticated;
revoke all on function public.a4_question_matches_language(text, text) from public, anon, authenticated;
revoke all on function public.a4_recompute_practice_session(uuid) from public, anon, authenticated;

revoke all on function public.get_practice_chapter_stats(text, text, text) from public, anon;
revoke all on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text) from public, anon;
revoke all on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer, text) from public, anon;
revoke all on function public.get_practice_bookmarks(text, text, integer, integer) from public, anon;
revoke all on function public.get_practice_history(text, text, integer, integer, integer) from public, anon;
revoke all on function public.get_my_practice_summary(text) from public, anon;

grant execute on function public.get_practice_chapter_stats(text, text, text) to authenticated;
grant execute on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text) to authenticated;
grant execute on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer, text) to authenticated;
grant execute on function public.get_practice_bookmarks(text, text, integer, integer) to authenticated;
grant execute on function public.get_practice_history(text, text, integer, integer, integer) to authenticated;
grant execute on function public.get_my_practice_summary(text) to authenticated;

commit;

notify pgrst, 'reload schema';

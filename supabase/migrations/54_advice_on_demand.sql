-- 54 — build a copy's advice only when somebody asks for it
--
-- Measured 15 Dec 2026 (session 8cdab3c4): an advanced check costs ~Rs 2.10 per copy, and Rs 1.05 of
-- that is the advice call. It runs automatically for EVERY checked copy, whether or not anyone ever
-- opens the advanced report, and it never amortises (one call per copy, unlike the marking scheme).
--
-- Advice is coaching text only: concepts, error types, "how to improve", the study plan. It does NOT
-- decide a single mark — marks come from the grading call and are already saved before advice runs.
-- So deferring it costs nothing in accuracy; it only means the copy's report is built when the teacher
-- actually asks for it.
--
--   before: 200 copies -> 200 advice calls -> Rs 210
--   after:  200 copies -> only the reports actually opened
--
-- Changes:
--   1. a4_auto_queue_advice no longer queues advice; it still queues nothing else and leaves
--      advice_status = 'none' so the UI knows it can be requested.
--   2. upgrade_check_session no longer bulk-queues advice for every copy in the session.
--   3. New RPC request_advice(p_sheet_id) — the teacher's own client calls it when it needs the report.
--
-- Safe to re-run. Copies that already have advice keep it.

begin;

-- ── 1. the per-copy trigger: queue solutions only, never advice ──────────────────────────
create or replace function public.a4_auto_queue_advice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session check_sessions%rowtype;
begin
  if new.submission_id is not null then return new; end if;
  if new.status <> 'approved' or new.ai_result is null then return new; end if;
  if old.status = 'approved' and old.ai_result is not null then return new; end if;

  select * into v_session from check_sessions where id = new.session_id;
  if not found or v_session.report_level <> 'advanced' then return new; end if;

  -- Model answers are one call per SESSION (often free, straight from the marking scheme), so they
  -- stay eager: every advice request needs them and they amortise over the whole class.
  if v_session.rubric_status = 'ready' and v_session.rubric is not null
     and v_session.solutions_status in ('none', 'failed') then
    insert into check_jobs (kind, teacher_id, session_id, idempotency_key)
    values ('solutions', v_session.teacher_id, v_session.id, 'solutions:' || v_session.id)
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

    update check_sessions set solutions_status = 'building', updated_at = now() where id = v_session.id;
    perform public.a4_checker_kick();
  end if;

  -- Advice is NOT queued here any more. 'none' means "not built yet, ask for it" (request_advice).
  -- A copy that already has advice keeps 'ready' (see migration 53).
  if new.advice is null then
    new.advice_status := 'none';
  end if;

  return new;
end $$;

-- ── 2. upgrading a session must not bulk-build advice for every copy ─────────────────────
create or replace function public.upgrade_check_session(p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  s check_sessions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into s from check_sessions where id = p_session_id and teacher_id = auth.uid() for update;
  if not found then
    raise exception 'Session not found.' using errcode = 'P0002';
  end if;
  if s.assignment_id is not null then
    raise exception 'Assignment-link sessions cannot be upgraded.' using errcode = '22023';
  end if;
  if s.report_level = 'advanced' then
    return jsonb_build_object('status', 'already_advanced', 'advice_queued', 0);
  end if;

  update check_sessions set report_level = 'advanced', updated_at = now() where id = s.id;

  if s.rubric_status = 'ready' and s.rubric is not null then
    insert into check_jobs (kind, teacher_id, session_id, idempotency_key)
    values ('solutions', s.teacher_id, s.id, 'solutions:' || s.id)
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

    update check_sessions set solutions_status = 'building', updated_at = now() where id = s.id;
    perform public.a4_checker_kick();
  end if;

  return jsonb_build_object('status', 'upgraded', 'advice_queued', 0);
end $$;

-- ── 3. the teacher asks for one copy's advice ────────────────────────────────────────────
create or replace function public.request_advice(p_sheet_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  sh check_sheets%rowtype;
  s  check_sessions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into sh from check_sheets where id = p_sheet_id and teacher_id = auth.uid() for update;
  if not found then
    raise exception 'Copy not found.' using errcode = 'P0002';
  end if;
  select * into s from check_sessions where id = sh.session_id;
  if not found or s.report_level <> 'advanced' then
    raise exception 'This check is not an advanced check.' using errcode = '22023';
  end if;
  if sh.status not in ('checked', 'approved') or sh.ai_result is null then
    raise exception 'This copy has not been checked yet.' using errcode = '22023';
  end if;

  -- already built, or already on its way: nothing to pay for twice
  if sh.advice is not null and sh.advice_status = 'ready' then
    return jsonb_build_object('status', 'ready');
  end if;
  if sh.advice_status = 'building' then
    return jsonb_build_object('status', 'building');
  end if;

  -- model answers first: the advice job parks itself until they are ready
  if s.rubric_status = 'ready' and s.rubric is not null
     and s.solutions_status in ('none', 'failed') then
    insert into check_jobs (kind, teacher_id, session_id, idempotency_key)
    values ('solutions', s.teacher_id, s.id, 'solutions:' || s.id)
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');
    update check_sessions set solutions_status = 'building', updated_at = now() where id = s.id;
  end if;

  insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
  values ('advice', sh.teacher_id, sh.session_id, sh.id, 'advice:' || sh.id)
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
         finished_at = null, last_error_code = null, error = null, updated_at = now()
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  update check_sheets set advice_status = 'building', updated_at = now() where id = sh.id;

  perform public.a4_checker_kick();
  return jsonb_build_object('status', 'building');
end $$;

revoke all on function public.request_advice(uuid) from public;
grant execute on function public.request_advice(uuid) to authenticated;

-- Copies left mid-flight by the old eager trigger: nothing is building for them any more.
update public.check_sheets sh
   set advice_status = 'none', updated_at = now()
  from public.check_jobs j
 where j.idempotency_key = 'advice:' || sh.id
   and j.state in ('failed', 'cancelled')
   and sh.advice is null
   and sh.advice_status = 'building';

commit;

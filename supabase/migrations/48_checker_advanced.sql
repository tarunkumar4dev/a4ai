-- 48_checker_advanced.sql — Advanced checking: model answers per paper + personal fixes per copy.
--
-- Simple checking (the default) gives marks, per-point verdicts, the red-pen copy and overall remarks.
-- Advanced adds:
--   * solutions  (check_sessions.solutions)  — worked model answer for every question, generated once per
--     session from the rubric + answer key. Stored on the session so every copy of the same paper shares it.
--   * advice     (check_sheets.advice)       — personal fix per question ("You wrote X → needed Y → do Z"),
--     generated per copy from the student's transcription + the verdicts + the solutions.
--
-- Both are text-only AI calls (no images), queued on check_jobs behind the marking work: the whole class gets
-- marks first, then solutions build, then every copy gets advice. Neither changes how marks are calculated.
--
-- New job kinds on check_jobs: 'solutions' (one per session) and 'advice' (one per copy).
-- A teacher can upgrade a session from simple to advanced after copies are already checked; the upgrade
-- function queues the work for all checked copies.
--
-- Needs 12, 18, 46, 47. Rollback: 48_checker_advanced_rollback.sql.

begin;

-- ── 1. check_sessions: report level + model answers ──────────────────

alter table public.check_sessions add column if not exists report_level text not null default 'simple';
alter table public.check_sessions drop constraint if exists check_sessions_report_level;
alter table public.check_sessions add constraint check_sessions_report_level
  check (report_level in ('simple', 'advanced'));

alter table public.check_sessions add column if not exists solutions jsonb;
alter table public.check_sessions add column if not exists solutions_status text not null default 'none';
alter table public.check_sessions drop constraint if exists check_sessions_solutions_status;
alter table public.check_sessions add constraint check_sessions_solutions_status
  check (solutions_status in ('none', 'building', 'ready', 'failed'));

-- ── 2. check_sheets: per-copy advice ─────────────────────────────────

alter table public.check_sheets add column if not exists advice jsonb;
alter table public.check_sheets add column if not exists advice_status text not null default 'none';
alter table public.check_sheets drop constraint if exists check_sheets_advice_status;
alter table public.check_sheets add constraint check_sheets_advice_status
  check (advice_status in ('none', 'building', 'ready', 'failed'));

-- ── 3. check_jobs: allow 'solutions' and 'advice' kinds ─────────────

alter table public.check_jobs drop constraint if exists check_jobs_kind_check;
alter table public.check_jobs drop constraint if exists check_jobs_kind_refs;
alter table public.check_jobs add constraint check_jobs_kind_refs check (
     (kind = 'check'      and teacher_id is not null and session_id is not null
                          and (sheet_id is not null or checkpoint ->> 'stage' = 'rubric'))
  or (kind = 'solutions'  and teacher_id is not null and session_id is not null and sheet_id is null)
  or (kind = 'advice'     and teacher_id is not null and session_id is not null and sheet_id is not null)
  or (kind = 'export_zip' and teacher_id is not null and session_id is not null)
  or (kind = 'retention'  and teacher_id is null and session_id is null and sheet_id is null and submission_id is null));

-- ── 4. Upgrade a session from simple → advanced ─────────────────────

create or replace function public.upgrade_check_session(p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  s          check_sessions%rowtype;
  v_advice   int := 0;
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

  -- flip the level
  update check_sessions set report_level = 'advanced', updated_at = now() where id = s.id;

  -- queue solutions job (one per session, idempotent)
  if s.rubric_status = 'ready' and s.rubric is not null then
    insert into check_jobs (kind, teacher_id, session_id, idempotency_key)
    values ('solutions', s.teacher_id, s.id, 'solutions:' || s.id)
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

    update check_sessions set solutions_status = 'building', updated_at = now() where id = s.id;
  end if;

  -- queue advice jobs for every checked/approved copy that doesn't have advice yet
  with inserted as (
    insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
    select 'advice', sh.teacher_id, sh.session_id, sh.id, 'advice:' || sh.id
      from check_sheets sh
     where sh.session_id = s.id and sh.status in ('checked', 'approved') and sh.ai_result is not null
       and sh.advice_status = 'none'
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable')
    returning 1)
  select count(*) into v_advice from inserted;

  update check_sheets set advice_status = 'building', updated_at = now()
   where session_id = s.id and status in ('checked', 'approved') and ai_result is not null
     and advice_status = 'none';

  if v_advice > 0 then
    perform public.a4_checker_kick();
  end if;

  return jsonb_build_object('status', 'upgraded', 'advice_queued', v_advice);
end $$;

-- ── 5. When a copy finishes checking in an advanced session, auto-queue its advice ──

create or replace function public.a4_auto_queue_advice()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_session check_sessions%rowtype;
begin
  -- only direct copies (no assignment link), only when the copy just became approved with a result
  if new.submission_id is not null then return new; end if;
  if new.status <> 'approved' or new.ai_result is null then return new; end if;
  if old.status = 'approved' and old.ai_result is not null then return new; end if;  -- already had a result

  select * into v_session from check_sessions where id = new.session_id;
  if not found or v_session.report_level <> 'advanced' then return new; end if;

  -- queue advice (idempotent)
  insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
  values ('advice', new.teacher_id, new.session_id, new.id, 'advice:' || new.id)
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
         finished_at = null, last_error_code = null, error = null, updated_at = now()
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  new.advice_status := 'building';

  perform public.a4_checker_kick();
  return new;
end $$;

-- Must fire AFTER check_sheets_final (47) which makes the copy 'approved'.
-- PostgreSQL fires BEFORE triggers in alphabetical name order, so 'z_' ensures this runs last.
drop trigger if exists z_auto_queue_advice on public.check_sheets;
create trigger z_auto_queue_advice
  before update of status, ai_result on public.check_sheets
  for each row execute function public.a4_auto_queue_advice();

-- ── 6. RLS: teachers read their own solutions/advice, nothing new to write (the worker writes them) ──
-- Existing check_sessions and check_sheets RLS covers the new columns (select on teacher_id = auth.uid()).

commit;

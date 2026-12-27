-- Rollback 54 — go back to building every copy's advice automatically.
-- Keeps migration 53's fix (a built advice is never flipped back to 'building').
-- Warning: this restores ~Rs 1.05 of AI cost per checked copy, paid whether or not the report is opened.

begin;

drop function if exists public.request_advice(uuid);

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

  insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
  values ('advice', new.teacher_id, new.session_id, new.id, 'advice:' || new.id)
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
         finished_at = null, last_error_code = null, error = null, updated_at = now()
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  if new.advice is null then
    new.advice_status := 'building';
  end if;

  perform public.a4_checker_kick();
  return new;
end $$;

create or replace function public.upgrade_check_session(p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  s        check_sessions%rowtype;
  v_advice int := 0;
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
  end if;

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

commit;

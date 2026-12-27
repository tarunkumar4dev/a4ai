-- Rollback of 57 — back to the behaviour of 54: advice stays 'ready' however the marks change.
--
-- Copies marked 'stale' are put back to 'ready' first, because the old constraint does not allow the value.
-- That means their old advice is drawn on the next report again, exactly as before 57 existed. Nothing is
-- regenerated and no marks are touched.

drop trigger if exists check_sheets_advice_stale on public.check_sheets;
drop function if exists public.a4_check_sheet_advice_stale();

update public.check_sheets set advice_status = 'ready' where advice_status = 'stale';

alter table public.check_sheets drop constraint if exists check_sheets_advice_status;
alter table public.check_sheets add constraint check_sheets_advice_status
  check (advice_status = any (array['none'::text, 'building'::text, 'ready'::text, 'failed'::text]));

comment on column public.check_sheets.advice_status is null;

-- request_advice exactly as migration 54 left it (no checkpoint reset)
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

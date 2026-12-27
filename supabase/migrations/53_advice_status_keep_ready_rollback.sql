-- Rollback 53 — restore the 48 trigger body (advice_status always set to 'building').
-- The repair UPDATE is not undone: putting copies back to a wrong 'building' would only re-break downloads.

begin;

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

  new.advice_status := 'building';

  perform public.a4_checker_kick();
  return new;
end $$;

commit;

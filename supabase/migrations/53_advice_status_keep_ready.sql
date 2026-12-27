-- 53 — stop the advice trigger from clobbering an advice that is already built
--
-- 15 Dec 2026, sheet a0c6eeef: the advice job finished and set advice_status = 'ready', then the copy was
-- saved once more. z_auto_queue_advice (48) fires on every update of status / ai_result and unconditionally
-- does `new.advice_status := 'building'`, so the flag went back to 'building'. The re-queued advice job then
-- short-circuited on its `advised` checkpoint and finished without writing the flag again, leaving the copy
-- "building" for ever. Every report download then waited the full client-side timeout (75 s) before giving
-- up and building the report from the advice that was there all along.
--
-- Two changes:
--   1. The trigger keeps 'ready' when the advice is already saved — it only re-queues a rebuild.
--   2. Repair the copies already stuck: advice present, flag still 'building'.
--
-- Safe to re-run. No data is deleted.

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

  -- Only claim "building" when there is nothing to show yet. A copy that already has its advice keeps
  -- 'ready' while the rebuild runs, so the teacher's download never waits for a report it could print now.
  if new.advice is null then
    new.advice_status := 'building';
  end if;

  perform public.a4_checker_kick();
  return new;
end $$;

-- Repair the copies stuck by the old trigger.
update public.check_sheets
   set advice_status = 'ready', updated_at = now()
 where advice is not null
   and advice_status = 'building';

commit;

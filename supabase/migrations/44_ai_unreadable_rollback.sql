-- 44_ai_unreadable_rollback.sql — revert 44_ai_unreadable.sql
-- Any existing AI_UNREADABLE rows become UNKNOWN so the constraint passes.

update public.check_jobs set last_error_code = 'UNKNOWN' where last_error_code = 'AI_UNREADABLE';

alter table public.check_jobs drop constraint if exists check_jobs_last_error_code_check;
alter table public.check_jobs add constraint check_jobs_last_error_code_check
  check (last_error_code in (
    'GEMINI_429', 'GEMINI_5XX', 'TIMEOUT', 'BAD_FILE', 'QUOTA', 'BUDGET', 'SCHEMA', 'CALL_CAP',
    'PAUSED', 'FILES_EXPIRED', 'KEY_MISSING', 'UNKNOWN', 'GEMINI_CONFIG'
  ));

-- Restore the 26_checker_p0 version of a4_finish_check_job (without the AI_UNREADABLE branch);
-- body copied verbatim from 26_checker_p0.sql lines 68-120. CREATE OR REPLACE keeps the function's grants.

CREATE OR REPLACE FUNCTION public.a4_finish_check_job(p_job_id uuid, p_ok boolean, p_error_code text DEFAULT NULL::text, p_error text DEFAULT NULL::text, p_usage jsonb DEFAULT NULL::jsonb)
 RETURNS check_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  j      check_jobs%rowtype;
  v_code text := case when p_ok then null
                      when p_error_code in ('GEMINI_429', 'GEMINI_5XX', 'TIMEOUT', 'BAD_FILE', 'QUOTA', 'BUDGET',
                                            'SCHEMA', 'CALL_CAP', 'PAUSED', 'FILES_EXPIRED', 'KEY_MISSING', 'GEMINI_CONFIG')
                           then p_error_code
                      else 'UNKNOWN' end;
begin
  select * into j from check_jobs where id = p_job_id for update;
  if not found or j.state <> 'running' then
    raise exception 'check job % is not running', p_job_id using errcode = '55000';
  end if;

  if p_ok then
    update check_jobs set state = 'done', finished_at = now(), locked_at = null, last_error_code = null,
                          error = null, usage = coalesce(p_usage, usage), updated_at = now()
     where id = j.id returning * into j;
  elsif v_code = 'QUOTA' then          -- not the copy's fault: wait for the next IST day, doesn't use a retry
    update check_jobs set state = 'blocked_quota', locked_at = null, retries = greatest(retries - 1, 0),
                          next_run_at = ((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp at time zone 'Asia/Kolkata',
                          last_error_code = v_code, error = left(p_error, 300), updated_at = now()
     where id = j.id returning * into j;
  elsif v_code in ('PAUSED', 'BUDGET') then
    update check_jobs set state = 'paused', locked_at = null, retries = greatest(retries - 1, 0),
                          last_error_code = v_code, error = left(p_error, 300), updated_at = now()
     where id = j.id returning * into j;
  elsif v_code in ('GEMINI_429', 'GEMINI_5XX', 'TIMEOUT', 'GEMINI_CONFIG', 'UNKNOWN') and j.retries < j.max_retries then
    update check_jobs set state = 'queued', locked_at = null, next_run_at = now() + public.a4_job_backoff(j.retries),
                          last_error_code = v_code, error = left(p_error, 300), usage = coalesce(p_usage, usage),
                          updated_at = now()
     where id = j.id returning * into j;
  elsif v_code in ('GEMINI_429', 'GEMINI_5XX', 'TIMEOUT', 'GEMINI_CONFIG') and j.retry_rounds < public.a4_retry_rounds_max() then
    -- NEW (26): the AI side failed and the job's own retries are used up → not failed for a human Retry: the sweep
    -- queues it again after a4_retry_round_wait() with a fresh set of retries, for up to a4_retry_rounds_max() rounds
    update check_jobs set state = 'failed_retryable', locked_at = null,
                          next_run_at = now() + public.a4_retry_round_wait(),
                          last_error_code = v_code, error = left(p_error, 300), usage = coalesce(p_usage, usage),
                          updated_at = now()
     where id = j.id returning * into j;
  else
    update check_jobs set state = 'failed', finished_at = now(), locked_at = null,
                          last_error_code = v_code, error = left(p_error, 300), usage = coalesce(p_usage, usage),
                          updated_at = now()
     where id = j.id returning * into j;
  end if;
  return j;
end $function$;

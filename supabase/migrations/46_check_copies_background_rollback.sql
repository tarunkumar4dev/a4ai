-- 46_check_copies_background_rollback.sql — undo 46. Deploy the OLD frontend + backend first (they call the
-- copy-checker routes directly and never these RPCs). Copies still queued by 46 are cancelled and set back to
-- 'uploaded' so the old page can check them; scheme jobs without a sheet are deleted (the old constraint forbids them).

begin;

drop trigger if exists check_jobs_direct_sync on public.check_jobs;
drop function if exists public.a4_check_job_direct_sync();
drop function if exists public.enqueue_check_sheets(uuid[]);
drop function if exists public.request_check_rubric(uuid, boolean);

update check_sheets sh set status = 'uploaded', error = null, updated_at = now()
  from check_jobs j
 where j.sheet_id = sh.id and j.idempotency_key like 'copy:%' and j.state in ('queued', 'running', 'failed_retryable',
       'blocked_quota', 'paused') and sh.status = 'checking';
update check_jobs set state = 'cancelled', finished_at = now(), locked_at = null, updated_at = now()
 where idempotency_key like 'copy:%' and state in ('queued', 'running', 'failed_retryable', 'blocked_quota', 'paused');
update check_sessions ss set rubric_status = 'pending', updated_at = now()
  from check_jobs j
 where j.session_id = ss.id and j.idempotency_key like 'srubric:%' and ss.rubric_status = 'building';
delete from check_jobs where sheet_id is null and kind = 'check';

alter table public.check_jobs drop constraint if exists check_jobs_kind_refs;
alter table public.check_jobs add constraint check_jobs_kind_refs check (
     (kind = 'check'      and teacher_id is not null and session_id is not null and sheet_id is not null)
  or (kind = 'export_zip' and teacher_id is not null and session_id is not null)
  or (kind = 'retention'  and teacher_id is null and session_id is null and sheet_id is null and submission_id is null));

drop index if exists public.check_jobs_session_idx;

commit;

notify pgrst, 'reload schema';

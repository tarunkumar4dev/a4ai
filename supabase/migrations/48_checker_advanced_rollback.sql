-- 48_checker_advanced_rollback.sql — undo 48_checker_advanced.sql

begin;

-- 6. trigger
drop trigger if exists z_auto_queue_advice on public.check_sheets;
drop function if exists public.a4_auto_queue_advice();

-- 5. upgrade function
drop function if exists public.upgrade_check_session(uuid);

-- 4. delete any solutions/advice jobs (they'd violate the restored constraint)
delete from public.check_jobs where kind in ('solutions', 'advice');

-- 3. restore the 46 constraint (no solutions/advice kinds)
alter table public.check_jobs drop constraint if exists check_jobs_kind_refs;
alter table public.check_jobs add constraint check_jobs_kind_refs check (
     (kind = 'check'      and teacher_id is not null and session_id is not null
                          and (sheet_id is not null or checkpoint ->> 'stage' = 'rubric'))
  or (kind = 'export_zip' and teacher_id is not null and session_id is not null)
  or (kind = 'retention'  and teacher_id is null and session_id is null and sheet_id is null and submission_id is null));

-- 2. check_sheets columns
alter table public.check_sheets drop constraint if exists check_sheets_advice_status;
alter table public.check_sheets drop column if exists advice_status;
alter table public.check_sheets drop column if exists advice;

-- 1. check_sessions columns
alter table public.check_sessions drop constraint if exists check_sessions_solutions_status;
alter table public.check_sessions drop column if exists solutions_status;
alter table public.check_sessions drop column if exists solutions;
alter table public.check_sessions drop constraint if exists check_sessions_report_level;
alter table public.check_sessions drop column if exists report_level;

commit;

-- Rollback of 71_checker_leniency.sql. The backend keeps working: a missing a4_checker_leniency falls back to each
-- session's strictness. Dropping the column forgets every institute's setting.
begin;
drop function if exists public.a4_set_checker_leniency(uuid, text);
drop function if exists public.a4_institute_checker_leniency(uuid);
drop function if exists public.a4_checker_leniency(uuid);
alter table public.institutes drop constraint if exists institutes_checker_leniency_check;
alter table public.institutes drop column if exists checker_leniency;
commit;

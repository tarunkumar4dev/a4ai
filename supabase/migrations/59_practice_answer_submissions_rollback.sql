-- 59_practice_answer_submissions_rollback.sql
-- Safe rollback for 59_practice_answer_submissions.sql.
-- Drops evaluation_status constraint/column only; preserves all submitted attempts.
-- Re-apply 57_student_engine_hardening.sql afterward to restore the prior submit_practice_answer definition.

begin;

alter table public.ncert_practice_attempts
  drop constraint if exists ncert_practice_attempts_eval_status_check,
  drop column if exists evaluation_status;

commit;

notify pgrst, 'reload schema';

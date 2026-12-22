-- 57_student_engine_hardening_rollback.sql
-- Safe rollback for 57_student_engine_hardening.sql.
-- Drops new telemetry/served-question tables and additive columns/indexes only.
-- Does NOT touch historical practice sessions, attempts, rewards, coins, or ncert_questions.
-- Re-apply 43b_bilingual_pyq_language_filter.sql + 43_ncert_answer_keys.sql afterward
-- to restore prior RPC signatures if rolling back completely.

begin;

drop function if exists public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean, text, boolean, integer, boolean);
drop function if exists public.reconcile_student_coins(uuid);
drop function if exists public.a4_effective_student_tz(uuid, text);
drop function if exists public.a4_map_display_to_canonical(integer, integer[]);
drop function if exists public.a4_map_canonical_to_display(integer, integer[]);
drop function if exists public.a4_deterministic_option_order(integer, bigint, bigint, boolean);
drop function if exists public.a4_log_practice_security_event(uuid, uuid, text, text, text, jsonb);

drop index if exists public.ncert_practice_attempts_user_recent_idx;
drop index if exists public.ncert_practice_attempts_user_correct_date_idx;
drop index if exists public.ncert_practice_bookmarks_user_created_idx;
drop index if exists public.student_practice_security_events_type_time_idx;
drop index if exists public.student_practice_security_events_user_time_idx;
drop index if exists public.ncert_practice_served_questions_user_sess_idx;

drop table if exists public.student_practice_security_events;
drop table if exists public.ncert_practice_served_questions;

alter table public.ncert_practice_bookmarks
  drop column if exists archived_at,
  drop column if exists language_snapshot,
  drop column if exists options_snapshot,
  drop column if exists difficulty_snapshot,
  drop column if exists question_type_snapshot,
  drop column if exists question_text_snapshot;

alter table public.ncert_practice_attempts
  drop column if exists time_taken_ms,
  drop column if exists timed_out;

alter table public.student_practice_stats
  drop column if exists tz_updated_at;

alter table public.ncert_practice_sessions
  drop constraint if exists ncert_practice_sessions_per_q_seconds_check,
  drop column if exists stats_timezone,
  drop column if exists session_deadline_at,
  drop column if exists per_question_seconds,
  drop column if exists timed_mode,
  drop column if exists randomize_order,
  drop column if exists shuffle_seed;

commit;

notify pgrst, 'reload schema';

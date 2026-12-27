-- 44_ai_events_telemetry_rollback.sql — undo 44_ai_events_telemetry.sql.
-- The app's usage_log._persist_event swallows a failed insert, so dropping this table degrades cleanly
-- to the previous log-line-only behaviour (no paid call is affected).

begin;
drop table if exists public.ai_events;
commit;

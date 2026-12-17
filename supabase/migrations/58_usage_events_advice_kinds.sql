-- 58 — the usage log accepts the advice and model-answer calls too.
--
-- checker_usage_events (45) allowed kind rubric / copy / chunk / shadow only. The worker has been emitting an
-- event for advice and model-answer (solutions) jobs since the advanced pipeline, and every one of them was
-- refused by this constraint. The writer is best-effort by design, so it logged a warning and carried on:
-- that spend was recorded only on check_jobs.usage, and check_jobs rows are deleted with their session or
-- copy. Per-copy cost worked out from either table was therefore too low.
--
-- Only the constraint changes. No row is added, changed or removed: there is no backfill, and events for
-- advice and solutions start from the moment this is applied. Independent of 56 and 57.
--
-- Rollback: 58_usage_events_advice_kinds_rollback.sql.

alter table public.checker_usage_events drop constraint if exists checker_usage_events_kind_check;
alter table public.checker_usage_events add constraint checker_usage_events_kind_check
  check (kind in ('rubric', 'copy', 'chunk', 'shadow', 'solutions', 'advice'));

comment on table public.checker_usage_events is
  'Append-only log of every checker AI call unit (rubric / copy / chunk / shadow / solutions / advice). '
  'Outlives the session, copy and job it came from (no foreign keys), so it is the source for cost figures. '
  'Service-role only; no student names or content. 45_checker_usage_events.sql, 58.';

-- ── verify (run by hand after applying) ──
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'checker_usage_events_kind_check';

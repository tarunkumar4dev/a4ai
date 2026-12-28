-- 73_usage_counter_indexes.sql — indexes for Teacher Dashboard all-time usage count chips (28 Dec 2026)
--
-- Keeps the two HEAD exact-count queries cheap (index-only scan on teacher_id + status) as tables grow:
--   • public.tests:        count(*) where teacher_id = auth.uid() and (status is null or status not in ('generating','failed'))
--   • public.check_sheets: count(*) where teacher_id = auth.uid() and status in ('checked','approved')
--
-- Additive and idempotent. Safe to run in production (no table rewrites, no RLS or column changes).
-- Rollback: 73_usage_counter_indexes_rollback.sql.

create index if not exists tests_teacher_status_idx
  on public.tests (teacher_id, status);

create index if not exists check_sheets_teacher_status_idx
  on public.check_sheets (teacher_id, status);

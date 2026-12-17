-- Rollback of 58: advice and solutions events are refused again, as before.
--
-- NOT VALID on purpose: the rows recorded while 58 was applied stay where they are (they are real spend),
-- and the old rule is enforced for new rows only. Nothing is deleted.

alter table public.checker_usage_events drop constraint if exists checker_usage_events_kind_check;
alter table public.checker_usage_events add constraint checker_usage_events_kind_check
  check (kind in ('rubric', 'copy', 'chunk', 'shadow')) not valid;

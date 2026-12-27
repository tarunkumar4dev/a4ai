-- Rollback of 56.
--
-- Marks already adjusted are NOT reverted here, deliberately: a student whose Q7 was given to the class
-- keeps those marks, and the teacher may already have sent the result home. Undo one question at a time
-- from the app before rolling back if the adjustments themselves are to go; this only removes the
-- machinery that remembers the rulings.
--
-- leniency_audit is dropped last, so nothing is left reading a column that no longer exists. Dropping it
-- loses the record of which copies were adjusted and by whom — export it first if that matters:
--   select id, leniency_audit from public.check_sheets where leniency_audit <> '[]'::jsonb;

drop function if exists public.a4_leniency_in_force(uuid, text);

drop policy if exists "own decisions" on public.ambiguity_decisions;
drop table if exists public.ambiguity_decisions;

alter table public.check_sheets drop column if exists leniency_audit;

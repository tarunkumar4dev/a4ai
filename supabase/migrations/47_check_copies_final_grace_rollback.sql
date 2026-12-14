-- 47_check_copies_final_grace_rollback.sql — undo 47. Deploy the frontend without grace marks first.
-- Grace marks are lost (the column is dropped); approved copies stay approved with their final_marks minus the grace.

begin;

drop trigger if exists check_sheets_final on public.check_sheets;
drop function if exists public.a4_check_sheet_final();

update public.check_sheets set final_marks = final_marks - grace_marks
 where submission_id is null and status = 'approved' and grace_marks <> 0 and final_marks is not null;

alter table public.check_sheets drop constraint if exists check_sheets_grace_marks_range;
alter table public.check_sheets drop column if exists grace_marks;

commit;

notify pgrst, 'reload schema';

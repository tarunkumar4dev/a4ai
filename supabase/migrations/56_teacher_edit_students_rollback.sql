-- Rollback of 56_teacher_edit_students.sql: removes only the function it added. No data is touched; changes already
-- made by teachers stay on the students rows.
begin;
drop function if exists public.teacher_edit_student(uuid, jsonb);
commit;
notify pgrst, 'reload schema';

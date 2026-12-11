-- 51_teacher_manage_students_rollback.sql — removes the three functions of 51_teacher_manage_students.sql.
-- Students added or removed through them stay as they are (they are ordinary rows; a removed student can be
-- re-activated by an admin: update students set is_active = true where id = '…').

begin;

drop function if exists public.teacher_remove_student(uuid, uuid);
drop function if exists public.teacher_add_student(uuid, text, text, text, text, text, text, text, text);
drop function if exists public.a4_can_manage_batch_roster(uuid);

commit;

notify pgrst, 'reload schema';

-- 50_student_test_marks_rollback.sql — undoes 50_student_test_marks.sql (3 functions; no data is touched).
-- The student portal / dashboard then hide the Marks view on their own ("function not found").

begin;
drop function if exists public.get_portal_test_marks(text, text);
drop function if exists public.get_my_test_marks();
drop function if exists public.a4_student_test_marks_json(uuid[]);
commit;

-- VERIFY: select count(*) from pg_proc where proname in ('get_portal_test_marks','get_my_test_marks','a4_student_test_marks_json');  -- 0
-- notify pgrst, 'reload schema';

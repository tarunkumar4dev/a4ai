-- 49_class_test_marks_rollback.sql — undoes 49_class_test_marks.sql.
-- DESTRUCTIVE: drops class_tests, class_test_marks and class_test_edit_log — every saved test mark is lost.
-- Export them first if they matter:  select * from class_tests;  select * from class_test_marks;
-- Deploy the frontend WITHOUT the marks feature first (the sheet tolerates missing tables, but the tick
-- would come back as "not available").

begin;
drop function if exists public.get_student_test_marks(uuid);
drop function if exists public.delete_class_test(uuid);
drop function if exists public.save_class_test(uuid, uuid, uuid, date, text, numeric, jsonb);
drop function if exists public.a4_class_writer_kind(uuid, uuid, uuid);
drop table if exists public.class_test_edit_log;
drop table if exists public.class_test_marks;
drop table if exists public.class_tests;
commit;

-- VERIFY: select to_regclass('public.class_tests'), to_regclass('public.class_test_marks');  -- null, null
-- notify pgrst, 'reload schema';

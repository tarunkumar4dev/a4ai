-- 49_class_test_marks.sql — marks of a class test, entered on the attendance sheet ("Attendance & Marks").
-- ADDITIVE ONLY: 3 new tables + 5 new functions. No existing table, column, function or policy is changed.
-- Written 8 Dec 2026. Local test: supabase/tests/49_class_test_marks_test.py (pgserver, never live).
--
-- MODEL
--   class_tests        one test per class (batch) + subject + day: title ("Sunday test"), max_marks ("out of").
--   class_test_marks   one row per student who has a result: marks (0..max_marks) OR absent = true.
--                      A student with no row = no marks entered yet.
--   class_test_edit_log  old → new for every changed / removed mark (who, when). No FK: survives a deleted test.
--
-- WHO CAN WRITE (save_class_test / delete_class_test, SECURITY DEFINER) — the same rule as save_class_attendance:
--   admin / owner · proctor of the batch's section · HOD of the batch's department · teacher with an active
--   teaching_assignments / timetable_slots row for that batch + subject. No future dates.
--   Unlike attendance there is NO 2-day edit window: copies are often checked days after the test. Every change
--   is logged in class_test_edit_log.
-- WHO CAN READ
--   class_tests / class_test_marks: a4_can_view_batch(test's batch) — the attendance sheet + analytics.
--   get_student_test_marks(student): a4_can_view_student — the student's report card (every subject).
--   anon: nothing. Clients can't INSERT / UPDATE / DELETE the tables directly.
--
-- HOW TO RUN: whole file in the SQL editor (one transaction), then the VERIFY block at the end, then
--   notify pgrst, 'reload schema';
-- Rollback: 49_class_test_marks_rollback.sql (DROPS the tables — every saved test mark is lost).

begin;

-- ════════════════════════════════════════════════════════════════════
-- Tables
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.class_tests (
  id           uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete cascade,
  batch_id     uuid not null references public.batches(id) on delete cascade,
  subject_id   uuid not null references public.subjects(id) on delete cascade,
  test_date    date not null,
  title        text not null default 'Class test' check (char_length(title) between 1 and 80),
  max_marks    numeric(6,2) not null check (max_marks > 0 and max_marks <= 1000),
  created_by   uuid not null,
  updated_by   uuid not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (batch_id, subject_id, test_date)
);
create index if not exists class_tests_institute_date on public.class_tests (institute_id, test_date);
create index if not exists class_tests_creator_date on public.class_tests (created_by, test_date);

create table if not exists public.class_test_marks (
  test_id    uuid not null references public.class_tests(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  marks      numeric(6,2) check (marks >= 0),
  absent     boolean not null default false,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (test_id, student_id),
  constraint class_test_marks_marks_or_absent check ((absent and marks is null) or (not absent and marks is not null))
);
create index if not exists class_test_marks_student on public.class_test_marks (student_id);

create table if not exists public.class_test_edit_log (
  id         bigint generated always as identity primary key,
  test_id    uuid not null,
  student_id uuid not null,
  old_marks  numeric(6,2),
  old_absent boolean,
  new_marks  numeric(6,2),
  new_absent boolean,
  edited_by  uuid not null,
  edited_at  timestamptz not null default now()
);
create index if not exists class_test_edit_log_test on public.class_test_edit_log (test_id);

-- ════════════════════════════════════════════════════════════════════
-- RLS + grants: read through a4_can_view_batch, write only through the functions below
-- ════════════════════════════════════════════════════════════════════
alter table public.class_tests enable row level security;
alter table public.class_test_marks enable row level security;
alter table public.class_test_edit_log enable row level security;   -- no policy: dashboard / service role only

revoke all on public.class_tests, public.class_test_marks, public.class_test_edit_log from public, anon, authenticated;
grant select on public.class_tests, public.class_test_marks to authenticated;

drop policy if exists class_tests_select on public.class_tests;
create policy class_tests_select on public.class_tests for select to authenticated
  using (public.a4_can_view_batch(batch_id));

drop policy if exists class_test_marks_select on public.class_test_marks;
create policy class_test_marks_select on public.class_test_marks for select to authenticated
  using (exists (select 1 from public.class_tests t where t.id = test_id and public.a4_can_view_batch(t.batch_id)));

-- ════════════════════════════════════════════════════════════════════
-- Internal: may the caller write marks for this batch + subject? (= save_class_attendance's role block)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.a4_class_writer_kind(p_institute_id uuid, p_batch_id uuid, p_subject_id uuid)
returns text language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_uid   uuid := auth.uid();
  v_role  text := att_caller_role(p_institute_id);
  v_batch batches%rowtype;
begin
  if v_uid is null or v_role is null then raise exception 'Permission denied'; end if;
  select * into v_batch from batches where id = p_batch_id and institute_id = p_institute_id;
  if v_batch.id is null then raise exception 'Batch not found'; end if;
  if v_role = 'admin' then return 'admin'; end if;
  if v_batch.section_id is not null and att_is_section_proctor(v_batch.section_id) then return 'proctor'; end if;
  if v_role = 'hod' and exists (select 1 from institute_members where user_id = v_uid and role = 'hod'
       and status = 'active' and department_id = v_batch.department_id) then return 'hod'; end if;
  if exists (select 1 from teaching_assignments where batch_id = p_batch_id and subject_id = p_subject_id
               and teacher_id = v_uid and is_active)
     or exists (select 1 from timetable_slots where batch_id = p_batch_id and subject_id = p_subject_id
               and teacher_id = v_uid and is_active) then return 'teacher'; end if;
  raise exception 'You are not assigned to this class';
end $$;
revoke execute on function public.a4_class_writer_kind(uuid, uuid, uuid) from public, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════
-- save_class_test: create / update the day's test and its marks
--   p_marks = [{ "student_id": uuid, "marks": number | null, "absent": bool }]
--     marks given            → stored (must be 0 .. max_marks)
--     absent = true, no marks → stored as absent
--     neither                → that student's result is removed (teacher cleared it)
--   Students not in p_marks keep what they had. Only students of the batch (a4_batch_student_ids) are accepted.
-- ════════════════════════════════════════════════════════════════════
create or replace function public.save_class_test(
  p_institute_id uuid, p_batch_id uuid, p_subject_id uuid, p_date date,
  p_title text, p_max_marks numeric, p_marks jsonb)
returns uuid language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
#variable_conflict use_column
declare
  v_uid   uuid := auth.uid();
  v_title text := coalesce(nullif(trim(coalesce(p_title, '')), ''), 'Class test');
  v_max   numeric(6,2) := round(p_max_marks, 2);
  v_tid   uuid;
  v_bad   text;
begin
  perform public.a4_class_writer_kind(p_institute_id, p_batch_id, p_subject_id);
  if p_date is null then raise exception 'Test date is required'; end if;
  if p_date > att_today_ist() then raise exception 'Cannot add marks for a future date'; end if;
  if v_max is null or v_max <= 0 or v_max > 1000 then raise exception 'Maximum marks must be between 1 and 1000'; end if;
  if char_length(v_title) > 80 then raise exception 'Test name is too long (80 characters max)'; end if;
  if p_marks is null or jsonb_typeof(p_marks) <> 'array' then raise exception 'Marks must be a list'; end if;

  create temp table if not exists _ctm_in (student_id uuid primary key, marks numeric, absent boolean, name text) on commit drop;
  truncate pg_temp._ctm_in;
  begin
    insert into pg_temp._ctm_in (student_id, marks, absent, name)
    select distinct on (x.student_id) x.student_id, round(x.marks, 2), coalesce(x.absent, false), st.name
      from jsonb_to_recordset(p_marks) as x(student_id uuid, marks numeric, absent boolean)
      join students st on st.id = x.student_id
                      and st.id in (select public.a4_batch_student_ids(p_batch_id))
     where x.student_id is not null;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Marks must be numbers';
  end;

  select coalesce(i.name, 'a student') into v_bad from pg_temp._ctm_in i
   where i.marks is not null and (i.marks < 0 or i.marks > v_max) limit 1;
  if found then
    raise exception 'Marks for % must be between 0 and %', v_bad, v_max::float8::text;
  end if;

  insert into class_tests (institute_id, batch_id, subject_id, test_date, title, max_marks, created_by, updated_by)
  values (p_institute_id, p_batch_id, p_subject_id, p_date, v_title, v_max, v_uid, v_uid)
  on conflict (batch_id, subject_id, test_date) do update
    set title = excluded.title, max_marks = excluded.max_marks, updated_by = v_uid, updated_at = now()
  returning id into v_tid;

  -- a lower "out of" must not leave older marks above it
  select coalesce(st.name, 'a student') into v_bad
    from class_test_marks m left join students st on st.id = m.student_id
   where m.test_id = v_tid and m.marks > v_max
     and not exists (select 1 from pg_temp._ctm_in i where i.student_id = m.student_id)
   limit 1;
  if found then
    raise exception 'Marks for % are above the new maximum (%)', v_bad, v_max::float8::text;
  end if;

  -- log every change (old → new), then apply it
  insert into class_test_edit_log (test_id, student_id, old_marks, old_absent, new_marks, new_absent, edited_by)
  select v_tid, i.student_id, m.marks, m.absent,
         case when i.marks is not null then i.marks end,
         case when i.marks is not null then false when i.absent then true end,
         v_uid
    from pg_temp._ctm_in i
    join class_test_marks m on m.test_id = v_tid and m.student_id = i.student_id
   where (i.marks is not null and (m.absent or m.marks is distinct from i.marks))
      or (i.marks is null and i.absent and not m.absent)
      or (i.marks is null and not i.absent);

  delete from class_test_marks m using pg_temp._ctm_in i
   where m.test_id = v_tid and m.student_id = i.student_id and i.marks is null and not i.absent;

  insert into class_test_marks (test_id, student_id, marks, absent, updated_by, updated_at)
  select v_tid, i.student_id, i.marks, i.marks is null, v_uid, now()
    from pg_temp._ctm_in i
   where i.marks is not null or i.absent
  on conflict (test_id, student_id) do update
    set marks = excluded.marks, absent = excluded.absent, updated_by = v_uid, updated_at = now()
    where class_test_marks.marks is distinct from excluded.marks or class_test_marks.absent is distinct from excluded.absent;

  return v_tid;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- delete_class_test: the teacher unticked "Test on this day" for a saved test
-- ════════════════════════════════════════════════════════════════════
create or replace function public.delete_class_test(p_test_id uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_t class_tests%rowtype;
begin
  select * into v_t from class_tests where id = p_test_id;
  if v_t.id is null then raise exception 'Test not found'; end if;
  perform public.a4_class_writer_kind(v_t.institute_id, v_t.batch_id, v_t.subject_id);
  insert into class_test_edit_log (test_id, student_id, old_marks, old_absent, new_marks, new_absent, edited_by)
  select m.test_id, m.student_id, m.marks, m.absent, null, null, auth.uid() from class_test_marks m where m.test_id = p_test_id;
  delete from class_tests where id = p_test_id;   -- marks go with it (on delete cascade)
end $$;

-- ════════════════════════════════════════════════════════════════════
-- get_student_test_marks: every class test result of one student (report card), newest first
-- ════════════════════════════════════════════════════════════════════
create or replace function public.get_student_test_marks(p_student_id uuid)
returns table (test_id uuid, test_date date, title text, max_marks numeric, marks numeric, absent boolean,
               subject_id uuid, subject_name text, batch_id uuid, batch_name text)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if auth.uid() is null or not coalesce(public.a4_can_view_student(p_student_id), false) then
    raise exception 'Permission denied';
  end if;
  return query
  select t.id, t.test_date, t.title, t.max_marks, m.marks, m.absent,
         t.subject_id, s.name::text, t.batch_id, b.name::text
    from class_test_marks m
    join class_tests t on t.id = m.test_id
    left join subjects s on s.id = t.subject_id
    left join batches b on b.id = t.batch_id
   where m.student_id = p_student_id
   order by t.test_date desc, s.name, t.title;
end $$;

revoke execute on function public.save_class_test(uuid, uuid, uuid, date, text, numeric, jsonb) from public, anon;
revoke execute on function public.delete_class_test(uuid) from public, anon;
revoke execute on function public.get_student_test_marks(uuid) from public, anon;
grant execute on function public.save_class_test(uuid, uuid, uuid, date, text, numeric, jsonb) to authenticated;
grant execute on function public.delete_class_test(uuid) to authenticated;
grant execute on function public.get_student_test_marks(uuid) to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (run after the commit; every line should say true / the expected number)
-- ════════════════════════════════════════════════════════════════════
-- select relrowsecurity from pg_class where oid in ('public.class_tests'::regclass, 'public.class_test_marks'::regclass, 'public.class_test_edit_log'::regclass);  -- 3× true
-- select count(*) from pg_policies where tablename in ('class_tests', 'class_test_marks');                                          -- 2
-- select has_table_privilege('anon', 'public.class_tests', 'select'), has_table_privilege('authenticated', 'public.class_tests', 'insert'),
--        has_table_privilege('authenticated', 'public.class_test_marks', 'update');                                              -- false, false, false
-- select has_function_privilege('anon', 'public.save_class_test(uuid,uuid,uuid,date,text,numeric,jsonb)', 'execute'),
--        has_function_privilege('authenticated', 'public.a4_class_writer_kind(uuid,uuid,uuid)', 'execute');                     -- false, false
-- select has_function_privilege('authenticated', 'public.save_class_test(uuid,uuid,uuid,date,text,numeric,jsonb)', 'execute'); -- true
-- notify pgrst, 'reload schema';

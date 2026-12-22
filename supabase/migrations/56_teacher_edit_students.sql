-- 56_teacher_edit_students.sql — a teacher can edit every detail of a student in a batch they teach.
--
-- Before: a teacher could add (teacher_add_student) and remove (teacher_remove_student) a student of their batch
-- (migration 51), but could change only the parent's name / number, and only as class teacher (stu_update). Name, roll
-- number, class, the student's own phone / email and gender stayed admin-only.
--
-- WHAT THIS DOES (additive: no existing policy, table or function is changed)
--   teacher_edit_student(student, patch) — SECURITY DEFINER. The caller must be able to manage the roster of ONE OF
--   THE STUDENT'S BATCHES (a4_can_manage_batch_roster, migration 51: admin · HOD · a teacher of the batch · the
--   section's class teacher), or be the class teacher of the student's section.
--   The change is written to the students row itself, which IS the institute's data: the admin / HOD dashboards,
--   attendance, marks and reports read that row, so there is nothing to sync.
--
--   Fields a teacher may change: name, roll_no, class_level, phone, email, parent_name, parent_phone, gender.
--   Never: institute, department, section or batch (those move a student between classes: admin / HOD only, and a
--   teacher cannot create a batch: the batches policies of 02_rls_policies.sql are untouched).
--   Only the keys that are present in the patch change; an empty text clears the field (the name cannot be empty).
--   Same checks as teacher_add_student, plus: a roll number already used by another active student of the same batch is
--   refused.
--
-- HOW TO RUN: whole file in the Supabase SQL editor (one transaction). Rollback: 56_teacher_edit_students_rollback.sql

begin;

create or replace function public.teacher_edit_student(p_student_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c_keys constant text[] := array['name','roll_no','class_level','phone','email','parent_name','parent_phone','gender'];
  v_st     students%rowtype;
  v_key    text;
  v_may    boolean;
  v_name   text;
  v_roll   text;
  v_email  text;
  v_gender text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Nothing to change' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (c_keys)) then
      raise exception 'You cannot change "%" here', left(v_key, 40) using errcode = '42501';
    end if;
    if jsonb_typeof(p_patch -> v_key) not in ('string', 'null') then
      raise exception '"%" must be text', v_key using errcode = '22023';
    end if;
  end loop;

  select * into v_st from students where id = p_student_id and is_active for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;

  v_may := exists (
             select 1 from (
               select v_st.batch_id as b union select v_st.lab_batch_id
               union select sb.batch_id from student_batches sb where sb.student_id = p_student_id) x
              where x.b is not null and public.a4_can_manage_batch_roster(x.b))
           or (v_st.section_id is not null and v_st.section_id in (select public.a4_my_proctor_section_ids()));
  if not v_may then
    raise exception 'You can edit only students of a batch you teach' using errcode = '42501';
  end if;

  if p_patch ? 'name' then
    v_name := btrim(regexp_replace(coalesce(p_patch ->> 'name', ''), '[[:cntrl:]]', '', 'g'));
    if v_name = '' then raise exception 'Student name is required' using errcode = '22023'; end if;
    if length(v_name) > 120 then raise exception 'Name is longer than 120 characters' using errcode = '22023'; end if;
  end if;
  if p_patch ? 'email' then
    v_email := nullif(btrim(coalesce(p_patch ->> 'email', '')), '');
    if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      raise exception 'Email "%" is not valid', left(v_email, 60) using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'gender' then
    v_gender := nullif(lower(btrim(coalesce(p_patch ->> 'gender', ''))), '');
    if v_gender is not null and v_gender not in ('male', 'female', 'other') then
      raise exception 'Gender must be male, female or other' using errcode = '22023';
    end if;
  end if;
  if greatest(length(coalesce(p_patch ->> 'roll_no', '')), length(coalesce(p_patch ->> 'class_level', '')),
              length(coalesce(p_patch ->> 'parent_name', '')), length(coalesce(p_patch ->> 'parent_phone', '')),
              length(coalesce(p_patch ->> 'phone', ''))) > 200 then
    raise exception 'A field is longer than 200 characters' using errcode = '22023';
  end if;

  if p_patch ? 'roll_no' then
    v_roll := nullif(btrim(coalesce(p_patch ->> 'roll_no', '')), '');
    if v_roll is not null and exists (
         select 1 from students o
          where o.id <> p_student_id and o.is_active
            and lower(btrim(o.roll_no)) = lower(v_roll)
            and (   (o.batch_id is not null and o.batch_id in (v_st.batch_id, v_st.lab_batch_id))
                 or (o.lab_batch_id is not null and o.lab_batch_id in (v_st.batch_id, v_st.lab_batch_id))
                 or exists (select 1 from student_batches a join student_batches b on b.batch_id = a.batch_id
                             where a.student_id = o.id and b.student_id = p_student_id))) then
      raise exception 'Roll number % is already used in this batch', v_roll using errcode = '23505';
    end if;
  end if;

  update students set
    name         = case when p_patch ? 'name'         then v_name                                                   else name         end,
    roll_no      = case when p_patch ? 'roll_no'      then v_roll                                                   else roll_no      end,
    class_level  = case when p_patch ? 'class_level'  then nullif(btrim(coalesce(p_patch ->> 'class_level', '')), '')  else class_level  end,
    phone        = case when p_patch ? 'phone'        then nullif(btrim(coalesce(p_patch ->> 'phone', '')), '')        else phone        end,
    email        = case when p_patch ? 'email'        then v_email                                                  else email        end,
    parent_name  = case when p_patch ? 'parent_name'  then nullif(btrim(coalesce(p_patch ->> 'parent_name', '')), '')  else parent_name  end,
    parent_phone = case when p_patch ? 'parent_phone' then nullif(btrim(coalesce(p_patch ->> 'parent_phone', '')), '') else parent_phone end,
    gender       = case when p_patch ? 'gender'       then v_gender                                                 else gender       end,
    updated_at   = now()
  where id = p_student_id
  returning * into v_st;

  return jsonb_build_object('student_id', v_st.id, 'name', v_st.name, 'roll_no', v_st.roll_no,
    'class_level', v_st.class_level, 'phone', v_st.phone, 'email', v_st.email, 'parent_name', v_st.parent_name,
    'parent_phone', v_st.parent_phone, 'gender', v_st.gender);
end $$;

revoke execute on function public.teacher_edit_student(uuid, jsonb) from public, anon;
grant  execute on function public.teacher_edit_student(uuid, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (read-only, run after)
-- ════════════════════════════════════════════════════════════════════
-- 1) the function exists and anon cannot call it (expect 1 row, anon_can = false):
-- select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.proname = 'teacher_edit_student';
-- 2) a teacher cannot create a batch (expect 0 rows for a teacher who is neither admin nor HOD):
-- select policyname from pg_policies where tablename = 'batches' and cmd = 'INSERT';   -- batch_insert: admin / HOD only
-- 3) as a teacher (app): Students tab → a student of your batch → Edit details → change the roll number → Save;
--    the institute dashboard shows the new roll number after a refresh.

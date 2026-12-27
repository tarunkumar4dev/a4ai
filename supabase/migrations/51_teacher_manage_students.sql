-- 51_teacher_manage_students.sql — teachers can add a student to a batch they teach, and remove one from it.
--
-- Before: only an institute admin (and a HOD for their department) could add students (stu_insert) and only an admin
-- could delete them (stu_delete); student_batches writes were admin-only. A teacher saw no Add / Remove at all.
--
-- WHAT THIS DOES (additive: no existing policy, table or function is changed)
--   A. a4_can_manage_batch_roster(batch) — may the caller change this batch's student list?
--      admin of the institute · HOD of the batch's department · a teacher of the batch (a4_my_teaching_batch_ids)
--      · the class teacher (proctor) of the batch's section. The same batches the teacher's Students tab shows
--      (src/hooks/useMyScope.ts).
--   B. teacher_add_student(batch, name, …) — SECURITY DEFINER, checks A. Same validation as bulk_add_students,
--      refuses a roll number already active in the batch, creates the student in the batch's institute / department
--      / section (a lab batch becomes lab_batch_id), and an 8-character crypto-random access code (same alphabet as
--      generate_student_access_codes). ≤ 60 new students per batch per 10 minutes.
--   C. teacher_remove_student(student, batch) — SECURITY DEFINER, checks A. Takes the student out of THAT batch only
--      (their other batches are untouched; a new main / lab batch is picked like set_student_batches). A student left
--      in no batch is DEACTIVATED (is_active = false, access codes off): they disappear from every list and roster,
--      but attendance, marks and submissions are kept. Only the admin's Delete still removes a student for good.
--
-- HOW TO RUN: whole file in the Supabase SQL editor (one transaction). Rollback: 51_teacher_manage_students_rollback.sql

begin;

-- ════════════════════════════════════════════════════════════════════
-- A. Who may change a batch's student list
-- ════════════════════════════════════════════════════════════════════
create or replace function public.a4_can_manage_batch_roster(p_batch_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from batches b
     where b.id = p_batch_id
       and coalesce(b.is_active, true)
       and (   b.institute_id in (select public.a4_my_admin_inst_ids())
            or (b.department_id is not null and public.a4_can_manage_dept(b.department_id))
            or b.id in (select public.a4_my_teaching_batch_ids())
            or (b.section_id is not null and b.section_id in (select public.a4_my_proctor_section_ids()))));
$$;

revoke execute on function public.a4_can_manage_batch_roster(uuid) from public, anon;
grant  execute on function public.a4_can_manage_batch_roster(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════
-- B. Add a student to a batch I teach
-- ════════════════════════════════════════════════════════════════════
create or replace function public.teacher_add_student(
  p_batch_id     uuid,
  p_name         text,
  p_roll_no      text default null,
  p_class_level  text default null,
  p_parent_name  text default null,
  p_parent_phone text default null,
  p_phone        text default null,
  p_email        text default null,
  p_gender       text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_batch   batches%rowtype;
  v_name    text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'));
  v_roll    text := nullif(btrim(coalesce(p_roll_no, '')), '');
  v_email   text := nullif(btrim(coalesce(p_email, '')), '');
  v_gender  text := nullif(lower(btrim(coalesce(p_gender, ''))), '');
  v_recent  int;
  v_id      uuid;
  v_code    varchar(8);
  v_bytes   bytea;
  c_alpha   constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- 32 chars → byte % 32 is uniform
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_batch_id is null or not public.a4_can_manage_batch_roster(p_batch_id) then
    raise exception 'You can add students only to a batch you teach' using errcode = '42501';
  end if;
  select * into v_batch from batches where id = p_batch_id;

  if v_name = '' then raise exception 'Student name is required' using errcode = '22023'; end if;
  if length(v_name) > 120 then raise exception 'Name is longer than 120 characters' using errcode = '22023'; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Email "%" is not valid', left(v_email, 60) using errcode = '22023';
  end if;
  if greatest(length(coalesce(p_roll_no, '')), length(coalesce(p_class_level, '')), length(coalesce(p_parent_name, '')),
              length(coalesce(p_parent_phone, '')), length(coalesce(p_phone, ''))) > 200 then
    raise exception 'A field is longer than 200 characters' using errcode = '22023';
  end if;
  if v_gender is not null and v_gender not in ('male', 'female', 'other') then
    v_gender := null;
  end if;

  -- One add per batch at a time; ≤ 60 new students in this batch per 10 minutes.
  perform pg_advisory_xact_lock(hashtextextended('a4_teacher_add_student:' || p_batch_id::text, 0));
  select count(*) into v_recent from students st
   where st.created_at > now() - interval '10 minutes'
     and p_batch_id in (st.batch_id, st.lab_batch_id);
  if v_recent >= 60 then
    raise exception 'Too many students were added to this batch just now. Wait a few minutes.' using errcode = '54000';
  end if;

  if v_roll is not null and exists (
       select 1 from students st
        where st.is_active
          and lower(btrim(st.roll_no)) = lower(v_roll)
          and (p_batch_id in (st.batch_id, st.lab_batch_id)
               or exists (select 1 from student_batches sb where sb.student_id = st.id and sb.batch_id = p_batch_id))) then
    raise exception 'Roll number % is already used in this batch', v_roll using errcode = '23505';
  end if;

  insert into students (institute_id, department_id, section_id, batch_id, lab_batch_id, name, roll_no, class_level,
                        parent_name, parent_phone, phone, email, gender, is_active)
  values (v_batch.institute_id, v_batch.department_id, v_batch.section_id,
          case when coalesce(v_batch.is_lab, false) then null else p_batch_id end,
          case when coalesce(v_batch.is_lab, false) then p_batch_id else null end,
          v_name, v_roll,
          coalesce(nullif(btrim(coalesce(p_class_level, '')), ''), v_batch.class_level),
          nullif(btrim(coalesce(p_parent_name, '')), ''), nullif(btrim(coalesce(p_parent_phone, '')), ''),
          nullif(btrim(coalesce(p_phone, '')), ''), v_email, v_gender, true)
  returning id into v_id;
  -- student_batches gets the row from the a4_sync_student_batches trigger (33_student_batches.sql)

  loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := '';
    for i in 0..7 loop
      v_code := v_code || substr(c_alpha, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from student_access_codes where access_code = v_code);
  end loop;
  insert into student_access_codes (student_id, access_code, batch_id, institute_id)
  values (v_id, v_code, p_batch_id, v_batch.institute_id);

  return jsonb_build_object('student_id', v_id, 'access_code', v_code);
end $$;

revoke execute on function public.teacher_add_student(uuid, text, text, text, text, text, text, text, text) from public, anon;
grant  execute on function public.teacher_add_student(uuid, text, text, text, text, text, text, text, text) to authenticated;

-- ════════════════════════════════════════════════════════════════════
-- C. Remove a student from a batch I teach
-- ════════════════════════════════════════════════════════════════════
create or replace function public.teacher_remove_student(p_student_id uuid, p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_st   students%rowtype;
  v_left int;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_batch_id is null or not public.a4_can_manage_batch_roster(p_batch_id) then
    raise exception 'You can remove students only from a batch you teach' using errcode = '42501';
  end if;

  select * into v_st from students where id = p_student_id for update;
  if not found
     or (p_batch_id is distinct from v_st.batch_id and p_batch_id is distinct from v_st.lab_batch_id
         and not exists (select 1 from student_batches sb where sb.student_id = p_student_id and sb.batch_id = p_batch_id)) then
    raise exception 'This student is not in this batch' using errcode = 'P0002';
  end if;

  -- out of this batch (the sync trigger drops the mirrored row when batch_id / lab_batch_id is cleared)
  update students set batch_id = null     where id = p_student_id and batch_id     = p_batch_id;
  update students set lab_batch_id = null where id = p_student_id and lab_batch_id = p_batch_id;
  delete from student_batches where student_id = p_student_id and batch_id = p_batch_id;

  -- a main / lab batch from the remaining memberships (oldest first; same rule as set_student_batches)
  update students st set batch_id = (
    select sb.batch_id from student_batches sb join batches b on b.id = sb.batch_id
     where sb.student_id = st.id and not coalesce(b.is_lab, false) and coalesce(b.is_active, true)
     order by sb.assigned_at, sb.batch_id limit 1)
   where st.id = p_student_id and st.batch_id is null;
  update students st set lab_batch_id = (
    select sb.batch_id from student_batches sb join batches b on b.id = sb.batch_id
     where sb.student_id = st.id and coalesce(b.is_lab, false) and coalesce(b.is_active, true)
       and sb.batch_id is distinct from st.batch_id
     order by sb.assigned_at, sb.batch_id limit 1)
   where st.id = p_student_id and st.lab_batch_id is null;

  select count(*) into v_left from student_batches where student_id = p_student_id;
  if v_left = 0 then
    -- in no batch any more: hidden everywhere, history kept (only the admin's Delete removes a student for good)
    update students set is_active = false, updated_at = now() where id = p_student_id;
    update student_access_codes set is_active = false where student_id = p_student_id;
  end if;

  return jsonb_build_object('removed', true, 'deactivated', v_left = 0, 'other_batches', v_left);
end $$;

revoke execute on function public.teacher_remove_student(uuid, uuid) from public, anon;
grant  execute on function public.teacher_remove_student(uuid, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (read-only, run after)
-- ════════════════════════════════════════════════════════════════════
-- 1) functions exist, not callable by anon (expect 3 rows, anon_can = false):
-- select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public'
--    and p.proname in ('a4_can_manage_batch_roster', 'teacher_add_student', 'teacher_remove_student');
-- 2) as a teacher (app): Students tab → Add Student into a batch you teach → appears with an 8-letter code;
--    Remove from batch → gone from the list; the institute dashboard can still see the deactivated row.

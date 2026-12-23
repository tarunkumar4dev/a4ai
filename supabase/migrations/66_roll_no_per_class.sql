-- 66_roll_no_per_class.sql — a roll number is unique inside a class, not across the whole institute.
--
-- Why: live has a hand-made index (in no migration) students_unique_roll_active = unique (institute_id, roll_no)
-- for active students. Roll numbers start again at 1 in every class, so a new class's roll 1, 2, 3 collided with
-- another class's, and bulk_add_students reported each such row as "Duplicate: this student already exists".
-- 23 Dec 2026, Brain Train Academy: 11 new students for a new class refused (none of them existed; Class 12
-- (Commerce) already held roll 2-12 and an unassigned student roll 1). The app's own checks (51, 56) were already
-- "per batch"; only this index was institute-wide.
--
-- What changes:
--   * students_unique_roll_per_class (new): unique (institute_id, class, lower(btrim(roll_no))) for active students
--     with a roll number. class = the student's section when it has one (MSIT-style ECE → ECE-2), else its
--     department (the "class" of the Class → Subject → Batch model), else one shared "no class" scope per institute.
--     "12" and " 12 " and "A1" / "a1" are the same roll number.
--   * students_unique_roll_active (old, institute-wide) is dropped.
--   * bulk_add_students: a clash on the new index names who has the roll number —
--     "Roll no 5 is already used by Asha in Class 12 (Commerce)" — instead of the generic duplicate message.
--     Everything else is 33's body unchanged (live = 33, compared 23 Dec 2026).
-- Not changed: the teacher add / edit RPCs (51, 56) keep their per-batch check; the new index is stricter than that
-- inside a class, which is what a roll register is. Nothing in the app looks students up by roll number alone.
--
-- One transaction. It stops before changing anything if active students already share a roll number in one class
-- (live 23 Dec: 0). Re-runnable. Rollback: 66_roll_no_per_class_rollback.sql. Test: supabase/tests/66_roll_no_per_class_test.py
-- After it: notify pgrst, 'reload schema';

begin;

do $$
declare v_n int;
begin
  select count(*) into v_n from (
    select 1 from public.students
     where is_active = true and roll_no is not null and btrim(roll_no) <> ''
     group by institute_id, coalesce(section_id, department_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(roll_no))
    having count(*) > 1) d;
  if v_n > 0 then
    raise exception '66: % roll number(s) are used twice in the same class. Nothing was changed. List them with the first query of the VERIFY block, fix them, then run 66 again.', v_n;
  end if;
end $$;

create unique index if not exists students_unique_roll_per_class on public.students
  (institute_id, (coalesce(section_id, department_id, '00000000-0000-0000-0000-000000000000'::uuid)), (lower(btrim(roll_no))))
  where is_active = true and roll_no is not null and btrim(roll_no) <> '';

drop index if exists public.students_unique_roll_active;

create or replace function public.bulk_add_students(p_institute_id uuid, p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  r          jsonb;
  v_row      int;
  v_name     text;
  v_email    text;
  v_dept     uuid;
  v_sec      uuid;
  v_batch    uuid;
  v_lab      uuid;
  v_ids      uuid[];
  v_id       uuid;
  v_bad      text;
  v_recent   int;
  v_created  int := 0;
  v_failed   int := 0;
  v_results  jsonb := '[]'::jsonb;
  v_state    text;
  v_msg      text;
  v_con      text;
  v_hit      text;
begin
  if p_institute_id is null or p_institute_id not in (select public.a4_my_admin_inst_ids()) then
    raise exception 'Only an institute admin can bulk-upload students' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 500 then
    raise exception 'Between 1 and 500 rows per upload (got %)', jsonb_array_length(p_rows) using errcode = '22023';
  end if;

  -- One upload per institute at a time; ≤ 2500 new students per institute per minute (5 full uploads).
  perform pg_advisory_xact_lock(hashtextextended('a4_bulk_add_students:' || p_institute_id::text, 0));
  select count(*) into v_recent from students
  where institute_id = p_institute_id and created_at > now() - interval '1 minute';
  if v_recent + jsonb_array_length(p_rows) > 2500 then
    raise exception 'Too many uploads in the last minute. Wait a minute and try again.' using errcode = '54000';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_row := case when coalesce(r->>'row', '') ~ '^[0-9]{1,6}$' then (r->>'row')::int else 0 end;
    begin  -- sub-transaction: this row's student + batches, or nothing
      if jsonb_typeof(r) <> 'object' then
        raise exception 'Row is not an object';
      end if;

      v_name := btrim(regexp_replace(coalesce(r->>'name', ''), '[[:cntrl:]]', '', 'g'));
      if v_name = '' then raise exception 'Student name is required'; end if;
      if length(v_name) > 120 then raise exception 'Name is longer than 120 characters'; end if;

      v_email := nullif(btrim(coalesce(r->>'email', '')), '');
      if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
        raise exception 'Email "%" is not valid', left(v_email, 60);
      end if;

      v_bad := (select string_agg(k, ', ') from unnest(array['roll_no','class_level','parent_name','parent_phone','phone']) k
                where length(coalesce(r->>k, '')) > 200);
      if v_bad is not null then raise exception 'Too long (max 200 characters): %', v_bad; end if;

      v_dept  := nullif(r->>'department_id', '')::uuid;
      v_sec   := nullif(r->>'section_id', '')::uuid;
      v_batch := nullif(r->>'batch_id', '')::uuid;
      v_lab   := nullif(r->>'lab_batch_id', '')::uuid;
      v_ids   := coalesce(array(select distinct x::uuid from jsonb_array_elements_text(
                   case when jsonb_typeof(r->'batch_ids') = 'array' then r->'batch_ids' else '[]'::jsonb end) x), '{}');
      if cardinality(v_ids) > 20 then raise exception 'At most 20 batches per student'; end if;

      if v_dept is not null and not exists (select 1 from departments d where d.id = v_dept and d.institute_id = p_institute_id) then
        raise exception 'Department not found in this institute';
      end if;
      if v_sec is not null and not exists (select 1 from sections s where s.id = v_sec
                                              and (v_dept is null or s.department_id = v_dept)
                                              and s.department_id in (select id from departments where institute_id = p_institute_id)) then
        raise exception 'Section not found in this department';
      end if;
      if exists (select 1 from unnest(v_ids || array_remove(array[v_batch, v_lab], null)) bid
                 where not exists (select 1 from batches b where b.id = bid and b.institute_id = p_institute_id and coalesce(b.is_active, true))) then
        raise exception 'A batch was not found in this institute (or is inactive)';
      end if;
      if v_dept is not null and exists (select 1 from batches b where b.id = any (v_ids || array_remove(array[v_batch, v_lab], null))
                                          and b.department_id is not null and b.department_id <> v_dept) then
        raise exception 'A batch belongs to another department';
      end if;
      if v_lab is not null and v_sec is not null and exists (select 1 from batches b where b.id = v_lab
                                                                and b.section_id is not null and b.section_id <> v_sec) then
        raise exception 'Lab batch belongs to another section';
      end if;

      insert into students (institute_id, name, roll_no, class_level, parent_name, parent_phone, phone, email,
                            department_id, section_id, batch_id, lab_batch_id, is_active)
      values (p_institute_id, v_name,
              nullif(btrim(r->>'roll_no'), ''), nullif(btrim(r->>'class_level'), ''),
              nullif(btrim(r->>'parent_name'), ''), nullif(btrim(r->>'parent_phone'), ''),
              nullif(btrim(r->>'phone'), ''), v_email,
              v_dept, v_sec, v_batch, v_lab, true)
      returning id into v_id;

      -- main + lab are mirrored by the sync trigger; add the extra batches
      insert into student_batches (student_id, batch_id)
      select v_id, bid from unnest(v_ids) bid
      on conflict (student_id, batch_id) do nothing;

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_object('row', v_row, 'ok', true, 'student_id', v_id);
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_con = constraint_name;
      v_failed := v_failed + 1;
      v_hit := null;
      if v_state = '23505' and v_con = 'students_unique_roll_per_class' then
        -- name who already has this roll number in the class (an earlier row of this upload, or an existing student)
        select format('Roll no %s is already used by %s%s', btrim(r->>'roll_no'), left(o.name, 60),
                      coalesce(' in ' || coalesce(sec.name, d.name), ' (no class)'))
          into v_hit
          from students o
          left join sections sec on sec.id = o.section_id
          left join departments d on d.id = o.department_id
         where o.institute_id = p_institute_id and o.is_active = true
           and coalesce(o.section_id, o.department_id, '00000000-0000-0000-0000-000000000000'::uuid)
               = coalesce(v_sec, v_dept, '00000000-0000-0000-0000-000000000000'::uuid)
           and lower(btrim(o.roll_no)) = lower(btrim(r->>'roll_no'))
         limit 1;
        v_hit := coalesce(v_hit, format('Roll no %s is already used in this class', btrim(r->>'roll_no')));
      end if;
      v_results := v_results || jsonb_build_object('row', v_row, 'ok', false, 'error',
        case
          when v_hit is not null then v_hit
          when v_state = 'P0001' then v_msg                                   -- our own checks above
          when v_state = '22P02' then 'Invalid id in the row'
          when v_state = '23505' then 'Duplicate: this student already exists'
          when v_state = '23503' then 'A linked department/section/batch no longer exists'
          when v_state = '23514' then 'Student and batch must belong to the same institute'
          when v_state = '42501' then 'Permission denied for this department or batch'
          else 'Database error (' || v_state || ')'
        end);
    end;
  end loop;

  return jsonb_build_object('created', v_created, 'failed', v_failed, 'results', v_results);
end $$;

revoke execute on function public.bulk_add_students(uuid, jsonb) from public, anon;
grant  execute on function public.bulk_add_students(uuid, jsonb) to authenticated;

commit;

-- ═══ VERIFY (read-only) ═══════════════════════════════════════════════════════════════════════════════════════
-- -- roll numbers used twice in one class (must be empty; also the list to fix if 66 stopped)
-- select s.institute_id, coalesce(sec.name, d.name, '(no class)') as class, lower(btrim(s.roll_no)) as roll,
--        count(*), string_agg(s.name, ', ') as students
--   from students s left join sections sec on sec.id = s.section_id left join departments d on d.id = s.department_id
--  where s.is_active and nullif(btrim(s.roll_no), '') is not null
--  group by 1, 2, 3, coalesce(s.section_id, s.department_id) having count(*) > 1;
--
-- select 'new index'  as check, exists (select 1 from pg_indexes where indexname = 'students_unique_roll_per_class')
-- union all select 'old index gone', not exists (select 1 from pg_indexes where indexname = 'students_unique_roll_active')
-- union all select 'bulk names the clash', position('students_unique_roll_per_class' in
--                  pg_get_functiondef('public.bulk_add_students(uuid,jsonb)'::regprocedure)) > 0
-- union all select 'anon cannot bulk add', not has_function_privilege('anon', 'public.bulk_add_students(uuid, jsonb)', 'execute');
-- -- all four: true

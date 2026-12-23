-- 66_roll_no_per_class_rollback.sql — back to the institute-wide roll number index and 33's bulk_add_students.
--
-- Stops before changing anything if, since 66, two active students of one institute got the same roll number in
-- different classes (the old index can't be rebuilt then): renumber them first, or keep 66.
-- After it: notify pgrst, 'reload schema';

begin;

do $$
declare v_n int;
begin
  select count(*) into v_n from (
    select 1 from public.students
     where is_active = true and roll_no is not null
     group by institute_id, roll_no
    having count(*) > 1) d;
  if v_n > 0 then
    raise exception '66 rollback: % roll number(s) now repeat across classes of one institute; the old institute-wide index cannot be rebuilt. Nothing was changed.', v_n;
  end if;
end $$;

create unique index if not exists students_unique_roll_active on public.students (institute_id, roll_no)
  where ((is_active = true) and (roll_no is not null));

drop index if exists public.students_unique_roll_per_class;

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
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      v_failed := v_failed + 1;
      v_results := v_results || jsonb_build_object('row', v_row, 'ok', false, 'error',
        case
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

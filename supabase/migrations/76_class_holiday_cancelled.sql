-- 76_class_holiday_cancelled.sql — a teacher can mark a class as Holiday or Cancelled instead of taking attendance.
--
-- Such a class is not counted for anyone: its marks leave attendance_records (so every report, including the ones that
-- count records without looking at the session, drops it from the total) and are kept in class_sessions.voided_marks,
-- which "Undo" puts back. Saving attendance on the class again also makes it a held class.
--
-- Run once in the Supabase SQL editor, then:  notify pgrst, 'reload schema';
-- Rollback: 76_class_holiday_cancelled_rollback.sql
-- The replaced function bodies are the live ones (dumped 31 Dec) with the lines marked "76" changed.

begin;

alter table public.class_sessions drop constraint if exists class_sessions_status_check;
alter table public.class_sessions add constraint class_sessions_status_check
  check (status = any (array['scheduled', 'conducted', 'cancelled', 'holiday']));
alter table public.class_sessions add column if not exists status_note text;
alter table public.class_sessions add column if not exists voided_marks jsonb;

-- ── p_status: 'holiday' | 'cancelled' | 'held' (Undo) ──
-- Who and until when: the same rule as saving attendance (a4_class_writer_kind + att_edit_window_days).
create or replace function public.set_class_status(
  p_institute_id uuid, p_batch_id uuid, p_subject_id uuid, p_date date, p_status text,
  p_timetable_slot_id uuid default null, p_session_id uuid default null, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
#variable_conflict use_column
declare
  v_uid     uuid := auth.uid();
  v_kind    text;
  v_win     int;
  v_today   date := att_today_ist();
  v_note    text := nullif(left(trim(coalesce(p_note, '')), 120), '');
  v_s       class_sessions%rowtype;
  v_teacher uuid;
begin
  v_kind := public.a4_class_writer_kind(p_institute_id, p_batch_id, p_subject_id);
  if p_status is null or p_status not in ('holiday', 'cancelled', 'held') then raise exception 'Unknown class status'; end if;
  if p_date is null then raise exception 'Date is required'; end if;
  if p_date > v_today then raise exception 'Cannot change a future date'; end if;
  v_win := att_edit_window_days(v_kind);
  if v_win is not null and p_date < v_today - v_win then
    raise exception 'Edit window closed (% days). %', v_win,
      case when v_kind = 'teacher' then 'Ask your class teacher (proctor).' else 'Ask your HOD or admin.' end;
  end if;

  -- two people (or two taps) on the same class wait for each other
  perform pg_advisory_xact_lock(hashtextextended(p_batch_id::text || p_subject_id::text || p_date::text, 76));

  -- find the class the way save_class_attendance does
  if p_session_id is not null then
    select * into v_s from class_sessions
     where id = p_session_id and batch_id = p_batch_id and subject_id = p_subject_id and session_date = p_date;
  end if;
  if v_s.id is null and p_timetable_slot_id is not null then
    select * into v_s from class_sessions
     where timetable_slot_id = p_timetable_slot_id and session_date = p_date
       and batch_id = p_batch_id and subject_id = p_subject_id;
  end if;
  if v_s.id is null then
    select * into v_s from class_sessions
     where batch_id = p_batch_id and subject_id = p_subject_id and session_date = p_date
     order by (coalesce(status, '') in ('holiday', 'cancelled')), (teacher_id = v_uid) desc nulls last, created_at
     limit 1;
  end if;

  if p_status = 'held' then                                   -- Undo
    if v_s.id is null or v_s.status not in ('holiday', 'cancelled') then return v_s.id; end if;
    if v_s.voided_marks is null then
      update class_sessions set status = 'scheduled', status_note = null, marked_by = null, marked_at = null
       where id = v_s.id;
    else
      insert into attendance_records (institute_id, session_id, student_id, status, marked_by, marked_at)
      select v_s.institute_id, v_s.id, x.student_id, x.status, x.marked_by, x.marked_at
        from jsonb_to_recordset(v_s.voided_marks) as x(student_id uuid, status text, marked_by uuid, marked_at timestamptz)
        join students st on st.id = x.student_id
      on conflict (session_id, student_id) do nothing;
      update class_sessions set status = 'conducted', status_note = null, voided_marks = null,
             marked_by = v_uid, marked_at = now()
       where id = v_s.id;
    end if;
    return v_s.id;
  end if;

  if v_s.id is null then
    v_teacher := coalesce(
      (select teacher_id from timetable_slots
        where id = p_timetable_slot_id and batch_id = p_batch_id and subject_id = p_subject_id),
      (select teacher_id from teaching_assignments
        where batch_id = p_batch_id and subject_id = p_subject_id and is_active
        order by (teacher_id = v_uid) desc, created_at limit 1),
      v_uid);
    insert into class_sessions (institute_id, timetable_slot_id, batch_id, subject_id, teacher_id,
                                session_date, status, status_note, marked_by, marked_at, created_at)
    values (p_institute_id,
            (select id from timetable_slots
              where id = p_timetable_slot_id and batch_id = p_batch_id and subject_id = p_subject_id),
            p_batch_id, p_subject_id, v_teacher, p_date, p_status, v_note, v_uid, now(), now())
    returning * into v_s;
    return v_s.id;
  end if;

  update class_sessions
     set status = p_status, status_note = v_note, marked_by = v_uid, marked_at = now(),
         -- switching holiday <-> cancelled finds no records: keep what was kept the first time
         voided_marks = coalesce(
           (select jsonb_agg(jsonb_build_object('student_id', ar.student_id, 'status', ar.status,
                                                'marked_by', ar.marked_by, 'marked_at', ar.marked_at))
              from attendance_records ar where ar.session_id = v_s.id),
           voided_marks)
   where id = v_s.id;
  delete from attendance_records where session_id = v_s.id;
  return v_s.id;
end $$;

revoke execute on function public.set_class_status(uuid, uuid, uuid, date, text, uuid, uuid, text) from public, anon;
grant execute on function public.set_class_status(uuid, uuid, uuid, date, text, uuid, uuid, text) to authenticated;

-- ── existing functions ──
CREATE OR REPLACE FUNCTION public.save_class_attendance(p_institute_id uuid, p_batch_id uuid, p_subject_id uuid, p_date date, p_timetable_slot_id uuid, p_session_id uuid, p_records jsonb, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_uid     UUID := auth.uid();
  v_role    TEXT := att_caller_role(p_institute_id);
  v_batch   batches%ROWTYPE;
  v_kind    TEXT;
  v_win     INT;
  v_sid     UUID;
  v_teacher UUID;
  v_today   DATE := att_today_ist();
  v_trigger BOOLEAN;
  v_changed INT := 0;
  v_reason  TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_role IS NULL THEN RAISE EXCEPTION 'Permission denied'; END IF;

  SELECT * INTO v_batch FROM batches WHERE id = p_batch_id AND institute_id = p_institute_id;
  IF v_batch.id IS NULL THEN RAISE EXCEPTION 'Batch not found'; END IF;

  -- who is saving? (most powerful role wins)
  IF v_role = 'admin' THEN
    v_kind := 'admin';
  ELSIF v_batch.section_id IS NOT NULL AND att_is_section_proctor(v_batch.section_id) THEN
    v_kind := 'proctor';
  ELSIF v_role = 'hod' AND EXISTS (SELECT 1 FROM institute_members WHERE user_id = v_uid AND role = 'hod'
          AND status = 'active' AND department_id = v_batch.department_id) THEN
    v_kind := 'hod';
  ELSIF EXISTS (SELECT 1 FROM teaching_assignments WHERE batch_id = p_batch_id AND subject_id = p_subject_id
                  AND teacher_id = v_uid AND is_active)
     OR EXISTS (SELECT 1 FROM timetable_slots WHERE batch_id = p_batch_id AND subject_id = p_subject_id
                  AND teacher_id = v_uid AND is_active) THEN
    v_kind := 'teacher';
  ELSE
    RAISE EXCEPTION 'You are not assigned to this class';
  END IF;

  IF p_date > v_today THEN RAISE EXCEPTION 'Cannot mark attendance for a future date'; END IF;
  v_win := att_edit_window_days(v_kind);
  IF v_win IS NOT NULL AND p_date < v_today - v_win THEN
    RAISE EXCEPTION 'Edit window closed (% days). %', v_win,
      CASE WHEN v_kind = 'teacher' THEN 'Ask your class teacher (proctor).' ELSE 'Ask your HOD or admin.' END;
  END IF;

  -- find the session
  IF p_session_id IS NOT NULL THEN
    SELECT id INTO v_sid FROM class_sessions
     WHERE id = p_session_id AND batch_id = p_batch_id AND subject_id = p_subject_id;
  END IF;
  IF v_sid IS NULL AND p_timetable_slot_id IS NOT NULL THEN
    SELECT id INTO v_sid FROM class_sessions
     WHERE timetable_slot_id = p_timetable_slot_id AND session_date = p_date;
  END IF;
  IF v_sid IS NULL THEN
    SELECT id INTO v_sid FROM class_sessions
     WHERE batch_id = p_batch_id AND subject_id = p_subject_id AND session_date = p_date
     -- 76: a holiday / cancelled session is used too (a second one would break the unique index); live ones first
     ORDER BY (COALESCE(status, '') IN ('holiday', 'cancelled')), (teacher_id = v_uid) DESC NULLS LAST, created_at
     LIMIT 1;
  END IF;

  IF v_sid IS NULL THEN
    -- class belongs to the subject teacher even if the proctor marks it
    v_teacher := COALESCE(
      (SELECT teacher_id FROM timetable_slots WHERE id = p_timetable_slot_id),
      (SELECT teacher_id FROM teaching_assignments
        WHERE batch_id = p_batch_id AND subject_id = p_subject_id AND is_active
        ORDER BY (teacher_id = v_uid) DESC, created_at LIMIT 1),
      v_uid);
    INSERT INTO class_sessions (institute_id, timetable_slot_id, batch_id, subject_id, teacher_id,
                                session_date, status, marked_by, marked_at, created_at)
    VALUES (p_institute_id, p_timetable_slot_id, p_batch_id, p_subject_id, v_teacher,
            p_date, 'conducted', v_uid, now(), now())
    RETURNING id INTO v_sid;
  ELSE
    -- 76: saving marks means the class was held: the holiday / cancelled mark and its kept marks are dropped
    UPDATE class_sessions SET status = 'conducted', marked_by = v_uid, marked_at = now(),
           status_note = NULL, voided_marks = NULL WHERE id = v_sid;
  END IF;

  -- incoming marks (only students of this batch, only valid statuses)
  CREATE TEMP TABLE IF NOT EXISTS _att_in (student_id UUID PRIMARY KEY, status TEXT) ON COMMIT DROP;
  TRUNCATE pg_temp._att_in;
  INSERT INTO pg_temp._att_in (student_id, status)
  SELECT DISTINCT ON (x.student_id) x.student_id, x.status
    FROM jsonb_to_recordset(p_records) AS x(student_id UUID, status TEXT)
    JOIN students st ON st.id = x.student_id
                    AND st.id IN (SELECT public.a4_batch_student_ids(p_batch_id))   -- 34: was st.batch_id = p_batch_id
   WHERE x.status IN ('present', 'absent', 'leave');

  -- audit: is there already a trigger on attendance_records that writes attendance_edit_log?
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE t.tgrelid = 'public.attendance_records'::regclass AND NOT t.tgisinternal
       AND p.prosrc ILIKE '%attendance_edit_log%'
  ) INTO v_trigger;

  IF NOT v_trigger THEN
    INSERT INTO attendance_edit_log (institute_id, session_id, student_id, old_status, new_status,
                                     edited_by, edited_at, reason)
    SELECT p_institute_id, v_sid, i.student_id, ar.status, i.status, v_uid, now(), v_reason
      FROM pg_temp._att_in i
      JOIN attendance_records ar ON ar.session_id = v_sid AND ar.student_id = i.student_id
     WHERE ar.status IS DISTINCT FROM i.status;
  END IF;

  -- changed marks
  UPDATE attendance_records ar
     SET status = i.status, marked_by = v_uid, marked_at = now()
    FROM pg_temp._att_in i
   WHERE ar.session_id = v_sid AND ar.student_id = i.student_id
     AND ar.status IS DISTINCT FROM i.status;
  GET DIAGNOSTICS v_changed = ROW_COUNT;

  -- existing trigger logged the change → attach the reason to those rows
  IF v_trigger AND v_changed > 0 AND v_reason IS NOT NULL THEN
    BEGIN
      UPDATE attendance_edit_log SET reason = v_reason
       WHERE session_id = v_sid AND reason IS NULL AND edited_at >= now();
    EXCEPTION WHEN undefined_column THEN NULL;
    END;
  END IF;

  -- new marks
  INSERT INTO attendance_records (institute_id, session_id, student_id, status, marked_by, marked_at)
  SELECT p_institute_id, v_sid, i.student_id, i.status, v_uid, now()
    FROM pg_temp._att_in i
  ON CONFLICT (session_id, student_id) DO NOTHING;

  RETURN v_sid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_teacher_day_sessions(p_institute_id uuid, p_date date)
 RETURNS TABLE(session_id uuid, timetable_slot_id uuid, batch_id uuid, batch_name text, section_name text, subject_id uuid, subject_name text, subject_code text, start_time time without time zone, room text, student_count integer, is_marked boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF att_caller_role(p_institute_id) IS NULL THEN RAISE EXCEPTION 'Permission denied'; END IF;

  IF p_date <= att_today_ist() THEN
    BEGIN
      PERFORM generate_daily_sessions(p_institute_id, p_date);
    EXCEPTION WHEN OTHERS THEN NULL;  -- non-fatal
    END;
  END IF;

  RETURN QUERY
  SELECT cs.id, cs.timetable_slot_id, b.id, b.name::TEXT, sec.name::TEXT,
         sub.id, sub.name::TEXT, sub.code::TEXT,
         ts.start_time, ts.room::TEXT,
         (SELECT count(*)::INT FROM students st                                                -- 34: all members
           WHERE st.id IN (SELECT public.a4_batch_student_ids(b.id)) AND COALESCE(st.is_active, true)),
         EXISTS (SELECT 1 FROM attendance_records ar WHERE ar.session_id = cs.id)
    FROM class_sessions cs
    JOIN batches b    ON b.id = cs.batch_id
    JOIN subjects sub ON sub.id = cs.subject_id
    LEFT JOIN sections sec ON sec.id = b.section_id
    LEFT JOIN timetable_slots ts ON ts.id = cs.timetable_slot_id
   WHERE cs.institute_id = p_institute_id
     AND cs.session_date = p_date
     AND cs.teacher_id = auth.uid()     -- 76: cancelled classes stay in the list (badge + Undo)
   ORDER BY ts.start_time NULLS LAST, sub.name;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_proctor_section_day(p_section_id uuid, p_date date)
 RETURNS TABLE(session_id uuid, batch_id uuid, batch_name text, subject_id uuid, subject_name text, subject_code text, teacher_name text, start_time time without time zone, status text, present_count integer, absent_count integer, leave_count integer, total_students integer, marked_by_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE v_inst UUID;
BEGIN
  IF NOT att_can_view_section(p_section_id) THEN RAISE EXCEPTION 'Permission denied'; END IF;

  SELECT b.institute_id INTO v_inst FROM batches b WHERE b.section_id = p_section_id LIMIT 1;
  IF v_inst IS NOT NULL AND p_date <= att_today_ist() AND p_date >= att_today_ist() - 14 THEN
    BEGIN PERFORM generate_daily_sessions(v_inst, p_date);
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;

  RETURN QUERY
  WITH sb AS (
    SELECT b.id, b.name FROM batches b WHERE b.section_id = p_section_id AND COALESCE(b.is_active, true)
  ),
  sess AS (
    SELECT cs.id, cs.batch_id, cs.subject_id, cs.teacher_id, cs.marked_by, ts.start_time
      FROM class_sessions cs
      JOIN sb ON sb.id = cs.batch_id
      LEFT JOIN timetable_slots ts ON ts.id = cs.timetable_slot_id
     WHERE cs.session_date = p_date AND COALESCE(cs.status, '') NOT IN ('holiday', 'cancelled')   -- 76
  ),
  assigned AS (
    SELECT DISTINCT ON (ta.batch_id, ta.subject_id) ta.batch_id, ta.subject_id, ta.teacher_id
      FROM teaching_assignments ta JOIN sb ON sb.id = ta.batch_id
     WHERE ta.is_active
     ORDER BY ta.batch_id, ta.subject_id, ta.created_at
  ),
  r AS (
    SELECT s.id AS sid, s.batch_id, s.subject_id, s.teacher_id, s.marked_by, s.start_time FROM sess s
    UNION ALL
    SELECT NULL::UUID, a.batch_id, a.subject_id, a.teacher_id, NULL::UUID, NULL::TIME FROM assigned a
     WHERE NOT EXISTS (SELECT 1 FROM sess s WHERE s.batch_id = a.batch_id AND s.subject_id = a.subject_id)
  )
  SELECT r.sid, sb.id, sb.name::TEXT,
         sub.id, sub.name::TEXT, sub.code::TEXT,
         CASE WHEN r.teacher_id IS NULL THEN '—' ELSE att_user_name(r.teacher_id) END,
         r.start_time,
         CASE WHEN r.sid IS NULL THEN 'no_class'
              WHEN c.total > 0 THEN 'marked' ELSE 'pending' END,
         COALESCE(c.p, 0), COALESCE(c.a, 0), COALESCE(c.l, 0),
         (SELECT count(*)::INT FROM students st WHERE st.batch_id = sb.id AND COALESCE(st.is_active, true)),
         CASE WHEN r.marked_by IS NULL OR COALESCE(c.total, 0) = 0 THEN NULL ELSE att_user_name(r.marked_by) END
    FROM r
    JOIN sb ON sb.id = r.batch_id
    JOIN subjects sub ON sub.id = r.subject_id
    LEFT JOIN LATERAL (
      SELECT count(*)::INT AS total,
             count(*) FILTER (WHERE ar.status = 'present')::INT AS p,
             count(*) FILTER (WHERE ar.status = 'absent')::INT  AS a,
             count(*) FILTER (WHERE ar.status = 'leave')::INT   AS l
        FROM attendance_records ar WHERE ar.session_id = r.sid
    ) c ON true
   ORDER BY (r.sid IS NULL), r.start_time NULLS LAST, sub.name;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_institute_teacher_activity(p_institute_id uuid, p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_result jsonb;
  v_min_date date;
begin
  if not public.a4_is_inst_admin(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  v_min_date := current_date - p_days;

  with teacher_sessions as (
    select
      cs.teacher_id,
      im.name as teacher_name,
      count(cs.id) as classes_taken,
      count(distinct cs.session_date) as days_active,
      count(distinct cs.subject_id) as subjects_taught
    from class_sessions cs
    join institute_members im on im.user_id = cs.teacher_id and im.institute_id = p_institute_id
    where cs.institute_id = p_institute_id
      and cs.session_date >= v_min_date
      and coalesce(cs.status, '') not in ('holiday', 'cancelled')   -- 76: no class was taken
    group by cs.teacher_id, im.name
    order by classes_taken desc
  )
  select jsonb_build_object(
    'total_teachers_active', (select count(*) from teacher_sessions),
    'total_classes', (select coalesce(sum(classes_taken), 0) from teacher_sessions),
    'teachers', coalesce((select jsonb_agg(jsonb_build_object(
      'name', teacher_name, 'classes_taken', classes_taken,
      'days_active', days_active, 'subjects_taught', subjects_taught
    ) order by classes_taken desc) from teacher_sessions), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;

commit;

-- VERIFY (expect: true, true, false, true)
-- select has_function_privilege('authenticated', 'public.set_class_status(uuid,uuid,uuid,date,text,uuid,uuid,text)', 'execute') as teacher_can,
--        pg_get_constraintdef(oid) like '%holiday%' as holiday_allowed,
--        has_function_privilege('anon', 'public.set_class_status(uuid,uuid,uuid,date,text,uuid,uuid,text)', 'execute') as anon_can,
--        (select prosrc like '%voided_marks%' from pg_proc where proname = 'save_class_attendance') as save_updated
--   from pg_constraint where conname = 'class_sessions_status_check';

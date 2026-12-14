-- 50_student_test_marks.sql — students see their own class test marks (migration 49's tables).
-- ADDITIVE ONLY: 3 new functions. No table, column, policy or existing function changes. Needs 49 (class_tests,
-- class_test_marks) and 18/21 (a4_code_gate: the access-code gate with the wrong-code limit).
-- Written 8 Dec 2026. Local test: supabase/tests/50_student_test_marks_test.py (pgserver, never live).
--
--   get_portal_test_marks(code)  /student portal (no login, access code). Same gate as verify_access_code /
--                                create_submission: a correct code is never limited, wrong codes are
--                                (20 / 10 min per IP, 10 per code → 15 min lock). Returns {state, results}.
--   get_my_test_marks()          /student/dashboard (signed-in student whose account is linked: students.user_id).
--   a4_student_test_marks_json   internal (not callable by clients).
--
-- Each result: the student's OWN marks + the class average / highest / count for that test. The class numbers are
-- shown only when at least 5 students have marks — with 2 results, average + your own mark = the other one's mark.
-- No other student's name or marks ever leave the database.
--
-- HOW TO RUN: whole file in the SQL editor, then the VERIFY block at the end, then notify pgrst, 'reload schema';
-- Rollback: 50_student_test_marks_rollback.sql (drops the 3 functions; no data is touched).

begin;

create or replace function public.a4_student_test_marks_json(p_student_ids uuid[])
returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'test_id', r.test_id, 'test_date', r.test_date, 'title', r.title, 'subject_name', r.subject_name,
           'max_marks', r.max_marks, 'marks', r.marks, 'absent', r.absent,
           'class_avg',     case when r.class_taken >= 5 then r.class_avg end,
           'class_highest', case when r.class_taken >= 5 then r.class_highest end,
           'class_taken',   r.class_taken)
         order by r.test_date desc, r.subject_name, r.title), '[]'::jsonb)
    from (
      select t.id as test_id, t.test_date, t.title, coalesce(s.name, 'Subject')::text as subject_name, t.max_marks,
             m.marks, m.absent, agg.class_avg, agg.class_highest, agg.class_taken
        from class_test_marks m
        join class_tests t on t.id = m.test_id
        left join subjects s on s.id = t.subject_id
        cross join lateral (
          select round(avg(x.marks), 1) as class_avg, max(x.marks) as class_highest, count(*)::int as class_taken
            from class_test_marks x where x.test_id = t.id and not x.absent
        ) agg
       where m.student_id = any(p_student_ids)
    ) r;
$$;
revoke execute on function public.a4_student_test_marks_json(uuid[]) from public, anon, authenticated;

-- /student portal: access code → that student's marks
create or replace function public.get_portal_test_marks(p_code text, p_ip_hash text default null)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'pg_temp' as $$
declare g jsonb := public.a4_code_gate(p_code, p_ip_hash);
begin
  if g ->> 'state' <> 'ok' then
    return g;   -- invalid_code / locked (+ retry_after_sec), exactly like verify_access_code
  end if;
  return jsonb_build_object('state', 'ok',
    'results', public.a4_student_test_marks_json(array[(g ->> 'student_id')::uuid]));
end $$;

-- /student/dashboard: the signed-in student's own records (students.user_id = auth.uid())
create or replace function public.get_my_test_marks()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'Permission denied'; end if;
  return public.a4_student_test_marks_json(array(select st.id from students st where st.user_id = auth.uid()));
end $$;

revoke execute on function public.get_portal_test_marks(text, text) from public;
revoke execute on function public.get_my_test_marks() from public, anon;
grant execute on function public.get_portal_test_marks(text, text) to anon, authenticated;
grant execute on function public.get_my_test_marks() to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (one row): true · true · false · false · true
-- ════════════════════════════════════════════════════════════════════
-- select has_function_privilege('anon', 'public.get_portal_test_marks(text,text)', 'execute')        as portal_anon,      -- true
--        has_function_privilege('authenticated', 'public.get_my_test_marks()', 'execute')            as dashboard_auth,   -- true
--        has_function_privilege('anon', 'public.get_my_test_marks()', 'execute')                     as dashboard_anon,   -- false
--        has_function_privilege('anon', 'public.a4_student_test_marks_json(uuid[])', 'execute')      as helper_open,      -- false
--        (select get_portal_test_marks('ZZZZ-NOT-A-CODE') ->> 'state') = 'invalid_code'              as wrong_code_refused; -- true
-- (the last line records one wrong try for your IP; harmless)
-- notify pgrst, 'reload schema';

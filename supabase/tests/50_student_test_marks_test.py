"""Local check for 50_student_test_marks.sql (+ rollback) on a throw-away Postgres 16 (never live).

    <pgtest venv>/Scripts/python supabase/tests/50_student_test_marks_test.py

Baseline = 49's (33 + 34 baselines, 33 + 34 + 49 applied). a4_code_gate is a STAND-IN with live's signature and
return shape ({state: ok, student_id} | {state: invalid_code}); the real gate (18/21, wrong-code limits) is covered by
supabase/tests/upload_flow. What is checked here is 50 itself: own marks only, class numbers only from 5 results,
nothing about other students, grants, rollback.
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t49", HERE / "49_class_test_marks_test.py")
t49 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t49)
t34, t33 = t49.t34, t49.t33

I1 = t33.I1
B_SCI, SUB_SCI, T_SCI = t34.B_SCI, t34.SUB_SCI, t34.T_SCI
AMAN, PRIYA, ST_OLD = t34.AMAN, t34.PRIYA, t34.ST_OLD
EXTRA = [f"5e000000-0000-4000-8000-00000000000{i}" for i in range(1, 5)]   # 4 more science students
AMAN_USER = "a5a5a5a5-0000-4000-8000-000000000001"

report, as_user, superuser, one, error_of, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.error_of, t33.apply
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

GATE = """
create table if not exists public.student_access_codes (student_id uuid not null, access_code text not null, is_active boolean default true);
create or replace function public.a4_code_gate(p_code text, p_ip_hash text) returns jsonb language plpgsql volatile
  security definer set search_path = public as $$
declare v_id uuid;
begin
  select student_id into v_id from student_access_codes where upper(access_code) = upper(trim(p_code)) and is_active;
  if v_id is null then return jsonb_build_object('state', 'invalid_code'); end if;
  return jsonb_build_object('state', 'ok', 'student_id', v_id);
end $$;
revoke execute on function public.a4_code_gate(text, text) from public, anon, authenticated;
"""


def save(cur, rows, max_marks, ago, title):
    return t49.save(cur, rows, max_marks=max_marks, ago=ago, title=title)


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
            cur = conn.cursor()
            cur.execute(t33.BASELINE)
            cur.execute(t34.ATTENDANCE)
            apply(cur, "33_student_batches.sql")
            apply(cur, "34_roster_from_student_batches.sql")
            superuser(cur)
            cur.execute(t34.SEED)
            apply(cur, "49_class_test_marks.sql")
            superuser(cur)
            cur.execute(GATE)
            cur.execute(f"insert into auth.users values ('{AMAN_USER}'); insert into public.profiles (id) values ('{AMAN_USER}')")
            for i, sid in enumerate(EXTRA):
                cur.execute("insert into students (id, institute_id, name, roll_no, batch_id) values (%s, %s, %s, %s, %s)",
                            (sid, I1, f"Extra {i}", str(10 + i), B_SCI))
            cur.execute("update students set user_id = %s where id = %s", (AMAN_USER, AMAN))
            cur.execute("insert into student_access_codes values (%s, 'AMAN01'), (%s, 'PRIYA2')", (AMAN, PRIYA))

            # big test: 6 results (Aman 18, Priya absent, Old 10, 4 extras 12/14/16/20) → class numbers shown
            as_user(cur, T_SCI)
            save(cur, [(AMAN, 18, False), (PRIYA, None, True), (ST_OLD, 10, False)]
                 + [(s, m, False) for s, m in zip(EXTRA, (12, 14, 16, 20))], 20, 1, "Sunday test")
            # small test: only Aman + Priya → class numbers hidden
            save(cur, [(AMAN, 7, False), (PRIYA, 3, False)], 10, 3, "Quiz")

            print("50 apply (twice)")
            apply(cur, "50_student_test_marks.sql")
            apply(cur, "50_student_test_marks.sql")
            superuser(cur)
            report("helper not callable by clients",
                   not one(cur, "select has_function_privilege('anon', 'public.a4_student_test_marks_json(uuid[])', 'execute')")
                   and not one(cur, "select has_function_privilege('authenticated', 'public.a4_student_test_marks_json(uuid[])', 'execute')"))
            report("portal RPC callable by anon", one(cur, "select has_function_privilege('anon', 'public.get_portal_test_marks(text,text)', 'execute')"))
            report("dashboard RPC: authenticated only",
                   one(cur, "select has_function_privilege('authenticated', 'public.get_my_test_marks()', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.get_my_test_marks()', 'execute')"))

            print("portal (access code, as anon)")
            as_user(cur, None, "anon")
            r = one(cur, "select public.get_portal_test_marks('aman01')")
            res = r["results"]
            report("state ok, code case-insensitive", r["state"] == "ok")
            report("only Aman's 2 results, newest first", [x["title"] for x in res] == ["Sunday test", "Quiz"], res)
            big, small = res[0], res[1]
            report("own marks + max", float(big["marks"]) == 18 and float(big["max_marks"]) == 20 and big["absent"] is False, big)
            report("class numbers from 6 results (absent not counted)",
                   float(big["class_avg"]) == 15.0 and float(big["class_highest"]) == 20 and big["class_taken"] == 6, big)
            report("2 results → class avg / highest hidden", small["class_avg"] is None and small["class_highest"] is None and small["class_taken"] == 2, small)
            report("no other student's id / name in the reply",
                   all(s not in json.dumps(r) for s in [PRIYA, ST_OLD, *EXTRA, "Priya", "Extra"]))
            p = one(cur, "select public.get_portal_test_marks('PRIYA2')")["results"]
            report("absent result comes back as absent", p[0]["absent"] is True and p[0]["marks"] is None, p)
            report("wrong code → invalid_code, no results", one(cur, "select public.get_portal_test_marks('NOPE99')") == {"state": "invalid_code"})
            report("anon can't call the helper directly", error_of(cur, "select public.a4_student_test_marks_json(array[%s]::uuid[])", (AMAN,)) == "42501")
            report("anon can't call the dashboard RPC", error_of(cur, "select public.get_my_test_marks()") == "42501")

            print("student dashboard (signed in)")
            as_user(cur, AMAN_USER)
            mine = one(cur, "select public.get_my_test_marks()")
            report("linked student sees own 2 results", [x["title"] for x in mine] == ["Sunday test", "Quiz"], mine)
            as_user(cur, T_SCI)
            report("account with no linked student → empty list", one(cur, "select public.get_my_test_marks()") == [])

            print("rollback, then 50 again")
            apply(cur, "50_student_test_marks_rollback.sql")
            superuser(cur)
            report("rollback: functions gone, marks kept",
                   one(cur, "select count(*) from pg_proc where proname in ('get_portal_test_marks','get_my_test_marks','a4_student_test_marks_json')") == 0
                   and one(cur, "select count(*) from class_test_marks") == 9)
            apply(cur, "50_student_test_marks.sql")
            as_user(cur, None, "anon")
            report("re-apply works", one(cur, "select public.get_portal_test_marks('AMAN01')")["state"] == "ok")

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

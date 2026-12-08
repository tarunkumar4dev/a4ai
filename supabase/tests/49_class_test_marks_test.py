"""Local check for 49_class_test_marks.sql (+ rollback) on a throw-away Postgres 16 (never live).

    <pgtest venv>/Scripts/python supabase/tests/49_class_test_marks_test.py

Baseline = 34's (33 baseline + attendance tables and att_* helpers copied from live) with 33 + 34 applied.
Checked as real roles (SET ROLE + jwt claim). 49 is applied twice (re-runnable), rolled back, then applied again.
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t34", HERE / "34_roster_test.py")
t34 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t34)
t33 = t34.t33

I1, I2 = t33.I1, t33.I2
ADMIN, ADMIN2, HOD, PROCTOR = t33.ADMIN, t33.ADMIN2, t33.HOD, t33.PROCTOR
B_SCI, B_MATHS = t34.B_SCI, t34.B_MATHS
SUB_SCI, SUB_MATH = t34.SUB_SCI, t34.SUB_MATH
T_SCI, T_MATH = t34.T_SCI, t34.T_MATH
ST_OLD, AMAN, PRIYA, RAVI = t34.ST_OLD, t34.AMAN, t34.PRIYA, t34.RAVI

report, as_user, superuser, one, error_of, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.error_of, t33.apply
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SAVE = "select public.save_class_test(%s, %s, %s, %s::date, %s, %s, %s::jsonb)::text"


def message_of(cur, sql, args=()):
    try:
        cur.execute(sql, args)
        return None
    except psycopg.Error as e:
        return e.diag.message_primary or e.sqlstate


def day(cur, ago=0):
    return one(cur, "select (public.att_today_ist() - %s)::text", (ago,))


def save(cur, rows, max_marks=20, title="Sunday test", batch=B_SCI, subject=SUB_SCI, ago=0):
    payload = json.dumps([{"student_id": s, "marks": m, "absent": a} for s, m, a in rows])
    return one(cur, SAVE, (I1, batch, subject, day(cur, ago), title, max_marks, payload))


def save_err(cur, rows, max_marks=20, batch=B_SCI, subject=SUB_SCI, ago=0, raw=None, inst=I1):
    payload = raw if raw is not None else json.dumps([{"student_id": s, "marks": m, "absent": a} for s, m, a in rows])
    return message_of(cur, SAVE, (inst, batch, subject, day(cur, ago), "t", max_marks, payload))


def marks_of(cur, test_id):
    superuser(cur)
    rows = cur.execute("select student_id::text, marks::float8, absent from class_test_marks where test_id = %s", (test_id,)).fetchall()
    return {s: ("absent" if a else m) for s, m, a in rows}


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

            print("49 apply (twice)")
            apply(cur, "49_class_test_marks.sql")
            apply(cur, "49_class_test_marks.sql")
            superuser(cur)
            report("RLS on all 3 tables", one(cur, """select bool_and(relrowsecurity) from pg_class
                   where oid in ('public.class_tests'::regclass, 'public.class_test_marks'::regclass, 'public.class_test_edit_log'::regclass)"""))
            report("anon has no table rights", not one(cur, "select has_table_privilege('anon', 'public.class_tests', 'select')")
                   and not one(cur, "select has_table_privilege('anon', 'public.class_test_marks', 'select')"))
            report("authenticated: select only", one(cur, "select has_table_privilege('authenticated', 'public.class_tests', 'select')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.class_tests', 'insert')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.class_test_marks', 'update')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.class_test_edit_log', 'select')"))
            report("writer helper not callable by clients",
                   not one(cur, "select has_function_privilege('authenticated', 'public.a4_class_writer_kind(uuid,uuid,uuid)', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.a4_class_writer_kind(uuid,uuid,uuid)', 'execute')"))
            report("anon can't call save / report card",
                   not one(cur, "select has_function_privilege('anon', 'public.save_class_test(uuid,uuid,uuid,date,text,numeric,jsonb)', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.get_student_test_marks(uuid)', 'execute')"))

            print("save (subject teacher)")
            as_user(cur, T_SCI)
            tid = save(cur, [(AMAN, 18, False), (PRIYA, None, True), (ST_OLD, None, False), (RAVI, 10, False)])
            got = marks_of(cur, tid)
            report("marks + absent stored", got == {AMAN: 18.0, PRIYA: "absent"}, got)
            report("student of another batch ignored (Ravi)", RAVI not in got)
            report("blank + present = no row (Old student)", ST_OLD not in got)
            report("creator recorded", one(cur, "select created_by::text from class_tests where id = %s", (tid,)) == T_SCI)

            as_user(cur, T_SCI)
            report("marks above max refused", "between 0 and 20" in (save_err(cur, [(AMAN, 21, False)]) or ""), save_err(cur, [(AMAN, 21, False)]))
            report("negative marks refused", save_err(cur, [(AMAN, -1, False)]) is not None)
            report("non-number refused", "numbers" in (save_err(cur, [], raw=json.dumps([{"student_id": AMAN, "marks": "abc"}])) or ""))
            report("max 0 refused", "between 1 and 1000" in (save_err(cur, [], max_marks=0) or ""))
            report("future date refused", "future" in (save_err(cur, [(AMAN, 5, False)], ago=-1) or ""))
            report("failed saves changed nothing", marks_of(cur, tid) == {AMAN: 18.0, PRIYA: "absent"})

            print("update + edit log")
            as_user(cur, T_SCI)
            tid2 = save(cur, [(AMAN, 12.5, False), (PRIYA, None, False)], title="Sunday test (revised)")
            report("same class + day = same test", tid2 == tid)
            got = marks_of(cur, tid)
            report("decimal mark kept, cleared result removed", got == {AMAN: 12.5}, got)
            report("title updated", one(cur, "select title from class_tests where id = %s", (tid,)) == "Sunday test (revised)")
            log = cur.execute("select student_id::text, old_marks::float8, old_absent, new_marks::float8, new_absent from class_test_edit_log where test_id = %s order by id", (tid,)).fetchall()
            report("log: 18 → 12.5 and absent → removed", log == [(AMAN, 18.0, False, 12.5, False), (PRIYA, None, True, None, None)], log)
            as_user(cur, T_SCI)
            save(cur, [(AMAN, 12.5, False)], title="Sunday test (revised)")
            superuser(cur)
            report("unchanged save adds no log rows", one(cur, "select count(*) from class_test_edit_log") == 2)

            as_user(cur, T_SCI)
            report("lower max with an older mark above it refused",
                   "above the new maximum (10)" in (save_err(cur, [(PRIYA, None, True)], max_marks=10) or ""))
            save(cur, [(AMAN, 9, False)], max_marks=10)
            report("lower max with that mark corrected", marks_of(cur, tid) == {AMAN: 9.0} and one(cur, "select max_marks::float8 from class_tests where id = %s", (tid,)) == 10.0)

            as_user(cur, T_SCI)
            old = save(cur, [(PRIYA, 7, False)], ago=5)
            report("no edit window: a test 5 days ago can be saved", old is not None and old != tid)
            report("wrong subject for this teacher refused", "not assigned" in (save_err(cur, [], subject=SUB_MATH) or ""))

            print("who else can write / read")
            as_user(cur, T_MATH)
            report("other teacher: save refused", "not assigned" in (save_err(cur, [(AMAN, 1, False)]) or ""))
            report("other teacher: tests of that class hidden", one(cur, "select count(*) from class_tests where batch_id = %s", (B_SCI,)) == 0)
            report("other teacher: marks hidden", one(cur, "select count(*) from class_test_marks") == 0)
            report("other teacher: delete refused", message_of(cur, "select public.delete_class_test(%s)", (tid,)) is not None)
            report("other teacher: report card of a science-only student refused",
                   message_of(cur, "select * from public.get_student_test_marks(%s)", (PRIYA,)) == "Permission denied")
            cur.execute("select subject_name, marks::float8, max_marks::float8 from public.get_student_test_marks(%s)", (AMAN,))
            rc = cur.fetchall()
            report("report card of own (maths) student shows every subject", rc == [("Science", 9.0, 10.0)], rc)
            report("direct insert refused", error_of(cur, "insert into class_tests (institute_id, batch_id, subject_id, test_date, max_marks, created_by, updated_by) values (%s, %s, %s, current_date, 10, %s, %s)",
                                                     (I1, B_MATHS, SUB_MATH, T_MATH, T_MATH)) == "42501")
            as_user(cur, T_SCI)
            report("direct update refused", error_of(cur, "update class_test_marks set marks = 0") == "42501")
            report("teacher reads own class", one(cur, "select count(*) from class_tests where batch_id = %s", (B_SCI,)) == 2)

            as_user(cur, PROCTOR)
            report("proctor of the section can save", save(cur, [(ST_OLD, 4, False)], max_marks=10) == tid)
            as_user(cur, ADMIN)
            report("admin can save", save(cur, [(ST_OLD, 5, False)], max_marks=10) == tid)
            report("admin reads everything", one(cur, "select count(*) from class_test_marks") == 3)
            as_user(cur, HOD)   # HOD of D11; science is D10
            report("HOD of another department refused", "not assigned" in (save_err(cur, [(ST_OLD, 1, False)]) or ""))
            as_user(cur, ADMIN2)
            report("admin of another institute refused", save_err(cur, [(ST_OLD, 1, False)]) is not None)
            report("admin of another institute reads nothing", one(cur, "select count(*) from class_tests") == 0)
            report("other institute: wrong institute id refused", save_err(cur, [], inst=I2) is not None)
            as_user(cur, None, "anon")
            report("anon: table read denied", error_of(cur, "select * from class_tests") == "42501")
            report("anon: save denied", error_of(cur, SAVE, (I1, B_SCI, SUB_SCI, "2026-01-01", "x", 10, "[]")) == "42501")

            print("delete")
            as_user(cur, T_SCI)
            cur.execute("select public.delete_class_test(%s)", (tid,))
            superuser(cur)
            report("test + marks gone", one(cur, "select count(*) from class_tests where id = %s", (tid,)) == 0
                   and one(cur, "select count(*) from class_test_marks where test_id = %s", (tid,)) == 0)
            report("delete logged per mark", one(cur, "select count(*) from class_test_edit_log where test_id = %s and new_marks is null and new_absent is null and old_marks is not null", (tid,)) == 2)
            report("other test untouched", one(cur, "select count(*) from class_test_marks where test_id = %s", (old,)) == 1)
            cur.execute("delete from students where id = %s", (PRIYA,))
            report("student removed → their marks removed", one(cur, "select count(*) from class_test_marks where student_id = %s", (PRIYA,)) == 0)

            print("rollback, then 49 again")
            apply(cur, "49_class_test_marks_rollback.sql")
            superuser(cur)
            report("rollback: tables + functions gone", one(cur, "select to_regclass('public.class_tests') is null and to_regclass('public.class_test_marks') is null")
                   and one(cur, "select count(*) from pg_proc where proname in ('save_class_test','delete_class_test','get_student_test_marks','a4_class_writer_kind')") == 0)
            apply(cur, "49_class_test_marks.sql")
            as_user(cur, T_SCI)
            report("re-apply works", save(cur, [(AMAN, 3, False)], max_marks=5) is not None)

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

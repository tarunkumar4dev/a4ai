"""Local check for 76_class_holiday_cancelled.sql (+ rollback) on a throw-away Postgres 16 (never live).

    <pgtest venv>/Scripts/python supabase/tests/76_class_holiday_cancelled_test.py

Baseline = 49's (34's baseline with 33 + 34 applied, then 49) + live's ad-hoc unique index. The function bodies 76
replaces come from 76's rollback file (= live verbatim), so the "before" state is production's.
"""
import importlib.util
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t49", HERE / "49_class_test_marks_test.py")
t49 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t49)
t34, t33, message_of = t49.t34, t49.t33, t49.message_of

I1, ADMIN = t33.I1, t33.ADMIN
B_SCI, SUB_SCI, T_SCI, T_MATH = t34.B_SCI, t34.SUB_SCI, t34.T_SCI, t34.T_MATH
AMAN, PRIYA, ST_OLD = t34.AMAN, t34.PRIYA, t34.ST_OLD
report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SET = "select public.set_class_status(%s, %s, %s, %s::date, %s, %s, %s, %s)::text"


def set_status(cur, status, date, sid=None, note=None):
    return one(cur, SET, (I1, B_SCI, SUB_SCI, date, status, None, sid, note))


def state(cur, sid):
    superuser(cur)
    cur.execute("select status, status_note, voided_marks is not null from class_sessions where id = %s", (sid,))
    head = cur.fetchone()
    cur.execute("select student_id::text, status from attendance_records where session_id = %s", (sid,))
    return head, dict(cur.fetchall())


def held(cur, date):
    """student → classes counted this month, the way get_monthly_attendance reports it"""
    y, m = int(date[:4]), int(date[5:7])
    cur.execute("select student_id::text, total_held from public.get_monthly_attendance(%s, %s, %s, %s)", (B_SCI, m, y, SUB_SCI))
    return dict(cur.fetchall())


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
            cur.execute("""create unique index idx_cs_adhoc_unique on class_sessions (batch_id, subject_id, teacher_id, session_date)
                           where timetable_slot_id is null""")
            # live's definitions of the replaced functions (the rollback file holds them verbatim)
            apply(cur, "76_class_holiday_cancelled_rollback.sql")

            print("76 apply (twice)")
            apply(cur, "76_class_holiday_cancelled.sql")
            apply(cur, "76_class_holiday_cancelled.sql")
            superuser(cur)
            sig = "public.set_class_status(uuid,uuid,uuid,date,text,uuid,uuid,text)"
            report("anon can't call it", not one(cur, f"select has_function_privilege('anon', '{sig}', 'execute')"))
            report("signed-in user can", one(cur, f"select has_function_privilege('authenticated', '{sig}', 'execute')"))

            today = t49.day(cur)
            as_user(cur, T_SCI)
            sid = str(t34.save(cur, B_SCI, SUB_SCI, [(AMAN, "present"), (PRIYA, "absent")], today))
            as_user(cur, T_SCI)
            report("before: 1 class counted", held(cur, today).get(AMAN) == 1)

            print("holiday")
            set_status(cur, "holiday", today, sid, "Diwali")
            head, recs = state(cur, sid)
            report("status, note, marks kept aside", head == ("holiday", "Diwali", True) and recs == {}, (head, recs))
            as_user(cur, T_SCI)
            report("not counted any more", held(cur, today).get(AMAN, 0) == 0, held(cur, today))
            report("still in the teacher's day list",
                   one(cur, "select count(*) from public.get_teacher_day_sessions(%s, %s::date)", (I1, today)) == 1)

            set_status(cur, "cancelled", today, sid)
            head, recs = state(cur, sid)
            report("holiday -> cancelled keeps the marks aside", head == ("cancelled", None, True), head)
            as_user(cur, T_SCI)
            report("cancelled class stays in the day list",
                   one(cur, "select count(*) from public.get_teacher_day_sessions(%s, %s::date)", (I1, today)) == 1)

            print("undo")
            set_status(cur, "held", today, sid)
            head, recs = state(cur, sid)
            report("marks are back", head == ("conducted", None, False) and recs == {AMAN: "present", PRIYA: "absent"}, (head, recs))
            as_user(cur, T_SCI)
            report("counted again", held(cur, today).get(AMAN) == 1)
            set_status(cur, "held", today, sid)
            head, recs = state(cur, sid)
            report("undo on a held class changes nothing", head[0] == "conducted" and len(recs) == 2)

            print("save over a cancelled class (manual session: used to hit the unique index)")
            as_user(cur, T_SCI)
            set_status(cur, "cancelled", today, sid)
            again = message_of(cur, "select 1")
            sid2 = str(t34.save(cur, B_SCI, SUB_SCI, [(AMAN, "absent")], today))
            head, recs = state(cur, sid2)
            report("same session, held, kept marks dropped", again is None and sid2 == sid and head == ("conducted", None, False) and recs == {AMAN: "absent"}, (head, recs))

            print("never marked")
            superuser(cur)
            cur.execute("delete from class_sessions")
            as_user(cur, T_SCI)
            new = set_status(cur, "holiday", today)
            report("a session is created for it", new is not None and state(cur, new)[0] == ("holiday", None, False))
            as_user(cur, T_SCI)
            report("same call again = same session", set_status(cur, "holiday", today) == new)
            superuser(cur)
            report("no second row", one(cur, "select count(*) from class_sessions") == 1)
            as_user(cur, T_SCI)
            set_status(cur, "held", today, new)
            report("undo -> not marked", state(cur, new)[0] == ("scheduled", None, False))

            print("who and when")
            as_user(cur, T_MATH)
            report("other subject's teacher refused", "not assigned" in (message_of(cur, SET, (I1, B_SCI, SUB_SCI, today, "holiday", None, None, None)) or ""))
            as_user(cur, T_SCI)
            report("future date refused", "future" in (message_of(cur, SET, (I1, B_SCI, SUB_SCI, t49.day(cur, -1), "holiday", None, None, None)) or ""))
            report("teacher: 3 days old refused", "Edit window" in (message_of(cur, SET, (I1, B_SCI, SUB_SCI, t49.day(cur, 3), "holiday", None, None, None)) or ""))
            report("unknown status refused", "Unknown" in (message_of(cur, SET, (I1, B_SCI, SUB_SCI, today, "scheduled", None, None, None)) or ""))
            as_user(cur, ADMIN)
            report("admin: no window", message_of(cur, SET, (I1, B_SCI, SUB_SCI, t49.day(cur, 30), "holiday", None, None, None)) is None)

            print("rollback + re-apply")
            superuser(cur)
            apply(cur, "76_class_holiday_cancelled_rollback.sql")
            superuser(cur)
            report("function gone, holidays became cancelled",
                   one(cur, "select count(*) from pg_proc where proname = 'set_class_status'") == 0
                   and one(cur, "select count(*) from class_sessions where status = 'holiday'") == 0)
            apply(cur, "76_class_holiday_cancelled.sql")

    print(f"\n{'ALL PASS' if not t33.failures else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

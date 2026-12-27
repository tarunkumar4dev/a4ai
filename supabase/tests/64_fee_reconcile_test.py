"""Local check for 64_fee_reconcile.sql on a throw-away Postgres (never live). Needs 60–62.

    python supabase/tests/64_fee_reconcile_test.py

Passes on an empty system and on real-looking data (payments, a reversal, a waiver, late fees); fails, with the
amounts, when the ledger is tampered with (triggers switched off inside a rolled-back transaction).
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t62", HERE / "62_fee_notifications_test.py")
t62 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t62)
t61, t60, t34, t33 = t62.t61, t62.t60, t62.t34, t62.t33

I1, D10, D11 = t33.I1, t33.D10, t33.D11
ADMIN, TEACHER33 = t33.ADMIN, t33.TEACHER
T_SCI = t34.T_SCI
AMAN, PRIYA, RAVI, KIRAN = t34.AMAN, t34.PRIYA, t34.RAVI, t61.KIRAN
B_ECO = t33.B_ECO

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
err, js, allocs, record, structure = t60.err, t60.js, t60.allocs, t60.record, t60.structure
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def checks(res):
    return {c["name"]: c["ok"] for c in res["checks"]}


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        uri = srv.get_uri()
        with psycopg.connect(uri, autocommit=True) as conn:
            cur = conn.cursor()
            su = psycopg.connect(uri, autocommit=True).cursor()
            t60.SU = su
            t62.SU = su
            cur.execute(t33.BASELINE)
            cur.execute(t34.ATTENDANCE)
            apply(cur, "33_student_batches.sql")
            apply(cur, "34_roster_from_student_batches.sql")
            superuser(cur)
            cur.execute(t34.SEED)
            cur.execute("alter table public.profiles add column if not exists full_name text")
            cur.execute("alter table auth.users add column if not exists phone text, add column if not exists raw_user_meta_data jsonb")
            cur.execute("alter table public.institutes add column if not exists logo_url text")
            cur.execute("update public.teaching_assignments set institute_id = %s where teacher_id = %s", (I1, TEACHER33))
            cur.execute("""insert into public.students (id, institute_id, name, roll_no, department_id, batch_id, parent_name, parent_phone)
                           values (%s, %s, 'Kiran', '9', %s, %s, 'Mr Kiran', '9876500000')""", (KIRAN, I1, D11, B_ECO))
            for f in ("60_fee_management.sql", "61_fee_reports.sql", "62_fee_notifications.sql"):
                apply(cur, f)
            apply(cur, "64_fee_reconcile.sql")
            apply(cur, "64_fee_reconcile.sql")

            print("empty system")
            as_user(cur, ADMIN)
            empty = js(cur, "select public.fee_reconcile()::text")
            report("passes with no data (else the checks are wrong)", empty["ok"] is True and len(empty["checks"]) == 6, empty)

            print("real-looking data")
            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            y = int(prev[:4])
            tuition = structure(cur, "Tuition", 1000, year=prev, depts=(D10, D11), late=100, grace=5)["id"]
            structure(cur, "Lab fee", 3000, rec="quarterly", year=prev, late=0, grace=0)
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D11, ay_start))
            pi, ai, ki = t62.ids(PRIYA), t62.ids(AMAN), t62.ids(KIRAN)
            as_user(cur, ADMIN)
            p1 = record(cur, PRIYA, 2500, allocs((pi[0], 1000), (pi[1], 1000), (pi[2], 500)), f"{y}-06-01", mode="upi")
            record(cur, AMAN, 6000, allocs(*[(i, 1000) for i in ai[:6]]), f"{y}-06-05", mode="cash")
            record(cur, KIRAN, 1000, allocs((ki[0], 1000)), f"{y}-05-10", mode="cheque")
            js(cur, "select public.fee_reverse_payment(%s, 'Cheque bounced')::text", (p1["id"],))
            record(cur, PRIYA, 1000, allocs((pi[0], 1000)), f"{y}-07-01", mode="cash")
            js(cur, "select public.fee_waive_installment(%s, 400, 'Hardship')::text", (pi[3],))
            superuser(cur)
            one(cur, "select public.fee_apply_late_fees()")
            as_user(cur, ADMIN)
            full = js(cur, "select public.fee_reconcile(%s)::text", (I1,))
            report("passes with payments, a reversal, a waiver and late fees", full["ok"] is True, full)
            report("every check reported", set(checks(full)) == {"allocations_equal_payments", "each_payment_balanced", "installment_paid_matches",
                                                                  "no_over_allocation", "summary_matches_classes", "monthly_collection_matches"})

            print("tampered ledger is caught")
            superuser(cur)
            cur.execute("begin")
            cur.execute("alter table fee_payment_allocations disable trigger user")
            cur.execute("insert into fee_payment_allocations (payment_id, fee_installment_id, amount) values (%s, %s, 2500)",
                        (t62.q1("select id::text from fee_payments where student_id = %s and not is_reversed order by created_at limit 1", (AMAN,)), ai[7]))
            cur.execute("set local role authenticated")
            cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (ADMIN,))
            bad = json.loads(one(cur, "select public.fee_reconcile()::text"))
            cur.execute("rollback")
            c = checks(bad)
            report("unbalanced payment + allocations > payments + over-allocated installment all fail",
                   bad["ok"] is False and not c["allocations_equal_payments"] and not c["each_payment_balanced"] and not c["no_over_allocation"], bad)
            report("discrepancy amount reported", next(x for x in bad["checks"] if x["name"] == "allocations_equal_payments")["discrepancy"] == 2500)
            as_user(cur, ADMIN)
            report("after rollback it passes again", js(cur, "select public.fee_reconcile()::text")["ok"] is True)

            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_reconcile()")
            report("teacher can't run it", e and e[0] == "42501", e)
            as_user(cur, None, role="anon")
            e = err(cur, "select public.fee_reconcile()")
            report("anon can't run it", e is not None, e)

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

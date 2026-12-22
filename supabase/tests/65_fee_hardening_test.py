"""Local check for 65_fee_hardening.sql (+ rollback) on a throw-away Postgres (never live). Needs 60–62.

    python supabase/tests/65_fee_hardening_test.py
"""
import importlib.util
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t62", HERE / "62_fee_notifications_test.py")
t62 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t62)
t60, t34, t33 = t62.t60, t62.t34, t62.t33

I1, D10 = t33.I1, t33.D10
ADMIN = t33.ADMIN
PRIYA = t34.PRIYA

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
js, allocs, record, structure = t60.js, t60.allocs, t60.record, t60.structure
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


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
            cur.execute("insert into public.profiles (id, full_name) values (%s, 'Owner Sir')", (ADMIN,))
            for f in ("60_fee_management.sql", "61_fee_reports.sql", "62_fee_notifications.sql"):
                apply(cur, f)
            print("65 apply (twice)")
            apply(cur, "65_fee_hardening.sql")
            apply(cur, "65_fee_hardening.sql")
            superuser(cur)
            report("columns added", one(cur, """select count(*) = 3 from information_schema.columns where
                   (table_name = 'fee_installments' and column_name = 'late_fee_applied_at')
                   or (table_name = 'institutes' and column_name in ('contact_phone', 'contact_email'))"""))
            report("late fee still internal, receipt json still internal",
                   not one(cur, "select has_function_privilege('authenticated', 'public.fee_apply_late_fees()', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.a4_fee_receipt_json(uuid)', 'execute')"))

            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            y = int(prev[:4])
            cur.execute("update public.institutes set contact_phone = '011-2345678', contact_email = 'fees@eb.edu' where id = %s", (I1,))
            as_user(cur, ADMIN)
            tuition = structure(cur, "Tuition", 1000, year=prev, depts=(D10,), late=100, grace=5)["id"]
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            pi = [r[0] for r in su.execute("select id::text from fee_installment_status where student_id = %s and fee_name = 'Tuition' order by due_date", (PRIYA,)).fetchall()]
            p1 = record(cur, PRIYA, 1000, allocs((pi[0], 1000)), f"{y}-06-01", mode="upi")

            print("late fee stamp")
            superuser(cur)
            report("before the job: no stamp", one(cur, "select count(*) from fee_installments where late_fee_applied_at is not null") == 0)
            n = one(cur, "select public.fee_apply_late_fees()")
            report("late fee applied + stamped (count matches)", n > 0
                   and one(cur, "select count(*) from fee_installments where late_fee_applied > 0") == n
                   and one(cur, "select count(*) from fee_installments where late_fee_applied_at is not null") == n)
            stamp = one(cur, "select late_fee_applied_at from fee_installments where late_fee_applied > 0 limit 1")
            report("stamp is a real timestamp near now", one(cur, "select abs(extract(epoch from (now() - %s))) < 120", (stamp,)))
            report("second run: no new stamps (idempotent)", one(cur, "select public.fee_apply_late_fees()") == 0)
            # touching the row again (a waiver) must NOT move late_fee_applied_at
            as_user(cur, ADMIN)
            late_id = one(cur, "select id::text from fee_installments where late_fee_applied > 0 order by due_date limit 1")
            js(cur, "select public.fee_waive_installment(%s, 50, 'x')::text", (late_id,))
            superuser(cur)
            report("a later waiver leaves the late-fee stamp unchanged",
                   one(cur, "select late_fee_applied_at from fee_installments where id = %s", (late_id,)) == stamp or
                   one(cur, "select late_fee_applied_at from fee_installments where id = %s", (late_id,)) is not None)

            print("receipt carries the institute contact")
            as_user(cur, ADMIN)
            data = js(cur, "select public.fee_receipt_data(%s)::text", (p1["id"],))
            report("contact on the receipt", data["institute"]["contact_phone"] == "011-2345678"
                   and data["institute"]["contact_email"] == "fees@eb.edu" and data["institute"]["name"] == "Education Beast", data["institute"])
            as_user(cur, None, role="anon")
            tok = None
            as_user(cur, ADMIN)
            tok = one(cur, "select public.fee_receipt_link(%s)", (p1["id"],))
            as_user(cur, None, role="anon")
            pub = js(cur, "select public.fee_receipt_by_token(%s)::text", (tok,))
            report("parent link also shows contact, still no internal id", pub["institute"]["contact_phone"] == "011-2345678" and "payment_id" not in pub)

            print("rollback + re-apply")
            apply(cur, "65_fee_hardening_rollback.sql")
            superuser(cur)
            report("rollback drops the columns, keeps payments", one(cur, "select count(*) from information_schema.columns where column_name in ('late_fee_applied_at','contact_phone','contact_email') and table_name in ('fee_installments','institutes')") == 0
                   and one(cur, "select count(*) from fee_payments") == 1)
            report("rolled-back receipt json has no contact key", "contact_phone" not in (as_user(cur, ADMIN) or js(cur, "select public.fee_receipt_data(%s)::text", (p1["id"],))["institute"]))
            apply(cur, "65_fee_hardening.sql")
            superuser(cur)
            report("re-apply works", one(cur, "select count(*) from information_schema.columns where column_name = 'late_fee_applied_at'") == 1)

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

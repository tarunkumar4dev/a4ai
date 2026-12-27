"""Local check for 60_fee_management.sql (+ rollback) on a throw-away Postgres (never live).

    python supabase/tests/60_fee_management_test.py

Baseline = 34's (33 baseline + attendance tables) with 33 + 34 applied, then 60 twice (re-runnable), rolled back,
applied again. Checked as real roles (SET ROLE + jwt claim). Fees use the PREVIOUS academic year so every
monthly period has started and the counts don't depend on today's date.
"""
import importlib.util
import json
import pathlib
import re
import sys
import tempfile
import threading
import time
from decimal import Decimal

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t34", HERE / "34_roster_test.py")
t34 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t34)
t33 = t34.t33

I1, I2, D10, D11 = t33.I1, t33.I2, t33.D10, t33.D11
ADMIN, ADMIN2 = t33.ADMIN, t33.ADMIN2
T_SCI, T_MATH = t34.T_SCI, t34.T_MATH
ST_OLD, ST_STRAY, AMAN, PRIYA, RAVI = t33.ST1, t33.ST_STRAY, t34.AMAN, t34.PRIYA, t34.RAVI

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SAVE_STRUCTURE = "select public.fee_save_structure(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::uuid[])::text"
SAVE_DISCOUNT = "select public.fee_save_discount(%s, %s, %s, %s, %s, %s::uuid[])::text"
ASSIGN = "select public.fee_assign_students(%s, %s::uuid[], %s::date, %s, %s)::text"
SU = None  # superuser cursor on its own connection, so reads never change the test user
RECORD = "select public.fee_record_payment(%s, %s, %s::date, %s, %s, %s, %s::jsonb, %s)::text"


def err(cur, sql, args=()):
    """(sqlstate, message) of a failing statement, or None if it worked."""
    try:
        cur.execute(sql, args)
        return None
    except psycopg.Error as e:
        return (e.sqlstate, e.diag.message_primary or "")


def js(cur, sql, args=()):
    return json.loads(one(cur, sql, args))


def structure(cur, name, amount, ftype="recurring", rec="monthly", year=None, due_day=10, late=100, grace=5,
              depts=(D10,), inst=I1, sid=None):
    return js(cur, SAVE_STRUCTURE, (inst, sid, name, ftype, rec, amount, year, due_day, late, grace, list(depts)))


def allocs(*pairs):
    return json.dumps([{"fee_installment_id": i, "amount": a} for i, a in pairs])


def record(cur, student, total, alloc_json, day, mode="cash", key=None, ref=None, remarks=None):
    return js(cur, RECORD, (student, total, day, mode, ref, remarks, alloc_json, key))


def record_err(cur, student, total, alloc_json, day, mode="cash", key=None):
    return err(cur, RECORD, (student, total, day, mode, None, None, alloc_json, key))


def installments(cur, student, fee_name):
    return SU.execute("""select id::text, installment_label, due_date::text, base_amount::float8, discount_amount::float8,
                                 net_amount::float8, payment_status, due_status, outstanding::float8, late_fee_applied::float8
                          from fee_installment_status where student_id = %s and fee_name = %s order by due_date""",
                       (student, fee_name)).fetchall()


def status(cur, inst_id):
    return SU.execute("""select payment_status, due_status, outstanding::float8, paid_amount::float8, net_amount::float8,
                                 waived_amount::float8, late_fee_applied::float8
                          from fee_installment_status where id = %s""", (inst_id,)).fetchone()


def count(cur, sql, args=()):
    return one(cur, f"select count(*) from ({sql}) x", args)


def connect_as(uri, uid):
    c = psycopg.connect(uri)
    c.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
    c.execute("set role authenticated")
    c.commit()
    return c


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        uri = srv.get_uri()
        with psycopg.connect(uri, autocommit=True) as conn:
            cur = conn.cursor()
            global SU
            SU = psycopg.connect(uri, autocommit=True).cursor()
            cur.execute(t33.BASELINE)
            cur.execute(t34.ATTENDANCE)
            apply(cur, "33_student_batches.sql")
            apply(cur, "34_roster_from_student_batches.sql")
            superuser(cur)
            cur.execute(t34.SEED)

            print("60 apply (twice)")
            apply(cur, "60_fee_management.sql")
            apply(cur, "60_fee_management.sql")
            superuser(cur)
            report("12 fee tables, RLS on all", one(cur, """select count(*) = 12 and bool_and(relrowsecurity) from pg_class
                   where relname like 'fee\\_%%' and relkind = 'r' and relnamespace = 'public'::regnamespace"""))
            report("anon: no table, view or RPC", not one(cur, "select has_table_privilege('anon', 'public.fee_payments', 'select')")
                   and not one(cur, "select has_table_privilege('anon', 'public.fee_installment_status', 'select')")
                   and not one(cur, "select has_function_privilege('anon', 'public.fee_record_payment(uuid,numeric,date,text,text,text,jsonb,text)', 'execute')"))
            report("authenticated: read only", one(cur, "select has_table_privilege('authenticated', 'public.fee_payments', 'select')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_payments', 'insert')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_installments', 'update')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_payment_allocations', 'delete')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_receipt_counters', 'select')"))
            report("internal functions closed to clients", not any(
                one(cur, "select has_function_privilege('authenticated', %s, 'execute')", (f,)) for f in (
                    "public.fee_generate_installments(uuid,date)", "public.fee_apply_late_fees()",
                    "public.fee_generate_institute_installments(uuid)", "public.fee_payment_json(uuid)",
                    "public.a4_fee_require_admin(uuid)", "public.a4_fee_installment_paid(uuid)")))

            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            pay_day = one(cur, "select (%s::date + 70)::text", (ay_start,))
            year4 = prev[:4]

            print("fee structures")
            as_user(cur, T_SCI)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "Tuition", "recurring", "monthly", 1000, prev, 10, 100, 5, [D10]))
            report("teacher can't create a fee", e and e[0] == "42501", e)
            as_user(cur, ADMIN2)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "Tuition", "recurring", "monthly", 1000, prev, 10, 100, 5, [D10]))
            report("other institute's owner can't create one here", e and e[0] == "42501", e)
            as_user(cur, ADMIN)
            tuition = structure(cur, "Tuition", 1000, year=prev)["id"]
            e = err(cur, SAVE_STRUCTURE, (I1, None, "Tuition", "recurring", "monthly", 1000, prev, 10, 100, 5, [D10]))
            report("same name + year refused", e and "already exists" in e[1], e)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "X", "recurring", "monthly", Decimal("1000.005"), prev, 10, 0, 0, [D10]))
            report("3-decimal amount refused (not rounded)", e and "2 decimals" in e[1], e)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "X", "recurring", None, 1000, prev, 10, 0, 0, [D10]))
            report("recurring without repeat refused", e is not None, e)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "X", "recurring", "monthly", 1000, "2026-28", 10, 0, 0, [D10]))
            report("bad academic year refused", e and "2026-27" in e[1], e)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "X", "recurring", "monthly", 1000, prev, 29, 0, 0, [D10]))
            report("due day 29 refused", e is not None, e)
            superuser(cur)
            cur.execute("insert into departments values ('d2000000-0000-4000-8000-000000000099', %s, 'other inst class')", (I2,))
            as_user(cur, ADMIN)
            e = err(cur, SAVE_STRUCTURE, (I1, None, "X", "recurring", "monthly", 1000, prev, 10, 0, 0, ["d2000000-0000-4000-8000-000000000099"]))
            report("class of another institute refused", e and "not in this institute" in e[1], e)
            lab = structure(cur, "Lab fee", 3000, rec="quarterly", year=prev, late=0, grace=0)["id"]
            admission = structure(cur, "Admission", 5000, ftype="one_time", rec=None, year=prev, late=0, grace=0)["id"]
            report("one-time stored without repeat", one(cur, "select recurrence is null from fee_structures where id = %s", (admission,)))

            as_user(cur, T_SCI)
            report("teacher reads fee names", count(cur, "select 1 from fee_structures") == 3)
            as_user(cur, ADMIN2)
            report("other institute sees no fees", count(cur, "select 1 from fee_structures") == 0)

            print("discounts")
            as_user(cur, ADMIN)
            sib = one(cur, SAVE_DISCOUNT, (I1, None, "Sibling", "percentage", 10, [tuition]))
            big = one(cur, SAVE_DISCOUNT, (I1, None, "Big", "fixed_amount", 5000, [tuition]))
            other = one(cur, SAVE_DISCOUNT, (I1, None, "Lab only", "fixed_amount", 100, [lab]))
            e = err(cur, SAVE_DISCOUNT, (I1, None, "Too much", "percentage", 101, [tuition]))
            report("percentage over 100 refused", e is not None, e)
            as_user(cur, T_SCI)
            e = err(cur, SAVE_DISCOUNT, (I1, None, "T", "percentage", 5, [tuition]))
            report("teacher can't create a discount", e and e[0] == "42501", e)

            print("assigning")
            as_user(cur, ADMIN)
            e = err(cur, ASSIGN, (tuition, [AMAN], ay_start, big, None))
            report("fixed discount above the fee refused", e and "more than the fee" in e[1], e)
            e = err(cur, ASSIGN, (tuition, [AMAN], ay_start, other, None))
            report("discount not linked to this fee refused", e and "doesn't apply" in e[1], e)
            r = js(cur, ASSIGN, (tuition, [AMAN], ay_start, sib, None))
            report("Aman: 12 monthly installments", r["installments_created"] == 12, r)
            rows = installments(cur, AMAN, "Tuition")
            report("discount snapshotted: 1000 − 100 = 900", all(x[3] == 1000 and x[4] == 100 and x[5] == 900 for x in rows), rows[:2])
            month = one(cur, "select to_char(%s::date, 'FMMonth YYYY')", (ay_start,))
            report("first label + due date", rows[0][1] == month and rows[0][2] == ay_start[:8] + "10", rows[0])

            prev_json = js(cur, "select public.fee_assign_class_preview(%s, %s)::text", (tuition, D10))
            report("class preview: 3 new, 1 already", prev_json["to_assign_count"] == 3 and prev_json["already_count"] == 1, prev_json)
            r = js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            report("class assign: 3 students, 36 installments", r["assigned"] == 3 and r["installments_created"] == 36, r)
            e = err(cur, ASSIGN, (tuition, [AMAN], ay_start, None, None))
            report("duplicate assignment refused by name", e and "Aman" in e[1], e)
            r = js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            report("class assign again = nothing new", r["assigned"] == 0, r)
            as_user(cur, T_SCI)
            e = err(cur, ASSIGN, (lab, [PRIYA], ay_start, None, None))
            report("teacher can't assign", e and e[0] == "42501", e)
            as_user(cur, ADMIN)
            e = err(cur, ASSIGN, (tuition, ["99999999-0000-4000-8000-000000000099"], ay_start, None, None))
            report("unknown student refused", e and "not active students" in e[1], e)

            mid = one(cur, "select (%s::date + interval '8 months' + interval '14 days')::date::text", (ay_start,))
            r = js(cur, ASSIGN, (lab, [PRIYA], mid, None, None))
            rows = installments(cur, PRIYA, "Lab fee")
            report("joined mid-year: only Q3 + Q4", [x[1] for x in rows] == [f"Q3 {prev}", f"Q4 {prev}"], rows)
            report("Q3 due on the joining day (period already running)", rows[0][2] == mid, rows[0])
            js(cur, ASSIGN, (admission, [PRIYA], ay_start, None, None))
            rows = installments(cur, PRIYA, "Admission")
            report("one-time: one installment on the start date", len(rows) == 1 and rows[0][2] == ay_start and rows[0][3] == 5000, rows)

            print("changing a fee")
            r = structure(cur, "Tuition", 1200, year=prev, sid=tuition)
            report("save reports the 48 existing installments", r["existing_installments"] == 48, r)
            report("existing installments keep 1000", all(x[3] == 1000 for x in installments(cur, PRIYA, "Tuition")))
            as_user(cur, ADMIN)
            js(cur, ASSIGN, (tuition, [ST_STRAY], ay_start, None, None))
            report("new assignment uses 1200", all(x[3] == 1200 for x in installments(cur, ST_STRAY, "Tuition")))
            as_user(cur, ADMIN)
            e = err(cur, SAVE_STRUCTURE, (I1, tuition, "Tuition", "recurring", "quarterly", 1200, prev, 10, 100, 5, [D10]))
            report("repeat can't change once installments exist", e and "create a new fee" in e[1], e)
            impact = js(cur, "select public.fee_structure_impact(%s)::text", (tuition,))
            report("impact: 60 installments, 5 students", impact == {"existing_installments": 60, "active_students": 5}, impact)

            print("recording payments")
            pr = installments(cur, PRIYA, "Tuition")
            apr, may, jun, jul, aug = (x[0] for x in pr[:5])
            ravi_apr = installments(cur, RAVI, "Tuition")[0][0]
            as_user(cur, ADMIN)
            p1 = record(cur, PRIYA, 2500, allocs((apr, 1000), (may, 1000), (jun, 500)), pay_day, remarks="Apr–Jun")
            report("receipt number EDU-<year>-000001", p1["receipt_number"] == f"EDU-{year4}-000001", p1["receipt_number"])
            report("3 allocations returned", len(p1["allocations"]) == 3 and not p1["duplicate"])
            report("Apr + May paid, Jun partly", [status(cur, i)[0] for i in (apr, may, jun)] == ["paid", "paid", "partially_paid"])
            report("Jun: ₹500 pending, overdue", status(cur, jun)[1:3] == ("overdue", 500.0), status(cur, jun))
            report("Jul unpaid + overdue", status(cur, jul)[:2] == ("unpaid", "overdue"), status(cur, jul))

            as_user(cur, ADMIN)
            e = record_err(cur, PRIYA, 2000, allocs((jul, 1000), (aug, 500)), pay_day)
            report("allocations ≠ total refused", e and "add up to" in e[1], e)
            e = record_err(cur, PRIYA, 600, allocs((jun, 600)), pay_day)
            report("more than pending refused", e and "only ₹500.00 is pending" in e[1], e)
            e = record_err(cur, PRIYA, 1000, allocs((ravi_apr, 1000)), pay_day)
            report("another student's installment refused", e and "another student" in e[1], e)
            e = record_err(cur, PRIYA, 0, allocs((jul, 0)), pay_day)
            report("zero refused", e is not None, e)
            e = record_err(cur, PRIYA, Decimal("100.001"), json.dumps([{"fee_installment_id": jul, "amount": "100.001"}]), pay_day)
            report("3 decimals refused", e and "2 decimals" in e[1], e)
            e = record_err(cur, PRIYA, 100, allocs((jul, 100)), one(cur, "select (public.fee_today() + 1)::text"))
            report("future date refused", e and "future" in e[1], e)
            e = record_err(cur, PRIYA, 100, allocs((jul, 100)), pay_day, mode="paytm")
            report("unknown mode refused", e is not None, e)
            e = record_err(cur, PRIYA, 200, allocs((jul, 100), (jul, 100)), pay_day)
            report("same installment twice refused", e and "twice" in e[1], e)
            e = record_err(cur, PRIYA, 100, "[]", pay_day)
            report("no installment refused", e is not None, e)
            superuser(cur)
            report("failed calls stored nothing", one(cur, "select count(*) from fee_payments") == 1)

            print("idempotency")
            as_user(cur, ADMIN)
            p2 = record(cur, PRIYA, 300, allocs((jun, 300)), pay_day, key="req-0000-0001")
            p2b = record(cur, PRIYA, 300, allocs((jun, 300)), pay_day, key="req-0000-0001")
            report("same key → same payment", p2b["id"] == p2["id"] and p2b["duplicate"] is True)
            superuser(cur)
            report("no second row", one(cur, "select count(*) from fee_payments where idempotency_key = 'req-0000-0001'") == 1)
            as_user(cur, ADMIN)
            e = record_err(cur, RAVI, 300, allocs((ravi_apr, 300)), pay_day, key="req-0000-0001")
            report("same key for another student refused", e and "already used" in e[1], e)

            print("teachers")
            as_user(cur, T_SCI)
            p3 = record(cur, PRIYA, 100, allocs((jun, 100)), pay_day, mode="upi", ref="UPI123")
            report("teacher records for own student", p3["receipt_number"] == f"EDU-{year4}-000003", p3["receipt_number"])
            e = record_err(cur, RAVI, 100, allocs((ravi_apr, 100)), pay_day)
            report("teacher can't record for another class's student", e and e[0] == "42501", e)
            report("teacher sees own student's installments", count(cur, "select 1 from fee_installments where student_id = %s", (PRIYA,)) > 0)
            report("teacher doesn't see other students' fees", count(cur, "select 1 from fee_installments where student_id = %s", (RAVI,)) == 0
                   and count(cur, "select 1 from fee_installment_status where student_id = %s", (RAVI,)) == 0)
            report("teacher sees own student's payments", count(cur, "select 1 from fee_payments where student_id = %s", (PRIYA,)) == 3)
            e = err(cur, "select public.fee_reverse_payment(%s, 'teacher try')", (p1["id"],))
            report("teacher can't reverse", e and e[0] == "42501", e)
            as_user(cur, T_MATH)
            report("maths teacher sees Ravi, not Priya", count(cur, "select 1 from fee_installments where student_id = %s", (RAVI,)) > 0
                   and count(cur, "select 1 from fee_payments where student_id = %s", (PRIYA,)) == 0)
            as_user(cur, ADMIN2)
            report("other institute sees no payments", count(cur, "select 1 from fee_payments") == 0
                   and count(cur, "select 1 from fee_payment_allocations") == 0)

            print("reversal")
            as_user(cur, ADMIN)
            e = err(cur, "select public.fee_reverse_payment(%s, 'no')", (p1["id"],))
            report("reason required", e and "why" in e[1], e)
            rev = js(cur, "select public.fee_reverse_payment(%s, 'Entered for the wrong month')::text", (p1["id"],))
            report("payment marked reversed", rev["is_reversed"] is True)
            report("Apr unpaid again, Jun keeps the other 2 payments", status(cur, apr)[0] == "unpaid"
                   and status(cur, jun)[2:4] == (600.0, 400.0), status(cur, jun))
            superuser(cur)
            report("payment + allocations kept", one(cur, "select count(*) from fee_payment_allocations where payment_id = %s", (p1["id"],)) == 3)
            as_user(cur, ADMIN)
            e = err(cur, "select public.fee_reverse_payment(%s, 'again please')", (p1["id"],))
            report("double reverse refused", e and "already reversed" in e[1], e)
            p4 = record(cur, PRIYA, 1000, allocs((apr, 1000)), pay_day)
            report("reversed money can be recorded again", status(cur, apr)[0] == "paid" and p4["receipt_number"].endswith("000004"))

            print("immutability (even from the SQL editor)")
            superuser(cur)
            e = err(cur, "update fee_payments set total_amount = 1 where id = %s", (p4["id"],))
            report("payment amount can't be edited", e and e[0] == "42501", e)
            e = err(cur, "update fee_payments set is_reversed = false where id = %s", (p1["id"],))
            report("reversal can't be undone", e and e[0] == "42501", e)
            e = err(cur, "delete from fee_payments where id = %s", (p4["id"],))
            report("payment can't be deleted", e and e[0] == "42501", e)
            e = err(cur, "delete from fee_payment_allocations where payment_id = %s", (p4["id"],))
            report("allocation can't be deleted", e and e[0] == "42501", e)
            e = err(cur, "update fee_installments set base_amount = 1 where id = %s", (jul,))
            report("installment amount locked", e and e[0] == "42501", e)
            e = err(cur, "delete from fee_payment_reversals")
            report("reversal log can't be deleted", e and e[0] == "42501", e)
            e = err(cur, f"""begin;
                insert into fee_payments (id, institute_id, student_id, total_amount, payment_date, payment_mode, received_by,
                  receipt_number, academic_year) values ('f0000000-0000-4000-8000-000000000001', '{I1}', '{PRIYA}', 500,
                  '{pay_day}', 'cash', '{ADMIN}', 'MANUAL-1', '{prev}');
                insert into fee_payment_allocations (payment_id, fee_installment_id, amount)
                  values ('f0000000-0000-4000-8000-000000000001', '{jul}', 100);
                commit;""")
            cur.execute("rollback") if conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE else None
            report("unbalanced payment fails at commit", e and e[0] == "23514", e)
            e = err(cur, f"""begin;
                insert into fee_payments (id, institute_id, student_id, total_amount, payment_date, payment_mode, received_by,
                  receipt_number, academic_year) values ('f0000000-0000-4000-8000-000000000002', '{I1}', '{PRIYA}', 5000,
                  '{pay_day}', 'cash', '{ADMIN}', 'MANUAL-2', '{prev}');
                insert into fee_payment_allocations (payment_id, fee_installment_id, amount)
                  values ('f0000000-0000-4000-8000-000000000002', '{jul}', 5000);
                commit;""")
            cur.execute("rollback") if conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE else None
            report("over-allocation fails at commit", e and e[0] == "23514", e)
            report("neither manual payment exists", one(cur, "select count(*) from fee_payments where receipt_number like 'MANUAL-%%'") == 0)

            print("waivers")
            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_waive_installment(%s, 100, 'x')", (jul,))
            report("teacher can't waive", e and e[0] == "42501", e)
            as_user(cur, ADMIN)
            w = js(cur, "select public.fee_waive_installment(%s, 400, 'Hardship')::text", (jul,))
            report("partial waiver: ₹600 left, still unpaid", (w["outstanding"], w["payment_status"]) == (600, "unpaid"), w)
            e = err(cur, "select public.fee_waive_installment(%s, 700, null)", (jul,))
            report("waiving more than pending refused", e and "₹600.00 is pending" in e[1], e)
            w = js(cur, "select public.fee_waive_installment(%s, 600, null)::text", (jul,))
            report("fully waived → 'waived', no due status", (w["payment_status"], w["due_status"]) == ("waived", None), w)
            superuser(cur)
            report("2 waiver log rows", one(cur, "select count(*) from fee_waivers where fee_installment_id = %s", (jul,)) == 2)
            e = err(cur, "update fee_installments set waived_amount = 0 where id = %s", (jul,))
            report("waiver can't be taken back", e and e[0] == "42501", e)

            print("late fee job")
            superuser(cur)
            n = one(cur, "select public.fee_apply_late_fees()")
            report("late fee applied to overdue unpaid installments", n > 0, n)
            report("Aug (unpaid): +100 → 1100", status(cur, aug)[4:7:2] == (1100.0, 100.0), status(cur, aug))
            # May was in the reversed payment, so it is unpaid again and gets the late fee; April was paid again
            report("Apr (paid again): no late fee", status(cur, apr)[6] == 0.0)
            report("May (its payment reversed): late fee", status(cur, may)[6] == 100.0)
            report("Jul (waived): no late fee", status(cur, jul)[6] == 0.0)
            report("Jun (part paid): +100, ₹700 pending", status(cur, jun)[2] == 700.0 and status(cur, jun)[6] == 100.0, status(cur, jun))
            report("second run changes nothing", one(cur, "select public.fee_apply_late_fees()") == 0)
            e = err(cur, "update fee_installments set late_fee_applied = 200 where id = %s", (aug,))
            report("late fee can't be applied twice", e and e[0] == "42501", e)
            report("Aman: discount + late fee = 1000 net", installments(cur, AMAN, "Tuition")[5][5] == 1000.0)

            print("derived status")
            superuser(cur)
            assign_id = one(cur, "select student_fee_assignment_id::text from fee_installments where id = %s", (aug,))
            cur.execute("""insert into fee_installments (student_fee_assignment_id, institute_id, student_id, installment_label, due_date, base_amount)
                           values (%s, %s, %s, 'T-upcoming', public.fee_today() + 3, 100), (%s, %s, %s, 'T-due', public.fee_today() - 2, 100)""",
                        (assign_id, I1, PRIYA, assign_id, I1, PRIYA))
            st = dict(cur.execute("select installment_label, due_status from fee_installment_status where installment_label like 'T-%%'").fetchall())
            report("future → upcoming, inside grace → due", st == {"T-upcoming": "upcoming", "T-due": "due"}, st)
            cur.execute("delete from fee_installments where installment_label like 'T-%%'")

            print("two people paying the same installment at once")
            a = connect_as(uri, ADMIN)
            b = connect_as(uri, ADMIN)
            out = {}
            a.execute(RECORD, (RAVI, 700, pay_day, "cash", None, None, allocs((ravi_apr, 700)), None))

            def second():
                try:
                    b.execute(RECORD, (RAVI, 700, pay_day, "cash", None, None, allocs((ravi_apr, 700)), None))
                    b.commit()
                    out["b"] = "ok"
                except psycopg.Error as ex:
                    b.rollback()
                    out["b"] = ex.diag.message_primary
            th = threading.Thread(target=second)
            th.start()
            time.sleep(1.5)
            report("second payment waits for the first", th.is_alive())
            a.commit()
            th.join(10)
            # Ravi's April has the ₹100 late fee by now: 1100 − 700 = 400 left for the second payment
            report("second payment refused after the first commits", "only ₹400.00 is pending" in str(out.get("b")), out)
            a.close()
            b.close()
            report("installment got exactly ₹700", status(cur, ravi_apr)[3] == 700.0, status(cur, ravi_apr))

            superuser(cur)
            nums = [int(re.sub(r".*-", "", r[0])) for r in cur.execute(
                "select receipt_number from fee_payments where institute_id = %s and academic_year = %s order by receipt_number", (I1, prev)).fetchall()]
            report("receipt numbers 1..N without gaps", nums == list(range(1, len(nums) + 1)), nums)

            print("rollback + re-apply")
            apply(cur, "60_fee_management_rollback.sql")
            superuser(cur)
            report("rollback removed every fee table", one(cur, "select count(*) from pg_class where relname like 'fee\\_%%' and relkind = 'r'") == 0
                   and one(cur, "select count(*) from pg_proc where proname like 'fee\\_%%' or proname like 'a4\\_fee\\_%%'") == 0)
            apply(cur, "60_fee_management.sql")
            report("re-apply after rollback works", one(cur, "select count(*) from pg_class where relname like 'fee\\_%%' and relkind = 'r'") == 12)

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

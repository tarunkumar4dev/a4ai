"""Local check for 61_fee_reports.sql (+ rollback) on a throw-away Postgres (never live). Needs 60.

    python supabase/tests/61_fee_reports_test.py

Baseline = 60's test baseline (34 → 33). Fees use the PREVIOUS academic year, so every installment is past due
and the numbers below don't depend on today's date. Data (Tuition ₹1000/month, Lab fee ₹3000/quarter):
  10th class  Priya  tuition fully paid; lab Q1 paid, Q2 ₹1000 of 3000, Q3 ₹500 paid then REVERSED, Q4 ₹500 waived
              Aman   tuition Apr–Sep paid (₹6000)
              Ravi   nothing paid
              Old    tuition fully paid (in May)
  XI-Commerce Kiran  tuition Apr + May paid (₹2000)
June payments: 12000 cash, 3000 upi, 1000 cheque, (500 bank_transfer reversed), 6000 upi, 2000 cash. May: 12000 bank.
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t60", HERE / "60_fee_management_test.py")
t60 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t60)
t34, t33 = t60.t34, t60.t33

I1, I2, D10, D11 = t33.I1, t33.I2, t33.D10, t33.D11
ADMIN, ADMIN2, TEACHER33 = t33.ADMIN, t33.ADMIN2, t33.TEACHER
T_SCI, T_MATH = t34.T_SCI, t34.T_MATH
ST_OLD, AMAN, PRIYA, RAVI = t33.ST1, t34.AMAN, t34.PRIYA, t34.RAVI
B_ECO = t33.B_ECO
KIRAN = "5a000000-0000-4000-8000-000000000009"

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
err, js, allocs, record, structure = t60.err, t60.js, t60.allocs, t60.record, t60.structure
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
SU = None


def inst_ids(student, fee):
    return [r[0] for r in SU.execute("""select id::text from fee_installment_status where student_id = %s and fee_name = %s
                                        order by due_date""", (student, fee)).fetchall()]


def rows(cur, sql, args=()):
    cur.execute(sql, args)
    cols = [c.name for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def main():
    global SU
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        uri = srv.get_uri()
        with psycopg.connect(uri, autocommit=True) as conn:
            cur = conn.cursor()
            SU = psycopg.connect(uri, autocommit=True).cursor()
            t60.SU = SU
            cur.execute(t33.BASELINE)
            cur.execute(t34.ATTENDANCE)
            apply(cur, "33_student_batches.sql")
            apply(cur, "34_roster_from_student_batches.sql")
            superuser(cur)
            cur.execute(t34.SEED)
            cur.execute("alter table public.profiles add column if not exists full_name text")   # live has it
            # 33's seed row predates 34's institute_id column; under 34 a row without it counts for nothing
            cur.execute("update public.teaching_assignments set institute_id = %s where teacher_id = %s", (I1, TEACHER33))
            cur.execute("insert into public.profiles (id, full_name) values (%s, 'Owner Sir')", (ADMIN,))
            cur.execute("""insert into public.students (id, institute_id, name, roll_no, department_id, batch_id, parent_name, parent_phone)
                           values (%s, %s, 'Kiran', '9', %s, %s, 'Mr Kiran', '9876500000')""", (KIRAN, I1, D11, B_ECO))
            apply(cur, "60_fee_management.sql")
            print("61 apply (twice)")
            apply(cur, "61_fee_reports.sql")
            apply(cur, "61_fee_reports.sql")
            superuser(cur)
            report("anon can't call any report", not any(one(cur, "select has_function_privilege('anon', %s, 'execute')", (f,)) for f in (
                "public.fee_dues_by_class(uuid)", "public.fee_dues_summary(uuid,text)", "public.fee_defaulters(int,uuid)",
                "public.fee_collection_summary(int,int,uuid)", "public.fee_student_ledger(uuid)", "public.fee_recent_payments(int,uuid)")))
            report("internal helpers closed", not any(one(cur, "select has_function_privilege('authenticated', %s, 'execute')", (f,)) for f in (
                "public.a4_fee_rows(uuid)", "public.a4_fee_admin_institute(uuid)", "public.a4_fee_reader_scope(uuid)",
                "public.a4_fee_teaches_class(uuid)", "public.a4_fee_staff_name(uuid,uuid)", "public.a4_fee_allocation_summary(uuid)")))

            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            y = int(prev[:4])

            def june(n):
                return f"{y}-06-{n + 1:02d}"

            print("setup through the 60 RPCs")
            as_user(cur, ADMIN)
            tuition = structure(cur, "Tuition", 1000, year=prev, depts=(D10, D11))["id"]
            lab = structure(cur, "Lab fee", 3000, rec="quarterly", year=prev, late=0, grace=0)["id"]
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D11, ay_start))
            js(cur, t60.ASSIGN, (lab, [PRIYA], ay_start, None, None))
            pt, pl = inst_ids(PRIYA, "Tuition"), inst_ids(PRIYA, "Lab fee")
            at, kt, ot = inst_ids(AMAN, "Tuition"), inst_ids(KIRAN, "Tuition"), inst_ids(ST_OLD, "Tuition")
            as_user(cur, ADMIN)
            record(cur, PRIYA, 12000, allocs(*[(i, 1000) for i in pt]), june(0), mode="cash")
            record(cur, PRIYA, 3000, allocs((pl[0], 3000)), june(1), mode="upi")
            record(cur, PRIYA, 1000, allocs((pl[1], 1000)), june(2), mode="cheque", ref="CHQ-77")
            wrong = record(cur, PRIYA, 500, allocs((pl[2], 500)), june(3), mode="bank_transfer")
            js(cur, "select public.fee_reverse_payment(%s, 'Cheque bounced')::text", (wrong["id"],))
            js(cur, "select public.fee_waive_installment(%s, 500, 'Sibling concession')::text", (pl[3],))
            record(cur, AMAN, 6000, allocs(*[(i, 1000) for i in at[:6]]), june(4), mode="upi")
            record(cur, ST_OLD, 12000, allocs(*[(i, 1000) for i in ot]), f"{y}-05-10", mode="bank_transfer")
            record(cur, KIRAN, 2000, allocs((kt[0], 1000), (kt[1], 1000)), june(5), mode="cash")
            superuser(cur)
            cur.execute("""insert into fee_reminders (fee_installment_id, institute_id, student_id, sent_at, message_content, delivery_status,
                           triggered_by, dedup_key) select id, institute_id, student_id, now(), 'test', 'sent', 'manual', 'r-1'
                           from fee_installments where student_id = %s order by due_date limit 1""", (RAVI,))

            print("fee_dues_by_class")
            as_user(cur, ADMIN)
            d = rows(cur, "select * from public.fee_dues_by_class(%s)", (D10,))
            report("sorted by outstanding: Ravi, Priya, Aman, Old", [(r["student_name"], r["outstanding"]) for r in d]
                   == [("Ravi", 12000), ("Priya", 7500), ("Aman", 6000), ("Old student", 0)], [(r["student_name"], r["outstanding"]) for r in d])
            p = next(r for r in d if r["student_name"] == "Priya")
            report("Priya: due 24000, paid 16000 (reversal excluded), waived 500",
                   (p["total_due"], p["total_paid"], p["total_waived"]) == (24000, 16000, 500), p)
            report("Priya: 16 installments, 13 settled, 3 overdue", (p["installment_count"], p["paid_count"], p["overdue_count"]) == (16, 13, 3), p)
            report("Priya: oldest overdue = lab Q2 (10 Jul)", str(p["oldest_overdue_date"]) == f"{y}-07-10", p["oldest_overdue_date"])
            report("Priya: last payment ignores the reversed one", str(p["last_payment_date"]) == june(2), p["last_payment_date"])
            o = next(r for r in d if r["student_name"] == "Old student")
            report("fully paid: nothing overdue, 0 days", (o["oldest_overdue_date"], o["days_overdue"], o["overdue_count"], o["paid_count"]) == (None, 0, 0, 12), o)
            report("days overdue = today − oldest overdue", d[0]["days_overdue"] == one(cur, "select public.fee_today() - %s::date", (f"{y}-04-10",)))
            report("class name filled", all(r["class_name"] == "10th class" for r in d))
            as_user(cur, T_SCI)
            report("science teacher: only students they can see (no Ravi)",
                   sorted(r["student_name"] for r in rows(cur, "select * from public.fee_dues_by_class(%s)", (D10,))) == ["Aman", "Old student", "Priya"])
            as_user(cur, T_MATH)
            report("maths teacher: Aman + Ravi",
                   sorted(r["student_name"] for r in rows(cur, "select * from public.fee_dues_by_class(%s)", (D10,))) == ["Aman", "Ravi"])
            as_user(cur, TEACHER33)
            e = err(cur, "select * from public.fee_dues_by_class(%s)", (D10,))
            report("teacher of another class refused", e and e[0] == "42501", e)
            report("…but sees their own class", [r["student_name"] for r in rows(cur, "select * from public.fee_dues_by_class(%s)", (D11,))] == ["Kiran"])
            as_user(cur, ADMIN2)
            e = err(cur, "select * from public.fee_dues_by_class(%s)", (D10,))
            report("other institute's owner refused", e and e[0] == "42501", e)

            print("fee_dues_summary")
            as_user(cur, ADMIN)
            s = js(cur, "select public.fee_dues_summary(null, %s)::text", (prev,))
            report("totals", (s["total_due"], s["total_collected"], s["total_waived"], s["total_outstanding"], s["total_overdue"])
                   == (72000, 36000, 500, 35500, 35500), s)
            report("5 students, 4 defaulters, 50.0 %", (s["student_count"], s["defaulter_count"], s["collection_rate"]) == (5, 4, 50.0), s)
            c = {x["class_name"]: x for x in s["classes"]}
            report("class rows", (c["10th class"]["student_count"], c["10th class"]["total_due"], c["10th class"]["total_collected"],
                                  c["10th class"]["outstanding"], c["10th class"]["collection_rate"]) == (4, 60000, 34000, 25500, 56.7)
                   and (c["XI - Commerce"]["total_due"], c["XI - Commerce"]["outstanding"], c["XI - Commerce"]["collection_rate"]) == (12000, 10000, 16.7), s["classes"])
            report("class rows add up to the totals", all(sum(x[k] for x in s["classes"]) == s[t] for k, t in (
                ("total_due", "total_due"), ("total_collected", "total_collected"), ("outstanding", "total_outstanding"),
                ("overdue", "total_overdue"), ("student_count", "student_count"))))
            report("explicit institute = same answer", js(cur, "select public.fee_dues_summary(%s, %s)::text", (I1, prev)) == s)
            cur_year = js(cur, "select public.fee_dues_summary()::text")
            report("default = current year (no fees there yet)", (cur_year["total_due"], cur_year["classes"], cur_year["collection_rate"]) == (0, [], None), cur_year)
            e = err(cur, "select public.fee_dues_summary(null, '2025-27')")
            report("bad academic year refused", e and e[0] == "22023", e)
            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_dues_summary(null, %s)", (prev,))
            report("teacher refused", e and e[0] == "42501", e)
            as_user(cur, ADMIN2)
            e = err(cur, "select public.fee_dues_summary(%s, %s)", (I1, prev))
            report("another institute's id refused", e and e[0] == "42501", e)
            report("own institute without an id", js(cur, "select public.fee_dues_summary(null, %s)::text", (prev,))["total_due"] == 0)

            print("fee_defaulters")
            as_user(cur, ADMIN)
            df = rows(cur, "select * from public.fee_defaulters()")
            report("longest overdue first: Ravi, Kiran, Priya, Aman", [r["student_name"] for r in df] == ["Ravi", "Kiran", "Priya", "Aman"], [r["student_name"] for r in df])
            byname = {r["student_name"]: r for r in df}
            report("overdue amounts + counts", [(byname[n]["overdue_amount"], byname[n]["overdue_installment_count"]) for n in ("Ravi", "Kiran", "Priya", "Aman")]
                   == [(12000, 12), (10000, 10), (7500, 3), (6000, 6)])
            report("class + parent filled", (byname["Kiran"]["class_name"], byname["Kiran"]["parent_phone"]) == ("XI - Commerce", "9876500000"))
            report("last reminder only for Ravi", byname["Ravi"]["last_reminder_date"] is not None and byname["Aman"]["last_reminder_date"] is None)
            report("last payment date", str(byname["Kiran"]["last_payment_date"]) == june(5) and byname["Ravi"]["last_payment_date"] is None)
            aman_days = one(cur, "select public.fee_today() - %s::date", (f"{y}-10-10",))
            report("min days filter drops Aman", [r["student_name"] for r in rows(cur, "select * from public.fee_defaulters(%s)", (aman_days + 1,))] == ["Ravi", "Kiran", "Priya"])
            report("exactly his days keeps Aman", "Aman" in [r["student_name"] for r in rows(cur, "select * from public.fee_defaulters(%s)", (aman_days,))])
            e = err(cur, "select * from public.fee_defaulters(-1)")
            report("negative days refused", e and e[0] == "22023", e)
            as_user(cur, T_SCI)
            report("science teacher: Priya + Aman only", [r["student_name"] for r in rows(cur, "select * from public.fee_defaulters()")] == ["Priya", "Aman"])
            as_user(cur, T_MATH)
            report("maths teacher: Ravi + Aman only", [r["student_name"] for r in rows(cur, "select * from public.fee_defaulters()")] == ["Ravi", "Aman"])
            as_user(cur, TEACHER33)
            report("commerce teacher: Kiran only", [r["student_name"] for r in rows(cur, "select * from public.fee_defaulters()")] == ["Kiran"])
            as_user(cur, ADMIN2)
            report("other institute: none", rows(cur, "select * from public.fee_defaulters()") == [])
            e = err(cur, "select * from public.fee_defaulters(1, %s)", (I1,))
            report("other institute's id refused", e and e[0] == "42501", e)

            print("fee_collection_summary")
            as_user(cur, ADMIN)
            cs = js(cur, "select public.fee_collection_summary(6, %s)::text", (y,))
            report("June: ₹24000 in 5 payments (reversed excluded)", (cs["total_collected"], cs["total_transactions"]) == (24000, 5), cs)
            report("vs May ₹12000 → +100.0 %", (cs["previous_month_collected"], cs["change_percent"]) == (12000, 100.0), cs)
            report("modes", [(m["mode"], m["amount"], m["count"]) for m in cs["modes"]]
                   == [("cash", 14000, 2), ("upi", 9000, 2), ("cheque", 1000, 1), ("bank_transfer", 0, 0), ("other", 0, 0)], cs["modes"])
            days = {x["date"]: x["amount"] for x in cs["days"]}
            report("30 days, zeros included", len(cs["days"]) == 30 and days[june(3)] == 0 and days[june(29)] == 0)
            report("day amounts", (days[june(0)], days[june(1)], days[june(4)], days[june(5)]) == (12000, 3000, 6000, 2000))
            report("days add up to the total", sum(x["amount"] for x in cs["days"]) == cs["total_collected"])
            report("classes: collected this month + outstanding now", [(x["class_name"], x["collected"], x["outstanding"]) for x in cs["classes"]]
                   == [("10th class", 22000, 25500), ("XI - Commerce", 2000, 10000)], cs["classes"])
            may = js(cur, "select public.fee_collection_summary(5, %s)::text", (y,))
            report("May: previous month 0 → change null", (may["total_collected"], may["change_percent"]) == (12000, None), may)
            e = err(cur, "select public.fee_collection_summary(13, %s)", (y,))
            report("month 13 refused", e and e[0] == "22023", e)
            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_collection_summary(6, %s)", (y,))
            report("teacher refused", e and e[0] == "42501", e)

            print("fee_student_ledger")
            as_user(cur, ADMIN)
            lg = js(cur, "select public.fee_student_ledger(%s)::text", (PRIYA,))
            report("summary", lg["summary"] == {"total_due": 24000, "total_paid": 16000, "total_waived": 500, "outstanding": 7500, "overdue": 7500}, lg["summary"])
            report("student header", (lg["student"]["name"], lg["student"]["class_name"]) == ("Priya", "10th class"))
            fees = {a["fee_name"]: a for a in lg["assignments"]}
            report("two fees: 12 monthly + 4 quarterly", len(fees["Tuition"]["installments"]) == 12 and len(fees["Lab fee"]["installments"]) == 4)
            q = fees["Lab fee"]["installments"]
            report("Q1 paid / Q2 partial ₹1000 of 3000 / Q3 unpaid (reversed) / Q4 waived 500",
                   [(x["payment_status"], x["paid"], x["balance"], x["waived"]) for x in q]
                   == [("paid", 3000, 0, 0), ("partially_paid", 1000, 2000, 0), ("unpaid", 0, 3000, 0), ("unpaid", 0, 2500, 500)], q)
            report("unpaid past installments are overdue", [x["due_status"] for x in q] == ["past_due", "overdue", "overdue", "overdue"], [x["due_status"] for x in q])
            pays = lg["payments"]
            report("4 payments incl. the reversed one with its reason", len(pays) == 4 and
                   [(x["amount"], x["is_reversed"], x["reversal_reason"]) for x in pays if x["is_reversed"]] == [(500, True, "Cheque bounced")])
            report("received by = owner's profile name", all(x["received_by_name"] == "Owner Sir" for x in pays))
            report("allocations listed per payment", next(x for x in pays if x["amount"] == 12000)["allocations"][0]["period"] == f"April {y}")
            report("waiver listed", [(w["amount"], w["reason"]) for w in lg["waivers"]] == [(500, "Sibling concession")])
            report("no discount → nulls", fees["Tuition"]["discount_name"] is None and fees["Tuition"]["discount_value"] is None)
            as_user(cur, T_SCI)
            report("teacher of the student can open it", js(cur, "select public.fee_student_ledger(%s)::text", (PRIYA,))["summary"]["outstanding"] == 7500)
            as_user(cur, T_MATH)
            e = err(cur, "select public.fee_student_ledger(%s)", (PRIYA,))
            report("other teacher refused", e and e[0] == "42501", e)
            as_user(cur, ADMIN2)
            e = err(cur, "select public.fee_student_ledger(%s)", (PRIYA,))
            report("other institute refused", e and e[0] == "42501", e)
            as_user(cur, ADMIN)
            mid = one(cur, "select public.fee_save_discount(%s, null, 'Merit', 'percentage', 20, %s::uuid[])::text", (I1, [lab]))
            js(cur, t60.ASSIGN, (lab, [AMAN], ay_start, mid, None))
            disc = {a["fee_name"]: a for a in js(cur, "select public.fee_student_ledger(%s)::text", (AMAN,))["assignments"]}
            report("discount shown as \"20%\"", (disc["Lab fee"]["discount_name"], disc["Lab fee"]["discount_value"]) == ("Merit", "20%"), disc["Lab fee"])

            print("fee_recent_payments")
            as_user(cur, ADMIN)
            rp = rows(cur, "select * from public.fee_recent_payments()")
            report("7 payments, newest first", len(rp) == 7 and rp[0]["student_name"] == "Kiran", [r["student_name"] for r in rp])
            summ = {r["receipt_number"]: r["allocation_summary"] for r in rp}
            report("two months → \"Apr + May Tuition\"", rp[0]["allocation_summary"] == "Apr + May Tuition", rp[0]["allocation_summary"])
            report("twelve months → \"Apr–Mar Tuition (12)\"", "Apr–Mar Tuition (12)" in summ.values(), list(summ.values()))
            report("one quarter → \"Q1 <year> Lab fee\"", f"Q1 {prev} Lab fee" in summ.values(), list(summ.values()))
            report("six months → \"Apr–Sep Tuition (6)\"", "Apr–Sep Tuition (6)" in summ.values())
            rev = [r for r in rp if r["is_reversed"]]
            report("reversed payment listed as reversed", len(rev) == 1 and rev[0]["amount"] == 500, rev)
            report("received_by_name + class", rp[0]["received_by_name"] == "Owner Sir" and rp[0]["class_name"] == "XI - Commerce")
            report("limit", len(rows(cur, "select * from public.fee_recent_payments(3)")) == 3)
            e = err(cur, "select * from public.fee_recent_payments(0)")
            report("limit 0 refused", e and e[0] == "22023", e)
            as_user(cur, T_SCI)
            report("science teacher: their students' 6 payments", sorted({r["student_name"] for r in rows(cur, "select * from public.fee_recent_payments(50)")}) == ["Aman", "Old student", "Priya"]
                   and len(rows(cur, "select * from public.fee_recent_payments(50)")) == 6)
            as_user(cur, TEACHER33)
            report("commerce teacher: Kiran's 1", [r["student_name"] for r in rows(cur, "select * from public.fee_recent_payments()")] == ["Kiran"])
            as_user(cur, ADMIN2)
            report("other institute: none", rows(cur, "select * from public.fee_recent_payments()") == [])

            print("rollback + re-apply")
            apply(cur, "61_fee_reports_rollback.sql")
            superuser(cur)
            report("rollback removed the 61 functions, kept 60's data",
                   one(cur, "select count(*) from pg_proc where proname in ('fee_dues_summary', 'a4_fee_rows', 'fee_recent_payments')") == 0
                   and one(cur, "select count(*) from fee_payments") == 7)
            apply(cur, "61_fee_reports.sql")
            report("re-apply works", one(cur, "select count(*) from pg_proc where proname like 'fee\\_%%'") > 10)

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

"""Local check for 63_fee_agent.sql (+ rollback) on a throw-away Postgres (never live). Needs 60–62.

    python supabase/tests/63_fee_agent_test.py

Same baseline as 62's test, plus two "Rahul Kumar" (10th class in the science batch, XI-Commerce) for ambiguity.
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
ADMIN, ADMIN2, TEACHER33 = t33.ADMIN, t33.ADMIN2, t33.TEACHER
T_SCI, T_MATH = t34.T_SCI, t34.T_MATH
AMAN, PRIYA, RAVI, KIRAN = t34.AMAN, t34.PRIYA, t34.RAVI, t61.KIRAN
B_SCI, B_ECO = t34.B_SCI, t33.B_ECO
RAHUL10, RAHUL11 = "5a000000-0000-4000-8000-0000000000b1", "5a000000-0000-4000-8000-0000000000b2"

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
err, js, allocs, record, structure = t60.err, t60.js, t60.allocs, t60.record, t60.structure
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
SU = None
CREATE = "select public.fee_agent_action_create(%s, %s::jsonb, %s)::text"
EXEC = "select public.fee_agent_action_execute(%s)::text"


def rows(cur, sql, args=()):
    cur.execute(sql, args)
    cols = [c.name for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def q1(sql, args=()):
    return SU.execute(sql, args).fetchone()[0]


def main():
    global SU
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        uri = srv.get_uri()
        with psycopg.connect(uri, autocommit=True) as conn:
            cur = conn.cursor()
            SU = psycopg.connect(uri, autocommit=True).cursor()
            t60.SU = SU
            t62.SU = SU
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
            cur.execute("update public.teaching_assignments set institute_id = %s where teacher_id = %s", (I1, TEACHER33))
            cur.execute("""insert into public.students (id, institute_id, name, roll_no, department_id, batch_id, parent_name, parent_phone) values
                           (%s, %s, 'Kiran', '9', %s, %s, 'Mr Kiran', '9876500000'),
                           (%s, %s, 'Rahul Kumar', '21', %s, %s, 'Mr Kumar', '9876522222'),
                           (%s, %s, 'Rahul Kumar', '31', %s, %s, null, null)""",
                        (KIRAN, I1, D11, B_ECO, RAHUL10, I1, D10, B_SCI, RAHUL11, I1, D11, B_ECO))
            for f in ("60_fee_management.sql", "61_fee_reports.sql", "62_fee_notifications.sql"):
                apply(cur, f)
            print("63 apply (twice)")
            apply(cur, "63_fee_agent.sql")
            apply(cur, "63_fee_agent.sql")
            superuser(cur)
            report("RLS on, no direct writes, anon can't execute", one(cur, "select relrowsecurity from pg_class where oid = 'public.fee_agent_actions'::regclass")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_agent_actions', 'insert')")
                   and not one(cur, "select has_function_privilege('anon', 'public.fee_agent_action_execute(uuid)', 'execute')"))

            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            y = int(prev[:4])
            as_user(cur, ADMIN)
            tuition = structure(cur, "Tuition", 1000, year=prev, depts=(D10, D11))["id"]
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D11, ay_start))
            sib = one(cur, "select public.fee_save_discount(%s, null, 'Merit Scholarship', 'percentage', 20, %s::uuid[])::text", (I1, [tuition]))

            print("lookups")
            hits = rows(cur, "select * from public.fee_find_students('Rahul Kumar ji')")
            report("two Rahul Kumar, each with class", sorted(h["class_name"] for h in hits) == ["10th class", "XI - Commerce"], hits)
            report("what they owe comes along", all(h["outstanding"] == 12000 and h["overdue"] == 12000 for h in hits))
            report("phone flag", {h["roll_no"]: h["has_parent_phone"] for h in hits} == {"21": True, "31": False})
            report("one word is enough; roll no. works", len(rows(cur, "select * from public.fee_find_students('rahul')")) == 2
                   and [h["name"] for h in rows(cur, "select * from public.fee_find_students('21')")] == ["Rahul Kumar"])
            e = err(cur, "select * from public.fee_find_students('r')")
            report("1 letter refused", e and e[0] == "22023", e)
            as_user(cur, T_SCI)
            report("science teacher finds only the Rahul in their batch", [h["roll_no"] for h in rows(cur, "select * from public.fee_find_students('Rahul')")] == ["21"])
            as_user(cur, ADMIN2)
            report("other institute finds nobody", rows(cur, "select * from public.fee_find_students('Rahul')") == [])

            as_user(cur, ADMIN)
            report("'Class 10' → 10th class", [c["name"] for c in rows(cur, "select * from public.fee_find_classes('Class 10')")] == ["10th class"])
            report("'commerce' → XI - Commerce", [c["name"] for c in rows(cur, "select * from public.fee_find_classes('commerce wali class')")] == ["XI - Commerce"])
            report("'Class 12' → none", rows(cur, "select * from public.fee_find_classes('Class 12')") == [])
            as_user(cur, TEACHER33)
            report("teacher sees only classes they teach", [c["name"] for c in rows(cur, "select * from public.fee_find_classes('')")] == ["XI - Commerce"])

            as_user(cur, ADMIN)
            pr = t62.ids(PRIYA)
            p1 = record(cur, PRIYA, 2000, allocs((pr[0], 1000), (pr[1], 1000)), f"{y}-06-01", mode="upi")
            day = rows(cur, "select * from public.fee_payments_on_date(%s::date)", (f"{y}-06-01",))
            report("entries on a date", [(d["receipt_number"], d["amount"], d["allocation_summary"]) for d in day] == [(p1["receipt_number"], 2000, "Apr + May Tuition")], day)
            as_user(cur, T_SCI)
            e = err(cur, "select * from public.fee_payments_on_date(%s::date)", (f"{y}-06-01",))
            report("teacher can't list the day's entries", e and e[0] == "42501", e)

            as_user(cur, ADMIN)
            un = js(cur, "select public.fee_unpaid_for_period('December')::text")
            report("December: latest December, who still owes", un["period"] == f"December {y}" and un["count"] == 7 and un["total"] == 7000, un)
            un10 = js(cur, "select public.fee_unpaid_for_period('december', %s)::text", (D10,))
            report("…for one class", un10["count"] == 5 and {s["class_name"] for s in un10["students"]} == {"10th class"}, un10)
            report("unknown period → empty", js(cur, "select public.fee_unpaid_for_period('Smarch')::text")["count"] == 0)
            as_user(cur, T_MATH)
            report("teacher: only their students", {s["name"] for s in js(cur, "select public.fee_unpaid_for_period('December')::text")["students"]} == {"Aman", "Ravi"})

            as_user(cur, ADMIN)
            superuser(cur)
            cur.execute("update fee_assignments set discount_id = %s where student_id = %s", (sib, KIRAN))
            as_user(cur, ADMIN)
            ds = rows(cur, "select * from public.fee_discount_students()")
            report("scholarship students", [(d["student_name"], d["discount_name"], d["discount_value"]) for d in ds] == [("Kiran", "Merit Scholarship", "20%")], ds)
            fp = rows(cur, "select * from public.fee_find_payment(%s)", (" " + p1["receipt_number"].lower() + " ",))
            report("payment by receipt (case / spaces ignored)", [str(f["payment_id"]) for f in fp] == [p1["id"]], fp)
            as_user(cur, T_SCI)
            report("teacher finds no payment by receipt", rows(cur, "select * from public.fee_find_payment(%s)", (p1["receipt_number"],)) == [])

            print("confirmed actions")
            as_user(cur, ADMIN)
            rk = t62.ids(RAHUL10)
            plan = {"student_id": RAHUL10, "total_amount": 1500, "payment_date": f"{y}-07-01", "payment_mode": "cash",
                    "reference_number": None, "remarks": "via agent", "allocations": [{"fee_installment_id": rk[0], "amount": 1000}, {"fee_installment_id": rk[1], "amount": 500}]}
            a = js(cur, CREATE, ("record_payment", json.dumps(plan), "Rahul Kumar · 10th class · ₹1,500 cash"))
            report("action stored, nothing paid yet", q1("select count(*) from fee_payments where student_id = %s", (RAHUL10,)) == 0
                   and q1("select status from fee_agent_actions where id = %s", (a["id"],)) == "pending")
            as_user(cur, ADMIN2)
            e = err(cur, EXEC, (a["id"],))
            report("someone else can't confirm it", e and e[0] == "P0002", e)
            as_user(cur, ADMIN)
            r1 = js(cur, EXEC, (a["id"],))
            r2 = js(cur, EXEC, (a["id"],))
            report("confirm → one payment with a receipt", r1["replayed"] is False and r1["receipt_number"].startswith("EDU-")
                   and q1("select count(*) from fee_payments where student_id = %s", (RAHUL10,)) == 1)
            report("allocations as planned (oldest first)", q1("""select string_agg(a.amount::text, ',' order by i.due_date) from fee_payment_allocations a
                   join fee_installments i on i.id = a.fee_installment_id where a.payment_id = %s""", (r1["id"],)) == "1000.00,500.00")
            report("replayed confirmation → same receipt, no second payment", r2["replayed"] is True and r2["receipt_number"] == r1["receipt_number"]
                   and q1("select count(*) from fee_payments where student_id = %s", (RAHUL10,)) == 1)
            report("payment carries the agent idempotency key", q1("select idempotency_key from fee_payments where id = %s", (r1["id"],)) == f"agent:{a['id']}")
            report("audit row: who, result", q1("select user_id::text || ':' || status || ':' || (result->>'receipt_number') from fee_agent_actions where id = %s", (a["id"],))
                   == f"{ADMIN}:executed:{r1['receipt_number']}")

            bad = dict(plan, total_amount=5000, allocations=[{"fee_installment_id": rk[2], "amount": 5000}])
            b = js(cur, CREATE, ("record_payment", json.dumps(bad), "too much"))
            e = err(cur, EXEC, (b["id"],))
            report("over-allocation refused at execute", e is not None and "only ₹1000.00 is pending" in e[1], e)
            report("…and the action stays pending (not marked done)", q1("select status from fee_agent_actions where id = %s", (b["id"],)) == "pending"
                   and q1("select count(*) from fee_payments where student_id = %s", (RAHUL10,)) == 1)
            cur.execute("select public.fee_agent_action_cancel(%s)", (b["id"],))
            e = err(cur, EXEC, (b["id"],))
            report("cancelled action can't run", e and "cancelled" in e[1], e)
            c = js(cur, CREATE, ("reverse", json.dumps({"payment_id": r1["id"], "reason": "Wrong entry"}), "reverse"))
            superuser(cur)
            cur.execute("update fee_agent_actions set expires_at = now() - interval '1 minute' where id = %s", (c["id"],))
            as_user(cur, ADMIN)
            e = err(cur, EXEC, (c["id"],))
            report("expired confirmation refused", e and "expired" in e[1], e)

            as_user(cur, T_SCI)
            e = err(cur, CREATE, ("waive", json.dumps({"installment_id": rk[3], "amount": 100, "reason": "x"}), "waive"))
            report("teacher can't even create a waiver", e and e[0] == "42501", e)
            e = err(cur, CREATE, ("record_payment", json.dumps(dict(plan, student_id=RAVI)), "x"))
            report("teacher can't create a payment for another class's student", e and e[0] == "42501", e)
            ok = js(cur, CREATE, ("record_payment", json.dumps(dict(plan, allocations=[{"fee_installment_id": rk[2], "amount": 1000}], total_amount=1000)), "teacher pay"))
            report("teacher records for own student through an action", js(cur, EXEC, (ok["id"],))["receipt_number"].startswith("EDU-"))

            as_user(cur, ADMIN)
            w = js(cur, CREATE, ("waive", json.dumps({"installment_id": rk[3], "amount": 400, "reason": "Hardship"}), "waive 400"))
            js(cur, EXEC, (w["id"],)); js(cur, EXEC, (w["id"],))
            report("waive once even if confirmed twice", q1("select waived_amount from fee_installments where id = %s", (rk[3],)) == 400
                   and q1("select count(*) from fee_waivers where fee_installment_id = %s", (rk[3],)) == 1)
            rv = js(cur, CREATE, ("reverse", json.dumps({"payment_id": r1["id"], "reason": "Wrong entry"}), "reverse"))
            report("reverse through an action", js(cur, EXEC, (rv["id"],))["is_reversed"] is True)
            sa = js(cur, CREATE, ("set_structure_amount", json.dumps({"structure_id": tuition, "amount": 1200}), "Tuition → ₹1,200"))
            js(cur, EXEC, (sa["id"],))
            report("fee amount changed, classes kept", q1("select amount from fee_structures where id = %s", (tuition,)) == 1200
                   and q1("select count(*) from fee_structure_classes where fee_structure_id = %s", (tuition,)) == 2)
            report("existing installments untouched", q1("select bool_and(base_amount = 1000) from fee_installments i join fee_assignments fa on fa.id = i.student_fee_assignment_id where fa.fee_structure_id = %s", (tuition,)))
            pv = js(cur, "select public.fee_reminder_preview(%s::uuid[], null, true)::text", ([RAHUL10, KIRAN],))
            sr = js(cur, CREATE, ("send_reminders", json.dumps({"installment_ids": pv["installment_ids"]}), "remind 2"))
            res = js(cur, EXEC, (sr["id"],))
            report("reminders through an action: logged as agent_command", res["queued"] == 2
                   and q1("select count(distinct triggered_by) from fee_reminders where triggered_by <> 'receipt'") == 1
                   and q1("select min(triggered_by) from fee_reminders where triggered_by <> 'receipt'") == "agent_command")
            e = err(cur, CREATE, ("delete_everything", "{}", "x"))
            report("unknown action refused", e and e[0] == "22023", e)

            print("rollback + re-apply")
            apply(cur, "63_fee_agent_rollback.sql")
            superuser(cur)
            report("rollback: actions table gone, payments kept", q1("select to_regclass('public.fee_agent_actions') is null") and q1("select count(*) from fee_payments") == 3)
            apply(cur, "63_fee_agent.sql")
            report("re-apply works", q1("select to_regclass('public.fee_agent_actions') is not null"))

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

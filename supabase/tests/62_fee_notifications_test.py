"""Local check for 62_fee_notifications.sql (+ rollback) on a throw-away Postgres (never live). Needs 60 + 61.

    python supabase/tests/62_fee_notifications_test.py

Same baseline as 61's test. Fees use the PREVIOUS academic year (every installment past due). Parents:
Aman + Priya share one phone (siblings), Ravi and Kiran have their own, Old student has none.
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("t61", HERE / "61_fee_reports_test.py")
t61 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(t61)
t60, t34, t33 = t61.t60, t61.t34, t61.t33

I1, I2, D10, D11 = t33.I1, t33.I2, t33.D10, t33.D11
ADMIN, ADMIN2, TEACHER33 = t33.ADMIN, t33.ADMIN2, t33.TEACHER
T_SCI, T_MATH = t34.T_SCI, t34.T_MATH
ST_OLD, AMAN, PRIYA, RAVI, KIRAN = t33.ST1, t34.AMAN, t34.PRIYA, t34.RAVI, t61.KIRAN
ZOYA = "5a000000-0000-4000-8000-00000000000a"
B_ECO = t33.B_ECO

report, as_user, superuser, one, apply = t33.report, t33.as_user, t33.superuser, t33.one, t33.apply
err, js, allocs, record, structure = t60.err, t60.js, t60.allocs, t60.record, t60.structure
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
SU = None

SEND = "select public.fee_reminder_send(%s::uuid[], %s)::text"
PREVIEW = "select public.fee_reminder_preview(%s::uuid[], %s::uuid[], %s)::text"


def ids(student, fee="Tuition"):
    return [r[0] for r in SU.execute("select id::text from fee_installment_status where student_id = %s and fee_name = %s order by due_date",
                                     (student, fee)).fetchall()]


def q(sql, args=()):
    return SU.execute(sql, args).fetchall()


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
            cur.execute(t33.BASELINE)
            cur.execute(t34.ATTENDANCE)
            apply(cur, "33_student_batches.sql")
            apply(cur, "34_roster_from_student_batches.sql")
            superuser(cur)
            cur.execute(t34.SEED)
            cur.execute("alter table public.profiles add column if not exists full_name text")
            cur.execute("alter table auth.users add column if not exists phone text, add column if not exists raw_user_meta_data jsonb")
            cur.execute("alter table public.institutes add column if not exists logo_url text")   # live has it (audit 29 Sep)
            cur.execute("update auth.users set phone = '919800000001' where id = %s", (ADMIN,))
            cur.execute("insert into public.profiles (id, full_name) values (%s, 'Owner Sir')", (ADMIN,))
            cur.execute("update public.teaching_assignments set institute_id = %s where teacher_id = %s", (I1, TEACHER33))
            cur.execute("""insert into public.students (id, institute_id, name, roll_no, department_id, batch_id, parent_name, parent_phone)
                           values (%s, %s, 'Kiran', '9', %s, %s, 'Mr Kiran', '9876500000'),
                                  (%s, %s, 'Zoya', '10', %s, null, 'Mrs Zoya', '9876511111')""", (KIRAN, I1, D11, B_ECO, ZOYA, I1, D10))
            cur.execute("update public.students set parent_phone = '98111 22233', parent_name = 'Mr Sharma' where id in (%s, %s)", (AMAN, PRIYA))
            cur.execute("update public.students set parent_phone = '+91 99999 00001', parent_name = 'Mr Ravi' where id = %s", (RAVI,))
            apply(cur, "60_fee_management.sql")
            apply(cur, "61_fee_reports.sql")
            print("62 apply (twice)")
            apply(cur, "62_fee_notifications.sql")
            apply(cur, "62_fee_notifications.sql")
            superuser(cur)
            report("RLS on outbox / runs / links", one(cur, """select bool_and(relrowsecurity) from pg_class where oid in
                   ('public.fee_messages'::regclass, 'public.fee_job_runs'::regclass, 'public.fee_receipt_links'::regclass)"""))
            report("clients can't write the outbox or read runs / links",
                   not one(cur, "select has_table_privilege('authenticated', 'public.fee_messages', 'insert')")
                   and not one(cur, "select has_table_privilege('authenticated', 'public.fee_job_runs', 'select')")
                   and not one(cur, "select has_table_privilege('anon', 'public.fee_receipt_links', 'select')"))
            report("sender RPCs: service_role only", one(cur, "select has_function_privilege('service_role', 'public.fee_message_claim(int)', 'execute')")
                   and not one(cur, "select has_function_privilege('authenticated', 'public.fee_message_claim(int)', 'execute')")
                   and not one(cur, "select has_function_privilege('authenticated', 'public.fee_message_finish(uuid,boolean,text,text,boolean)', 'execute')"))
            report("cron jobs not callable by clients", not any(one(cur, "select has_function_privilege('authenticated', %s, 'execute')", (f,)) for f in (
                "public.fee_cron_generate_installments()", "public.fee_cron_apply_late_fees()", "public.fee_cron_weekly_owner_summary()", "public.fee_cron_dispatch()")))
            report("anon: only the receipt link", one(cur, "select has_function_privilege('anon', 'public.fee_receipt_by_token(text)', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.fee_reminder_send(uuid[],text)', 'execute')")
                   and not one(cur, "select has_function_privilege('anon', 'public.fee_receipt_data(uuid)', 'execute')"))
            report("₹ Indian grouping", [one(cur, "select public.a4_fee_inr(%s::numeric)", (str(v),)) for v in (150000, 1500.5, 999, 12345678, 0)]
                   == ["₹1,50,000", "₹1,500.50", "₹999", "₹1,23,45,678", "₹0"])
            report("phone normalisation", [one(cur, "select public.a4_fee_norm_phone(%s)", (v,)) for v in ("98111 22233", "+91 99999 00001", "09811122233", "12345", None)]
                   == ["919811122233", "919999900001", "919811122233", None, None])

            prev = one(cur, "select public.fee_academic_year_of((public.fee_today() - interval '1 year')::date)")
            ay_start = one(cur, "select public.fee_academic_year_start(%s)::text", (prev,))
            today = one(cur, "select public.fee_today()::text")
            y = int(prev[:4])
            as_user(cur, ADMIN)
            tuition = structure(cur, "Tuition", 1000, year=prev, depts=(D10, D11))["id"]
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D10, ay_start))
            js(cur, "select public.fee_assign_class(%s, %s, %s::date, null)::text", (tuition, D11, ay_start))

            print("reminders: preview")
            pv = js(cur, PREVIEW, ([ST_OLD, AMAN, PRIYA, RAVI, KIRAN], None, False))
            st = {tuple(r["students"]): r["status"] for r in pv["recipients"]}
            report("siblings = one parent, one message", st.get(("Aman", "Priya")) == "will_send", st)
            report("counts: 3 to send, 1 without phone", (pv["will_send"], pv["no_phone"], pv["already_today"]) == (3, 1, 0), pv)
            report("installments to send = 4 students × 12", len(pv["installment_ids"]) == 48)
            report("daily limit shown", (pv["daily_limit"], pv["sent_today"]) == (200, 0))
            report("phone shown as 10 digits", {r["phone"] for r in pv["recipients"]} == {"9811122233", "9999900001", "9876500000", None})
            superuser(cur)
            report("preview writes nothing", q1("select count(*) from fee_messages") == 0 and q1("select count(*) from fee_reminders") == 0)

            print("reminders: send")
            as_user(cur, ADMIN)
            res = js(cur, SEND, (pv["installment_ids"] + ids(ST_OLD), "manual"))
            report("3 messages queued, Old student skipped (no phone)", res["queued"] == 3
                   and [s["reason"] for s in res["skipped_reasons"] if s["student_name"] == "Old student"] == ["no_parent_phone"], res)
            superuser(cur)
            sib = q("select payload->>'text', to_phone, status from fee_messages where to_phone = '919811122233'")
            report("one sibling message lists both children", len(sib) == 1 and "Aman" in sib[0][0] and "Priya" in sib[0][0] and sib[0][2] == "queued", sib)
            report("message text is Hinglish with the total", "Total: ₹24,000" in sib[0][0] and "din overdue" in sib[0][0], sib[0][0][:200])
            report("template params have no new lines", q1("select bool_and(position(E'\\n' in p) = 0) from fee_messages m, jsonb_array_elements_text(m.payload->'params') p"))
            report("48 fee_reminders rows linked to messages", q1("select count(*) from fee_reminders where message_id is not null and triggered_by = 'manual'") == 48)
            report("dedup key = installment:day:trigger", q1("select bool_and(dedup_key = fee_installment_id || ':' || %s || ':manual') from fee_reminders", (today,)))
            as_user(cur, ADMIN)
            again = js(cur, SEND, (pv["installment_ids"], "manual"))
            report("same send again: nothing queued, all skipped", again["queued"] == 0
                   and {s["reason"] for s in again["skipped_reasons"]} == {"parent_already_reminded_today"}, again)
            agent = js(cur, SEND, (ids(RAVI), "agent_command"))
            report("another trigger the same day: phone limit still holds", agent["queued"] == 0)
            e = err(cur, SEND, (ids(RAVI), "auto"))
            report("clients can't claim 'auto'", e and e[0] == "22023", e)
            as_user(cur, ADMIN2)
            e = err(cur, SEND, (ids(RAVI), "manual"))
            report("other institute's owner refused", e and e[0] == "42501", e)
            e = err(cur, PREVIEW, ([RAVI], None, False))
            report("…preview too", e and e[0] == "42501", e)
            as_user(cur, T_SCI)
            report("teacher previews own student", js(cur, PREVIEW, ([PRIYA], None, False))["recipients"][0]["status"] == "already_reminded_today")
            e = err(cur, SEND, (ids(RAVI), "manual"))
            report("teacher can't remind another class's student", e and e[0] == "42501", e)
            superuser(cur)
            report("failed calls wrote nothing", q1("select count(*) from fee_messages where kind = 'reminder'") == 3)

            print("institute daily limit")
            cur.execute("""insert into fee_messages (institute_id, kind, to_phone, payload, dedup_key)
                           select %s, 'reminder', '9100000' || lpad(g::text, 5, '0'), '{}'::jsonb, 'fake:' || g from generate_series(1, 197) g""", (I1,))
            as_user(cur, ADMIN)
            # Zoya (10th class) already has Tuition from the class assignment
            zp = js(cur, PREVIEW, ([ZOYA], None, False))
            report("preview shows the limit", zp["recipients"][0]["status"] == "institute_daily_limit" and zp["over_limit"] == 1, zp)
            zs = js(cur, SEND, (ids(ZOYA), "manual"))
            report("200 a day: the 201st parent is skipped", zs["queued"] == 0 and zs["skipped_reasons"][0]["reason"] == "institute_daily_limit", zs)
            superuser(cur)
            cur.execute("delete from fee_messages where dedup_key like 'fake:%%'")

            print("sender: claim / finish / retries")
            cur.execute("set role service_role")
            claimed = cur.execute("select id::text, attempts from public.fee_message_claim(10)").fetchall()
            report("claim takes the 3 queued messages", len(claimed) == 3 and all(a == 1 for _, a in claimed))
            report("claimed twice = nothing", len(cur.execute("select * from public.fee_message_claim(10)").fetchall()) == 0)
            m1, m2, m3 = (c[0] for c in claimed)
            report("1st failure → retry in 1 min", one(cur, "select public.fee_message_finish(%s, false, null, 'HTTP 500', true)", (m1,)) == "queued"
                   and 55 <= q1("select extract(epoch from next_attempt_at - now()) from fee_messages where id = %s", (m1,)) <= 65)
            cur.execute("reset role")
            cur.execute("update fee_messages set next_attempt_at = now() where id = %s", (m1,))
            cur.execute("set role service_role")
            cur.execute("select * from public.fee_message_claim(10)")
            report("2nd failure → retry in 5 min", one(cur, "select public.fee_message_finish(%s, false, null, 'HTTP 500', true)", (m1,)) == "queued"
                   and 295 <= q1("select extract(epoch from next_attempt_at - now()) from fee_messages where id = %s", (m1,)) <= 305)
            cur.execute("reset role")
            cur.execute("update fee_messages set next_attempt_at = now() where id = %s", (m1,))
            cur.execute("set role service_role")
            cur.execute("select * from public.fee_message_claim(10)")
            report("3rd failure → failed, no more tries", one(cur, "select public.fee_message_finish(%s, false, null, 'HTTP 500', true)", (m1,)) == "failed")
            report("finish on a finished message changes nothing", one(cur, "select public.fee_message_finish(%s, true, 'wamid.x', null, true)", (m1,)) == "failed")
            report("non-retryable failure is final at once", one(cur, "select public.fee_message_finish(%s, false, null, 'template missing', false)", (m2,)) == "failed")
            report("success → sent", one(cur, "select public.fee_message_finish(%s, true, 'wamid.ok3', null, true)", (m3,)) == "sent")
            cur.execute("select public.fee_message_status('wamid.ok3', 'delivered')")
            cur.execute("reset role")
            report("webhook 'delivered' recorded", q1("select status from fee_messages where id = %s", (m3,)) == "delivered")
            report("fee_reminders follow their message", set(q("select distinct delivery_status from fee_reminders where message_id = %s", (m1,))) == {("failed",)}
                   and set(q("select distinct delivery_status from fee_reminders where message_id = %s", (m3,))) == {("delivered",)}
                   and q1("select bool_and(sent_at is not null) from fee_reminders where message_id = %s", (m3,)))
            as_user(cur, ADMIN)
            e = err(cur, "select * from public.fee_message_claim(1)")
            report("a signed-in user can't claim", e and e[0] == "42501", e)

            print("receipts")
            as_user(cur, ADMIN)
            pi = ids(PRIYA)
            p1 = record(cur, PRIYA, 2000, allocs((pi[0], 1000), (pi[1], 1000)), f"{y}-06-01", mode="upi")
            superuser(cur)
            rc = q("select id::text, status, payment_id::text, to_phone, payload->>'text' from fee_messages where kind = 'receipt'")
            report("receipt queued at commit, even though the parent got a reminder today", len(rc) == 1 and rc[0][1] == "queued"
                   and rc[0][2] == p1["id"] and rc[0][3] == "919811122233" and p1["receipt_number"] in rc[0][4], rc)
            report("receipt logged per paid installment (triggered_by receipt)", q1("""select count(*) from fee_reminders where triggered_by = 'receipt'
                   and payment_id = %s and message_id = %s""", (p1["id"], rc[0][0])) == 2)
            as_user(cur, ADMIN)
            record(cur, ST_OLD, 1000, allocs((ids(ST_OLD)[0], 1000)), f"{y}-06-01")
            e = t60.record_err(cur, PRIYA, 500, allocs((pi[2], 400)), f"{y}-06-01")
            superuser(cur)
            report("no phone → payment saved, no receipt message", q1("select count(*) from fee_messages where kind = 'receipt'") == 1)
            report("a refused payment queues nothing", e is not None and q1("select count(*) from fee_reminders where triggered_by = 'receipt'") == 2)
            as_user(cur, ADMIN)
            data = js(cur, "select public.fee_receipt_data(%s)::text", (p1["id"],))
            report("receipt data: lines, total, names", [l["period"] for l in data["lines"]] == [f"April {y}", f"May {y}"] and data["total"] == 2000
                   and data["received_by_name"] == "Owner Sir" and data["student"]["class_name"] == "10th class" and data["is_reversed"] is False, data)
            report("balance shown per installment", all(l["balance_now"] == 0 for l in data["lines"]))
            before = q1("select count(*) from fee_payments") , q1("select count(*) from fee_messages")
            js(cur, "select public.fee_receipt_data(%s)::text", (p1["id"],))
            report("reading a receipt changes nothing", (q1("select count(*) from fee_payments"), q1("select count(*) from fee_messages")) == before)
            token = one(cur, "select public.fee_receipt_link(%s)", (p1["id"],))
            report("link reused (the receipt message already made one)", q1("select count(*) from fee_receipt_links where payment_id = %s", (p1["id"],)) == 1)
            as_user(cur, T_MATH)
            e = err(cur, "select public.fee_receipt_data(%s)", (p1["id"],))
            report("other class's teacher can't read the receipt", e and e[0] == "42501", e)
            as_user(cur, None, role="anon")
            pub = js(cur, "select public.fee_receipt_by_token(%s)::text", (token,))
            report("parent opens the link without signing in (no internal id)", pub["receipt_number"] == p1["receipt_number"] and "payment_id" not in pub)
            e = err(cur, "select public.fee_receipt_by_token('not-a-real-token-xyz')")
            report("bad link refused", e is not None, e)
            superuser(cur)
            cur.execute("update fee_receipt_links set expires_at = now() - interval '1 day' where token = %s", (token,))
            as_user(cur, None, role="anon")
            e = err(cur, "select public.fee_receipt_by_token(%s)", (token,))
            report("expired link refused", e and "expired" in e[1], e)

            print("reversal notes")
            as_user(cur, ADMIN)
            js(cur, "select public.fee_reverse_payment(%s, 'Cheque bounced')::text", (p1["id"],))
            superuser(cur)
            report("unsent receipt cancelled, no reversal note", q1("select status from fee_messages where kind = 'receipt' and payment_id = %s", (p1["id"],)) == "cancelled"
                   and q1("select count(*) from fee_messages where kind = 'reversal'") == 0)
            as_user(cur, ADMIN)
            rp = record(cur, RAVI, 1000, allocs((ids(RAVI)[0], 1000)), f"{y}-06-02")
            cur.execute("reset role")
            cur.execute("set role service_role")
            for mid, _k in cur.execute("select id, kind from public.fee_message_claim(50)").fetchall():
                cur.execute("select public.fee_message_finish(%s, true, %s, null, true)", (mid, f"wamid.{mid}"))
            as_user(cur, ADMIN)
            js(cur, "select public.fee_reverse_payment(%s, 'Wrong student')::text", (rp["id"],))
            superuser(cur)
            rev = q("select status, payload->>'text' from fee_messages where kind = 'reversal' and payment_id = %s", (rp["id"],))
            report("sent receipt → 'reversed' note queued with the reason", len(rev) == 1 and rev[0][0] == "queued" and "Wrong student" in rev[0][1], rev)
            as_user(cur, ADMIN)
            rd = js(cur, "select public.fee_receipt_data(%s)::text", (rp["id"],))
            report("reversed receipt says so, with reason + date", rd["is_reversed"] is True and rd["reversal"]["reason"] == "Wrong student" and rd["reversal"]["reversed_at"])

            print("cron jobs")
            superuser(cur)
            g1 = json.loads(one(cur, "select public.fee_cron_generate_installments()::text"))
            g2 = json.loads(one(cur, "select public.fee_cron_generate_installments()::text"))
            report("generation twice: second run creates nothing", g2["installments_created"] == 0 and g1["institutes_ok"] == 1, (g1, g2))
            last = q("select id from fee_installments i where student_id = %s and not exists (select 1 from fee_payment_allocations a where a.fee_installment_id = i.id) order by due_date desc limit 1", (ZOYA,))[0][0]
            cur.execute("delete from fee_reminders where fee_installment_id = %s", (last,))
            cur.execute("delete from fee_installments where id = %s", (last,))
            g3 = json.loads(one(cur, "select public.fee_cron_generate_installments()::text"))
            report("a missing installment is re-created", g3["installments_created"] == 1, g3)
            report("runs logged with status + rows", q("select status, rows_affected from fee_job_runs where job_name = 'fee_cron_generate_installments' order by id")
                   == [("success", 0), ("success", 0), ("success", 1)])
            snap = q1("select sum(base_amount) + sum(discount_amount) from fee_installments")
            l1 = json.loads(one(cur, "select public.fee_cron_apply_late_fees()::text"))
            l2 = json.loads(one(cur, "select public.fee_cron_apply_late_fees()::text"))
            report("late fees twice: applied once", l1["late_fees_applied"] > 0 and l2["late_fees_applied"] == 0, (l1, l2))
            report("base / discount untouched", q1("select sum(base_amount) + sum(discount_amount) from fee_installments") == snap)
            w1 = json.loads(one(cur, "select public.fee_cron_weekly_owner_summary()::text"))
            w2 = json.loads(one(cur, "select public.fee_cron_weekly_owner_summary()::text"))
            report("weekly summary once per week per institute", (w1["queued"], w2["queued"]) == (1, 0), (w1, w2))
            ws = q("select to_phone, payload->>'text', dedup_key from fee_messages where kind = 'weekly_summary'")
            report("summary goes to the owner's phone with the nudge", ws[0][0] == "919800000001" and "defaulters dikhao" in ws[0][1]
                   and ws[0][2].startswith(f"weekly_summary:{I1}:"), ws)
            cur.execute("update fee_messages set status = 'sending', updated_at = now() - interval '11 minutes' where kind = 'weekly_summary'")
            one(cur, "select public.fee_cron_dispatch()")
            report("stuck send goes back to the queue", q1("select status from fee_messages where kind = 'weekly_summary'") == "queued")

            print("app helpers")
            as_user(cur, ADMIN)
            report("ensure after today's successful run = instant no-op", one(cur, "select public.fee_ensure_installments(%s)", (I1,)) == 0)
            superuser(cur)
            cur.execute("delete from fee_reminders where fee_installment_id = %s", (last,))
            cur.execute("delete from fee_installments where id = (select id from fee_installments i where student_id = %s and not exists (select 1 from fee_payment_allocations a where a.fee_installment_id = i.id) order by due_date desc limit 1)", (ZOYA,))
            cur.execute("delete from fee_job_runs where job_name = 'fee_cron_generate_installments'")
            as_user(cur, ADMIN)
            report("without a run today it generates", one(cur, "select public.fee_ensure_installments(%s)", (I1,)) == 1)
            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_ensure_installments(%s)", (I1,))
            report("teacher can't", e and e[0] == "42501", e)
            superuser(cur)
            one(cur, "select public.fee_cron_generate_installments()")
            as_user(cur, ADMIN)
            h = js(cur, "select public.fee_health(%s)::text", (I1,))
            jobs = {j["job_name"]: j for j in h["jobs"]}
            report("health: 3 jobs, fresh ones not stale", set(jobs) == {"fee_cron_generate_installments", "fee_cron_apply_late_fees", "fee_cron_weekly_owner_summary"}
                   and not jobs["fee_cron_generate_installments"]["stale"] and not jobs["fee_cron_apply_late_fees"]["stale"], jobs)
            report("health: failed + sent counts, failed parents listed", h["failed_7d"] == 2 and h["sent_7d"] >= 2
                   and {f["student_name"] for f in h["failed"]} <= {"Aman", "Priya", "Ravi", "Kiran"} and len(h["failed"]) == 2, h)
            superuser(cur)
            cur.execute("update fee_job_runs set started_at = now() - interval '40 hours' where job_name = 'fee_cron_apply_late_fees'")
            as_user(cur, ADMIN)
            report("a daily job without success for 36 h is stale", next(j for j in js(cur, "select public.fee_health(%s)::text", (I1,))["jobs"]
                                                                    if j["job_name"] == "fee_cron_apply_late_fees")["stale"] is True)
            as_user(cur, T_SCI)
            e = err(cur, "select public.fee_health(%s)", (I1,))
            report("teacher can't see health", e and e[0] == "42501", e)

            print("rollback + re-apply")
            apply(cur, "62_fee_notifications_rollback.sql")
            superuser(cur)
            report("rollback: outbox gone, payments kept", q1("select to_regclass('public.fee_messages') is null") and q1("select count(*) from fee_payments") == 3
                   and q1("select count(*) from pg_trigger where tgname in ('fee_payments_queue_receipt', 'fee_payments_reversed_note')") == 0)
            apply(cur, "62_fee_notifications.sql")
            report("re-apply works", q1("select to_regclass('public.fee_messages') is not null"))

    print(f"\n{'ALL PASS' if t33.failures == 0 else f'{t33.failures} FAILED'}")
    sys.exit(1 if t33.failures else 0)


if __name__ == "__main__":
    main()

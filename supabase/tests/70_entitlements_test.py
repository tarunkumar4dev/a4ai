"""Local check for 70_entitlements_metering.sql (+ rollback) on a throw-away Postgres 16 (never live).

    python supabase/tests/70_entitlements_test.py        # needs pgserver + psycopg

Baseline = the live billing tables as the payment pipeline (20261001200000) uses them, then that migration itself, 44
(ai_events) and 70 twice. Covers: the old race, the acceptance test (limit 2 → third refused, counter 2 of 2), parallel
requests on the last credit, retries under one key, refunds, limits per plan, upgrade_to, WhatsApp, the daily
reconcile, the backfill, who may call what, 32 refusing to run afterwards, and the rollback.
"""
import pathlib
import sys
import tempfile
import threading
import uuid

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASELINE = """
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid());
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create table public.plans (id uuid primary key default gen_random_uuid(), slug text unique not null, display_name text,
  test_limit integer, price_paise integer not null default 0, price_yearly_paise integer, features jsonb default '[]',
  is_active boolean default true, sort_order int, category text);
create table public.teacher_profiles (id uuid primary key references auth.users(id), email text, phone text,
  plan_id uuid references public.plans(id), updated_at timestamptz default now());
create table public.subscriptions (id uuid primary key default gen_random_uuid(), user_id uuid unique not null,
  plan_id uuid references public.plans(id), status text, razorpay_order_id text, razorpay_payment_id text,
  starts_at timestamptz, expires_at timestamptz);
create table public.payments (id uuid primary key default gen_random_uuid(), user_id uuid, plan_id uuid, amount_paise int,
  status text, razorpay_order_id text unique, razorpay_payment_id text, razorpay_signature text, captured_at timestamptz,
  subscription_id uuid, metadata jsonb);
create table public.usage_records (id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.teacher_profiles(id), action_type text not null, billing_period text not null,
  count integer not null default 0, created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (user_id, action_type, billing_period));
create function public.activate_subscription(uuid, text, text, text, text) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.record_usage(p_user_id uuid, p_action text) returns jsonb language plpgsql security definer as $$
declare n int; begin
  insert into public.usage_records (user_id, action_type, billing_period, count)
  values (p_user_id, p_action, to_char(now(), 'YYYY-MM'), 1)
  on conflict (user_id, action_type, billing_period) do update set count = usage_records.count + 1 returning count into n;
  return jsonb_build_object('recorded', true, 'used', n); end $$;
create function public.check_usage(p_user_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.increment_usage(p_user_id uuid, p_action text default 'test_generated') returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.get_user_plan_status(p_user_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
insert into public.plans (slug, display_name, test_limit, price_paise, category, is_active) values
  ('free', 'Free', 2, 0, 'individual', true), ('starter', 'Starter', 10, 19900, 'individual', true),
  ('pro', 'Pro', 25, 29900, 'individual', true), ('old_plan', 'Old', 50, 24900, 'individual', false),
  ('institute_start', 'Institute Starter', 100, 149900, 'institute', true),
  ('institute_max', 'Institute Max', -1, 999900, 'institute', true);
"""

failures = passed = 0


def report(name, ok, detail=""):
    global failures, passed
    failures += not ok
    passed += bool(ok)
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' — ' + str(detail)) if not ok else ''}")


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        uri = srv.get_uri()
        conn = psycopg.connect(uri, autocommit=True)
        cur = conn.cursor()

        def one(sql, args=()):
            cur.execute(sql, args)
            return cur.fetchone()[0]

        def apply(name):
            cur.execute((MIG / name).read_text(encoding="utf-8"))

        def err(sql, args=()):
            try:
                cur.execute(sql, args) if args else cur.execute(sql)
                return None
            except psycopg.Error as e:
                conn.rollback()
                return e

        def user(phone=None, plan=None, profile=True):
            u = str(one("insert into auth.users default values returning id"))
            if profile:
                cur.execute("insert into teacher_profiles (id, phone) values (%s, %s)", (u, phone))
            if plan:
                cur.execute("insert into subscriptions (user_id, plan_id, status, expires_at) "
                            "select %s, id, 'active', now() + interval '20 days' from plans where slug = %s", (u, plan))
            return u

        def reserve(u, rid=None, action="test_generated", reopen=False):
            return one("select a4_reserve_usage(%s, %s, %s, %s)", (u, action, rid or uuid.uuid4().hex, reopen))

        def used(u, action="test_generated"):
            cur.execute("select count from usage_records where user_id = %s and action_type = %s", (u, action))
            row = cur.fetchone()
            return row[0] if row else 0

        def status(u):
            return one("select get_user_plan_status(%s)", (u,))

        def parallel(n, sql, args_of):
            """n real connections released at the same moment → their results."""
            barrier, out = threading.Barrier(n), [None] * n

            def run(i):
                try:
                    with psycopg.connect(uri, autocommit=True) as c, c.cursor() as k:
                        barrier.wait()
                        k.execute(sql, args_of(i))
                        out[i] = k.fetchone()[0]
                except Exception as e:  # noqa: BLE001
                    out[i] = {"exception": repr(e)}
            ts = [threading.Thread(target=run, args=(i,)) for i in range(n)]
            [t.start() for t in ts]
            [t.join() for t in ts]
            return out

        cur.execute(BASELINE)
        apply("20261001200000_payment_pipeline.sql")
        apply("44_ai_events_telemetry.sql")

        print("before 70: the hole")
        u = user()
        cur.execute("insert into usage_records (user_id, action_type, billing_period, count) values (%s, 'test_generated', to_char(now(), 'YYYY-MM'), 1)", (u,))
        r = parallel(5, "select check_usage(%s)", lambda i: (u,))
        report("5 parallel checks all pass on the last credit", sum(x["allowed"] for x in r) == 5, r)

        print("70 apply (twice)")
        apply("70_entitlements_metering.sql")
        apply("70_entitlements_metering.sql")
        report("one a4_reserve_usage", one("select count(*) from pg_proc where proname = 'a4_reserve_usage'") == 1)
        report("every plan has its paper limit", one("select bool_and(e.limit_value = p.test_limit) from plans p join entitlements e on e.plan_id = p.id and e.feature_key = 'test_generated'"))
        report("32 now refuses to run", "replaced by 70" in str(err((MIG / "32_quota_reserve_voice_allowance.sql").read_text(encoding="utf-8"))))
        report("… and changed nothing", one("select count(*) from pg_proc where proname = 'a4_reserve_usage'") == 1)

        print("acceptance: Free account, limit 2")
        u = user()
        a, b, c = reserve(u), reserve(u), reserve(u)
        report("first two allowed", a["allowed"] and b["allowed"] and b["used"] == 2 and b["remaining"] == 0, (a, b))
        report("third refused with the payload", c["status"] == "limit_reached" and not c["allowed"]
               and (c["feature_key"], c["limit"], c["used"]) == ("test_generated", 2, 2), c)
        report("upgrade_to = next active plan with more", c["upgrade_to"] == {
            "slug": "starter", "name": "Starter", "price_paise": 19900, "extra_paise": 19900, "limit": 10}, c)
        report("database counter 2", used(u) == 2, used(u))
        s = status(u)
        report("dashboard reads 2 of 2", (s["tests_used"], s["test_limit"], s["tests_remaining"]) == (2, 2, 0), s)

        print("parallel requests")
        u = user()
        reserve(u)
        r = parallel(12, "select a4_reserve_usage(%s, 'test_generated', %s)", lambda i: (u, f"par-{i}"))
        report("12 at once on the last credit: exactly 1 passes", sum(x.get("allowed", False) for x in r) == 1, r)
        report("counter is 2, not more", used(u) == 2, used(u))
        u = user(plan="starter")
        r = parallel(6, "select a4_reserve_usage(%s, 'test_generated', 'same-key')", lambda i: (u,))
        report("the same key 6 times at once: 1 reserved, 5 duplicates, no error",
               sorted(x.get("status", "?") for x in r) == ["duplicate"] * 5 + ["reserved"], r)
        report("… charged once", used(u) == 1)
        r = parallel(8, "select case when %s %% 2 = 0 then a4_release_usage(%s, 'same-key') else a4_reserve_usage(%s, 'test_generated', 'same-key') end", lambda i: (i, u, u))
        report("release and reserve of one key together: no deadlock", not any("exception" in x for x in r), r)
        u = user(profile=False)
        report("account without a teacher_profiles row is metered", reserve(u)["allowed"] and used(u) == 1)

        print("retry, refund")
        u = user()
        reserve(u, "k1")
        report("resend while running → duplicate", reserve(u, "k1")["state"] == "reserved")
        report("release gives the unit back", one("select a4_release_usage(%s, 'k1')", (u,))["released"] and used(u) == 0)
        report("release twice gives back once", not one("select a4_release_usage(%s, 'k1')", (u,))["released"] and used(u) == 0)
        report("retry under the same key after a failure works", reserve(u, "k1")["allowed"] and used(u) == 1)
        one("select a4_consume_usage(%s, 'k1')", (u,))
        d = reserve(u, "k1")
        report("resend after delivery → duplicate, not charged", d["status"] == "duplicate" and d["state"] == "consumed" and used(u) == 1, d)
        report("release after delivery does nothing", not one("select a4_release_usage(%s, 'k1')", (u,))["released"] and used(u) == 1)
        report("reopen (copy checked again) counts again", reserve(u, "k1", reopen=True)["allowed"] and used(u) == 2)
        cur.execute("update usage_reservations set updated_at = now() - interval '11 minutes' where request_id = 'k1'")
        d = reserve(u, "k1")
        report("a run that died: its retry uses the unit already counted", d["allowed"] and used(u) == 2, d)
        other = user()
        report("another user's key → duplicate, nothing charged", reserve(other, "k1")["state"] == "other" and used(other) == 0)
        report("another user can't release it", not one("select a4_release_usage(%s, 'k1')", (other,))["released"] and used(u) == 2)
        report("empty key refused", err("select a4_reserve_usage(%s, 'test_generated', '')", (u,)) is not None)
        report("unknown feature refused loudly", "unknown feature" in str(err("select a4_reserve_usage(%s, 'typo', 'x1')", (u,))))

        print("plans and limits")
        for slug, limit in (("starter", 10), ("pro", 25), ("institute_max", -1)):
            report(f"{slug}: limit {limit}", reserve(user(plan=slug))["limit"] == limit)
        u = user(plan="institute_max")
        [reserve(u) for _ in range(5)]
        report("unlimited plan keeps counting", used(u) == 5)
        u = user(plan="pro")
        cur.execute("update subscriptions set expires_at = now() - interval '1 minute' where user_id = %s", (u,))
        report("expired subscription → Free limit", reserve(u)["limit"] == 2)
        u = user(plan="institute_max")
        cur.execute("insert into entitlements select id, 'sheet_checked', 1 from plans where slug = 'institute_max'")
        reserve(u, action="sheet_checked")
        report("top plan at its limit: no upgrade_to", (lambda x: x["status"] == "limit_reached" and x["upgrade_to"] is None)(reserve(u, action="sheet_checked")))
        u = user()
        r = [reserve(u, action="sheet_checked") for _ in range(30)]
        report("copies on Free: counted, not limited", all(x["allowed"] and not x["enforced"] for x in r) and used(u, "sheet_checked") == 30)
        cur.execute("insert into entitlements select id, 'sheet_checked', 20 from plans where slug = 'free'")
        r = reserve(u, action="sheet_checked")
        report("one row turns the limit on: 30 kept, next refused", r["status"] == "limit_reached" and (r["used"], r["limit"]) == (30, 20), r)
        cur.execute("insert into entitlements select id, 'module_processed', 0 from plans where slug = 'free'")
        r = reserve(u, action="module_processed")
        report("limit 0 = locked", r["status"] == "limit_reached" and r["limit"] == 0 and r["upgrade_to"]["slug"] == "starter", r)
        cur.execute("insert into plans (slug, display_name, test_limit, price_paise, category) values ('custom_abc', 'Custom ABC', 7, 19900, 'custom')")
        cur.execute("insert into entitlements select id, 'sheet_checked', 3 from plans where slug = 'custom_abc'")
        u = user(plan="custom_abc")
        report("custom plan is only rows", (reserve(u)["limit"], reserve(u, action="sheet_checked")["limit"]) == (7, 3))
        cur.execute("update plans set test_limit = 4 where slug = 'custom_abc'")
        a = reserve(u)["limit"]
        cur.execute("update entitlements set limit_value = 9 where feature_key = 'test_generated' and plan_id = (select id from plans where slug = 'custom_abc')")
        report("plans.test_limit and the entitlement stay equal both ways", (a, one("select test_limit from plans where slug = 'custom_abc'")) == (4, 9))
        u = user()
        cur.execute("insert into usage_records (user_id, action_type, billing_period, count) values (%s, 'test_generated', to_char(now(), 'YYYY-MM'), 19)", (u,))
        r = reserve(u)
        report("account already at 19 of 2: refused, 19 kept", r["status"] == "limit_reached" and r["used"] == 19 and used(u) == 19, r)
        u = user()
        r = [one("select increment_usage(%s)", (u,)) for _ in range(3)]
        report("increment_usage: same meter, old shape", [x["allowed"] for x in r] == [True, True, False] and r[2]["error"] == "limit_reached" and used(u) == 2, r)
        report("voice: 0 until a plan has it", one("select a4_voice_allowance(%s)", (u,)) == {"limit": 0, "used": 0, "plan": "free"})

        print("WhatsApp")
        r = parallel(6, "select whatsapp_paper_reserve('+91 98100 00001', %s)", lambda i: (f"wa-{i}",))
        report("unknown phone, 6 at once: 2 pass", sum(x.get("allowed", False) for x in r) == 2, r)
        one("select whatsapp_paper_release('919810000001', 'wa-x', to_char(now(), 'YYYY-MM'))")
        report("failed paper given back", one("select count from whatsapp_usage where phone = '919810000001'") == 1)
        u = user(phone="+91 98100-00002")
        r = one("select whatsapp_paper_reserve('919810000002', 'wa-l1')")
        report("linked phone uses the account's meter", r["linked"] and used(u) == 1, r)
        report("… and its refund", one("select whatsapp_paper_release('919810000002', 'wa-l1', 'x')")["released"] and used(u) == 0)
        report("bad phone refused", one("select whatsapp_paper_reserve('12', 'wa-b')")["allowed"] is False)

        print("reconcile and backfill")
        cur.execute("truncate usage_reservations; delete from usage_records")
        u, hole = user(), user()
        for i in range(2):
            reserve(u, f"ok-{i}")
            one("select a4_consume_usage(%s, %s)", (u, f"ok-{i}"))
            cur.execute("insert into ai_events (feature, outcome, user_id, request_id) values ('paper', 'ok', %s, %s)", (u, f"t{i}"))
        cur.execute("insert into ai_events (feature, outcome, user_id, request_id) values ('paper_verify', 'ok', %s, 't0'), ('question_regen', 'ok', %s, 't0'), ('paper', 'failed', %s, 't9')", (u, u, u))
        r = one("select a4_usage_reconcile((now() at time zone 'Asia/Kolkata')::date)")
        report("counted = called → no hole", r["ok"] and (r["counted"], r["ai_calls"], r["holes"]) == (2, 2, 0), r)
        for i in range(4):
            cur.execute("insert into ai_events (feature, outcome, user_id, request_id) values ('paper_cbse', 'ok', %s, %s)", (hole, f"h{i}"))
        r = one("select a4_usage_reconcile((now() at time zone 'Asia/Kolkata')::date)")
        report("4 uncounted papers → 4 holes, account named", not r["ok"] and r["holes"] == 4 and r["detail"][0]["user_id"] == hole, r)
        report("one row per day", one("select count(*) from usage_reconcile_runs") == 1)
        cur.execute("select * from a4_usage_backfill()")
        rows = cur.fetchall()
        report("backfill dry run lists it and changes nothing", [(str(x[0]), x[2], x[3], x[4]) for x in rows] == [(hole, 2, 0, 4)] and used(hole) == 0, rows)
        cur.execute("select * from a4_usage_backfill(p_apply => true)")
        report("backfill apply raises the counter", used(hole) == 4 and used(u) == 2, (used(hole), used(u)))
        report("… next request refused", reserve(hole)["status"] == "limit_reached")
        cur.execute("select * from a4_usage_backfill()")
        report("… nothing left to fix", cur.fetchall() == [])

        print("who may call what")
        fns = ["a4_reserve_usage(uuid,text,text,boolean)", "a4_release_usage(uuid,text)", "a4_consume_usage(uuid,text)",
               "increment_usage(uuid,text)", "a4_usage_backfill(text,boolean)", "a4_usage_reconcile(date)",
               "whatsapp_paper_reserve(text,text)", "whatsapp_paper_release(text,text,text)", "a4_feature_limit(uuid,text)"]
        for role, want in (("anon", False), ("authenticated", False), ("service_role", True)):
            got = [one("select has_function_privilege(%s, %s, 'execute')", (role, "public." + f)) for f in fns]
            report(f"{role}: {'all' if want else 'none'}", all(g is want for g in got), dict(zip(fns, got)))
        got = [one("select has_table_privilege('authenticated', %s, 'select')", ("public." + t,)) for t in
               ("entitlements", "entitlement_features", "usage_reservations", "usage_reconcile_runs")]
        report("tables closed to the app", not any(got), got)
        cur.execute("set role service_role")
        report("backend role can reserve", reserve(user_id := u, uuid.uuid4().hex)["status"] in ("reserved", "limit_reached"), user_id)
        cur.execute("reset role")

        print("guards and rollback")
        apply("70_entitlements_metering_rollback.sql")
        report("functions gone, tables gone", one("select to_regprocedure('public.a4_reserve_usage(uuid,text,text,boolean)') is null and to_regclass('public.entitlements') is null"))
        report("old check + increment still work", one("select check_usage(%s)", (u,))["used"] == 2 and one("select increment_usage(%s)", (u,))["error"] == "limit_reached")
        report("plans still editable", err("update plans set test_limit = 11 where slug = 'starter'") is None)
        cur.execute("alter table usage_records add constraint only_tests check (action_type in ('test_generated')) not valid")
        report("a fixed list on action_type stops 70 with a clear message", "Drop that check first" in str(err((MIG / "70_entitlements_metering.sql").read_text(encoding="utf-8"))))
        report("… nothing half-applied", one("select to_regclass('public.entitlements') is null"))
        cur.execute("alter table usage_records drop constraint only_tests")
        apply("70_entitlements_metering.sql")
        report("re-apply after rollback", reserve(user())["allowed"])
        conn.close()
    print(f"\n{passed} passed, {failures} failed" + ("" if failures else " — ALL PASS"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

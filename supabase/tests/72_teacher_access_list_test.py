"""Local check for 72_teacher_access_list.sql (+ rollback) on a throw-away Postgres 16 (never live).

    python supabase/tests/72_teacher_access_list_test.py          (needs pgserver + psycopg)

Real function bodies from 01 (get_my_access), 07 (create_institute), 13 (handle_new_user, role guard) and 16 (join code)
run on small stand-in tables; auth.users / identities / sessions have the columns GoTrue uses. Checked as real roles
(SET ROLE + jwt claims): first fill, every way to prove an address, every way to fake it, the side doors, rollback.
"""
import json
import pathlib
import re
import sys
import tempfile
import time

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
failures = 0


def uid(n):
    return f"00000000-0000-4000-8000-{n:012d}"


OWNER, MEMBER, PAID, SELF, STUDENT, INACTIVE = (uid(i) for i in range(1, 7))
INST = "a1000000-0000-4000-8000-000000000001"

BASELINE = f"""
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, phone text unique,
  encrypted_password text default '', phone_confirmed_at timestamptz, raw_user_meta_data jsonb default '{{}}');
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  provider text, identity_data jsonb);
create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id) on delete cascade);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

create table public.profiles (id uuid primary key references auth.users(id), full_name text, email text, role text, created_at timestamptz);
create table public.institutes (id uuid primary key default gen_random_uuid(), name text, slug text unique, owner_id uuid,
  join_code text, is_active boolean default true, created_at timestamptz default now());
create table public.institute_members (id uuid primary key default gen_random_uuid(), institute_id uuid, user_id uuid, role text,
  status text default 'active', department_id uuid, section_id uuid, joined_at timestamptz);
create table public.departments (id uuid primary key, institute_id uuid, name text, teacher_code text, is_active boolean default true);
create table public.sections (id uuid primary key, department_id uuid);
create table public.batches (id uuid primary key, institute_id uuid, department_id uuid, section_id uuid);
create table public.students (id uuid primary key, institute_id uuid, batch_id uuid, section_id uuid, department_id uuid, user_id uuid, email text);
create table public.proctor_assignments (section_id uuid, teacher_id uuid, is_active boolean);
create table public.teaching_assignments (teacher_id uuid, batch_id uuid, is_active boolean);
create table public.timetable_slots (teacher_id uuid, batch_id uuid, is_active boolean);
create table public.plans (id uuid primary key, slug text);
create table public.subscriptions (user_id uuid, plan_id uuid, status text, expires_at timestamptz);
"""

SEED = f"""
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data, encrypted_password) values
 ('{OWNER}',   'Owner@school.in',   null, null, '{{"role":"institute","full_name":"Olive"}}', 'pw'),
 ('{MEMBER}',  'member@school.in',  '919811111111', now(), '{{"role":"teacher"}}', 'pw'),
 ('{PAID}',    'paid@home.in',      null, null, '{{"role":"teacher"}}', 'pw'),
 ('{SELF}',    'self@signup.in',    null, null, '{{"role":"teacher"}}', 'pw'),
 ('{STUDENT}', 'stu@home.in',       null, null, '{{"role":"student"}}', 'pw'),
 ('{INACTIVE}','gone@school.in',    null, null, '{{"role":"teacher"}}', 'pw');
insert into profiles (id, role) select id, raw_user_meta_data->>'role' from auth.users;
insert into institutes (id, name, slug, owner_id, join_code) values ('{INST}', 'School', 'school', '{OWNER}', 'JOIN1');
insert into institute_members (institute_id, user_id, role, status) values
 ('{INST}', '{OWNER}', 'admin', 'active'), ('{INST}', '{MEMBER}', 'teacher', 'active'), ('{INST}', '{INACTIVE}', 'teacher', 'inactive');
insert into plans values ('{uid(90)}', 'free'), ('{uid(91)}', 'pro');
insert into subscriptions values ('{PAID}', '{uid(91)}', 'active', now() + interval '10 days'),
 ('{SELF}', '{uid(90)}', 'active', now() + interval '99 years'), ('{STUDENT}', '{uid(91)}', 'active', now() - interval '1 day');
"""


def report(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{f' — {detail}' if not ok else ''}")


def main():
    t0 = time.time()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
            cur = conn.cursor()

            def su():
                cur.execute("reset role; select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)")

            def one(sql, args=None):
                cur.execute(sql, args)
                return cur.fetchone()[0]

            def err(sql, args=None):
                try:
                    cur.execute(sql, args)
                    return None
                except psycopg.Error as e:
                    return e.sqlstate

            def as_user(u, amr="password", session=None, role="authenticated"):
                su()
                claims = {"role": role, "sub": u, "session_id": session, "amr": [{"method": amr, "timestamp": 1}]}
                cur.execute("select set_config('request.jwt.claims', %s, false)", (json.dumps(claims),))
                cur.execute(f"set role {role}")

            def access(u, amr="password", session=None):
                as_user(u, amr, session)
                v = one("select staff_access from public.get_my_access()")
                su()
                return v

            def check(ip="1.1.1.1", **kw):
                su()
                cur.execute("select set_config('request.headers', %s, false)", (json.dumps({"cf-connecting-ip": ip}),))
                cur.execute("set role anon")
                v = one("select public.a4_teacher_login_check(%s, %s)", (kw.get("email"), kw.get("phone")))
                su()
                return v

            def account(n, email=None, phone=None, pw="", google=False, confirmed=True, meta=None):
                """What GoTrue does on a signup: the auth.users row (handle_new_user fires), maybe a Google identity."""
                su()
                cur.execute("insert into auth.users (id, email, phone, encrypted_password, phone_confirmed_at, raw_user_meta_data)"
                            " values (%s, %s, %s, %s, case when %s then now() end, %s)",
                            (uid(n), email, phone, pw, bool(phone) and confirmed, json.dumps(meta or {})))
                if google:
                    cur.execute("insert into auth.identities (user_id, provider, identity_data) values (%s, 'google', %s)",
                                (uid(n), json.dumps({"email": email})))
                return uid(n)

            def listed(**kw):
                su()
                cols = ", ".join(kw)
                return one(f"insert into teacher_access_list ({cols}) values ({', '.join(['%s'] * len(kw))}) returning id", list(kw.values()))

            text = lambda n: (MIG / n).read_text(encoding="utf-8")
            cur.execute(BASELINE)
            cur.execute(text("01_access_helpers.sql"))
            f07 = text("07_security_hardening.sql")
            cur.execute(f07[f07.index("create or replace function public.create_institute"):f07.index("-- C. Who may execute what")].rsplit("$function$;", 1)[0] + "$function$;")
            cur.execute(text("16_rejoin_inactive_member.sql"))
            f13 = text("13_role_hardening.sql")
            cur.execute(f13[f13.index("-- ── 1. Signup role"):f13.index("-- ── 3. notes")])
            cur.execute("create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user()")
            cur.execute("alter table auth.users disable trigger on_auth_user_created")
            cur.execute(SEED)
            cur.execute("alter table auth.users enable trigger on_auth_user_created")

            as_user(STUDENT)
            cur.execute("select * from public.get_my_access()")
            before_cols = [d.name for d in cur.description]
            su()

            print("apply (twice)")
            for _ in range(2):
                cur.execute(text("72_teacher_access_list.sql"))
            cur.execute("select user_id::text, email, phone, account_type from teacher_access_list")
            rows = {r[0]: r[1:] for r in cur.fetchall()}
            report("first fill = owner + active member + paid only", set(rows) == {OWNER, MEMBER, PAID}, rows)
            report("owner → institute, email lower-cased", rows.get(OWNER) == ("owner@school.in", None, "institute"), rows.get(OWNER))
            report("member keeps email + confirmed number", rows.get(MEMBER) == ("member@school.in", "919811111111", "teacher"), rows.get(MEMBER))
            as_user(OWNER)
            cur.execute("select * from public.get_my_access()")
            got = dict(zip([d.name for d in cur.description], cur.fetchone()))
            report("get_my_access: old columns unchanged, staff_access added last",
                   [d.name for d in cur.description] == before_cols + ["staff_access"] and got["primary_role"] == "admin"
                   and got["home_route"] == "/institute" and got["staff_access"] == "institute", got)
            su()
            report("password sign-in works for filled accounts (nothing cleared)",
                   access(MEMBER) == "teacher" and access(PAID) == "teacher"
                   and one("select count(*) from auth.users where encrypted_password = 'pw'") == 6)
            report("self-signed-up teacher, student, inactive member → none",
                   [access(u) for u in (SELF, STUDENT, INACTIVE)] == ["none"] * 3)
            cur.execute("delete from teacher_access_list where user_id = %s", (PAID,))
            cur.execute(text("72_teacher_access_list.sql"))
            report("re-run does not bring a removed person back", access(PAID) == "none")

            print("new teachers: proof first")
            listed(email="  New@School.in ", phone="+91 98222-22222", full_name="New")
            cur.execute("select email, phone from teacher_access_list where full_name = 'New'")
            report("pasted email / number are normalised", cur.fetchone() == ("new@school.in", "919822222222"))
            report("bad number refused", err("insert into teacher_access_list (phone) values ('12345')") == "P0001")
            report("row without email and number refused", err("insert into teacher_access_list (full_name) values ('x')") == "23514")
            g = account(20, "new@school.in", google=True)
            report("Google sign-in with a listed email → teacher", access(g, "oauth") == "teacher")
            report("profile role filled in", one("select role from profiles where id = %s", (g,)) == "teacher")
            report("then any method of that account works", access(g, "password") == "teacher")

            listed(phone="9833333333")
            p = account(21, phone="919833333333")
            report("WhatsApp OTP on a listed number → teacher", access(p, "otp") == "teacher")
            listed(email="link@school.in", account_type="institute")
            m = account(22, "link@school.in", pw="random")
            report("emailed link → institute account", access(m, "magiclink") == "institute")
            listed(email="forgot@school.in")
            f = account(23, "forgot@school.in", pw="old")
            report("password-reset link counts as proof", access(f, "recovery") == "teacher")

            print("attacks")
            v = listed(email="victim@school.in")
            a = account(30, "victim@school.in", pw="attacker", meta={"role": "teacher"})
            s_att, s_own = uid(301), uid(302)
            cur.execute("insert into auth.sessions values (%s, %s), (%s, %s)", (s_att, a, s_own, a))
            report("signup with a listed email + password → verify, not teacher", access(a, "password", s_att) == "verify")
            report("… and the row stays free", one("select user_id from teacher_access_list where id = %s", (v,)) is None)
            cur.execute("update auth.users set phone = '919844444444', phone_confirmed_at = now() where id = %s", (a,))
            report("… adding own phone and an OTP doesn't prove the email", access(a, "otp", s_att) == "verify")
            cur.execute("insert into auth.identities (user_id, provider, identity_data) values (%s, 'google', '{\"email\": \"other@gmail.com\"}')", (a,))
            report("… nor does linking another Google account", access(a, "oauth", s_att) == "verify")
            cur.execute("insert into auth.identities (user_id, provider, identity_data) values (%s, 'google', '{\"email\": \"Victim@school.in\"}')", (a,))
            report("real owner signs in with Google → teacher", access(a, "oauth", s_own) == "teacher")
            report("attacker's password and session are gone, owner's session stays",
                   one("select encrypted_password from auth.users where id = %s", (a,)) == ""
                   and one("select array_agg(id::text) from auth.sessions where user_id = %s", (a,)) == [s_own])
            listed(phone="9855555555")
            u = account(31, phone="919855555555", confirmed=False)
            report("unconfirmed number → none", access(u) == "none")
            t = account(32, "x@evil.in", pw="p", meta={"role": "teacher"})
            report("signup request asking for role teacher → profile role stays empty", one("select role from profiles where id = %s", (t,)) is None)
            t2 = account(33, "y@evil.in", pw="p", meta={"role": "institute"})
            report("same for institute; student still works",
                   one("select role from profiles where id = %s", (t2,)) is None
                   and one("select role from profiles where id = %s", (account(34, "z@home.in", meta={"role": "student"}),)) == "student")
            cur.execute("grant update, select on profiles to authenticated")
            as_user(t)
            cur.execute("update profiles set role = 'teacher' where id = %s", (t,))
            su()
            report("setting the own profile role to teacher does nothing", one("select role from profiles where id = %s", (t,)) is None)
            cur.execute("update auth.users set raw_user_meta_data = '{\"role\":\"institute\"}' where id = %s", (t,))
            report("nor does changing the account metadata", one("select role from profiles where id = %s", (t,)) is None and access(t) == "none")

            print("side doors")
            as_user(STUDENT)
            report("student cannot create an institute", err("select public.create_institute('Copycat')") == "42501")
            report("student cannot join with a leaked code", err("select public.join_institute_by_code('JOIN1')") == "42501")
            report("list not readable / writable", err("select * from teacher_access_list") == "42501"
                   and err("insert into teacher_access_list (email) values ('stu@home.in')") == "42501")
            report("internal functions not callable", all(err(q) == "42501" for q in (
                f"select public.a4_staff_access_of('{OWNER}')", "select public.a4_claim_staff_access()", "select * from public.a4_my_access_base()")))
            as_user(INACTIVE)
            report("inactive member cannot rejoin with the code", err("select public.join_institute_by_code('JOIN1')") == "42501")
            as_user(g)
            report("listed teacher joins with the code", one("select public.join_institute_by_code('JOIN1')->>'success'") == "true")
            as_user(m)
            report("listed institute account creates an institute", err("select public.create_institute('Second School')") is None)
            su()
            report("no institute left behind by the refused call", one("select count(*) from institutes where name = 'Copycat'") == 0)
            report("role change of an active member still works",
                   err("update institute_members set role = 'hod' where user_id = %s", (MEMBER,)) is None)
            cur.execute("set role anon")
            report("anon can't call get_my_access", err("select * from public.get_my_access()") == "42501")
            su()

            print("second account, removal")
            report("number of a Google-claimed row → use_email", check(phone="9822222222") == "use_email")
            p2 = account(40, phone="919822222222")
            report("a second account can't take the row", access(p2, "otp") == "other_login")
            cur.execute("update teacher_access_list set is_active = false where user_id = %s", (g,))
            report("is_active = false → out at once", access(g, "oauth") == "none" and check(phone="9822222222") == "not_listed")
            cur.execute("update teacher_access_list set is_active = true where user_id = %s", (g,))
            report("active again → back", access(g) == "teacher")
            cur.execute("update teacher_access_list set email = 'someone.else@school.in' where user_id = %s", (g,))
            report("row given to another email → old account out", access(g) == "none")
            cur.execute("update teacher_access_list set phone = '9866666666', note = 'x' where user_id = %s", (f,))
            report("adding a number keeps the claim", access(f) == "teacher")

            print("check before the OTP / link")
            report("listed number (any spelling) → ok", check(phone="098333 33333") == "ok" and check(phone="+919833333333") == "ok")
            report("listed email → ok", check(email=" LINK@school.in ") == "ok")
            report("phone-only teacher's email isn't known", check(email="nobody@school.in") == "not_listed")
            report("empty / junk → not_listed", check() == "not_listed" and check(phone="123") == "not_listed")
            for i in range(20):
                check(ip="9.9.9.9", phone=f"97{i:08d}")
            report("20 wrong tries → that IP waits, even for a listed number", check(ip="9.9.9.9", phone="9833333333") == "try_later")
            report("other IPs are not affected", check(ip="8.8.8.8", phone="9833333333") == "ok")
            cur.execute("update teacher_login_misses set at = at - interval '11 minutes'")
            report("after 10 minutes it works again", check(ip="9.9.9.9", phone="9833333333") == "ok")

            print("speed (20,000 listed, 20,000 accounts)")
            cur.execute("insert into auth.users (id, email) select gen_random_uuid(), 'bulk'||g||'@x.in' from generate_series(1, 20000) g")
            cur.execute("insert into teacher_access_list (email, user_id) select email, id from auth.users where email like 'bulk%'")
            cur.execute("analyze teacher_access_list; analyze auth.users")
            for label, who in (("teacher", MEMBER), ("student", STUDENT)):
                as_user(who)
                t = time.time()
                for _ in range(100):
                    cur.execute("select * from public.get_my_access()")
                ms = (time.time() - t) * 10
                report(f"get_my_access as {label}: {ms:.2f} ms", ms < 10, ms)
                cur.execute("select * from public.get_my_access()")
            su()

            print("rollback, then 72 again")
            cur.execute(text("72_teacher_access_list_rollback.sql"))
            as_user(STUDENT)
            cur.execute("select * from public.get_my_access()")
            report("old get_my_access is back", [d.name for d in cur.description] == before_cols)
            report("everyone can create an institute again", err("select public.create_institute('Rolled Back')") is None)
            su()
            cur.execute(text("72_teacher_access_list.sql"))
            report("re-applied, list kept", access(MEMBER) == "teacher" and access(SELF) == "none")
            verify = "\n".join(l[3:] for l in text("72_teacher_access_list.sql").split("════════ VERIFY")[1].splitlines()[1:] if not l.startswith("-- Who is"))
            cur.execute(verify)
            res = cur.fetchall()
            report("VERIFY block: all true but the student's rolled-back institute", all(r[1] for r in res if not r[0].startswith("every active")), res)
    print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'} in {time.time() - t0:.1f} s")
    sys.exit(bool(failures))


if __name__ == "__main__":
    main()

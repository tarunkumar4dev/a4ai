"""Local check for 73_contest_mode.sql (+ rollback) on a throw-away Postgres (never the live DB).

    python -m venv <short folder OUTSIDE the repo, e.g. %TEMP%/m1pg>
    <that folder>/Scripts/pip install pgserver "psycopg[binary]"
    <that folder>/Scripts/python supabase/tests/73_contest_mode_test.py

Baseline = the live state read on 24 Dec 2026: contests (26 columns) / contest_attempts (24) / contest_questions with RLS and
their policies, contest_save_progress (v1) with its body verbatim and EXECUTE for postgres + service_role only, Supabase's
default privileges (new tables / functions are granted to anon, authenticated, service_role), a stub auth.uid() and a stub
realtime schema (realtime.messages with RLS and no policy, realtime.topic() reading the 'realtime.topic' setting).
Checks: applied twice; table / function lock-down; v2 == v1 (+ session_replaced); one running attempt per student (23505);
the duplicate guard (aborts, creates nothing); the realtime policy; atomic bump (two connections and twenty); rollback
(renames, data kept), re-apply, rollback again.
"""
import hashlib
import pathlib
import sys
import tempfile
import threading
import time

import pgserver
import psycopg
from psycopg.types.json import Jsonb

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
MAIN, ROLLBACK = "73_contest_mode.sql", "73_contest_mode_rollback.sql"

T = "11111111-1111-4111-8111-111111111111"    # teacher (owns C1, C3)
T2 = "44444444-4444-4444-8444-444444444444"   # another teacher (owns C2)
S = "22222222-2222-4222-8222-222222222222"    # student
S2 = "33333333-3333-4333-8333-333333333333"   # another student
C1 = "c1000000-0000-4000-8000-000000000001"   # plain contest
C2 = "c2000000-0000-4000-8000-000000000002"   # another teacher's contest
C3 = "c3000000-0000-4000-8000-000000000003"   # single_device contest
A1, A2, A3, A4, A5, A7 = (f"a{i}000000-0000-4000-8000-00000000000{i}" for i in (1, 2, 3, 4, 5, 7))
GONE = "99999999-9999-4999-8999-999999999999"

V1_SIG = "public.contest_save_progress(uuid, uuid, uuid, jsonb, integer, jsonb)"
V2_SIG = "public.contest_save_progress_v2(uuid, uuid, uuid, jsonb, integer, jsonb, text)"
BUMP_SIG = "public.contest_bump_attempts(uuid)"
COUNTS_SIG = "public.contest_proctor_counts(uuid)"

# v1 exactly as read from production
V1_BODY = """
create or replace function public.contest_save_progress(p_contest_id uuid, p_attempt_id uuid, p_user_id uuid, p_progress jsonb, p_warning_count integer, p_warning_log jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare a record; v_now timestamptz := now(); v_deadline timestamptz; v_count int;
begin
  select ca.status, ca.student_id, ca.started_at, ca.warning_count, ca.warning_log, c.duration_minutes, c.expires_at, c.max_warnings
    into a from contest_attempts ca join contests c on c.id = ca.contest_id
   where ca.id = p_attempt_id and ca.contest_id = p_contest_id for update of ca;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if a.student_id is not null and p_user_id is not null and a.student_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  v_deadline := a.started_at + make_interval(mins => a.duration_minutes);
  if a.expires_at is not null and a.expires_at < v_deadline then v_deadline := a.expires_at; end if;
  if a.status <> 'in_progress' then
    return jsonb_build_object('ok', false, 'reason', 'submitted', 'deadline_at', v_deadline, 'server_now', v_now); end if;
  if v_now > v_deadline + interval '120 seconds' then
    return jsonb_build_object('ok', false, 'reason', 'late', 'deadline_at', v_deadline, 'server_now', v_now); end if;
  v_count := greatest(coalesce(a.warning_count, 0), coalesce(p_warning_count, 0));
  update contest_attempts set progress = p_progress, progress_updated_at = v_now, warning_count = v_count,
         -- the log only grows: a stale tab can't shorten it
         warning_log = case when jsonb_typeof(p_warning_log) = 'array'
                              and jsonb_array_length(p_warning_log) >= jsonb_array_length(coalesce(a.warning_log, '[]'::jsonb))
                            then p_warning_log else coalesce(a.warning_log, '[]'::jsonb) end
   where id = p_attempt_id;
  return jsonb_build_object('ok', true, 'warning_count', v_count, 'max_warnings', a.max_warnings,
                            'limit_reached', v_count >= a.max_warnings, 'deadline_at', v_deadline, 'server_now', v_now);
end
$fn$;
revoke all on function public.contest_save_progress(uuid, uuid, uuid, jsonb, integer, jsonb) from public, anon, authenticated;
grant execute on function public.contest_save_progress(uuid, uuid, uuid, jsonb, integer, jsonb) to service_role;
"""

def baseline(with_v1=True):
    return f"""
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
-- Supabase defaults: everything created later is granted to the API roles
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema realtime;
create table realtime.messages (id bigserial primary key, topic text, extension text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable
  as $$ select nullif(current_setting('realtime.topic', true), '') $$;
grant usage on schema realtime to anon, authenticated, service_role;
grant select on realtime.messages to anon, authenticated;

create table public.contests (
  id uuid primary key default gen_random_uuid(), teacher_id uuid references auth.users(id) on delete set null,
  title text not null default 'Test Paper', subject text not null, class_grade text not null, board text not null default 'CBSE',
  logo_base64 text, short_code varchar not null unique, duration_minutes int not null default 30,
  answer_mode varchar not null default 'after_test', show_explanation boolean not null default true,
  enable_camera boolean not null default true, enable_tab_detection boolean not null default true,
  allow_back_navigation boolean not null default true, max_warnings int not null default 3, max_attempts int not null default 1,
  scheduled_at timestamptz, expires_at timestamptz, status varchar not null default 'active',
  total_questions int not null default 0, total_marks int not null default 0, total_attempts int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  allow_technical_retry boolean not null default true, results_published_at timestamptz);
create table public.contest_questions (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid references public.contests(id) on delete cascade, question_number int, question_text text, correct_answer text);
create index on public.contest_questions (contest_id);
create table public.contest_attempts (
  id uuid primary key default gen_random_uuid(), contest_id uuid not null references public.contests(id) on delete cascade,
  student_id uuid references auth.users(id) on delete set null, student_name varchar, student_email varchar,
  started_at timestamptz not null default now(), submitted_at timestamptz, status varchar not null default 'in_progress',
  warning_count int not null default 0, warning_log jsonb default '[]', score int, total_marks int, percentage numeric,
  time_taken_seconds int, answers jsonb not null default '[]', created_at timestamptz not null default now(),
  progress jsonb, progress_updated_at timestamptz, submitted_via text, late boolean not null default false,
  client_time_taken_seconds int, retry_of uuid references public.contest_attempts(id) on delete set null,
  retry_allowed_at timestamptz, retry_allowed_by uuid references auth.users(id) on delete set null);
create index on public.contest_attempts (contest_id);
create index on public.contest_attempts (contest_id, status, started_at);
create index on public.contest_attempts (retry_of) where retry_of is not null;
create index on public.contest_attempts (status);
create index on public.contest_attempts (student_id, contest_id);
create index on public.contest_attempts (student_id);

alter table public.contests enable row level security;
alter table public.contest_questions enable row level security;
alter table public.contest_attempts enable row level security;
revoke insert, update, delete, truncate, references, trigger
  on public.contests, public.contest_questions, public.contest_attempts from anon, authenticated;
revoke select on public.contest_questions, public.contest_attempts from anon;
create policy "Anyone can read active contests" on public.contests for select using ((status)::text = 'active');
create policy "Teachers manage own contests" on public.contests for all using (auth.uid() = teacher_id);
create policy "Teachers manage own contest questions" on public.contest_questions for all using (exists (
  select 1 from public.contests where contests.id = contest_questions.contest_id and contests.teacher_id = auth.uid()));
create policy "Teachers view attempts on their contests" on public.contest_attempts for select using (exists (
  select 1 from public.contests where contests.id = contest_attempts.contest_id and contests.teacher_id = auth.uid()));
create policy contest_attempts_own_select on public.contest_attempts for select to authenticated using (student_id = auth.uid());
{V1_BODY if with_v1 else ''}
insert into auth.users values ('{T}'), ('{T2}'), ('{S}'), ('{S2}');
"""

failures = 0
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def report(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' - ' + detail) if detail and not ok else ''}")


def as_role(conn, role, uid, sql, params=None, commit=False, settings=None):
    """Run sql as role (+ jwt sub, + extra settings) in its own transaction (rolled back unless commit).
    -> (ok, rows or error text, rowcount)."""
    try:
        with conn.transaction(force_rollback=not commit), conn.cursor() as cur:
            cur.execute(f"set local role {role}")
            cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (uid or "",))
            for k, v in (settings or {}).items():
                cur.execute("select set_config(%s, %s, true)", (k, v or ""))
            cur.execute(sql, params)
            return True, (cur.fetchall() if cur.description else None), cur.rowcount
    except psycopg.Error as e:
        return False, f"{e.sqlstate} {str(e).splitlines()[0]}", 0


def run_file(conn, name):
    conn.execute((MIG / name).read_text(encoding="utf-8"))


def one(conn, sql, params=None):
    return conn.execute(sql, params).fetchone()[0]


def svc(conn, sql, params=None, commit=True):
    ok, rows, _ = as_role(conn, "service_role", None, sql, params, commit=commit)
    if not ok:
        raise AssertionError(f"{sql}: {rows}")
    return rows[0][0] if rows else None


def blocked(conn, role, uid, sql, params=None):
    """True when the role cannot read any row (permission error or zero rows)."""
    ok, rows, _ = as_role(conn, role, uid, sql, params)
    return (not ok) or not rows or rows[0][0] in (0, None)


def sha(tok):
    return hashlib.sha256(tok.encode("utf-8")).hexdigest()


def seed(conn):
    conn.execute(f"""
      insert into contests (id, teacher_id, subject, class_grade, short_code, single_device, title) values
        ('{C1}', '{T}',  'Physics', '10', 'm1code01', false, 'plain'),
        ('{C2}', '{T2}', 'Physics', '10', 'm1code02', false, 'other teacher'),
        ('{C3}', '{T}',  'Physics', '10', 'm1code03', true,  'single device');
      insert into contest_attempts (id, contest_id, student_id, status, started_at, device_session_hash) values
        ('{A1}', '{C1}', '{S}',  'in_progress', now() - interval '1 minute',  '{sha('whatever')}'),
        ('{A2}', '{C1}', '{S}',  'submitted',   now() - interval '10 minute', null),
        ('{A3}', '{C1}', '{S2}', 'in_progress', now() - interval '40 minute', null),
        ('{A4}', '{C3}', '{S}',  'in_progress', now() - interval '1 minute',  '{sha('tok-ok')}'),
        ('{A5}', '{C3}', '{S2}', 'in_progress', now() - interval '1 minute',  null),
        ('{A7}', '{C3}', '{S2}', 'submitted',   now() - interval '50 minute', '{sha('tok-ok')}');
    """)


def v1(conn, cid, aid, uid, progress=None, wc=0, log=None):
    return svc(conn, "select public.contest_save_progress(%s, %s, %s, %s::jsonb, %s, %s::jsonb)",
               (cid, aid, uid, Jsonb(progress or {}), wc, Jsonb(log or [])))


def v2(conn, cid, aid, uid, session, progress=None, wc=0, log=None):
    return svc(conn, "select public.contest_save_progress_v2(%s, %s, %s, %s::jsonb, %s, %s::jsonb, %s)",
               (cid, aid, uid, Jsonb(progress or {}), wc, Jsonb(log or []), session))


def strip(d):
    return {k: v for k, v in d.items() if k != "server_now"}


def state(conn):
    """A fingerprint of everything 73 creates (to prove applying twice changes nothing)."""
    return (
        one(conn, "select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('contests','contest_attempts')"),
        one(conn, "select count(*) from pg_indexes where schemaname = 'public' and tablename in ('contest_attempts','contest_secrets','contest_proctor_events')"),
        one(conn, "select count(*) from pg_policies"),
        one(conn, "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'contest%'"),
        one(conn, "select count(*) from pg_class where relname like 'contest%' and relkind = 'r'"),
    )


def v1_acl(conn):
    """The ACL of v1 as sorted text (None when v1 does not exist)."""
    return conn.execute(f"select (select string_agg(grantee::regrole::text || ':' || privilege_type, ',' order by grantee::regrole::text, privilege_type) "
                        f"from aclexplode(p.proacl)), p.proacl is null from pg_proc p where p.oid = to_regprocedure('{V1_SIG}')").fetchone()


def test_apply(conn):
    print("apply twice (re-runnable)")
    acl_before = v1_acl(conn)
    report("v1 baseline ACL is postgres + service_role only", acl_before is not None and acl_before[0] is not None
           and "anon" not in acl_before[0] and "authenticated" not in acl_before[0] and "service_role:EXECUTE" in acl_before[0], str(acl_before))
    conn._acl_before = acl_before
    before = one(conn, "select count(*) from information_schema.columns where table_name = 'contest_attempts' and column_name = 'device_session_hash'")
    report("baseline has none of the new columns", before == 0)
    run_file(conn, MAIN)
    s1 = state(conn)
    run_file(conn, MAIN)
    s2 = state(conn)
    report("second apply changes nothing", s1 == s2, f"{s1} vs {s2}")
    cols = {r[0]: (r[1], r[2], r[3]) for r in conn.execute(
        """select column_name, data_type, is_nullable, column_default from information_schema.columns
            where table_schema = 'public' and table_name in ('contests', 'contest_attempts')
              and column_name in ('contest_mode','shuffle_questions','shuffle_options','single_device','face_check',
                                  'device_session_hash','device_session_at','device_switches','correct_count','wrong_count','left_count')""")}
    report("11 new columns", len(cols) == 11, str(sorted(cols)))
    report("five contest switches are boolean not null default false", all(
        cols[c] == ("boolean", "NO", "false") for c in ("contest_mode", "shuffle_questions", "shuffle_options", "single_device", "face_check")))
    report("device_switches int not null default 0", cols["device_switches"] == ("integer", "NO", "0"))
    report("counts are nullable ints", all(cols[c][:2] == ("integer", "YES") for c in ("correct_count", "wrong_count", "left_count")))
    report("v1 is untouched (same name, same 6 args, still exists)", one(conn, f"select to_regprocedure('{V1_SIG}') is not null"))
    report("v1 ACL is exactly what it was before 73", v1_acl(conn) == acl_before, f"{acl_before} -> {v1_acl(conn)}")


def test_lockdown(conn):
    print("lock-down of the new tables and functions")
    seed(conn)
    conn.execute(f"insert into contest_secrets (contest_id, bundle_key) values ('{C1}', 'a2V5')")
    conn.execute(f"insert into contest_proctor_events (contest_id, attempt_id, type, at) values ('{C1}', '{A1}', 'tab_hidden', now())")
    for table in ("contest_secrets", "contest_proctor_events"):
        for role, uid in (("anon", None), ("authenticated", S), ("authenticated", T)):
            report(f"{role} reads 0 rows of {table}", blocked(conn, role, uid, f"select count(*) from {table}"))
        privs = one(conn, "select count(*) from information_schema.role_table_grants where table_name = %s and grantee in ('anon','authenticated','PUBLIC')", (table,))
        report(f"{table}: no privilege for anon / authenticated", privs == 0, f"{privs} grants")
        report(f"{table}: RLS on, no policy", one(conn, "select relrowsecurity from pg_class where relname = %s", (table,))
               and one(conn, "select count(*) from pg_policies where tablename = %s", (table,)) == 0)
        # second layer: even with SELECT granted, RLS (no policy) yields no rows
        conn.execute(f"grant select on {table} to authenticated")
        ok, rows, _ = as_role(conn, "authenticated", T, f"select count(*) from {table}")
        report(f"{table}: RLS alone hides every row even if SELECT were granted", ok and rows[0][0] == 0, str(rows))
        conn.execute(f"revoke all on {table} from authenticated")
        ok, err, _ = as_role(conn, "authenticated", S, f"delete from {table}")
        report(f"authenticated cannot delete from {table}", not ok)
    n = svc(conn, "select count(*) from contest_secrets")
    m = svc(conn, "select count(*) from contest_proctor_events")
    report("service_role reads both tables", n == 1 and m == 1, f"{n}, {m}")
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_proctor_events (contest_id, attempt_id, type, at) values ('{C1}', '{A1}', 'face_away', now())", commit=True)
    report("service_role inserts an event (identity needs no extra grant)", ok, err if not ok else "")
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_proctor_events (contest_id, attempt_id, type, at) values ('{C1}', '{A1}', 'nonsense', now())")
    report("unknown event type rejected by the check", not ok and err.startswith("23514"), str(err))
    for name, sig, args in (("v1", V1_SIG, f"'{C1}', '{A1}', null, '{{}}'::jsonb, 0, '[]'::jsonb"),
                            ("v2", V2_SIG, f"'{C1}', '{A1}', null, '{{}}'::jsonb, 0, '[]'::jsonb, 'x'"),
                            ("bump", BUMP_SIG, f"'{C1}'"),
                            ("counts", COUNTS_SIG, f"'{C1}'")):
        fn = sig.split("(")[0]
        for role, uid in (("anon", None), ("authenticated", S), ("authenticated", T)):
            ok, err, _ = as_role(conn, role, uid, f"select {fn}({args})")
            report(f"{role} cannot execute {name}", not ok and err.startswith("42501"), str(err))
        report(f"{name}: has_function_privilege anon/authenticated false, service_role true",
               not one(conn, f"select has_function_privilege('anon', '{sig}', 'execute') or has_function_privilege('authenticated', '{sig}', 'execute')")
               and one(conn, f"select has_function_privilege('service_role', '{sig}', 'execute')"))
    # v1 is not 73's to manage: whatever its ACL is, re-running leaves it alone
    conn.execute(f"grant execute on function {V1_SIG} to anon")
    odd = v1_acl(conn)
    run_file(conn, MAIN)
    report("re-running 73 does not touch v1's ACL (even an odd one)", v1_acl(conn) == odd, f"{odd} -> {v1_acl(conn)}")
    conn.execute(f"revoke execute on function {V1_SIG} from anon")
    report("v1 ACL back to baseline", v1_acl(conn) == conn._acl_before, str(v1_acl(conn)))
    for sig in (V2_SIG, BUMP_SIG, COUNTS_SIG):
        report(f"{sig.split('(')[0]} is SECURITY DEFINER with search_path=public", one(
            conn, f"select prosecdef and proconfig::text like '%search_path=public%' from pg_proc where oid = '{sig}'::regprocedure"))


def test_v2(conn):
    print("v2 == v1 (+ session_replaced)")
    cases = [
        ("not_found", C1, GONE, S), ("not_found (attempt of another contest)", C3, A1, S),
        ("forbidden", C1, A1, S2), ("submitted", C1, A2, S), ("late", C1, A3, S2),
    ]
    for name, cid, aid, uid in cases:
        r1, r2 = v1(conn, cid, aid, uid), v2(conn, cid, aid, uid, None)
        report(f"{name}: same answer ({r1.get('reason')})", strip(r1) == strip(r2) and r1["ok"] is False, f"{r1} vs {r2}")
    prog = {"q1": "B"}
    r1 = v1(conn, C1, A1, S, prog, 2, [{"t": 1}, {"t": 2}])
    row1 = conn.execute(f"select progress, warning_count, warning_log from contest_attempts where id = '{A1}'").fetchone()
    r2 = v2(conn, C1, A1, S, "any token", prog, 2, [{"t": 1}, {"t": 2}])
    row2 = conn.execute(f"select progress, warning_count, warning_log from contest_attempts where id = '{A1}'").fetchone()
    report("ok: same answer and same stored row", r1["ok"] is True and strip(r1) == strip(r2) and row1 == row2, f"{r1} vs {r2}")
    r = v2(conn, C1, A1, None, None, {"q1": "C"}, 1, [{"t": 1}])
    row = conn.execute(f"select progress, warning_count, jsonb_array_length(warning_log) from contest_attempts where id = '{A1}'").fetchone()
    report("ok without a user id; count only grows, log never shrinks, progress saved",
           r["ok"] is True and row == ({"q1": "C"}, 2, 2) and r["warning_count"] == 2, f"{r} {row}")
    r = v2(conn, C1, A1, S, "x", {"q1": "D"}, 5, [{"t": 1}, {"t": 2}, {"t": 3}])
    report("limit_reached is computed (5 >= max 3)", r["ok"] and r["limit_reached"] is True and r["max_warnings"] == 3, str(r))

    print("v2 session check (single_device)")
    def prog_of(aid):
        return one(conn, f"select progress from contest_attempts where id = '{aid}'")
    r = v2(conn, C3, A4, S, "tok-ok", {"w": "right"})
    report("right token -> ok", r["ok"] is True and prog_of(A4) == {"w": "right"}, str(r))
    for label, tok in (("wrong token", "tok-old"), ("no token (null)", None), ("empty token", "")):
        r = v2(conn, C3, A4, S, tok, {"w": "stale"})
        report(f"{label} -> session_replaced, nothing written", r.get("ok") is False and r.get("reason") == "session_replaced"
               and "deadline_at" in r and prog_of(A4) == {"w": "right"}, f"{r} {prog_of(A4)}")
    r = v2(conn, C3, A5, S2, "anything")
    report("single_device but the attempt has no hash yet -> ok", r["ok"] is True, str(r))
    r = v2(conn, C1, A1, S, "different from stored hash")
    report("device hash set but contest is not single_device -> ok", r["ok"] is True, str(r))
    r = v2(conn, C3, A7, S2, "wrong")
    report("submitted attempt keeps answering 'submitted' (checked before the session)", r["reason"] == "submitted", str(r))
    r = v2(conn, C3, A4, S2, "tok-ok")
    report("forbidden is still answered before the session check", r["reason"] == "forbidden", str(r))
    conn.execute(f"update contests set single_device = false where id = '{C3}'")
    r = v2(conn, C3, A4, S, "tok-old")
    conn.execute(f"update contests set single_device = true where id = '{C3}'")
    report("turning single_device off lets any token write", r["ok"] is True, str(r))
    tok = "tök\\x41/\U0001F600+=="           # backslash, non-ASCII, emoji: must hash as UTF-8 text, not bytea escapes
    conn.execute("update contest_attempts set device_session_hash = %s where id = %s", (sha(tok), A4))
    r = v2(conn, C3, A4, S, tok)
    report("hash equals Python sha256(token.encode('utf-8')).hexdigest() for an awkward token", r["ok"] is True, str(r))
    r = v2(conn, C3, A4, S, tok + " ")
    report("one character different -> session_replaced", r.get("reason") == "session_replaced", str(r))
    conn.execute("update contest_attempts set device_session_hash = %s where id = %s", (sha("tok-ok"), A4))


def test_unique(conn):
    print("one running attempt per student")
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_attempts (contest_id, student_id, status) values ('{C3}', '{S}', 'in_progress')")
    report("second in_progress for the same student raises 23505", not ok and err.startswith("23505"), str(err))
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_attempts (contest_id, student_id, status) values ('{C3}', '{S}', 'submitted')")
    report("a submitted row next to it is fine", ok, str(err))
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_attempts (contest_id, student_id, status) values ('{C2}', '{S}', 'in_progress')")
    report("same student in another contest is fine", ok, str(err))
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_attempts (contest_id, student_id, status) values ('{C2}', null, 'in_progress'), ('{C2}', null, 'in_progress')")
    report("rows without a student id are not constrained", ok, str(err))
    conn.execute(f"update contest_attempts set status = 'submitted' where id = '{A4}'")
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_attempts (contest_id, student_id, status) values ('{C3}', '{S}', 'in_progress')")
    report("after submitting, a new in_progress (retry) is allowed", ok, str(err))
    conn.execute(f"delete from contest_attempts where contest_id = '{C3}' and student_id = '{S}' and id <> '{A4}' and status = 'in_progress'")
    conn.execute(f"update contest_attempts set status = 'in_progress' where id = '{A4}'")


def test_realtime(conn):
    print("realtime.messages policy")
    conn.execute("delete from realtime.messages")
    conn.execute("insert into realtime.messages (topic, extension) values ('x', 'broadcast')")

    def sees(role, uid, topic):
        ok, rows, _ = as_role(conn, role, uid, "select count(*) from realtime.messages", settings={"realtime.topic": topic})
        return ok, (rows[0][0] if ok else rows)
    good = f"contest-proctor:{C1}"
    ok, n = sees("authenticated", T, good)
    report("the contest's teacher receives their topic", ok and n == 1, str((ok, n)))
    ok, n = sees("authenticated", T, f"contest-proctor:{C3}")
    report("... also for their second contest", ok and n == 1, str((ok, n)))
    ok, n = sees("authenticated", T2, good)
    report("another teacher is denied", ok and n == 0, str((ok, n)))
    ok, n = sees("authenticated", S, good)
    report("a student is denied", ok and n == 0, str((ok, n)))
    ok, n = sees("authenticated", T, f"contest-proctor:{C2}")
    report("the teacher is denied another teacher's contest", ok and n == 0, str((ok, n)))
    ok, n = sees("anon", None, good)
    report("anon is denied", (not ok) or n == 0, str((ok, n)))
    ok, n = sees("authenticated", None, good)
    report("signed-in without a sub is denied", ok and n == 0, str((ok, n)))
    for label, topic in (("malformed uuid", "contest-proctor:not-a-uuid"), ("empty id", "contest-proctor:"), ("no id", "contest-proctor"),
                         ("uuid-shaped garbage", "contest-proctor:zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz"),
                         ("extra segment", f"contest-proctor:{C1}:x"), ("other prefix", f"other:{C1}"),
                         ("bare uuid", C1), ("null topic", None), ("sql-ish", "contest-proctor:' or 1=1 --")):
        ok, n = sees("authenticated", T, topic)
        report(f"teacher with {label} topic: denied, no error", ok and n == 0, str((ok, n)))
    report("policy is SELECT for authenticated only", one(conn, "select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages' and cmd = 'SELECT' and roles = '{authenticated}'") == 1)


def test_guard(conn):
    print("duplicate guard (seeded duplicates)")
    run_file(conn, ROLLBACK)
    conn.execute(f"insert into contest_attempts (id, contest_id, student_id, status) values ('a8000000-0000-4000-8000-000000000008', '{C3}', '{S}', 'in_progress')")
    msg = ""
    try:
        run_file(conn, MAIN)
    except psycopg.Error as e:
        msg = str(e)
    conn.execute("rollback")
    report("apply aborts on duplicates with a clear message", msg.startswith("73:") or "more than one in_progress" in msg, msg[:120])
    report("... and creates nothing (no index, v2, bump, policy, secrets table)",
           one(conn, "select to_regclass('public.contest_attempts_one_active_per_student') is null")
           and one(conn, f"select to_regprocedure('{V2_SIG}') is null and to_regprocedure('{BUMP_SIG}') is null and to_regprocedure('{COUNTS_SIG}') is null")
           and one(conn, "select count(*) from pg_policies where schemaname = 'realtime'") == 0
           and one(conn, "select to_regclass('public.contest_secrets') is null"))
    report("... and deletes nothing", one(conn, f"select count(*) from contest_attempts where student_id = '{S}' and contest_id = '{C3}' and status = 'in_progress'") == 2)
    conn.execute("delete from contest_attempts where id = 'a8000000-0000-4000-8000-000000000008'")
    run_file(conn, MAIN)
    report("after the duplicate is fixed it applies", one(conn, "select to_regclass('public.contest_attempts_one_active_per_student') is not null"))


def test_bump(conn):
    print("contest_bump_attempts is atomic")
    start = one(conn, f"select total_attempts from contests where id = '{C1}'")
    uri = conn.info.dsn
    c1 = psycopg.connect(uri)
    c2 = psycopg.connect(uri, autocommit=True)
    try:
        def call(c, holder):
            with c.cursor() as cur:
                cur.execute("set role service_role")
                cur.execute("select public.contest_bump_attempts(%s)", (C1,))
                holder.append(cur.fetchone()[0])
        first, second = [], []
        call(c1, first)                               # tx 1 updated the row, not committed
        t = threading.Thread(target=call, args=(c2, second))
        t.start()
        time.sleep(0.5)
        report("second call waits for the first (row lock)", t.is_alive() and not second)
        c1.commit()
        t.join(10)
        report("two connections: +2 with distinct results", sorted(first + second) == [start + 1, start + 2], str(first + second))
    finally:
        c1.close()
        c2.close()
    report("stored total is start + 2", one(conn, f"select total_attempts from contests where id = '{C1}'") == start + 2)
    start = start + 2
    results, errs = [], []
    conns = [psycopg.connect(uri, autocommit=True) for _ in range(20)]
    gate = threading.Barrier(20)

    def worker(c):
        try:
            c.execute("set role service_role")
            gate.wait(10)
            results.append(c.execute("select public.contest_bump_attempts(%s)", (C1,)).fetchone()[0])
        except Exception as e:  # noqa: BLE001
            errs.append(str(e))
    ths = [threading.Thread(target=worker, args=(c,)) for c in conns]
    [x.start() for x in ths]
    [x.join(30) for x in ths]
    [c.close() for c in conns]
    report("20 concurrent calls: no error, 20 distinct results, total +20",
           not errs and sorted(results) == list(range(start + 1, start + 21))
           and one(conn, f"select total_attempts from contests where id = '{C1}'") == start + 20, f"{errs} {sorted(results)}")
    report("unknown contest -> null, no error", svc(conn, "select public.contest_bump_attempts(%s)", (GONE,)) is None)


def test_counts(conn):
    print("contest_proctor_counts (ONE jsonb value)")
    conn.execute(f"delete from contest_proctor_events where contest_id in ('{C1}', '{C2}', '{C3}')")
    conn.execute(f"""insert into contest_proctor_events (contest_id, attempt_id, type, at) values
        ('{C1}', '{A1}', 'tab_hidden', '2026-12-24 10:00:00+00'), ('{C1}', '{A1}', 'tab_hidden', '2026-12-24 10:05:00+00'),
        ('{C1}', '{A1}', 'face_away', '2026-12-24 10:03:00+00'), ('{C1}', '{A3}', 'tab_hidden', '2026-12-24 10:01:00+00'),
        ('{C3}', '{A4}', 'paste_blocked', '2026-12-24 11:00:00+00')""")
    want = {A1: {"counts": {"tab_hidden": 2, "face_away": 1}, "last_at": "2026-12-24T10:05:00+00:00"},
            A3: {"counts": {"tab_hidden": 1}, "last_at": "2026-12-24T10:01:00+00:00"}}
    got = svc(conn, "select public.contest_proctor_counts(%s)", (C1,))
    report("{attempt_id: {counts: {type: n}, last_at}} with the right numbers and newest time", got == want, str(got))
    report("another contest's events are not mixed in", A4 not in got)
    report("returns jsonb (one value, an object)", one(conn, f"select pg_get_function_result('{COUNTS_SIG}'::regprocedure)") == "jsonb"
           and svc(conn, "select jsonb_typeof(public.contest_proctor_counts(%s))", (C1,)) == "object")
    report("exactly one row comes back, however many attempts and types", svc(conn, "select count(*) from (select public.contest_proctor_counts(%s)) x", (C1,)) == 1)
    report("an empty contest gives {} (not null)", svc(conn, "select public.contest_proctor_counts(%s)", (C2,)) == {}
           and svc(conn, "select public.contest_proctor_counts(%s)", (GONE,)) == {})
    report("is security definer with search_path=public and STABLE", one(conn, f"select prosecdef and proconfig::text like '%search_path=public%' and provolatile = 's' from pg_proc where oid = '{COUNTS_SIG}'::regprocedure"))
    for role, uid in (("anon", None), ("authenticated", S), ("authenticated", T), ("authenticated", T2)):
        ok, err, _ = as_role(conn, role, uid, "select public.contest_proctor_counts(%s)", (C1,))
        report(f"{role} ({uid and uid[:2]}) is denied", not ok and err.startswith("42501"), str(err))
    # the size the table-returning draft could not carry (PostgREST cuts every result at 1000 rows): 3,000 attempts x 8 types
    conn.execute("insert into contests (id, teacher_id, subject, class_grade, short_code) values ('c9000000-0000-4000-8000-000000000009', null, 'Physics', '10', 'm1code09')")
    conn.execute("""insert into contest_attempts (id, contest_id, student_id, status)
                    select md5('big-a' || g)::uuid, 'c9000000-0000-4000-8000-000000000009', null, 'submitted' from generate_series(1, 3000) g""")
    conn.execute("""insert into contest_proctor_events (contest_id, attempt_id, type, at)
                    select 'c9000000-0000-4000-8000-000000000009', md5('big-a' || g)::uuid, t, '2026-12-24 12:00:00+00'::timestamptz + (g || ' seconds')::interval
                      from generate_series(1, 3000) g,
                           unnest(array['tab_hidden','window_blur','fullscreen_exit','camera_lost','face_away','face_back','multiple_faces','paste_blocked']) t""")
    big = svc(conn, "select jsonb_build_array((select count(*) from jsonb_object_keys(v)), (select count(*) from jsonb_each(v) e, jsonb_each(e.value -> 'counts') c), length(v::text)) from (select public.contest_proctor_counts('c9000000-0000-4000-8000-000000000009') v) q")
    report("3,000 attempts x 8 types (24,000 groups) come back in ONE value with 3,000 keys", big[0] == 3000 and big[1] == 24000, str(big))
    conn.execute("delete from contests where id = 'c9000000-0000-4000-8000-000000000009'")
    # a database that already has the older table-returning draft: re-applying replaces it (a return type cannot change in place)
    conn.execute(f"drop function {COUNTS_SIG}")
    conn.execute("create function public.contest_proctor_counts(p_contest_id uuid) returns table(attempt_id uuid, type text, n bigint, last_at timestamptz) language sql as $f$ select null::uuid, null::text, 0::bigint, null::timestamptz where false $f$")
    run_file(conn, MAIN)
    report("re-apply over the older table-returning draft replaces it", one(conn, f"select pg_get_function_result('{COUNTS_SIG}'::regprocedure)") == "jsonb"
           and svc(conn, "select public.contest_proctor_counts(%s)", (C1,)) == want)
    report("... and the grants are right again (service_role only)", not one(conn, f"select has_function_privilege('anon', '{COUNTS_SIG}', 'execute') or has_function_privilege('authenticated', '{COUNTS_SIG}', 'execute')")
           and one(conn, f"select has_function_privilege('service_role', '{COUNTS_SIG}', 'execute')"))
    run_file(conn, MAIN)
    report("re-apply is idempotent (same value)", svc(conn, "select public.contest_proctor_counts(%s)", (C1,)) == want)


def test_rollback(conn):
    print("rollback keeps data, re-apply works")
    # test_guard already rolled back once (its _rb_73 tables are empty leftovers): clear them so names are predictable
    conn.execute("drop table contest_secrets_rb_73, contest_proctor_events_rb_73")
    conn.execute(f"insert into contest_secrets (contest_id, bundle_key) values ('{C3}', 'c2VjcmV0') on conflict do nothing")
    conn.execute(f"insert into contest_proctor_events (contest_id, attempt_id, type, at, detail) values ('{C3}', '{A4}', 'device_switch', now(), '{{\"k\": 1}}')")
    secrets = one(conn, "select count(*) from contest_secrets")
    events = one(conn, "select count(*) from contest_proctor_events")
    report("rows to protect exist", secrets >= 1 and events >= 1, f"{secrets}, {events}")
    run_file(conn, ROLLBACK)
    run_file(conn, ROLLBACK)                      # re-runnable
    report("v2 and bump are gone", one(conn, f"select to_regprocedure('{V2_SIG}') is null and to_regprocedure('{BUMP_SIG}') is null and to_regprocedure('{COUNTS_SIG}') is null"))
    report("v1 ACL is exactly what it was before 73 (after rollback)", v1_acl(conn) == conn._acl_before, f"{conn._acl_before} -> {v1_acl(conn)}")
    report("v1 is still there and still service_role only", one(conn, f"select to_regprocedure('{V1_SIG}') is not null")
           and not one(conn, f"select has_function_privilege('anon', '{V1_SIG}', 'execute') or has_function_privilege('authenticated', '{V1_SIG}', 'execute')")
           and one(conn, f"select has_function_privilege('service_role', '{V1_SIG}', 'execute')"))
    report("realtime policy gone", one(conn, "select count(*) from pg_policies where schemaname = 'realtime'") == 0)
    report("unique index gone", one(conn, "select to_regclass('public.contest_attempts_one_active_per_student') is null"))
    report("proctor-event indexes gone", one(conn, "select count(*) from pg_indexes where indexname like 'contest_proctor_events_%_idx'") == 0)
    report("new columns kept (data-safe)", one(conn, "select count(*) from information_schema.columns where table_name = 'contest_attempts' and column_name in ('device_session_hash','device_switches','correct_count')") == 3)
    report("tables renamed, not dropped", one(conn, "select to_regclass('public.contest_secrets') is null and to_regclass('public.contest_proctor_events') is null")
           and one(conn, "select to_regclass('public.contest_secrets_rb_73') is not null and to_regclass('public.contest_proctor_events_rb_73') is not null"))
    report("secrets rows kept", one(conn, "select count(*) from contest_secrets_rb_73") == secrets)
    report("event rows kept", one(conn, "select count(*) from contest_proctor_events_rb_73") == events)
    report("renamed tables are still locked (RLS on, no anon/authenticated grant)",
           one(conn, "select bool_and(relrowsecurity) from pg_class where relname in ('contest_secrets_rb_73','contest_proctor_events_rb_73')")
           and one(conn, "select count(*) from information_schema.role_table_grants where table_name in ('contest_secrets_rb_73','contest_proctor_events_rb_73') and grantee in ('anon','authenticated')") == 0)
    ok, err, _ = as_role(conn, "authenticated", T, "select count(*) from contest_secrets_rb_73")
    report("authenticated still cannot read the kept secrets", not ok)

    run_file(conn, MAIN)                          # re-apply over the renamed leftovers
    report("re-apply: fresh empty tables", one(conn, "select count(*) from contest_secrets") == 0 and one(conn, "select count(*) from contest_proctor_events") == 0)
    report("re-apply: old data still in the _rb_73 tables", one(conn, "select count(*) from contest_secrets_rb_73") == secrets
           and one(conn, "select count(*) from contest_proctor_events_rb_73") == events)
    report("re-apply: unique index, indexes, functions, policy are back", one(conn, "select to_regclass('public.contest_attempts_one_active_per_student') is not null")
           and one(conn, "select count(*) from pg_indexes where tablename = 'contest_proctor_events'") == 4
           and one(conn, f"select to_regprocedure('{V2_SIG}') is not null and to_regprocedure('{BUMP_SIG}') is not null and to_regprocedure('{COUNTS_SIG}') is not null")
           and one(conn, "select count(*) from pg_policies where schemaname = 'realtime'") == 1)
    ok, err, _ = as_role(conn, "service_role", None, f"insert into contest_proctor_events (contest_id, attempt_id, type, at) values ('{C3}', '{A4}', 'face_back', now())", commit=True)
    report("re-apply: new events table accepts rows (no sequence / key name clash)", ok, str(err))
    ok, rows, _ = as_role(conn, "authenticated", T, "select count(*) from realtime.messages", settings={"realtime.topic": f"contest-proctor:{C1}"})
    report("re-apply: teacher still receives their topic", ok and rows[0][0] >= 1, str(rows))
    # restoring the keys, as the rollback file's comment tells the owner to
    conn.execute("insert into public.contest_secrets (contest_id, bundle_key, created_at) select contest_id, bundle_key, created_at from public.contest_secrets_rb_73 on conflict do nothing")
    report("the documented restore statement works", one(conn, "select count(*) from contest_secrets") == secrets)

    time.sleep(1.1)
    run_file(conn, ROLLBACK)                      # second rollback: rb_73 names are taken
    n = one(conn, "select count(*) from pg_class where relkind = 'r' and (relname like 'contest_secrets_rb_73%' or relname like 'contest_proctor_events_rb_73%')")
    report("second rollback keeps both generations (timestamped names), nothing lost", n == 4, f"{n} tables")
    run_file(conn, MAIN)
    report("final re-apply works", one(conn, f"select to_regprocedure('{V2_SIG}') is not null"))
    run_file(conn, MAIN)


def test_no_v1():
    """A database where contest_save_progress (v1) does not exist: 73 must still apply, twice, and not create v1."""
    print("v1 absent: migration applies")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp2:
        srv2 = pgserver.get_server(tmp2, cleanup_mode="delete")
        with psycopg.connect(srv2.get_uri(), autocommit=True) as c2:
            c2.execute(baseline(with_v1=False))
            report("baseline has no v1", v1_acl(c2) is None)
            try:
                run_file(c2, MAIN)
                run_file(c2, MAIN)
                applied = True
            except psycopg.Error as e:
                applied, err = False, str(e).splitlines()[0]
            report("73 applies (twice) without v1", applied, "" if applied else err)
            report("v2 and bump exist, v1 was not created", one(c2, f"select to_regprocedure('{V2_SIG}') is not null and to_regprocedure('{BUMP_SIG}') is not null and to_regprocedure('{COUNTS_SIG}') is not null")
                   and v1_acl(c2) is None)
            run_file(c2, ROLLBACK)
            report("rollback runs without v1 and v1 stays absent", v1_acl(c2) is None)
        srv2.cleanup()


# ── the neighbours: 67_key_confirm, 70_entitlements_metering, 71_checker_leniency, 72_teacher_access_list (same database) ──
# What they need that BASELINE does not have: the billing tables of 20261001200000_payment_pipeline.sql (as in
# 70_entitlements_test.py), the Check Copies tables 67_key_confirm.sql reads / alters, and what 71 / 72 read: institutes,
# institute_members, profiles, the auth tables and the live get_my_access() / a4_is_inst_admin().
# (70_parent_link_revoke_columns.sql needs migrations 52 / 55 and only touches check_sheets / parent_pdf_links: not loaded.)
NEIGHBOUR_STUBS = """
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
create function public.record_usage(p_user_id uuid, p_action text) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.check_usage(p_user_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.increment_usage(p_user_id uuid, p_action text default 'test_generated') returns jsonb language sql as $$ select '{}'::jsonb $$;
create function public.get_user_plan_status(p_user_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
insert into public.plans (slug, display_name, test_limit, price_paise, category, is_active) values
  ('free', 'Free', 2, 0, 'individual', true), ('starter', 'Starter', 10, 19900, 'individual', true);
create table public.check_sessions (id uuid primary key default gen_random_uuid(), teacher_id uuid not null references auth.users(id),
  rubric jsonb, rubric_status text, assignment_id uuid, source text, key_paths text[],
  created_at timestamptz default now(), updated_at timestamptz default now());
create table public.check_sheets (id uuid primary key default gen_random_uuid(), session_id uuid references public.check_sessions(id));
create table public.institutes (id uuid primary key default gen_random_uuid(), owner_id uuid, is_active boolean default true, updated_at timestamptz default now());
create table public.institute_members (user_id uuid, institute_id uuid, status text);
create table public.profiles (id uuid primary key, role text);
alter table auth.users add column email text, add column phone text, add column phone_confirmed_at timestamptz,
  add column raw_user_meta_data jsonb, add column encrypted_password text;
create table auth.identities (user_id uuid, provider text, identity_data jsonb);
create table auth.sessions (id uuid primary key, user_id uuid);
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function public.a4_is_inst_admin(p_institute uuid) returns boolean language sql stable as $$ select true $$;
create function public.get_my_access() returns table (institute_id uuid, institute_name text, primary_role text, home_route text,
  hod_department_ids uuid[], proctor_section_ids uuid[], teaching_batch_ids uuid[]) language sql stable
  as $$ select null::uuid, null::text, 'none'::text, '/dashboard'::text, '{}'::uuid[], '{}'::uuid[], '{}'::uuid[] $$;
"""
NEIGHBOUR_FILES = ["20261001200000_payment_pipeline.sql", "44_ai_events_telemetry.sql", "67_key_confirm.sql", "70_entitlements_metering.sql",
                   "71_checker_leniency.sql", "72_teacher_access_list.sql"]
NEIGHBOUR_ROLLBACKS = ["72_teacher_access_list_rollback.sql", "71_checker_leniency_rollback.sql", "70_entitlements_metering_rollback.sql", "67_key_confirm_rollback.sql"]

# everything in `public` that is NOT a contest object (functions with a hash of their body and ACL, relations with their ACL,
# columns, policies, triggers, indexes)
OTHER_SNAPSHOT = """
select concat_ws(chr(10),
 (select string_agg(p.oid::regprocedure::text || ' ' || md5(p.prosrc) || ' ' || coalesce(p.proacl::text, '-'), chr(10) order by p.oid::regprocedure::text)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname not like 'contest%'),
 (select string_agg(c.relname || ' ' || c.relkind::text || ' ' || c.relrowsecurity::text || ' ' || coalesce(c.relacl::text, '-'), chr(10) order by c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'S') and c.relname not like 'contest%'),
 (select string_agg(c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text, chr(10) order by c.relname, a.attnum)
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and c.relname not like 'contest%'),
 (select string_agg(tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, ''), chr(10) order by tablename, policyname)
    from pg_policies where schemaname = 'public' and tablename not like 'contest%'),
 (select string_agg(t.tgrelid::regclass::text || ' ' || t.tgname, chr(10) order by t.tgrelid::regclass::text, t.tgname)
    from pg_trigger t where not t.tgisinternal and t.tgrelid::regclass::text not like 'contest%'),
 (select string_agg(indexname, chr(10) order by indexname) from pg_indexes where schemaname = 'public' and tablename not like 'contest%'))
"""
# the contest side: contest functions / relations / columns / indexes, and every policy on realtime.messages
CONTEST_SNAPSHOT = """
select concat_ws(chr(10),
 (select string_agg(p.oid::regprocedure::text || ' ' || md5(p.prosrc) || ' ' || coalesce(p.proacl::text, '-'), chr(10) order by p.oid::regprocedure::text)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'contest%'),
 (select string_agg(c.relname || ' ' || c.relkind::text || ' ' || c.relrowsecurity::text || ' ' || coalesce(c.relacl::text, '-'), chr(10) order by c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') and c.relname like 'contest%'),
 (select string_agg(c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), chr(10) order by c.relname, a.attnum)
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and c.relname like 'contest%'),
 (select string_agg(indexname || ' ' || indexdef, chr(10) order by indexname) from pg_indexes where schemaname = 'public' and tablename like 'contest%'),
 (select string_agg(tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, ''), chr(10) order by tablename, policyname)
    from pg_policies where schemaname in ('public', 'realtime') and (tablename like 'contest%' or tablename = 'messages')))
"""


def test_neighbours():
    """73 next to 67_key_confirm, 70_entitlements_metering, 71_checker_leniency and 72_teacher_access_list: no shared object, and each side survives the other's
    apply / rollback / re-apply unchanged (in either order)."""
    print("neighbours: 67_key_confirm + 70_entitlements_metering + 71_checker_leniency + 72_teacher_access_list")
    other = lambda c: one(c, OTHER_SNAPSHOT)
    mine = lambda c: one(c, CONTEST_SNAPSHOT)

    def fresh(tmp):
        srv = pgserver.get_server(tmp, cleanup_mode="delete")
        c = psycopg.connect(srv.get_uri(), autocommit=True)
        c.execute(baseline())
        c.execute(NEIGHBOUR_STUBS)
        return srv, c

    # ── order 1: 67, 70, 71 and 72 first, then 73 ──
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv, c = fresh(tmp)
        try:
            for f in NEIGHBOUR_FILES:
                run_file(c, f)
            report("payment pipeline, 44, 67, 70, 71 and 72 apply on the contest baseline", one(c, "select to_regprocedure('public.a4_reserve_usage(uuid, text, text, boolean)') is not null and to_regprocedure('public.checker_key_confirm_stage()') is not null and to_regprocedure('public.a4_checker_leniency(uuid)') is not null and to_regprocedure('public.a4_claim_staff_access()') is not null"))
            o0 = other(c)
            report("the non-contest snapshot really holds their objects (so equality means something)",
                   all(w in o0 for w in ("a4_reserve_usage", "check_key_versions", "checker_settings", "entitlements", "a4_paper_limit_from_plan", "usage_reservations", "checker_leniency", "teacher_access_list", "a4_claim_staff_access", "a4_my_access_base", "a4_require_listed_staff")), o0[:200])
            report("before 73 there is no contest-mode object", one(c, f"select to_regprocedure('{V2_SIG}') is null and to_regclass('public.contest_secrets') is null"))
            try:
                run_file(c, MAIN)
                run_file(c, MAIN)
                ok, err = True, ""
            except psycopg.Error as e:
                ok, err = False, str(e).splitlines()[0]
            report("73 applies (twice) after them", ok, err)
            report("73 changed nothing of 67 / 70 / 71 / 72 (functions, bodies, ACLs, tables, columns, policies, triggers, indexes)", other(c) == o0)
            report("73's objects are all there", one(c, f"select to_regprocedure('{V2_SIG}') is not null and to_regprocedure('{BUMP_SIG}') is not null and to_regprocedure('{COUNTS_SIG}') is not null and to_regclass('public.contest_secrets') is not null and to_regclass('public.contest_proctor_events') is not null"))
            # the three features side by side
            c.execute(f"insert into contests (id, teacher_id, subject, class_grade, short_code) values ('{C1}', null, 'Physics', '10', 'nbcode01')")
            report("contest functions work next to the others", svc(c, "select public.contest_bump_attempts(%s)", (C1,)) == 1
                   and svc(c, "select public.a4_event_feature('paper')") == "test_generated"
                   and one(c, "select count(*) from checker_settings where key = 'CHECKER_KEY_CONFIRM'") == 1
                   and one(c, "select count(*) from entitlement_features") >= 7)

            run_file(c, ROLLBACK)
            report("73's rollback changed nothing of 67 / 70 / 71 / 72", other(c) == o0)
            run_file(c, MAIN)
            report("73 re-applies after its rollback; the others are still untouched", other(c) == o0
                   and one(c, f"select to_regprocedure('{V2_SIG}') is not null and to_regprocedure('{COUNTS_SIG}') is not null"))
            m2 = mine(c)
            report("the contest snapshot really holds 73's objects",
                   all(w in m2 for w in ("contest_proctor_counts", "contest_save_progress_v2", "contest_secrets", "device_session_hash", "contest_proctor_teacher_receive")), m2[:200])

            # the other direction: roll the neighbours back while 73 stays applied
            for f in NEIGHBOUR_ROLLBACKS:
                run_file(c, f)
            report("rolling back 72, 71, 70 and 67 leaves every contest object as it was", mine(c) == m2)
            report("... and they are gone", one(c, "select to_regprocedure('public.a4_reserve_usage(uuid, text, text, boolean)') is null and to_regprocedure('public.checker_key_confirm_stage()') is null and to_regclass('public.check_key_versions') is null and to_regprocedure('public.a4_checker_leniency(uuid)') is null and to_regprocedure('public.a4_claim_staff_access()') is null"))
            for f in NEIGHBOUR_FILES[2:]:
                run_file(c, f)
            report("re-applying them leaves every contest object as it was", mine(c) == m2)
            report("... and brings back the same non-contest state as the first time", other(c) == o0)
        finally:
            c.close()
            srv.cleanup()

    # ── order 2: 73 first, the neighbours after ──
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv, c = fresh(tmp)
        try:
            run_file(c, MAIN)
            m0 = mine(c)
            for f in NEIGHBOUR_FILES:
                run_file(c, f)
            report("order 2: 73 first, then the payment pipeline, 44, 67, 70, 71 and 72: all apply", one(c, "select to_regprocedure('public.a4_reserve_usage(uuid, text, text, boolean)') is not null and to_regprocedure('public.checker_key_confirm_stage()') is not null and to_regprocedure('public.a4_checker_leniency(uuid)') is not null and to_regprocedure('public.a4_claim_staff_access()') is not null"))
            report("order 2: the neighbours changed nothing of 73", mine(c) == m0)
        finally:
            c.close()
            srv.cleanup()


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="delete")
    with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
        conn.execute(baseline())
        test_apply(conn)
        test_lockdown(conn)
        test_v2(conn)
        test_unique(conn)
        test_realtime(conn)
        test_bump(conn)
        test_counts(conn)
        test_guard(conn)
        test_rollback(conn)
    srv.cleanup()

test_no_v1()
test_neighbours()

print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'}")
sys.exit(1 if failures else 0)

"""Throwaway Postgres only (pgserver + psycopg2): migration 71 — the institute's CBSE leniency setting."""
from pathlib import Path
import tempfile
import uuid

import pgserver
import psycopg2

MIG = Path(__file__).resolve().parents[1] / "migrations"
OWNER, ADMIN, TEACHER, OTHER, SOLO = (str(uuid.uuid4()) for _ in range(5))
INST, INST2 = str(uuid.uuid4()), str(uuid.uuid4())

with tempfile.TemporaryDirectory() as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="stop")
    conn = psycopg2.connect(srv.get_uri())
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute("""
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
        create table institutes(id uuid primary key, name text, owner_id uuid, is_active boolean default true,
                                updated_at timestamptz default now());
        create table institute_members(id uuid primary key default gen_random_uuid(), institute_id uuid, user_id uuid,
                                       role text, status text);
        grant usage on schema public to anon, authenticated, service_role;
        grant usage on schema auth to anon, authenticated, service_role;
        grant execute on function auth.uid() to anon, authenticated, service_role;
    """)
    cur.execute((MIG / "01_access_helpers.sql").read_text(encoding="utf-8").split("-- ─── 2.")[0])
    cur.execute("insert into institutes(id, name, owner_id, updated_at) values (%s, 'A', %s, now() - interval '1 day'),"
                " (%s, 'B', %s, now())", (INST, OWNER, INST2, OTHER))
    cur.execute("insert into institute_members(institute_id, user_id, role, status) values"
                " (%s, %s, 'admin', 'active'), (%s, %s, 'teacher', 'active'), (%s, %s, 'teacher', 'inactive')",
                (INST, ADMIN, INST, TEACHER, INST2, TEACHER))
    for _ in range(2):                                         # re-running the migration is safe
        cur.execute((MIG / "71_checker_leniency.sql").read_text(encoding="utf-8"))

    def as_user(uid, role="authenticated"):
        cur.execute(f"reset role; select set_config('test.uid', %s, false); set role {role}", (uid or "",))

    level = "select public.a4_checker_leniency(%s)"
    as_user(None, "service_role")
    cur.execute(level, (TEACHER,))
    assert cur.fetchone()[0] is None                           # not set: the session's strictness decides

    # who may change it
    as_user(TEACHER)
    try:
        cur.execute("select public.a4_set_checker_leniency(%s, 'lenient')", (INST,))
        raise AssertionError("a teacher changed the institute setting")
    except psycopg2.errors.InsufficientPrivilege:
        pass
    as_user(ADMIN)
    cur.execute("select public.a4_set_checker_leniency(%s, 'strict')", (INST,))
    assert cur.fetchone()[0] == "strict"
    try:
        cur.execute("select public.a4_set_checker_leniency(%s, 'easy')", (INST,))
        raise AssertionError("an unknown level was accepted")
    except psycopg2.errors.InvalidParameterValue:
        pass
    as_user(OWNER)
    cur.execute("select public.a4_set_checker_leniency(%s, 'lenient')", (INST,))

    # what the backend reads, per teacher
    as_user(None, "service_role")
    for uid, want in ((OWNER, "lenient"), (ADMIN, "lenient"), (TEACHER, "lenient"), (SOLO, None)):
        cur.execute(level, (uid,))
        assert cur.fetchone()[0] == want, uid
    as_user(OTHER)
    try:
        cur.execute("select public.a4_set_checker_leniency(%s, 'standard')", (INST2,))   # OTHER owns INST2
    except psycopg2.Error as e:
        raise AssertionError(f"the owner could not set their own institute: {e}")
    as_user(None, "service_role")
    cur.execute(level, (TEACHER,))
    assert cur.fetchone()[0] == "lenient"                      # an inactive membership (INST2) does not count
    cur.execute(level, (OTHER,))
    assert cur.fetchone()[0] == "standard"                     # the institute you own comes first

    # the settings card
    as_user(TEACHER)
    cur.execute("select public.a4_institute_checker_leniency(%s)", (INST,))
    assert cur.fetchone()[0] == {"level": "lenient", "can_edit": False}
    as_user(ADMIN)
    cur.execute("select public.a4_institute_checker_leniency(%s)", (INST,))
    assert cur.fetchone()[0] == {"level": "lenient", "can_edit": True}
    as_user(SOLO)
    cur.execute("select public.a4_institute_checker_leniency(%s)", (INST,))
    assert cur.fetchone()[0] is None                           # not a member: nothing

    # grants: only the backend reads a teacher's level; anon gets nothing
    for role, uid in (("authenticated", TEACHER), ("anon", None)):
        as_user(uid, role)
        try:
            cur.execute(level, (TEACHER,))
            raise AssertionError(f"{role} could read a teacher's level")
        except psycopg2.errors.InsufficientPrivilege:
            pass
    as_user(None, "anon")
    try:
        cur.execute("select public.a4_set_checker_leniency(%s, 'strict')", (INST,))
        raise AssertionError("anon could change the setting")
    except psycopg2.errors.InsufficientPrivilege:
        pass

    # the check constraint holds for direct writes too
    cur.execute("reset role")
    try:
        cur.execute("update institutes set checker_leniency = 'harsh' where id = %s", (INST,))
        raise AssertionError("constraint missing")
    except psycopg2.errors.CheckViolation:
        pass

    # rollback, and the migration applies again afterwards
    cur.execute((MIG / "71_checker_leniency_rollback.sql").read_text(encoding="utf-8"))
    cur.execute("select count(*) from information_schema.columns where table_name = 'institutes' and column_name = 'checker_leniency'")
    assert cur.fetchone()[0] == 0
    cur.execute((MIG / "71_checker_leniency.sql").read_text(encoding="utf-8"))
    conn.close()
    srv.cleanup()
    print("71 checker leniency: setting, permissions, teacher lookup, grants, constraint and rollback passed")

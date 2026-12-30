"""Migration 75 (new parent links do not expire, no stored signed URL). Throwaway Postgres only.

Run: python supabase/tests/75_parent_link_no_expiry_test.py   (needs pgserver + psycopg2)

Starts from the live state (52 + 70), makes a link the old way, applies 75 and checks that row is untouched.
"""
from pathlib import Path
import tempfile

import pgserver
import psycopg2

MIG = Path(__file__).resolve().parents[1] / "migrations"
BASE = """
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema storage;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.a4_can_view_student(uuid) returns boolean language sql as $$ select true $$;
create table public.check_sessions(id uuid primary key, teacher_id uuid, assignment_id uuid, rubric jsonb);
create table public.check_sheets(
  id uuid primary key, session_id uuid, teacher_id uuid, student_id uuid, submission_id uuid,
  student_name text, roll_no text, status text, pages text[] default '{}', ai_result jsonb,
  ai_marks numeric, max_marks numeric, grace_marks numeric not null default 0, final_marks numeric,
  review_blocked boolean not null default false, updated_at timestamptz default now());
create table storage.objects(bucket_id text, name text);
grant usage on schema public to authenticated, anon, service_role;
grant select, update on public.check_sheets to authenticated;
alter default privileges in schema public grant all on tables to service_role;
"""
NAME = "parent_" + "a" * 64 + ".pdf"


def run(path: str):
    cur.execute((MIG / path).read_text(encoding="utf-8"))


def new_sheet():
    cur.execute("reset role")
    cur.execute("insert into public.check_sessions values (gen_random_uuid(), %s, null, null) returning id", (TEACHER,))
    session = cur.fetchone()[0]
    cur.execute("""insert into public.check_sheets(id, session_id, teacher_id, student_name, roll_no, status,
                     ai_result, ai_marks, max_marks)
                   values (gen_random_uuid(), %s, %s, 'Asha', '7', 'approved', '{"q": 1}', 18, 30) returning id""",
                (session, TEACHER))
    sheet = cur.fetchone()[0]
    cur.execute("insert into storage.objects values ('answer-sheets', %s || '/' || %s || '/' || %s || '/rendered/' || %s)",
                (TEACHER, session, sheet, NAME))
    return sheet


def share(sheet, signature=...):
    """signature=...: the new app (two arguments). A string: the app as it was before 75."""
    cur.execute("set role authenticated")
    cur.execute("select set_config('test.uid', %s, false)", (TEACHER,))
    if signature is ...:
        cur.execute("select public.create_parent_pdf_link(p_sheet => %s, p_name => %s)", (sheet, NAME))
    else:
        cur.execute("select public.create_parent_pdf_link(%s, %s, %s)", (sheet, NAME, signature))
    token = cur.fetchone()[0]
    cur.execute("reset role")
    return token


def row(token):
    cur.execute("reset role")
    cur.execute("select token, sheet_id::text, path, signature, expires_at::text from public.parent_pdf_links where token = %s",
                (token,))
    return cur.fetchone()


def resolve(token):
    cur.execute("set role anon")
    cur.execute("select public.resolve_parent_pdf_link(%s)", (token,))
    out = cur.fetchone()[0]
    cur.execute("reset role")
    return out


def denied(role, sql, *args):
    cur.execute(f"set role {role}")
    try:
        cur.execute(sql, args)
    except psycopg2.errors.InsufficientPrivilege:
        return True
    finally:
        cur.execute("reset role")
    return False


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="stop")
    conn = psycopg2.connect(srv.get_uri())
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(BASE)
    cur.execute("select gen_random_uuid()")
    TEACHER = str(cur.fetchone()[0])
    run("52_parent_pdf_links.sql")
    run("70_parent_link_revoke_columns.sql")

    old_sheet = new_sheet()
    old = share(old_sheet, "oldsigned")
    before = row(old)
    assert before[3] == "oldsigned" and before[4] != "infinity"

    run("75_parent_link_no_expiry.sql")
    assert cur.fetchone() == ("'infinity'::timestamp with time zone", "YES", False, True, 0), "75's verify query"
    assert row(old) == before, "an existing row must not change"
    assert resolve(old) == {"path": before[2], "signature": "oldsigned"}

    # new links: no expiry, no stored signature; an old tab's signature is ignored
    sheet = new_sheet()
    new = share(sheet)
    assert row(new)[3:] == (None, "infinity")
    assert resolve(new) == {"path": row(new)[2], "signature": None}
    assert row(share(new_sheet(), "fromanoldtab"))[3:] == (None, "infinity")

    # what the Edge Function asks for, as service_role
    cur.execute("set role service_role")
    cur.execute("select count(*) from public.parent_pdf_links where token = %s and signature is null and expires_at > now()", (new,))
    assert cur.fetchone()[0] == 1
    cur.execute("reset role")

    # grants are as before
    assert denied("anon", "select * from public.parent_pdf_links")
    assert denied("authenticated", "select * from public.parent_pdf_links")
    assert denied("anon", "select public.create_parent_pdf_link(%s, %s)", sheet, NAME)

    # a change still closes a permanent link and asks the teacher to send again
    cur.execute("update public.check_sheets set grace_marks = 2 where id = %s", (sheet,))
    assert row(new) is None and resolve(new) is None
    cur.execute("select parent_link_revoked_at is not null, parent_link_revoked_reason from public.check_sheets where id = %s", (sheet,))
    assert cur.fetchone() == (True, "marks")

    # the opportunistic clean-up takes only rows past their date, never a permanent one
    keep = share(new_sheet())
    cur.execute("update public.parent_pdf_links set expires_at = now() - interval '1 minute' where token = %s", (old,))
    share(new_sheet())
    assert row(old) is None and row(keep) is not None

    run("75_parent_link_no_expiry.sql")                       # twice: idempotent
    assert row(keep)[3:] == (None, "infinity")

    # rollback: 7 days + a required signature again; permanent rows stay
    run("75_parent_link_no_expiry_rollback.sql")
    assert row(keep)[3:] == (None, "infinity")
    back = share(new_sheet(), "signed")
    assert row(back)[3] == "signed" and row(back)[4] != "infinity"
    try:
        share(new_sheet())
        raise AssertionError("rollback: the signature must be required again")
    except psycopg2.errors.UndefinedFunction:
        cur.execute("reset role")
    assert denied("anon", "select public.create_parent_pdf_link(%s, %s, 'x')", sheet, NAME)
    run("75_parent_link_no_expiry.sql")
    assert row(share(new_sheet()))[3:] == (None, "infinity")

    conn.close()
    srv.cleanup()
    print("75: existing row untouched; new links infinity with no signature (old tabs too); a change still revokes; "
          "clean-up skips permanent rows; grants unchanged; rollback and re-apply: passed")

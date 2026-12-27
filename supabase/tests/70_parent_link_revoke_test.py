"""Migration 70 (parent link revoked on marks / name / roll changes). Throwaway Postgres only.

Run: python supabase/tests/70_parent_link_revoke_test.py   (needs pgserver + psycopg2)

The live state before 70 is 52 + 55's revoke trigger and create_parent_pdf_link; 70's rollback file recreates
exactly those, so the test starts from it, shows the bug, applies 70, then rolls back and re-applies.
check_sheets_final is a stand-in with the same name (so the same BEFORE-trigger order) that totals an approved
copy the way 55's does: final_marks = ai_marks + grace_marks.
"""
from pathlib import Path
import tempfile

import pgserver
import psycopg2

MIG = Path(__file__).resolve().parents[1] / "migrations"
BASE = """
create role anon;
create role authenticated;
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

create function public.a4_check_sheet_final() returns trigger language plpgsql as $$
begin
  if new.status = 'approved' and new.ai_result is not null then
    new.final_marks := coalesce(new.ai_marks, 0) + new.grace_marks;
  elsif new.status in ('pending', 'uploaded', 'checking') then
    new.final_marks := null;
  end if;
  return new;
end $$;
create trigger check_sheets_final
  before insert or update of status, ai_result, ai_marks, max_marks, grace_marks, final_marks on public.check_sheets
  for each row execute function public.a4_check_sheet_final();

-- the live grants (55): table SELECT/INSERT/DELETE, UPDATE on seven columns only
grant usage on schema public to authenticated, anon;
grant select, insert, delete on public.check_sheets to authenticated;
grant update (pages, status, student_name, roll_no, grace_marks, student_id, updated_at) on public.check_sheets to authenticated;
"""
NAME = "parent_" + "a" * 64 + ".pdf"


def run(path: str):
    cur.execute((MIG / path).read_text(encoding="utf-8"))


def new_sheet(student=True):
    cur.execute("reset role")
    cur.execute("insert into public.check_sessions values (gen_random_uuid(), %s, null, null) returning id", (TEACHER,))
    session = cur.fetchone()[0]
    cur.execute("""insert into public.check_sheets(id, session_id, teacher_id, student_id, student_name, roll_no, status,
                     ai_result, ai_marks, max_marks)
                   values (gen_random_uuid(), %s, %s, %s, 'Asha', '7', 'approved', '{"q": 1}', 18, 30) returning id""",
                (session, TEACHER, "00000000-0000-0000-0000-000000000001" if student else None))
    sheet = cur.fetchone()[0]
    cur.execute("insert into storage.objects values ('answer-sheets', %s || '/' || %s || '/' || %s || '/rendered/' || %s)",
                (TEACHER, session, sheet, NAME))
    return sheet


def share(sheet):
    """The teacher makes a parent link (as in parentCopy.ts)."""
    cur.execute("set role authenticated")
    cur.execute("select set_config('test.uid', %s, false)", (TEACHER,))
    cur.execute("select public.create_parent_pdf_link(%s, %s, 'signed')", (sheet, NAME))
    token = cur.fetchone()[0]
    cur.execute("reset role")
    return token


def links(sheet):
    cur.execute("reset role")
    cur.execute("select count(*) from public.parent_pdf_links where sheet_id = %s", (sheet,))
    return cur.fetchone()[0]


def flag(sheet):
    cur.execute("reset role")
    cur.execute("select parent_link_revoked_at is not null, parent_link_revoked_reason from public.check_sheets where id = %s", (sheet,))
    return cur.fetchone()


def teacher_update(sheet, sql, *args):
    cur.execute("set role authenticated")
    cur.execute("select set_config('test.uid', %s, false)", (TEACHER,))
    cur.execute(f"update public.check_sheets set {sql} where id = %s", (*args, sheet))
    cur.execute("reset role")


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="stop")
    conn = psycopg2.connect(srv.get_uri())
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(BASE)
    cur.execute("select gen_random_uuid()")
    TEACHER = str(cur.fetchone()[0])
    run("52_parent_pdf_links.sql")
    run("70_parent_link_revoke_columns_rollback.sql")      # = the live 55 trigger and create_parent_pdf_link

    # ── the bug, as live today: grace / name changes leave the old link working ──
    s = new_sheet()
    share(s)
    teacher_update(s, "grace_marks = %s", 2)
    assert links(s) == 1, "before 70 a grace change should NOT revoke (that is the bug being fixed)"
    teacher_update(s, "student_name = %s", "Asha K")
    assert links(s) == 1
    cur.execute("update public.check_sheets set ai_result = '{\"q\": 2}' where id = %s", (s,))
    assert links(s) == 0, "55: a new result revokes"

    # ── 70 ──
    run("70_parent_link_revoke_columns.sql")
    assert cur.fetchone() == (True, False, False, True), "70's verify query"

    def revoked_by(sql, *args, reason="marks", as_teacher=True):
        sheet = new_sheet()
        share(sheet)
        assert links(sheet) == 1 and flag(sheet) == (False, None)
        if as_teacher:
            teacher_update(sheet, sql, *args)
        else:
            cur.execute(f"update public.check_sheets set {sql} where id = %s", (*args, sheet))
        assert links(sheet) == 0, f"{sql}: link should be revoked"
        assert flag(sheet) == (True, reason), f"{sql}: {flag(sheet)}"
        return sheet

    graced = revoked_by("grace_marks = %s", 2)
    cur.execute("select final_marks from public.check_sheets where id = %s", (graced,))
    assert cur.fetchone()[0] == 20, "check_sheets_final ran first: the new total is in place"
    revoked_by("student_name = %s", "Asha K", reason="student")
    revoked_by("roll_no = %s", "8", reason="student")
    revoked_by("student_id = %s", "00000000-0000-0000-0000-000000000002", reason="student")
    # a statement that sets only ai_marks: final_marks changes through check_sheets_final, so it must revoke too
    revoked_by("ai_marks = %s", 17, as_teacher=False)
    revoked_by("max_marks = %s", 40, as_teacher=False)
    # what 55 already did still happens
    revoked_by("ai_result = %s", '{"q": 3}', as_teacher=False)
    revoked_by("status = %s", "checking")

    # nothing changed: the link stays
    s = new_sheet()
    share(s)
    teacher_update(s, "grace_marks = %s, student_name = %s, roll_no = %s", 0, "Asha", "7")   # same values re-saved
    teacher_update(s, "updated_at = now(), pages = %s", ["p1.jpg"])                         # not a result column
    cur.execute("update public.check_sheets set review_blocked = false where id = %s", (s,))
    # final_marks written directly is recomputed from ai_marks + grace by check_sheets_final: the total did not
    # change, so the link stays
    cur.execute("update public.check_sheets set final_marks = 25 where id = %s", (s,))
    assert links(s) == 1 and flag(s) == (False, None)

    # never shared, or only an expired link: nothing to send again
    s = new_sheet()
    teacher_update(s, "grace_marks = %s", 1)
    assert flag(s) == (False, None)
    s = new_sheet()
    share(s)
    cur.execute("update public.parent_pdf_links set expires_at = now() - interval '1 minute' where sheet_id = %s", (s,))
    teacher_update(s, "grace_marks = %s", 1)
    assert links(s) == 0 and flag(s) == (False, None)

    # a name fix first, a grace change later (nothing left to revoke): the reason becomes "marks"
    s = revoked_by("student_name = %s", "Asha R", reason="student")
    teacher_update(s, "grace_marks = %s", 1)
    assert flag(s) == (True, "marks")

    # sending again clears the flag; the new link works
    token = share(s)
    assert links(s) == 1 and flag(s) == (False, None)
    cur.execute("set role anon")
    cur.execute("select public.resolve_parent_pdf_link(%s)", (token,))
    assert cur.fetchone()[0] is not None
    cur.execute("reset role")

    # the flag is the server's: a teacher can read it but not write it
    s = revoked_by("grace_marks = %s", 3)
    cur.execute("set role authenticated")
    cur.execute("select parent_link_revoked_at is not null from public.check_sheets where id = %s", (s,))
    assert cur.fetchone()[0] is True
    try:
        cur.execute("update public.check_sheets set parent_link_revoked_at = null where id = %s", (s,))
        raise AssertionError("a teacher could clear the flag")
    except psycopg2.errors.InsufficientPrivilege:
        pass
    cur.execute("reset role")
    try:
        cur.execute("update public.check_sheets set parent_link_revoked_reason = 'other' where id = %s", (s,))
        raise AssertionError("an unknown reason was accepted")
    except psycopg2.errors.CheckViolation:
        pass

    # a later BEFORE trigger refusing the write (as check_sheets_student_guard can) keeps the link: the delete and
    # the row write roll back together
    cur.execute("""create function public.test_refuse() returns trigger language plpgsql as $$
                   begin if new.student_name = 'BAD' then raise exception 'refused'; end if; return new; end $$;
                   create trigger check_sheets_zz_refuse before update on public.check_sheets
                     for each row execute function public.test_refuse()""")
    s = new_sheet()
    share(s)
    try:
        teacher_update(s, "student_name = %s", "BAD")
        raise AssertionError("refusal did not fire")
    except psycopg2.errors.RaiseException:
        cur.execute("reset role")
    assert links(s) == 1 and flag(s) == (False, None)
    cur.execute("drop trigger check_sheets_zz_refuse on public.check_sheets")

    # rollback → 55 again (grace no longer revokes, columns gone); 70 applies again on top
    run("70_parent_link_revoke_columns_rollback.sql")
    cur.execute("select count(*) from information_schema.columns where table_name = 'check_sheets' and column_name like 'parent_link_revoked%'")
    assert cur.fetchone()[0] == 0
    s = new_sheet()
    share(s)
    teacher_update(s, "grace_marks = %s", 2)
    assert links(s) == 1
    run("70_parent_link_revoke_columns.sql")
    assert cur.fetchone() == (True, False, False, True)
    run("70_parent_link_revoke_columns.sql")            # twice: idempotent
    assert cur.fetchone() == (True, False, False, True)
    teacher_update(s, "grace_marks = %s", 3)
    assert links(s) == 0 and flag(s) == (True, "marks")

    conn.close()
    srv.cleanup()
    print("70: grace / final / ai / max marks, name, roll and student changes revoke; flag set only for a live link, "
          "cleared by a new link, server-only; same values keep the link; rollback = 55; re-apply idempotent: passed")

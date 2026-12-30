"""Local check for 73_demo_bookings.sql (+ rollback) on a throw-away Postgres (never live).

    python supabase/tests/73_demo_bookings_test.py          (needs pgserver + psycopg)
"""
import pathlib
import re
import tempfile

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
failures = 0


def report(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{f' - {detail}' if not ok else ''}")


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="stop")
    with psycopg.connect(srv.get_uri(), autocommit=True) as c:
        def err(sql):
            try:
                c.execute(sql)
                return None
            except psycopg.Error as e:
                return e.sqlstate

        c.execute("""create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
          alter default privileges in schema public grant all on tables to anon, authenticated, service_role;""")
        sql = (MIG / "73_demo_bookings.sql").read_text()
        c.execute(sql)
        c.execute(sql)
        report("runs twice", True)
        c.execute("alter table demo_bookings drop column confirm_sent_at, drop column confirm_error")
        c.execute(sql)
        report("adds the confirmation columns to an earlier version", err("select confirm_sent_at, confirm_error from demo_bookings") is None)

        verify = "\n".join(l[3:] for l in sql.split("VERIFY", 1)[1].splitlines()[1:])
        row = c.execute(verify).fetchone()
        report("VERIFY block: all true", all(row), row)

        for role in ("anon", "authenticated"):
            c.execute(f"set role {role}")
            report(f"{role}: no read, no write", (err("select * from demo_bookings"), err("insert into demo_bookings (name) values ('x')")) == ("42501", "42501"))
            c.execute("reset role")

        c.execute("set role service_role")
        book = "insert into demo_bookings (name, slot_at) values ('{}', '2026-12-28 16:30+05:30') returning id"
        first = c.execute(book.format("A")).fetchone()[0]
        report("same time twice is refused (23505, what the function looks for)", err(book.format("B")) == "23505")
        report("no fixed time: as many as come", not err("insert into demo_bookings (name) values ('C')") and not err("insert into demo_bookings (name) values ('D')"))
        c.execute("update demo_bookings set status = 'cancelled' where id = %s", (first,))
        report("a cancelled demo frees its time", err(book.format("E")) is None)
        c.execute("reset role")
        example = re.search(r"insert into demo_bookings .*?;", sql).group(0)
        report("the 'block a time' example works", err(example) is None)

        c.execute((MIG / "73_demo_bookings_rollback.sql").read_text())
        report("rollback removes it", c.execute("select to_regclass('public.demo_bookings')").fetchone()[0] is None)

print("ALL PASS" if not failures else f"{failures} FAILED")
raise SystemExit(bool(failures))

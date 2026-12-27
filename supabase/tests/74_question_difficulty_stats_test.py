"""Local check for 74_question_difficulty_stats.sql (+ rollback) on a throw-away Postgres 16 (never live).

    python supabase/tests/74_question_difficulty_stats_test.py        # needs pgserver + psycopg (the agent venv has both)

Baseline = a questions table as the app has it (uuid id, test_id, text ...) with rows that must survive, a bystander table
and the Supabase roles. Covers: 74 twice (idempotent), the nullable no-FK column and its partial index, a signed-in teacher
still inserting questions with and without the link, the stats table's checks and RLS (anon / signed-in cannot read or write,
the service role can upsert), the rollback (links copied to a4_backup_74, only the new objects dropped, everything else
intact), the rollback twice, and 74 again after it.
"""
import pathlib
import sys
import tempfile
import uuid

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASELINE = """
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create table public.tests (id uuid primary key default gen_random_uuid(), exam_title text);
create table public.questions (
  id uuid primary key default gen_random_uuid(), test_id uuid not null references public.tests(id) on delete cascade,
  position integer, text text not null, marks integer default 1, difficulty text default 'medium');
create table public.bystander (id int primary key, note text);
grant select, insert, update, delete on public.tests, public.questions to authenticated, service_role;
insert into public.bystander values (1, 'untouched');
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
        conn = psycopg.connect(srv.get_uri(), autocommit=True)
        cur = conn.cursor()

        def one(sql, args=()):
            cur.execute(sql, args)
            return cur.fetchone()[0]

        def apply(name):
            cur.execute((MIG / name).read_text(encoding="utf-8"))

        def err(sql, args=()):
            try:
                cur.execute(sql, args)
                return None
            except psycopg.Error as e:
                return e.sqlstate

        def as_role(role):
            cur.execute("reset role")
            if role:
                cur.execute(f"set role {role}")

        def objects():
            """Everything in the public schema + the columns of questions: what 74 may change and nothing else."""
            cur.execute("select table_name from information_schema.tables where table_schema = 'public' order by 1")
            tables = [r[0] for r in cur.fetchall()]
            cur.execute("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'questions' order by 1")
            cols = [r[0] for r in cur.fetchall()]
            cur.execute("select indexname from pg_indexes where schemaname = 'public' order by 1")
            return tables, cols, [r[0] for r in cur.fetchall()]

        cur.execute(BASELINE)
        t1 = str(one("insert into tests (exam_title) values ('T') returning id"))
        keep = [str(one("insert into questions (test_id, position, text) values (%s, %s, %s) returning id", (t1, i, f"old question {i}")))
                for i in range(1, 4)]
        base_objects = objects()

        print("74 applies, twice")
        apply("74_question_difficulty_stats.sql")
        apply("74_question_difficulty_stats.sql")
        tables, cols, idx = objects()
        report("new table and column exist", "question_difficulty_stats" in tables and "bank_question_id" in cols)
        report("nothing else was added to public", sorted(set(tables) - set(base_objects[0])) == ["question_difficulty_stats"]
               and sorted(set(cols) - set(base_objects[1])) == ["bank_question_id"])
        col = one("select is_nullable || '/' || data_type from information_schema.columns where table_name = 'questions' and column_name = 'bank_question_id'")
        report("bank_question_id is a nullable bigint", col == "YES/bigint", col)
        report("no foreign key on it", one("select count(*) from pg_constraint where conrelid = 'public.questions'::regclass and contype = 'f' "
                                           "and conkey @> array[(select attnum from pg_attribute where attrelid = 'public.questions'::regclass and attname = 'bank_question_id')]") == 0)
        report("the index is partial (only linked rows)", "WHERE (bank_question_id IS NOT NULL)" in
               one("select indexdef from pg_indexes where indexname = 'questions_bank_question_id_idx'"))
        report("old questions are untouched (link NULL)", one("select count(*) from questions where bank_question_id is null") == 3
               and one("select count(*) from questions") == 3)

        print("saving questions after 74")
        as_role("authenticated")
        q_lib = err("insert into questions (test_id, position, text, bank_question_id) values (%s, 4, 'library q', 48213)", (t1,))
        q_gen = err("insert into questions (test_id, position, text) values (%s, 5, 'generated q')", (t1,))
        as_role(None)
        report("a signed-in teacher inserts a library question with the link", q_lib is None, q_lib)
        report("and a generated question without it", q_gen is None, q_gen)
        report("a link to a row that does not exist is accepted (no FK)",
               err("insert into questions (test_id, position, text, bank_question_id) values (%s, 6, 'gone', 999999999)", (t1,)) is None)
        report("the link reads back", one("select bank_question_id from questions where text = 'library q'") == 48213)

        print("stats table")
        row = ("bank:48213", 48213, "checker", 40, 3, 3, 2, 0.8250, 0.7400, 0.6500, 0.8100, "medium", "easy", True, "run1")
        ins = ("insert into question_difficulty_stats (question_ref, bank_question_id, source, n, n_skipped, sessions, teachers, p_raw, "
               "p_shrunk, ci_low, ci_high, labelled_difficulty, empirical_difficulty, label_challenged, run_id) "
               "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)")
        as_role("service_role")
        report("the service role inserts a row", err(ins, row) is None)
        upsert = ins + " on conflict (question_ref) do update set n = excluded.n, p_shrunk = excluded.p_shrunk, hidden = false"
        report("and upserts it again (same ref, new numbers)", err(upsert, row[:3] + (55,) + row[4:8] + (0.71,) + row[9:]) is None)
        as_role(None)
        report("one row, updated in place", one("select count(*) from question_difficulty_stats") == 1
               and one("select n from question_difficulty_stats") == 55)
        report("hidden defaults to false", one("select hidden from question_difficulty_stats") is False)
        bad = {
            "unknown source": row[:2] + ("chat",) + row[3:],
            "difficulty outside the three bands": row[:11] + ("extreme",) + row[12:],
            "empirical band missing": row[:12] + (None,) + row[13:],
            "p_shrunk above 1": row[:8] + (1.2,) + row[9:],
            "negative n": row[:3] + (-1,) + row[4:],
        }
        as_role("service_role")
        for name, r in bad.items():
            r = (r[0] + "-x",) + r[1:]
            report(f"rejected: {name}", err(ins, r) in ("23514", "23502"), err(ins, r))
        report("a null raw mean (no scored response) is allowed", err(ins, ("bank:7", 7, "contest", 0, 4, 1, 1, None, 0.55, 0.3, 0.8, None, "medium", False, "run1")) is None)
        as_role(None)

        print("who can touch the stats table")
        for role in ("anon", "authenticated"):
            as_role(role)
            report(f"{role} cannot read it", err("select * from question_difficulty_stats") == "42501")
            report(f"{role} cannot write it", err(ins, ("bank:9",) + row[1:]) == "42501")
            as_role(None)
        report("RLS is on", one("select relrowsecurity from pg_class where oid = 'public.question_difficulty_stats'::regclass") is True)

        print("rollback")
        apply("74_question_difficulty_stats_rollback.sql")
        tables, cols, idx = objects()
        report("table and column gone", "question_difficulty_stats" not in tables and "bank_question_id" not in cols)
        report("public is exactly the baseline again", (tables, cols, idx) == base_objects, (tables, cols, idx))
        report("old questions kept, text intact", one("select count(*) from questions") == 6
               and sorted(r[0] for r in (cur.execute("select text from questions where id = any(%s::uuid[])", (keep,)) or cur.fetchall())) == ["old question 1", "old question 2", "old question 3"])
        report("bystander table untouched", one("select note from bystander where id = 1") == "untouched")
        report("links were copied to the backup first", one("select count(*) from a4_backup_74.questions_bank_links") == 2
               and one("select bank_question_id from a4_backup_74.questions_bank_links bl join questions q on q.id = bl.id where q.text = 'library q'") == 48213)
        report("only the backup schema was added", one("select count(*) from information_schema.schemata where schema_name like 'a4_backup%%'") == 1)
        apply("74_question_difficulty_stats_rollback.sql")
        report("rollback twice is harmless", one("select count(*) from a4_backup_74.questions_bank_links") == 2)

        print("74 again after the rollback")
        apply("74_question_difficulty_stats.sql")
        report("re-apply works, new column empty again", one("select count(*) from questions where bank_question_id is not null") == 0
               and one("select count(*) from question_difficulty_stats") == 0)
        cur.execute("update questions q set bank_question_id = b.bank_question_id from a4_backup_74.questions_bank_links b where b.id = q.id")
        report("the documented restore puts the links back", one("select count(*) from questions where bank_question_id is not null") == 2)

    print(f"\n{'ALL PASS' if failures == 0 else f'{failures} FAILED'} ({passed} passed)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()

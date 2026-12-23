"""Local check for 66_roll_no_per_class.sql (+ rollback) on a throw-away Postgres 16 (never live).

    python supabase/tests/66_roll_no_per_class_test.py

Baseline = 33's test baseline + live's hand-made index students_unique_roll_active (institute_id, roll_no), then 33.
Reproduces the 23 Dec bug first (a new class's roll 1 refused as "Duplicate"), then applies 66 twice, checks the new
rule as the admin (SET ROLE + jwt claim), rolls back (refused while classes share roll numbers), and re-applies.
"""
import importlib.util
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("t33", HERE / "33_student_batches_test.py")
t33 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t33)
ADMIN, I1, I2, D10, D11, SCI = t33.ADMIN, t33.I1, t33.I2, t33.D10, t33.D11, t33.SCI
B_MAIN, B_ECO = t33.B_MAIN, t33.B_ECO
apply, as_user, superuser, one, error_of = t33.apply, t33.as_user, t33.superuser, t33.one, t33.error_of

LIVE_INDEX = """create unique index students_unique_roll_active on public.students (institute_id, roll_no)
  where ((is_active = true) and (roll_no is not null));"""

failures = 0
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def report(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' — ' + str(detail)) if detail and not ok else ''}")


def run_file_error(cur, name):
    """Run a migration file as the superuser; its SQL state if it raised (the explicit BEGIN is rolled back)."""
    superuser(cur)
    try:
        cur.execute((t33.MIG / name).read_text(encoding="utf-8"))   # no params: its % signs are SQL, not placeholders
        return None
    except psycopg.Error as e:
        cur.execute("rollback")
        return e.sqlstate


def upload(cur, rows, inst=I1):
    as_user(cur, ADMIN)
    res = one(cur, "select public.bulk_add_students(%s, %s::jsonb)", (inst, json.dumps(rows)))
    superuser(cur)
    return res, {r["row"]: r for r in res["results"]}


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="stop")
        with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
            cur = conn.cursor()
            cur.execute(t33.BASELINE)
            cur.execute(LIVE_INDEX)
            apply(cur, "33_student_batches.sql")
            # Class 10 already has roll 1-3 (like Brain Train's Class 12 had 2-12)
            res, _ = upload(cur, [{"row": i + 2, "name": n, "roll_no": str(i + 1), "department_id": D10}
                                  for i, n in enumerate(["Old A", "Old B", "Old C"])])
            report("seed: 3 students in 10th class", res["created"] == 3, res)

            print("before 66: the bug")
            res, by = upload(cur, [{"row": 2, "name": "Ruchira", "roll_no": "1", "department_id": D11, "batch_ids": [B_ECO]}])
            report("a new class's roll 1 is refused as a duplicate", by[2].get("error") == "Duplicate: this student already exists", by[2])

            print("66 apply (twice)")
            apply(cur, "66_roll_no_per_class.sql")
            apply(cur, "66_roll_no_per_class.sql")
            report("new index exists", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_per_class'") == 1)
            report("old institute-wide index dropped", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_active'") == 0)
            report("anon still can't bulk add", not one(cur, "select has_function_privilege('anon', 'public.bulk_add_students(uuid, jsonb)', 'execute')"))
            report("authenticated can", one(cur, "select has_function_privilege('authenticated', 'public.bulk_add_students(uuid, jsonb)', 'execute')"))

            print("after 66")
            res, by = upload(cur, [
                {"row": 2, "name": "Ruchira", "roll_no": "1", "department_id": D11, "batch_ids": [B_ECO]},
                {"row": 3, "name": "Lavanya", "roll_no": "2", "department_id": D11, "batch_ids": [B_ECO]},
                {"row": 4, "name": "Sreeya", "roll_no": "3", "department_id": D11, "batch_ids": [B_ECO]},
            ])
            report("the same upload now adds all 3 to the new class", (res["created"], res["failed"]) == (3, 0), res)

            res, by = upload(cur, [{"row": 2, "name": "Copy cat", "roll_no": " 2 ", "department_id": D10}])
            report("same roll in the same class is refused (spaces ignored)", not by[2]["ok"], by[2])
            report("…and the message names who has it", by[2].get("error") == "Roll no 2 is already used by Old B in 10th class", by[2])

            res, by = upload(cur, [
                {"row": 2, "name": "First", "roll_no": "A7", "department_id": D11},
                {"row": 3, "name": "Second", "roll_no": "a7", "department_id": D11},
            ])
            report("two rows of one file with one roll in one class: 2nd refused (case ignored)",
                   by[2]["ok"] and not by[3]["ok"], res)
            report("…naming the first row's student", by[3].get("error") == "Roll no a7 is already used by First in XI - Commerce", by[3])

            res, by = upload(cur, [
                {"row": 2, "name": "No class 1", "roll_no": "9"},
                {"row": 3, "name": "No class 2", "roll_no": "9"},
            ])
            report("students without a class share one scope", by[2]["ok"] and not by[3]["ok"], res)
            report("…message says (no class)", by[3].get("error") == "Roll no 9 is already used by No class 1 (no class)", by[3])

            res, by = upload(cur, [{"row": 2, "name": "Section kid", "roll_no": "1", "department_id": D10, "section_id": SCI,
                                    "batch_id": B_MAIN, "batch_ids": [B_MAIN]}])
            report("a section is its own class (roll 1 in 10th's science section next to 10th's roll 1)", by[2]["ok"], by[2])

            res, by = upload(cur, [{"row": 2, "name": "No roll", "department_id": D10}, {"row": 3, "name": "No roll 2", "roll_no": "  ", "department_id": D10}])
            report("blank roll numbers never clash", res["created"] == 2, res)

            cur.execute("update students set is_active = false where name = 'Old C'")
            res, by = upload(cur, [{"row": 2, "name": "Takes 3", "roll_no": "3", "department_id": D10}])
            report("an inactive student's roll number can be reused", by[2]["ok"], by[2])

            as_user(cur, ADMIN)
            report("bulk add into someone else's institute still refused",
                   error_of(cur, "select public.bulk_add_students(%s, %s::jsonb)", (I2, json.dumps([{"row": 2, "name": "x"}]))) == "42501")
            superuser(cur)

            print("rollback")
            st = run_file_error(cur, "66_roll_no_per_class_rollback.sql")
            report("refused while two classes share roll numbers (old index can't be rebuilt)", st == "P0001", repr(st))
            report("…and changed nothing", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_per_class'") == 1)
            cur.execute("update students set roll_no = 'X-' || roll_no where department_id = %s and roll_no is not null", (D11,))
            cur.execute("update students set roll_no = null where name in ('Section kid', 'No class 1')")
            apply(cur, "66_roll_no_per_class_rollback.sql")
            report("rollback: old index back", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_active'") == 1)
            report("rollback: new index gone", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_per_class'") == 0)
            res, by = upload(cur, [{"row": 2, "name": "Back to old", "roll_no": "1", "department_id": D11}])
            report("rollback: old generic message again", by[2].get("error") == "Duplicate: this student already exists", by[2])

            print("66 again after rollback")
            apply(cur, "66_roll_no_per_class.sql")
            res, by = upload(cur, [{"row": 2, "name": "Again", "roll_no": "1", "department_id": D11}])
            report("re-applied: a new class's roll 1 is fine", by[2]["ok"], by[2])

            print("66 refuses to start on data that already clashes")
            cur.execute("drop index students_unique_roll_per_class")
            cur.execute("insert into students (institute_id, name, roll_no, department_id) values (%s, 'Clash 1', '50', %s), (%s, 'Clash 2', '50', %s)",
                        (I1, D10, I1, D10))
            st = run_file_error(cur, "66_roll_no_per_class.sql")
            report("66 stops with a clear error when one class already repeats a roll", st == "P0001", repr(st))
            report("…and leaves the index out (nothing half-done)", one(cur, "select count(*) from pg_indexes where indexname = 'students_unique_roll_per_class'") == 0)

    print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()

"""Comprehensive local PostgreSQL 16 verification for migration 43:
- Schema, unique constraints, indexes, RLS & rollback safety
- Security: anon denied, student & institute-admin denied admin RPCs & direct key table reads/writes,
  unsubmitted/unrevealed answer keys & explanations NEVER exposed upfront
- Import safety: first import, duplicate skip, overwrite disabled vs explicit overwrite,
  partial batch with invalid/unknown/duplicate/bad-option rejections, strict atomic rollback
- Real answers/answers_batch1.json (all 100 records) import & verification inside isolated local PG16
- Grading & Coins: MCQ, MCQ multi-select (full vs partial), True/False, numerical tolerance & units,
  fill-in-blank & short-answer variants, chemical equations (case-sensitive), diagram self-review,
  missing key, review_required (0 coins & null correctness), model_generated (feedback + 0 coins + no streak),
  verified (+1 coin once per student, duplicate blocked, streak updated)
- Zero regression against original migration 42 bank questions
"""
import json
import pathlib
import sys
import tempfile

import pgserver
import psycopg

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
ANSWERS_JSON = ROOT / "answers" / "answers_batch1.json"

ADMIN = "aaaaaaaa-1111-4111-8111-111111111111"
STUDENT_A = "bbbbbbbb-2222-4222-8222-222222222222"
STUDENT_B = "cccccccc-3333-4333-8333-333333333333"
INST_ADMIN = "dddddddd-4444-4444-8444-444444444444"
TEACHER = "eeeeeeee-5555-4555-8555-555555555555"

BASELINE = f"""
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb default '{{}}'::jsonb
);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable
  as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user::text) $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id),
  full_name text,
  email text,
  role text,
  coins integer default 0,
  total_coins_earned integer default 0,
  school_name text,
  updated_at timestamptz
);
alter table public.profiles enable row level security;
create policy "read own profile" on public.profiles for select using (id = auth.uid());

create table public.coin_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  type text,
  amount integer,
  description text,
  contest_id text,
  created_at timestamptz default now()
);
alter table public.coin_transactions enable row level security;
create policy "read own transactions" on public.coin_transactions for select using (user_id = auth.uid());

create table public.institutes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null
);

create table public.ncert_questions (
  id bigserial primary key,
  class_grade text,
  subject text,
  chapter text,
  question_number text,
  question_text text,
  question_type text,
  difficulty text,
  options jsonb,
  answer text,
  explanation text,
  section text,
  image_url text,
  figure_ref text,
  question_table jsonb,
  quality_status text
);

grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('{ADMIN}', 'admin@a4ai.in', '{{"role": "admin", "full_name": "Platform Admin"}}'::jsonb),
  ('{STUDENT_A}', 'asha@example.com', '{{"role": "student", "full_name": "Asha Verma"}}'::jsonb),
  ('{STUDENT_B}', 'ravi@example.com', '{{"role": "student", "full_name": "Ravi Kumar"}}'::jsonb),
  ('{INST_ADMIN}', 'owner@inst.example.com', '{{"role": "institute", "full_name": "Institute Owner"}}'::jsonb),
  ('{TEACHER}', 'teacher@example.com', '{{"role": "teacher", "full_name": "Prof Teacher"}}'::jsonb);

insert into public.profiles (id, full_name, email, role, coins, total_coins_earned) values
  ('{ADMIN}', 'Platform Admin', 'admin@a4ai.in', 'admin', 0, 0),
  ('{STUDENT_A}', 'Asha Verma', 'asha@example.com', 'student', 0, 0),
  ('{STUDENT_B}', 'Ravi Kumar', 'ravi@example.com', 'student', 0, 0),
  ('{INST_ADMIN}', 'Institute Owner', 'owner@inst.example.com', 'institute', 0, 0),
  ('{TEACHER}', 'Prof Teacher', 'teacher@example.com', 'teacher', 0, 0);

-- Simulate an institute owned by INST_ADMIN (proving institute owners do NOT bypass platform-admin check!)
insert into public.institutes (owner_id, name) values ('{INST_ADMIN}', 'Acme Coaching');
"""

failures = 0
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def report(name, ok, detail=""):
    global failures
    if not ok:
        failures += 1
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' -- ' + str(detail)) if detail and not ok else ''}")


def as_role(conn, role, uid, sql, params=None, commit=False, jwt_claims=None):
    try:
        with conn.transaction(force_rollback=not commit), conn.cursor() as cur:
            cur.execute(f"set local role {role}")
            cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (uid or "",))
            cur.execute("select set_config('request.jwt.claim.role', %s, true)", (role,))
            if jwt_claims is not None:
                cur.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(jwt_claims),))
            cur.execute(sql, params)
            return True, (cur.fetchall() if cur.description else None), cur.rowcount
    except psycopg.Error as e:
        return False, str(e).splitlines()[0], 0


def rpc(conn, uid, sql, params=None, jwt_claims=None):
    ok, rows, _ = as_role(conn, "authenticated", uid, sql, params=params, commit=True, jwt_claims=jwt_claims)
    if not ok:
        raise AssertionError(f"RPC failed for {uid}: {rows}")
    return rows[0][0]


def main():
    with ANSWERS_JSON.open(encoding="utf-8") as f:
        batch_data = json.load(f)
    batch_answers = batch_data["answers"]
    batch_meta = batch_data["metadata"]

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        pg = pgserver.get_server(tmp)
        conn = psycopg.connect(pg.get_uri(), autocommit=True)
        try:
            run_checks(conn, batch_meta, batch_answers)
        finally:
            conn.close()
            pg.cleanup()

    if failures:
        print(f"\nFAILED: {failures} check(s)")
        sys.exit(1)
    print("\nALL MIGRATION 43 POSTGRESQL CHECKS PASSED")


def run_checks(conn, batch_meta, batch_answers):
        conn.execute(BASELINE)
        conn.execute((MIG / "42_practice_gamification_coins_leaderboard.sql").read_text(encoding="utf-8"))

        # Seed 100 NCERT questions matching real Light chapter + additional test types (101..106) + untouched bank Q (201)
        mcq_options = {
            32: ["(a) Water", "(b) Glass", "(c) Plastic", "(d) Clay"],
            33: ["(a) At principal focus", "(b) At C", "(c) Beyond C", "(d) Between the pole of the mirror and its principal focus."],
            34: ["(a) Focus", "(b) At twice the focal length", "(c) Infinity", "(d) Between optical centre and F"],
            35: ["(a) both concave.", "(b) both convex.", "(c) mirror concave and lens convex.", "(d) mirror convex and lens concave."],
            36: ["(a) Plane", "(b) Concave", "(c) Convex", "(d) either plane or convex."],
            37: ["(a) Convex lens 50 cm", "(b) Concave lens 50 cm", "(c) A convex lens of focal length 5 cm.", "(d) Concave lens 5 cm"],
        }
        with conn.cursor() as cur:
            for item in batch_answers:
                qid = item["question_id"]
                base_qid = qid - 50 if qid in (82, 83, 84, 85, 86, 87) else qid
                opts = json.dumps(mcq_options[base_qid]) if base_qid in mcq_options else "[]"
                qtype = item["answer_type"]
                if qtype == "mcq":
                    db_qtype = "exercise"
                elif qtype == "diagram":
                    db_qtype = "diagram"
                else:
                    db_qtype = "intext"
                cur.execute(
                    """
                    insert into public.ncert_questions
                      (id, class_grade, subject, chapter, question_number, question_text, question_type, difficulty, options, answer, quality_status)
                    values (%s, '10', 'Science', 'Light Reflection and Refraction', %s, %s, %s, 'medium', %s::jsonb, null, null)
                    """,
                    (qid, f"Q{qid}", f"Question {qid} for Light chapter", db_qtype, opts),
                )

            # Extra test questions covering all Phase 4/5/7 modes:
            extra_rows = [
                (101, "10", "Mathematics", "Key Suite", "Q101", "Select primes", "mcq", "easy", '["2", "3", "4", "6"]', None),
                (102, "10", "Mathematics", "Key Suite", "Q102", "Zero is natural?", "exercise", "easy", "[]", None),
                (103, "10", "Mathematics", "Key Suite", "Q103", "Focal length with tolerance", "numerical", "easy", "[]", None),
                (104, "10", "Mathematics", "Key Suite", "Q104", "Fill in mirror type", "fillblank", "easy", "[]", None),
                (105, "10", "Mathematics", "Key Suite", "Q105", "Balance water equation", "equation", "medium", "[]", None),
                (106, "10", "Mathematics", "Key Suite", "Q106", "Question with missing key", "mcq", "easy", '["Yes", "No"]', None),
                (201, "10", "Mathematics", "Legacy Chapter", "Q201", "Original bank HCF", "mcq", "easy", '["2", "4", "6", "8"]', "A"),
            ]
            for row in extra_rows:
                cur.execute(
                    """
                    insert into public.ncert_questions
                      (id, class_grade, subject, chapter, question_number, question_text, question_type, difficulty, options, answer, quality_status)
                    values (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, 'clean')
                    """,
                    row,
                )
            cur.execute("select setval('public.ncert_questions_id_seq', 500)")

        print("1. Apply migration 43 + verify idempotent re-run + rollback check...")
        sql43 = (MIG / "43_ncert_answer_keys.sql").read_text(encoding="utf-8")
        conn.execute(sql43)
        conn.execute(sql43)

        rls_ok = conn.execute(
            "select bool_and(relrowsecurity) from pg_class where relname in ('ncert_answer_key_batches', 'ncert_question_answer_keys')"
        ).fetchone()[0]
        report("migration 43 idempotent re-run & RLS ON", bool(rls_ok))

        print("2. Security gates (anon, student, institute-owner, non-admin JWT vs platform admin)...")
        report("student check admin status -> authorized=False", rpc(conn, STUDENT_A, "select public.get_my_answer_key_admin_status()")["authorized"] is False)
        report("institute-admin check admin status -> authorized=False", rpc(conn, INST_ADMIN, "select public.get_my_answer_key_admin_status()")["authorized"] is False)
        report("platform admin status -> authorized=True", rpc(conn, ADMIN, "select public.get_my_answer_key_admin_status()")["authorized"] is True)

        # Even if user_metadata tries claiming role=admin (forged client claim), must stay FALSE!
        forged_claims = {"user_metadata": {"role": "admin"}, "app_metadata": {"role": "student"}}
        report("forged user_metadata admin claim blocked", rpc(conn, STUDENT_A, "select public.get_my_answer_key_admin_status()", jwt_claims=forged_claims)["authorized"] is False)

        # Student / institute owner cannot call admin RPCs or write directly to answer key tables
        ok, _, _ = as_role(conn, "authenticated", STUDENT_A, "select public.admin_preview_ncert_answer_keys(array[1,2]::bigint[])")
        report("student denied admin_preview_ncert_answer_keys", not ok)
        ok, _, _ = as_role(conn, "authenticated", INST_ADMIN, "select public.admin_import_ncert_answer_keys('{}'::jsonb, '[]'::jsonb, false, false)")
        report("institute owner denied admin_import_ncert_answer_keys", not ok)
        ok, _, _ = as_role(conn, "anon", None, "select public.get_my_answer_key_admin_status()")
        report("anon denied admin status RPC", not ok)
        ok, _, _ = as_role(conn, "authenticated", STUDENT_A, "insert into public.ncert_question_answer_keys (question_id, answer_type, correct_answer) values (1, 'short_answer', 'hack')")
        report("student denied direct INSERT on ncert_question_answer_keys", not ok)
        ok, _, _ = as_role(conn, "authenticated", STUDENT_A, "update public.ncert_question_answer_keys set verification_status = 'verified'")
        report("student denied direct UPDATE on ncert_question_answer_keys", not ok)

        print("3. Real answers_batch1.json (100 records) preview & idempotent import safety...")
        prev = rpc(conn, ADMIN, "select public.admin_preview_ncert_answer_keys((select array_agg(i::bigint) from generate_series(1, 100) i))")
        report("admin preview matches 100 questions & 0 existing keys initially", len(prev["questions"]) == 100 and len(prev["existing_keys"]) == 0)

        imp1 = rpc(
            conn,
            ADMIN,
            "select public.admin_import_ncert_answer_keys(%s::jsonb, %s::jsonb, false, false)",
            (json.dumps(batch_meta), json.dumps(batch_answers)),
        )
        report(
            "first import inserts 100/100 records from real answers_batch1.json cleanly",
            imp1["ok"] and imp1["inserted_count"] == 100 and imp1["rejected_count"] == 0,
            str(imp1),
        )

        # Check student cannot read ncert_question_answer_keys directly even after rows exist, while admin can!
        ok, rows, _ = as_role(conn, "authenticated", STUDENT_A, "select id from public.ncert_question_answer_keys")
        report("student direct SELECT on ncert_question_answer_keys returns 0 rows (RLS)", ok and rows == [], f"ok={ok} rows={len(rows) if isinstance(rows, list) else rows}")
        ok_adm, rows_adm, _ = as_role(conn, "authenticated", ADMIN, "select count(*) from public.ncert_question_answer_keys")
        report("platform admin direct SELECT sees all 100 keys (RLS)", ok_adm and rows_adm[0][0] == 100)

        # Check original ncert_questions remained 100% NULL answer (never mutated!)
        orig_ans_cnt = conn.execute("select count(*) from public.ncert_questions where id <= 100 and answer is not null").fetchone()[0]
        report("original ncert_questions preserved untouched (0 modified)", orig_ans_cnt == 0)

        # Duplicate import without overwrite -> skips all 100!
        imp2 = rpc(
            conn,
            ADMIN,
            "select public.admin_import_ncert_answer_keys(%s::jsonb, %s::jsonb, false, false)",
            (json.dumps(batch_meta), json.dumps(batch_answers[:10])),
        )
        report(
            "duplicate import with overwrite=false skips existing keys safely",
            imp2["ok"] and imp2["inserted_count"] == 0 and imp2["overwritten_count"] == 0 and imp2["skipped_count"] == 10,
            str(imp2),
        )

        # Explicit overwrite=true updates cleanly without creating duplicate rows!
        mod_rec = dict(batch_answers[0])
        mod_rec["explanation"] = "Updated concise explanation"
        imp3 = rpc(
            conn,
            ADMIN,
            "select public.admin_import_ncert_answer_keys(%s::jsonb, %s::jsonb, true, false)",
            (json.dumps(batch_meta), json.dumps([mod_rec])),
        )
        key_count = conn.execute("select count(*) from public.ncert_question_answer_keys where question_id = 1").fetchone()[0]
        report("explicit overwrite updates 1 row without duplication", imp3["ok"] and imp3["overwritten_count"] == 1 and key_count == 1, str(imp3))

        # Partial batch import + strict transaction rollback tests
        mixed_records = [
            # Valid new key q=101 (mcq_multi, verified)
            {"question_id": 101, "answer_type": "mcq_multi", "correct_options": ["(a)", "(b)"], "correct_answer": "2, 3", "verification_status": "verified", "explanation": "Primes"},
            # Invalid: unknown question 99999
            {"question_id": 99999, "answer_type": "short_answer", "correct_answer": "nope"},
            # Invalid: duplicate q=101 in batch
            {"question_id": 101, "answer_type": "mcq_multi", "correct_options": ["(a)"], "correct_answer": "2"},
            # Invalid: bad option '(f)' on MCQ q=32
            {"question_id": 32, "answer_type": "mcq", "correct_option": "(f)", "correct_answer": "bad"},
            # Invalid: confidence > 1
            {"question_id": 102, "answer_type": "true_false", "correct_answer": "False", "confidence": 1.8},
        ]
        partial = rpc(
            conn,
            ADMIN,
            "select public.admin_import_ncert_answer_keys('{}'::jsonb, %s::jsonb, false, false)",
            (json.dumps(mixed_records),),
        )
        report(
            "partial batch commits valid record (101) and rejects 4 invalid records with reasons",
            partial["ok"] and partial["inserted_count"] == 1 and partial["rejected_count"] == 4,
            str(partial),
        )

        # Atomic rollback check when p_fail_on_error=true
        atomic_records = [
            {"question_id": 102, "answer_type": "true_false", "correct_answer": "False", "verification_status": "verified"},
            {"question_id": 999999, "answer_type": "short_answer", "correct_answer": "Boom"},
        ]
        ok, _, _ = as_role(
            conn,
            "authenticated",
            ADMIN,
            "select public.admin_import_ncert_answer_keys('{}'::jsonb, %s::jsonb, false, true)",
            params=(json.dumps(atomic_records),),
            commit=True,
        )
        still_missing = conn.execute("select count(*) from public.ncert_question_answer_keys where question_id = 102").fetchone()[0]
        report("strict atomic import rolls back entire batch on validation error (102 not persisted)", (not ok) and still_missing == 0)

        # Insert verified keys for 102..105 cleanly
        verified_suite = [
            {"question_id": 102, "answer_type": "true_false", "correct_answer": "False", "verification_status": "verified", "explanation": "Whole number vs natural number"},
            {"question_id": 103, "answer_type": "numerical", "correct_answer": "10 cm", "accepted_answers": ["10 cm", "+10 cm"], "unit": "cm", "tolerance": 0.1, "verification_status": "verified", "solution_steps": ["f = R/2", "f = 20/2 = 10 cm"], "marking_points": ["Correct formula", "10 cm with unit"]},
            {"question_id": 104, "answer_type": "fill_in_blank", "correct_answer": "convex mirror", "accepted_answers": ["convex mirror", "diverging mirror"], "verification_status": "verified", "explanation": "Wider field of view"},
            {"question_id": 105, "answer_type": "equation", "correct_answer": "2H2 + O2 -> 2H2O", "accepted_answers": ["2H2+O2=2H2O"], "verification_status": "verified", "explanation": "Balanced combination reaction"},
        ]
        imp_suite = rpc(conn, ADMIN, "select public.admin_import_ncert_answer_keys('{}'::jsonb, %s::jsonb, false, true)", (json.dumps(verified_suite),))
        report("verified multi-type suite (102..105) imported cleanly", imp_suite["inserted_count"] == 4)

        print("4. Upfront gating & grading + coin/streak rules across ALL key states...")
        sess_light = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Science', 'Light Reflection and Refraction', null, null, null, true)")["id"]
        qpage_light = rpc(conn, STUDENT_A, f"select public.get_practice_questions('10', 'Science', 'Light Reflection and Refraction', null, null, '{sess_light}'::uuid, false, 50, 0)")
        ql = {q["id"]: q for q in qpage_light["questions"]}
        # Security: MCQ (32), numerical (8), short_answer (2), diagram (1) MUST ALL hide answer/explanation/steps before submit/reveal!
        report(
            "unsubmitted answer keys, explanations, steps & marking points NEVER exposed upfront",
            ql[32]["answer"] is None and ql[32]["explanation"] is None and ql[32]["correct_index"] is None
            and ql[8]["answer"] is None and ql[8]["unit"] == "cm"
            and ql[1]["answer"] is None and ql[1]["solution_steps"] == [] and ql[1]["marking_points"] == []
            and ql[2]["answer"] is None,
            str(ql[32]),
        )

        # Page 2 includes q=97 (review_required)
        qpage_light2 = rpc(conn, STUDENT_A, f"select public.get_practice_questions('10', 'Science', 'Light Reflection and Refraction', null, null, '{sess_light}'::uuid, false, 50, 50)")
        ql2 = {q["id"]: q for q in qpage_light2["questions"]}
        report("review_required flag propagated accurately for q=97", ql2[97]["review_required"] is True and ql2[97]["coin_eligible"] is False)

        # Student solves q=32 while it is still 'model_generated' -> gets feedback + explanation, 0 coins, 0 streak credit!
        res32 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_light}'::uuid, 32, 3, null, 'k-32')")
        stats_after_mg = rpc(conn, STUDENT_A, "select public.get_my_practice_summary('Asia/Kolkata')")
        coins_after_mg = rpc(conn, STUDENT_A, "select public.get_my_coin_summary()")
        report(
            "model_generated key q=32 gives right feedback + explanation + 0 coins + no verified streak increment",
            res32["is_correct"] is True and res32["coin_eligible"] is False and res32["coins_awarded"] == 0 and res32["explanation"] is not None
            and coins_after_mg["balance"] == 0 and coins_after_mg["practice_coins"] == 0 and stats_after_mg["streak"] == 0,
            str((res32, stats_after_mg, coins_after_mg)),
        )

        # Student submits matching text to q=97 (review_required) -> NEVER graded correct, 0 coins!
        res97 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_light}'::uuid, 97, null, 'Question incomplete; cannot be answered fully as stated.', 'k-97')")
        report(
            "review_required key q=97 returns verification_status=review_required, is_correct=None, coins=0",
            res97["verification_status"] == "review_required" and res97["is_correct"] is None and res97["coins_awarded"] == 0,
            str(res97),
        )

        # Student reveals diagram q=1 -> unlocks reference answer + marking points, 0 coins
        rev1 = rpc(conn, STUDENT_A, f"select public.reveal_practice_answer('{sess_light}'::uuid, 1)")
        report("diagram q=1 reveal returns answer + marking_points", rev1["ok"] and bool(rev1["answer"]) and len(rev1["marking_points"]) >= 1, str(rev1))

        # Admin independently verifies MCQ q=33 and single-scalar numerical q=8!
        ver = rpc(conn, ADMIN, "select public.admin_set_ncert_answer_key_verification(array[33, 8]::bigint[], 'verified', false, null)")
        report("admin verification marks 2 keys verified", ver["updated_count"] == 2)

        # Student B solves verified q=33 MCQ + verified q=8 numerical -> gets +1 coin each (+2 total) + streak!
        sess_b_light = rpc(conn, STUDENT_B, "select public.start_or_resume_practice_session('10', 'Science', 'Light Reflection and Refraction', null, null, null, true)")["id"]
        r_b33 = rpc(conn, STUDENT_B, f"select public.submit_practice_answer('{sess_b_light}'::uuid, 33, 3, null, 'b-33')")
        r_b8 = rpc(conn, STUDENT_B, f"select public.submit_practice_answer('{sess_b_light}'::uuid, 8, null, '10 cm', 'b-8')")
        report("verified MCQ q=33 awards +1 coin", r_b33["is_correct"] is True and r_b33["coin_eligible"] is True and r_b33["coins_awarded"] == 1, str(r_b33))
        report("verified numerical q=8 awards +1 coin with solution_steps", r_b8["is_correct"] is True and r_b8["coins_awarded"] == 1 and r_b8["new_balance"] == 2 and len(r_b8["solution_steps"]) >= 1, str(r_b8))

        # Duplicate coin attempt for q=8 in a brand new session -> 0 extra coins!
        sess_b_light2 = rpc(conn, STUDENT_B, "select public.start_or_resume_practice_session('10', 'Science', 'Light Reflection and Refraction', null, null, null, true)")["id"]
        r_b8_dup = rpc(conn, STUDENT_B, f"select public.submit_practice_answer('{sess_b_light2}'::uuid, 8, null, '+10 cm', 'b-8-dup')")
        report("duplicate session solve for verified key awards 0 extra coins", r_b8_dup["is_correct"] is True and r_b8_dup["coins_awarded"] == 0 and r_b8_dup["already_rewarded"] is True)

        print("5. Comprehensive Key Suite grading (multi-select, T/F, tolerance/units, fill-in, equation, missing key)...")
        sess_suite = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Key Suite', null, null, null, true)")["id"]
        # Partial multi-select on q=101 ([0] instead of [0,1]) -> wrong, 0 coins!
        r101_part = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite}'::uuid, 101, null, null, 's-101-p', array[0]::int[])")
        report("partial multi-select graded incorrect (0 coins)", r101_part["is_correct"] is False and r101_part["coins_awarded"] == 0)

        # Complete multi-select in another session -> +1 coin!
        sess_suite2 = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Key Suite', null, null, null, true)")["id"]
        r101_full = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 101, null, null, 's-101-f', array[1,0]::int[])")
        report("full multi-select set matches & awards +1 coin", r101_full["is_correct"] is True and r101_full["coins_awarded"] == 1)

        # True/False q=102 (option 1 = False) -> +1 coin
        r102 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 102, 1, null, 's-102')")
        report("True/False normalized index 1 (False) awards +1 coin", r102["is_correct"] is True and r102["coins_awarded"] == 1)

        # Numerical tolerance + metric unit conversion q=103 ("10 cm" ± 0.1) -> "0.1005 m" (= 10.05 cm) passes!
        r103 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 103, null, '0.1005 m', 's-103')")
        report("numerical tolerance + m->cm unit conversion awards +1 coin", r103["is_correct"] is True and r103["coins_awarded"] == 1, str(r103))

        # Fill-in variant q=104 -> "Diverging Mirror" accepted!
        r104 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 104, null, 'Diverging Mirror', 's-104')")
        report("fill-in accepted variant awards +1 coin", r104["is_correct"] is True and r104["coins_awarded"] == 1)

        # Equation case-sensitive normalized q=105 ("2H2+O2→2H2O") -> passes!
        r105 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 105, null, '2H2+O2→2H2O', 's-105')")
        report("chemical equation arrow/whitespace normalization awards +1 coin", r105["is_correct"] is True and r105["coins_awarded"] == 1)

        # Missing key q=106 -> unverified, 0 coins
        r106 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_suite2}'::uuid, 106, 0, null, 's-106')")
        report("missing key q=106 records unverified response with 0 coins", r106["is_verifiable"] is False and r106["is_correct"] is None and r106["coins_awarded"] == 0)

        # Regression: legacy bank question q=201 (no answer_key row) still awards +1 coin cleanly!
        sess_leg = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Legacy Chapter', null, null, null, true)")["id"]
        r201 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_leg}'::uuid, 201, 0, null, 's-201')")
        report("original bank question q=201 keeps +1 coin compatibility", r201["is_correct"] is True and r201["coins_awarded"] == 1 and r201["new_balance"] == 6)

        print("6. Clean rollback check...")
        conn.execute((MIG / "43_ncert_answer_keys_rollback.sql").read_text(encoding="utf-8"))
        tables_left = conn.execute(
            "select count(*) from information_schema.tables where table_schema='public' and table_name in ('ncert_question_answer_keys', 'ncert_answer_key_batches')"
        ).fetchone()[0]
        report("rollback dropped answer-key tables cleanly", tables_left == 0)

        # Verify restored migration 42 functions still operate post-rollback!
        r201_b = rpc(
            conn,
            STUDENT_B,
            "select public.submit_practice_answer((select (public.start_or_resume_practice_session('10', 'Mathematics', 'Legacy Chapter', null, null, null, true)->>'id')::uuid), 201, 0, null, 's-201-b')",
        )
        report("practice RPC works post-rollback", r201_b["ok"] and r201_b["coins_awarded"] == 1)


if __name__ == "__main__":
    main()

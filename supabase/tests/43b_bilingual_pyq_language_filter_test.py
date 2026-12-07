"""PostgreSQL 16 integration & rollback verification for migration 43b (Bilingual PYQ language filter).

Tests:
  1. Overload / PostgREST PGRST203 safety: old 2/7/9-arg RPC signatures are cleanly replaced
     (count(*) = 1 per proc name) and default calls succeed without ambiguity.
  2. Strict security & permissions: anon denied, authenticated granted on public RPCs only,
     internal helpers revoked from public/anon/authenticated.
  3. Default / NULL / empty / whitespace / uppercase / unknown language defaults to English
     (NCERT null + 'en' PYQs only; strictly excludes 'hi', 'duplicate', 'junk').
  4. Hindi mode ('hi', 'HI', 'Hindi', 'hi-IN') returns strictly Hindi rows only; chapters with
     no Hindi rows return total = 0 without falling back or mixing English/NULL rows.
  5. Pagination (limit/offset) preserves language boundaries with zero cross-language leakage.
  6. Session persistence & resume safety: EN/HI create separate sessions; explicit p_session_id
     resume preserves stored session language (blocks Hindi URL tampering on EN session and
     EN URL tampering on HI session); implicit resume matches stored session language.
  7. Non-PYQ practice, Migration-43 answer-key grading/privacy, coins (+1 once) & streaks remain intact.
  8. Rollback verification: applying 43b_bilingual_pyq_language_filter_rollback.sql AFTER active
     EN+HI sessions restores original 2/7/9-arg signatures & grants, drops language column cleanly
     with zero dependency errors, preserves all student sessions/attempts/coins/rewards, and
     retains full Migration-43 grading behavior.
"""
import pathlib
import sys
import tempfile

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"

ADMIN = "aaaaaaaa-1111-4111-8111-111111111111"
STUDENT_A = "bbbbbbbb-2222-4222-8222-222222222222"
STUDENT_B = "cccccccc-3333-4333-8333-333333333333"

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
  quality_status text,
  source text,
  language text,
  pair_id text
);

grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('{ADMIN}', 'admin@a4ai.in', '{{"role": "admin", "full_name": "Admin"}}'::jsonb),
  ('{STUDENT_A}', 'asha@example.com', '{{"role": "student", "full_name": "Asha"}}'::jsonb),
  ('{STUDENT_B}', 'ravi@example.com', '{{"role": "student", "full_name": "Ravi"}}'::jsonb);

insert into public.profiles (id, full_name, email, role, coins, total_coins_earned) values
  ('{ADMIN}', 'Admin', 'admin@a4ai.in', 'admin', 0, 0),
  ('{STUDENT_A}', 'Asha', 'asha@example.com', 'student', 0, 0),
  ('{STUDENT_B}', 'Ravi', 'ravi@example.com', 'student', 0, 0);
"""

failures = 0
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def report(name, ok, detail=""):
    global failures
    if not ok:
        failures += 1
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{(' -- ' + str(detail)) if detail and not ok else ''}")


def as_role(conn, role, uid, sql, params=None, commit=False):
    try:
        with conn.transaction(force_rollback=not commit), conn.cursor() as cur:
            cur.execute(f"set local role {role}")
            cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (uid or "",))
            cur.execute("select set_config('request.jwt.claim.role', %s, true)", (role,))
            cur.execute(sql, params)
            return True, (cur.fetchall() if cur.description else None)
    except psycopg.Error as e:
        return False, str(e).splitlines()[0]


def rpc(conn, uid, sql, params=None):
    ok, rows = as_role(conn, "authenticated", uid, sql, params=params, commit=True)
    if not ok:
        raise AssertionError(f"RPC failed: {rows}")
    return rows[0][0]


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        pg = pgserver.get_server(tmp)
        try:
            with psycopg.connect(pg.get_uri(), autocommit=True) as conn:
                conn.execute(BASELINE)
                conn.execute((MIG / "42_practice_gamification_coins_leaderboard.sql").read_text(encoding="utf-8"))
                conn.execute((MIG / "43_ncert_answer_keys.sql").read_text(encoding="utf-8"))

                # Seed realistic NCERT + bilingual CBSE PYQ dataset modeled on live DB pairs
                # (pair_ids from live DB: pyq-d0fa1d3257238eeda2bf, pyq-bb4db584840b0fee8a6f, pyq-6b2fe317337d44397d27)
                conn.execute("""
                    insert into public.ncert_questions (
                      id, class_grade, subject, chapter, question_number, question_text,
                      question_type, difficulty, options, answer, section, quality_status,
                      source, language, pair_id
                    ) values
                    -- Class 12 Accountancy: 2 NCERT null-lang + 3 EN/HI PYQ pairs + 1 duplicate + 1 junk
                    (1, '12', 'Accountancy', 'Partnership Basic Concepts', '1', 'NCERT Q1: Profit sharing default ratio?', 'mcq', 'easy', '["Equal", "2:1"]'::jsonb, '(A) Equal', '1.2', 'clean', 'ncert', null, null),
                    (2, '12', 'Accountancy', 'Partnership Basic Concepts', '2', 'NCERT Q2: Interest on drawings p.a.?', 'mcq', 'medium', '["6%", "0%"]'::jsonb, '(B) 0%', '1.3', null, 'ncert', null, null),
                    (3, '12', 'Accountancy', 'Partnership Basic Concepts', '3', 'NCERT DUPLICATE should be hidden', 'mcq', 'easy', '["A", "B"]'::jsonb, 'A', '1.2', 'duplicate', 'ncert', null, null),
                    (4, '12', 'Accountancy', 'Partnership Basic Concepts', '4', 'NCERT JUNK should be hidden', 'mcq', 'easy', '["A", "B"]'::jsonb, 'A', '1.2', 'junk', 'ncert', null, null),

                    (91907, '12', 'Accountancy', 'Partnership Basic Concepts', 'P1', 'Dilshad, Ajit and Deepna shared 2:2:1...', 'mcq', 'medium', '["10,000", "20,000"]'::jsonb, '(A) 10,000', 'CBSE 2026', null, 'pyq', 'en', 'pyq-d0fa1d3257238eeda2bf'),
                    (91908, '12', 'Accountancy', 'Partnership Basic Concepts', 'P1', 'दिलशाद, अजीत तथा दीपना 2:2:1 के अनुपात में...', 'mcq', 'medium', '["10,000", "20,000"]'::jsonb, '(A) 10,000', 'CBSE 2026', null, 'pyq', 'hi', 'pyq-d0fa1d3257238eeda2bf'),

                    (91909, '12', 'Accountancy', 'Partnership Basic Concepts', 'P2', 'Kabir, Divya and Mansha ratio 5:4:1...', 'mcq', 'medium', '["3:2", "2:3"]'::jsonb, '(B) 2:3', 'CBSE 2026', null, 'pyq', 'en', 'pyq-bb4db584840b0fee8a6f'),
                    (91910, '12', 'Accountancy', 'Partnership Basic Concepts', 'P2', 'कबीर, दिव्या तथा मांशा 5:4:1...', 'mcq', 'medium', '["3:2", "2:3"]'::jsonb, '(B) 2:3', 'CBSE 2026', null, 'pyq', 'hi', 'pyq-bb4db584840b0fee8a6f'),

                    (91911, '12', 'Accountancy', 'Partnership Basic Concepts', 'P3', 'In case of dissolution, losses paid first...', 'mcq', 'easy', '["Profits", "Capital"]'::jsonb, '(A) Profits', 'CBSE 2026', null, 'pyq', 'en', 'pyq-6b2fe317337d44397d27'),
                    (91912, '12', 'Accountancy', 'Partnership Basic Concepts', 'P3', 'विघटन पर हानि का सर्वप्रथम भुगतान...', 'mcq', 'easy', '["लाभ", "पूँजी"]'::jsonb, '(A) लाभ', 'CBSE 2026', null, 'pyq', 'hi', 'pyq-6b2fe317337d44397d27'),

                    -- Unrecognized language row to verify bookmarks & language filters never silently alias unknown to EN
                    (99001, '12', 'Accountancy', 'Legacy Foreign Edge', '1', 'Question with non-standard language tag', 'mcq', 'easy', '["A", "B"]'::jsonb, '(A) A', '1.1', 'clean', 'ncert', 'fr', null),

                    -- Class 10 Mathematics: non-PYQ chapter with ZERO Hindi rows (verifies empty Hindi behavior)
                    (501, '10', 'Mathematics', 'Triangles', '1', 'All circles are...', 'mcq', 'easy', '["Similar", "Congruent"]'::jsonb, '(A) Similar', '6.1', 'clean', 'ncert', null, null),
                    (502, '10', 'Mathematics', 'Triangles', '2', 'Two triangles are similar if angles...', 'mcq', 'medium', '["Equal", "Different"]'::jsonb, '(A) Equal', '6.2', 'clean', 'ncert', null, null);
                """)
                conn.execute("select setval('public.ncert_questions_id_seq', 100000)")

                # Verify Migration 43 answer-key record integration too
                conn.execute(f"""
                    insert into public.ncert_question_answer_keys (
                      question_id, answer_type, correct_option, correct_answer,
                      explanation, verification_status, review_required, created_by
                    ) values (
                      91907, 'mcq', 'A', '10,000',
                      'Verified PYQ solution steps', 'verified', false, '{ADMIN}'
                    );
                """)

                # Create a genuine PRE-43b in-progress session for STUDENT_B before upgrading to 43b
                # (pre-43b saw mixed EN+HI total = 8; STUDENT_B solves q=1 once and saves cursor)
                pre_sess_b = rpc(conn, STUDENT_B, "select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts')")
                pre_ans_b = rpc(conn, STUDENT_B, f"select public.submit_practice_answer('{pre_sess_b['id']}'::uuid, 1, 0, null, 'k-pre43b-b1')")
                conn.execute("update public.ncert_practice_sessions set current_page = 0, current_index = 2 where id = %s::uuid", (pre_sess_b["id"],))
                report("pre-43b session seeded with mixed total=8 & 1 solve", pre_sess_b["total_questions"] == 8 and pre_ans_b["coins_awarded"] == 1)

                # Apply 43b migration + idempotent re-run x2
                conn.execute((MIG / "43b_bilingual_pyq_language_filter.sql").read_text(encoding="utf-8"))
                conn.execute((MIG / "43b_bilingual_pyq_language_filter.sql").read_text(encoding="utf-8"))

                print("1. Signature uniqueness & execute privilege checks (Gate 2)...")
                for fn in ("get_practice_chapter_stats", "start_or_resume_practice_session", "get_practice_questions", "get_practice_bookmarks"):
                    cnt = conn.execute(
                        "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname=%s",
                        (fn,),
                    ).fetchone()[0]
                    report(f"single non-overloaded signature for {fn}", cnt == 1, f"count={cnt}")

                priv_checks = [
                    ("get_practice_chapter_stats(text,text,text)", False, True),
                    ("start_or_resume_practice_session(text,text,text,text,text,uuid,boolean,text)", False, True),
                    ("get_practice_questions(text,text,text,text,text,uuid,boolean,integer,integer,text)", False, True),
                    ("get_practice_bookmarks(text,text,integer,integer)", False, True),
                    ("a4_normalize_practice_language(text)", False, False),
                    ("a4_question_matches_language(text,text)", False, False),
                    ("a4_recompute_practice_session(uuid)", False, False),
                ]
                for sig, exp_anon, exp_auth in priv_checks:
                    row = conn.execute(
                        f"select has_function_privilege('anon', 'public.{sig}', 'execute'), "
                        f"has_function_privilege('authenticated', 'public.{sig}', 'execute')"
                    ).fetchone()
                    report(f"privileges {sig.split('(')[0]} == ({exp_anon},{exp_auth})", row == (exp_anon, exp_auth), str(row))

                ok_anon, _ = as_role(conn, "anon", None, "select public.get_practice_chapter_stats('12', 'Accountancy')")
                report("anon rejected on get_practice_chapter_stats", not ok_anon)

                print("2. Chapter stats counts by language...")
                # EN default (2 NCERT + 3 EN PYQs = 5 total; excludes 3 HI + 1 dup + 1 junk)
                st_default = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy')")
                st_null = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', null)")
                st_empty = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', '   ')")
                st_upper_en = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', 'EN')")
                st_unknown = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', 'fr')")
                st_hi = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', 'hi')")
                st_hi_upper = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('12', 'Accountancy', ' Hindi ')")

                for lbl, res in [("default", st_default), ("null", st_null), ("empty", st_empty), ("EN", st_upper_en), ("unknown->en", st_unknown)]:
                    report(f"stats {lbl} == 5 questions (NCERT+EN only)", res["chapters"][0]["total"] == 5 and res["language"] == "en", str(res))
                for lbl, res in [("hi", st_hi), ("Hindi", st_hi_upper)]:
                    report(f"stats {lbl} == 3 questions (HI only)", res["chapters"][0]["total"] == 3 and res["language"] == "hi", str(res))

                # Non-PYQ chapter in Hindi mode -> strictly 0 chapters/questions (no silent EN fallback)
                st_tri_hi = rpc(conn, STUDENT_A, "select public.get_practice_chapter_stats('10', 'Mathematics', 'hi')")
                report("non-PYQ chapter stats in Hindi mode returns empty (no EN leak)", len(st_tri_hi["chapters"]) == 0, str(st_tri_hi))

                print("3. Session creation, pagination & language lock across resume...")
                # Create EN session (total_questions must be 5)
                sess_en = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts')")
                report("default session stores language='en' and total_questions=5", sess_en["language"] == "en" and sess_en["total_questions"] == 5, str(sess_en))

                # Implicit Hindi start must NOT resume STUDENT_A's English session!
                sess_hi = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts', null, null, null, false, 'HI')")
                report("HI start creates distinct HI session (total=3)", sess_hi["id"] != sess_en["id"] and sess_hi["language"] == "hi" and sess_hi["total_questions"] == 3, str(sess_hi))

                # Implicit EN resume returns sess_en again
                sess_en_res = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts', null, null, null, false, 'en')")
                report("implicit EN resume matches sess_en", sess_en_res["id"] == sess_en["id"], str(sess_en_res))

                # Pagination across EN pages (limit=2, offset=0,2,4) never leaks Hindi IDs (91908,91910,91912)
                en_ids = []
                for off in (0, 2, 4):
                    pg_en = rpc(conn, STUDENT_A, f"select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{sess_en['id']}'::uuid, false, 2, {off}, 'en')")
                    en_ids.extend(q["id"] for q in pg_en["questions"])
                    report(f"EN page offset={off} reports total=5", pg_en["total"] == 5 and all(q["language"] in (None, "en") for q in pg_en["questions"]))
                report("EN full scan returns exact [1,2,91907,91909,91911] without HI twins", en_ids == [1, 2, 91907, 91909, 91911], str(en_ids))

                # Tampered p_language='hi' with EN session_id MUST stay locked to EN!
                pg_tamper_en = rpc(conn, STUDENT_A, f"select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{sess_en['id']}'::uuid, false, 10, 0, 'hi')")
                report("EN session ignores p_language='hi' override (locked to EN)", [q["id"] for q in pg_tamper_en["questions"]] == [1, 2, 91907, 91909, 91911] and pg_tamper_en["language"] == "en", str(pg_tamper_en))

                # Tampered p_language='en' with HI session_id MUST stay locked to HI!
                pg_tamper_hi = rpc(conn, STUDENT_A, f"select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{sess_hi['id']}'::uuid, false, 10, 0, 'en')")
                report("HI session ignores p_language='en' override (locked to HI)", [q["id"] for q in pg_tamper_hi["questions"]] == [91908, 91910, 91912] and pg_tamper_hi["language"] == "hi", str(pg_tamper_hi))

                # Non-PYQ chapter Questions in Hindi mode returns 0
                pg_tri_hi = rpc(conn, STUDENT_A, "select public.get_practice_questions('10', 'Mathematics', 'Triangles', null, null, null, false, 10, 0, 'hi')")
                report("Triangles HI question list returns empty (total=0)", pg_tri_hi["total"] == 0 and pg_tri_hi["questions"] == [])

                # Check Migration-43 answer-key gate preserved inside 43b get_practice_questions
                q91907 = [q for q in pg_tamper_en["questions"] if q["id"] == 91907][0]
                report("answer key answer/explanation remain hidden before submit", q91907["has_answer_key"] is True and q91907["answer"] is None and q91907["explanation"] is None)

                print("4. Existing coins, streaks & non-PYQ regression check...")
                ans_en = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_en['id']}'::uuid, 91907, 0, null, 'k-en-91907')")
                report("solving EN PYQ q=91907 awards +1 coin", ans_en["ok"] and ans_en["is_correct"] is True and ans_en["coins_awarded"] == 1 and ans_en["explanation"] == "Verified PYQ solution steps", str(ans_en))

                # Non-PYQ regression
                sess_tri = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Triangles')")
                pg_tri = rpc(conn, STUDENT_A, f"select public.get_practice_questions('10', 'Mathematics', 'Triangles', null, null, '{sess_tri['id']}'::uuid)")
                ans_501 = rpc(conn, STUDENT_A, f"select public.submit_practice_answer('{sess_tri['id']}'::uuid, 501, 0, null, 'k-tri-501')")
                report("non-PYQ Triangles returns 2 EN/null questions & awards +1 coin", pg_tri["total"] == 2 and ans_501["coins_awarded"] == 1 and ans_501["new_balance"] == 2)

                # History & Summary preserve session language
                hist = rpc(conn, STUDENT_A, "select public.get_practice_history()")
                summ = rpc(conn, STUDENT_A, "select public.get_my_practice_summary('Asia/Kolkata')")
                report("history & summary preserve session language field", len(hist["items"]) >= 2 and all("language" in it for it in hist["items"]) and summ["last_session"]["language"] in ("en", "hi"))

                print("4b. Zero-question ghost session prevention, bookmark languages & pre-43b session compatibility...")
                # Zero-question Hindi chapter does NOT insert into ncert_practice_sessions
                before_cnt = conn.execute(f"select count(*) from public.ncert_practice_sessions where user_id='{STUDENT_A}'").fetchone()[0]
                empty_sess = rpc(conn, STUDENT_A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Triangles', null, null, null, false, 'hi')")
                after_cnt = conn.execute(f"select count(*) from public.ncert_practice_sessions where user_id='{STUDENT_A}'").fetchone()[0]
                summ_after_empty = rpc(conn, STUDENT_A, "select public.get_my_practice_summary('Asia/Kolkata')")
                report(
                    "zero-question Hindi chapter returns empty=True without inserting ghost session",
                    empty_sess.get("empty") is True and empty_sess.get("id") is None and empty_sess.get("total_questions") == 0 and empty_sess.get("language") == "hi" and after_cnt == before_cnt and (summ_after_empty["last_session"] or {}).get("total_questions", 0) > 0,
                    str(empty_sess),
                )

                # Saved bookmarks preserve NULL (legacy), 'en', 'hi', and raw 'fr' (never silently EN!)
                for qid in (1, 91907, 91908, 99001):
                    rpc(conn, STUDENT_A, f"select public.toggle_practice_bookmark({qid})")
                bms = rpc(conn, STUDENT_A, "select public.get_practice_bookmarks(null, null, 20, 0)")
                bm_by_id = {it["question_id"]: it for it in bms["items"]}
                report(
                    "bookmarks preserve legacy(null), en, hi, and unrecognized raw language",
                    bm_by_id[1]["language"] is None and bm_by_id[91907]["language"] == "en" and bm_by_id[91908]["language"] == "hi" and bm_by_id[99001]["language"] == "fr",
                    str({k: v["language"] for k, v in bm_by_id.items()}),
                )
                pg_bm_hi = rpc(conn, STUDENT_A, "select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, null, true, 10, 0, 'hi')")
                pg_bm_en = rpc(conn, STUDENT_A, "select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, null, true, 10, 0, 'en')")
                pg_bm_fr_in_en = rpc(conn, STUDENT_A, "select public.get_practice_questions('12', 'Accountancy', 'Legacy Foreign Edge', null, null, null, true, 10, 0, 'en')")
                report(
                    "bookmarked practice isolates HI=[91908], EN=[1,91907], and rejects unrecognized 'fr'",
                    [q["id"] for q in pg_bm_hi["questions"]] == [91908] and [q["id"] for q in pg_bm_en["questions"]] == [1, 91907] and pg_bm_fr_in_en["total"] == 0,
                    f"hi={pg_bm_hi['questions']}, en={pg_bm_en['questions']}, fr={pg_bm_fr_in_en['total']}",
                )

                # Pre-43b in-progress session shows backfilled EN total_questions=5 BEFORE resume
                # while attempts, correct answers, coins, and session status remain unchanged.
                summ_pre_b = rpc(conn, STUDENT_B, "select public.get_my_practice_summary('Asia/Kolkata')")
                hist_pre_b = rpc(conn, STUDENT_B, "select public.get_practice_history()")
                pre_row_b = conn.execute(
                    "select status, total_questions, attempted_count, correct_count, coins_earned, current_page, current_index "
                    "from public.ncert_practice_sessions where id = %s::uuid",
                    (pre_sess_b["id"],),
                ).fetchone()
                pre_att_b = conn.execute(
                    "select count(*), coalesce(sum(case when is_correct then 1 else 0 end), 0), coalesce(sum(coins_awarded), 0) "
                    "from public.ncert_practice_attempts where session_id = %s::uuid",
                    (pre_sess_b["id"],),
                ).fetchone()
                hist_item_b = next((x for x in hist_pre_b["items"] if x["id"] == pre_sess_b["id"]), None)
                report(
                    "pre-43b session shows EN total_questions=5 in summary/history BEFORE resume with progress/coins/status intact",
                    summ_pre_b["last_session"] is not None
                    and summ_pre_b["last_session"]["id"] == pre_sess_b["id"]
                    and summ_pre_b["last_session"]["language"] == "en"
                    and summ_pre_b["last_session"]["total_questions"] == 5
                    and summ_pre_b["last_session"]["attempted_count"] == 1
                    and hist_item_b is not None
                    and hist_item_b["total_questions"] == 5
                    and hist_item_b["attempted_count"] == 1
                    and hist_item_b["correct_count"] == 1
                    and hist_item_b["coins_earned"] == 1
                    and hist_item_b["status"] == "in_progress"
                    and pre_row_b == ("in_progress", 5, 1, 1, 1, 0, 2)
                    and tuple(pre_att_b) == (1, 1, 1),
                    f"summ={summ_pre_b.get('last_session')}, hist={hist_item_b}, row={pre_row_b}, att={pre_att_b}",
                )

                # Pre-43b in-progress session compatibility (resume preserves EN total_questions=5 & attempts/coins/cursor)
                res_pre_imp = rpc(conn, STUDENT_B, "select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts', null, null, null, false, 'en')")
                res_pre_exp = rpc(conn, STUDENT_B, f"select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{pre_sess_b['id']}'::uuid, false, 'hi')")
                pg_pre = rpc(conn, STUDENT_B, f"select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{pre_sess_b['id']}'::uuid, false, 10, 0, 'en')")
                report(
                    "pre-43b in-progress session recomputes EN total_questions=5 while preserving progress & cursor",
                    res_pre_imp["id"] == pre_sess_b["id"]
                    and res_pre_exp["id"] == pre_sess_b["id"]
                    and res_pre_exp["language"] == "en"
                    and res_pre_exp["total_questions"] == 5
                    and res_pre_exp["attempted_count"] == 1
                    and res_pre_exp["correct_count"] == 1
                    and res_pre_exp["coins_earned"] == 1
                    and res_pre_exp["current_index"] == 2
                    and [q["id"] for q in pg_pre["questions"]] == [1, 2, 91907, 91909, 91911]
                    and pg_pre["questions"][0]["attempt"]["status"] == "answered",
                    str(res_pre_exp),
                )

                print("5. Full Rollback Verification (Gate 3)...")
                conn.execute((MIG / "43b_bilingual_pyq_language_filter_rollback.sql").read_text(encoding="utf-8"))

                # Verify 43b helpers removed & session language column removed cleanly
                col_left = conn.execute(
                    "select count(*) from information_schema.columns where table_schema='public' and table_name='ncert_practice_sessions' and column_name='language'"
                ).fetchone()[0]
                helper_left = conn.execute(
                    "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('a4_normalize_practice_language','a4_question_matches_language')"
                ).fetchone()[0]
                report("rollback removed language column and helper functions cleanly", col_left == 0 and helper_left == 0)

                # Verify original 2/7/9/4-arg signatures & permissions restored
                rb_privs = [
                    ("get_practice_chapter_stats(text,text)", False, True),
                    ("start_or_resume_practice_session(text,text,text,text,text,uuid,boolean)", False, True),
                    ("get_practice_questions(text,text,text,text,text,uuid,boolean,integer,integer)", False, True),
                    ("get_practice_bookmarks(text,text,integer,integer)", False, True),
                    ("a4_recompute_practice_session(uuid)", False, False),
                ]
                for sig, exp_anon, exp_auth in rb_privs:
                    row = conn.execute(
                        f"select has_function_privilege('anon', 'public.{sig}', 'execute'), "
                        f"has_function_privilege('authenticated', 'public.{sig}', 'execute')"
                    ).fetchone()
                    report(f"rollback privileges restored {sig.split('(')[0]}", row == (exp_anon, exp_auth), str(row))

                # Verify student sessions, attempts, coins & rewards are 100% preserved and resumable
                sess_cnt, att_cnt, coin_bal = conn.execute(
                    f"select (select count(*) from public.ncert_practice_sessions where user_id='{STUDENT_A}'), "
                    f"(select count(*) from public.ncert_practice_attempts where user_id='{STUDENT_A}'), "
                    f"(select coins from public.profiles where id='{STUDENT_A}')"
                ).fetchone()
                report("rollback preserved all sessions, attempts, and coins", sess_cnt == 3 and att_cnt == 2 and coin_bal == 2, f"{sess_cnt},{att_cnt},{coin_bal}")

                # Verify pre-existing session still resumes cleanly & Migration-43 get_practice_questions + 42 bookmarks work
                resumed_rb = rpc(conn, STUDENT_A, f"select public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{sess_en['id']}'::uuid)")
                pg_rb = rpc(conn, STUDENT_A, f"select public.get_practice_questions('12', 'Accountancy', 'Partnership Basic Concepts', null, null, '{sess_en['id']}'::uuid)")
                bms_rb = rpc(conn, STUDENT_A, "select public.get_practice_bookmarks(null, null, 20, 0)")
                ans_b = rpc(conn, STUDENT_B, "select public.submit_practice_answer((select (public.start_or_resume_practice_session('12', 'Accountancy', 'Partnership Basic Concepts')->>'id')::uuid), 91909, 1, null, 'k-rb-b2')")
                report("post-rollback resume, bookmarks restoration, Migration-43 answer key & coin grading operate cleanly", resumed_rb["id"] == sess_en["id"] and pg_rb["total"] == 8 and ("language" not in bms_rb["items"][0]) and ans_b["coins_awarded"] == 1)

                print(f"\nSummary: {failures} failure(s)")
                sys.exit(1 if failures else 0)
        finally:
            pg.cleanup()


if __name__ == "__main__":
    main()

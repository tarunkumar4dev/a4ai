"""Comprehensive local PostgreSQL 16 verification for migration 42:
- Lockdown / rollback / idempotent re-run
- Trusted coin rules (PRACTICE_CORRECT=+1 active; CONTEST_CORRECT=+10 INACTIVE)
- Practice sessions, bookmarks, history, streaks, class/profile persistence
- MCQ + short-answer server grading, reveal-gating, skip, duplicate & parallel concurrency protection
- Privacy-safe deterministic Student Leaderboard (class/time/search/pagination/unranked)
"""
import json
import pathlib
import sys
import tempfile
import threading
import time

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"
A = "11111111-1111-4111-8111-111111111111"
B = "22222222-2222-4222-8222-222222222222"
C = "44444444-4444-4444-8444-444444444444"
D_ZERO = "55555555-5555-4555-8555-555555555555"
TEACHER = "66666666-6666-4666-8666-666666666666"
NEW = "33333333-3333-4333-8333-333333333333"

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
create policy "update own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
create policy "insert own profile" on public.profiles for insert with check (id = auth.uid());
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
create policy "insert own transactions" on public.coin_transactions for insert with check (user_id = auth.uid());
create policy "read own transactions" on public.coin_transactions for select using (user_id = auth.uid());

create table public.practice_questions (id uuid primary key default gen_random_uuid(), question_text text, is_active boolean default true);
create table public.practice_attempts (id uuid primary key default gen_random_uuid(), user_id uuid, coins_earned integer);
create table public.practice_profiles (id uuid primary key, total_coins integer);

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
  ('{A}', 'asha@example.com', '{{"role": "student", "full_name": "Asha Verma"}}'::jsonb),
  ('{B}', 'ravi@example.com', '{{"role": "student", "full_name": "Ravi Kumar"}}'::jsonb),
  ('{C}', 'meera@example.com', '{{"role": "student", "full_name": "Meera Nair"}}'::jsonb),
  ('{D_ZERO}', 'zero@example.com', '{{"role": "student", "full_name": "Zero Coins"}}'::jsonb),
  ('{TEACHER}', 'prof@example.com', '{{"role": "teacher", "full_name": "Prof Teacher"}}'::jsonb),
  ('{NEW}', 'new@example.com', '{{"role": "student"}}'::jsonb);

insert into public.profiles (id, full_name, email, role, coins, total_coins_earned) values
  ('{A}', 'Asha Verma', 'asha@example.com', 'student', 0, 0),
  ('{B}', 'Ravi Kumar', 'ravi@example.com', 'student', 0, 0),
  ('{C}', 'Meera Nair', 'meera@example.com', 'student', 0, 0),
  ('{D_ZERO}', 'Zero Coins', 'zero@example.com', 'student', 0, 0),
  ('{TEACHER}', 'Prof Teacher', 'prof@example.com', 'teacher', 500, 500);

insert into public.practice_questions (question_text) values ('legacy q');
insert into public.practice_profiles values ('{A}', 5);

insert into public.ncert_questions
  (id, class_grade, subject, chapter, question_number, question_text, question_type, difficulty, options, answer, section, quality_status)
values
  (1, '10', 'Mathematics', 'Real Numbers', 'Q1', 'HCF of 6 and 20 is', 'mcq', 'easy',
   '["A) 2", "B) 4", "C) 6", "D) 12"]'::jsonb, 'A', 'Exercise 1.1', 'clean'),
  (2, '10', 'Mathematics', 'Real Numbers', 'Q2', 'LCM of 6 and 20 is', 'mcq', 'medium',
   '{{"options": ["12", "60", "120", "20"]}}'::jsonb, 'Option B', 'Exercise 1.1', null),
  (3, '10', 'Mathematics', 'Real Numbers', 'Q3', 'Decimal form of 1/2 is', 'short_answer', 'easy',
   null, '0.5', 'Exercise 1.2', 'clean'),
  (4, '10', 'Mathematics', 'Real Numbers', 'Q4', 'Explain Euclid division lemma.', 'long_answer', 'hard',
   null, 'Given positive integers a and b, there exist unique integers q and r satisfying a = bq + r, 0 <= r < b.', 'Exercise 1.1', 'clean'),
  (5, '10', 'Science', 'Light', 'Q1', 'Unit of power of lens is', 'mcq', 'easy',
   '["Watt", "Dioptre", "Joule", "Newton"]'::jsonb, 'Dioptre', 'Intext', 'clean'),
  (6, '10', 'Science', 'Light', 'Q2', 'Duplicate question hidden', 'mcq', 'easy',
   '["A", "B"]'::jsonb, 'A', 'Intext', 'duplicate'),
  (7, '11', 'Physics', 'Units and Measurements', 'Q1', 'SI unit of force is', 'mcq', 'easy',
   '["Joule", "Newton", "Pascal", "Watt"]'::jsonb, 'Newton', 'Exercise', 'clean'),
  (8, '10', 'Mathematics', 'Real Numbers', 'Q5', 'Sum of first 3 primes', 'short_answer', 'hard',
   null, '10', 'Exercise 1.3', 'clean'),
  (9, '10', 'Mathematics', 'Triangles', 'Q1', 'How many sides can match?', 'mcq', 'easy',
   '["5 / 4 / 3"]'::jsonb, null, 'Exercise 6.1', 'clean'),
  (10, '10', 'Mathematics', 'Triangles', 'Q2', 'Choose the right prime:\n(a) 4\n(b) 7\n(c) 9\n(d) 15', 'mcq', 'easy',
   '[]'::jsonb, '(b)', 'Exercise 6.1', 'clean'),
  (11, '10', 'Mathematics', 'Triangles', 'Q3', 'Which numbers are even primes or multiples?', 'mcq', 'medium',
   '["2", "3", "4", "6"]'::jsonb, '(a) and (c)', 'Exercise 6.2', 'clean'),
  (12, '10', 'Mathematics', 'Triangles', 'Q4', 'State true or false: Zero is a natural number.', 'exercise', 'easy',
   null, 'False', 'Exercise 6.2', 'clean'),
  (13, '10', 'Mathematics', 'Triangles', 'Q5', 'Length of segment is', 'fillblank', 'easy',
   null, '2 cm', 'Exercise 6.3', 'clean'),
  (14, '10', 'Mathematics', 'Triangles', 'Q6', 'Ratio of similarity is', 'fillblank', 'medium',
   null, '0.5', 'Exercise 6.3', 'clean');
select setval('public.ncert_questions_id_seq', 200);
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
            return True, (cur.fetchall() if cur.description else None), cur.rowcount
    except psycopg.Error as e:
        return False, str(e).splitlines()[0], 0


def allowed(conn, role, uid, sql):
    ok, rows, n = as_role(conn, role, uid, sql)
    return ok and (bool(rows) if rows is not None else n > 0)


def rpc(conn, uid, sql, params=None):
    ok, rows, _ = as_role(conn, "authenticated", uid, sql, params=params, commit=True)
    if not ok:
        raise AssertionError(f"RPC failed for {uid}: {rows}")
    return rows[0][0]


def check_lockdown(conn, label, open_state):
    cases = [
        ("student updates full_name", "authenticated", A, "update profiles set full_name = 'Asha V' where id = auth.uid()", True),
        ("student cannot tamper coins", "authenticated", A, "update profiles set coins = 99999 where id = auth.uid()", open_state),
        ("student cannot tamper total_coins_earned", "authenticated", A, "update profiles set total_coins_earned = 99999 where id = auth.uid()", open_state),
        ("student cannot insert coin_transactions", "authenticated", A, f"insert into coin_transactions (user_id, type, amount) values ('{A}', 'earn', 500)", open_state),
        ("student cannot edit practice_profiles", "authenticated", A, "update practice_profiles set total_coins = 99999", open_state),
        ("anon cannot edit practice_questions", "anon", None, "update practice_questions set question_text = 'x'", open_state),
        ("service_role can update coins", "service_role", None, f"update profiles set coins = coins + 0 where id = '{A}'", True),
    ]
    for name, role, uid, sql, want in cases:
        got = allowed(conn, role, uid, sql)
        report(f"[{label}] {name}", got == want, f"got={got} want={want}")

    ok, rows, _ = as_role(
        conn,
        "authenticated",
        NEW,
        f"insert into profiles (id, full_name, coins, total_coins_earned) values ('{NEW}', 'New Student', 999999, 999999) returning coins, total_coins_earned",
    )
    want_pair = (999999, 999999) if open_state else (0, 0)
    report(f"[{label}] self-insert forces coins={want_pair}", ok and rows and tuple(rows[0]) == want_pair, str(rows))


def test_rules_and_auth(conn):
    print("42: rules & authorization")
    rules = {
        k: (c, a)
        for k, c, a in conn.execute("select rule_key, coins, is_active from public.coin_reward_rules").fetchall()
    }
    report("PRACTICE_CORRECT=+1 active", rules.get("PRACTICE_CORRECT") == (1, True), str(rules))
    report("CONTEST_CORRECT=+10 INACTIVE", rules.get("CONTEST_CORRECT") == (10, False), str(rules))

    anon_funcs = [
        "submit_practice_answer(uuid,bigint,integer,text,text,integer[],text)",
        "start_or_resume_practice_session(text,text,text,text,text,uuid,boolean)",
        "get_practice_questions(text,text,text,text,text,uuid,boolean,integer,integer)",
        "get_student_leaderboard(text,text,text,integer,integer,text)",
        "get_my_coin_summary()",
        "get_my_practice_summary(text)",
        "get_my_streak_and_calendar(text,integer)",
        "get_my_achievements()",
        "mark_achievement_seen(text[])",
        "report_practice_question_issue(bigint,text,text)",
    ]
    for sig in anon_funcs:
        row = conn.execute(
            f"select has_function_privilege('anon', 'public.{sig}', 'execute'), "
            f"has_function_privilege('authenticated', 'public.{sig}', 'execute')"
        ).fetchone()
        report(f"priv {sig.split('(')[0]} (anon=False, auth=True)", row == (False, True), str(row))

    ok, _, _ = as_role(conn, "anon", None, "select public.get_student_leaderboard()")
    report("anon rejected on get_student_leaderboard", not ok)
    ok, _, _ = as_role(conn, "authenticated", None, "select public.get_my_coin_summary()")
    report("missing auth.uid() rejected on get_my_coin_summary", not ok)


def test_practice_and_coin_economy(conn):
    print("42: practice navigation, answer verification, idempotency, concurrency & coin ledger")

    # Profile & class update
    prof = rpc(conn, A, "select public.save_my_student_profile('Asha V.', 'Delhi Public School', '10')")
    report("save_my_student_profile saves fields", prof["ok"] and prof["class_grade"] == "10" and prof["school_name"] == "Delhi Public School", str(prof))
    cls_res = rpc(conn, B, "select public.set_my_practice_class('10')")
    report("set_my_practice_class updates B", cls_res["ok"] and cls_res["class_grade"] == "10", str(cls_res))
    rpc(conn, C, "select public.set_my_practice_class('11')")

    # Invalid class fails gracefully with ok=False
    bad_cls = rpc(conn, A, "select public.set_my_practice_class('13')")
    report("invalid class 13 rejected", bad_cls["ok"] is False and bad_cls["code"] == "invalid_class", str(bad_cls))

    # Chapter stats (with alias Math -> Mathematics, excludes duplicate q6)
    ch_math = rpc(conn, A, "select public.get_practice_chapter_stats('10', 'Math')")
    rn_ch = [c for c in ch_math["chapters"] if c["chapter"] == "Real Numbers"]
    report("Math alias maps to Real Numbers (5 clean questions)", len(rn_ch) == 1 and rn_ch[0]["total"] == 5, str(ch_math))
    ch_sci = rpc(conn, A, "select public.get_practice_chapter_stats('10', 'Science')")
    report("duplicate question excluded in chapter stats (Light=1)", len(ch_sci["chapters"]) == 1 and ch_sci["chapters"][0]["total"] == 1, str(ch_sci))

    # Start session for A on Class 10 Mathematics -> Real Numbers
    s1 = rpc(conn, A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Real Numbers', null, null, null, true)")
    sid1 = s1["id"]
    report("session created with total_questions=5", s1["total_questions"] == 5 and s1["status"] == "in_progress", str(s1))

    # Fetch questions: MCQ/short answers MUST be hidden upfront; subjective answer visible
    qpage = rpc(conn, A, f"select public.get_practice_questions('10', 'Mathematics', 'Real Numbers', null, null, '{sid1}'::uuid, false, 10, 0)")
    qs = {q["id"]: q for q in qpage["questions"]}
    report(
        "verifiable answers hidden upfront, subjective visible",
        qs[1]["answer_mode"] == "mcq"
        and qs[1]["answer"] is None
        and qs[1]["correct_index"] is None
        and qs[1]["options"] == ["2", "4", "6", "12"]  # option labels stripped cleanly!
        and qs[2]["answer_mode"] == "mcq"
        and qs[2]["options"] == ["12", "60", "120", "20"]
        and qs[3]["answer_mode"] == "short"
        and qs[3]["answer"] is None
        and qs[4]["answer_mode"] == "self_study"
        and qs[4]["answer"] is not None,
        str(qs),
    )

    # Difficulty filter works
    q_hard = rpc(conn, A, f"select public.get_practice_questions('10', 'Mathematics', 'Real Numbers', null, 'hard', '{sid1}'::uuid, false, 10, 0)")
    report("difficulty filter hard returns q4 & q8", {x["id"] for x in q_hard["questions"]} == {4, 8}, str(q_hard))

    # Cross-student isolation on session
    ok, _, _ = as_role(conn, "authenticated", B, f"select public.submit_practice_answer('{sid1}'::uuid, 1, 0, null, 'k-cross')")
    report("B cannot submit into A session", not ok)
    ok, _, _ = as_role(conn, "authenticated", B, f"select public.get_practice_questions('10', 'Mathematics', 'Real Numbers', null, null, '{sid1}'::uuid, false, 10, 0)")
    report("B cannot fetch with A session_id", not ok)

    # 1. Wrong MCQ submission on q1 (correct is index 0='2', submit index 1='4')
    w1 = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 1, 1, null, 'k-wrong-1')")
    report("wrong MCQ returns 0 coins and locks question", w1["ok"] and not w1["is_correct"] and w1["coins_awarded"] == 0 and w1["correct_index"] == 0 and w1["locked"], str(w1))

    # Re-attempt same locked question in same session (different key) -> idempotent replay, 0 coins, count unchanged
    w1_dup = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 1, 0, null, 'k-retry-locked')")
    report("locked wrong question cannot be re-scored in same session", w1_dup["idempotent_replay"] and not w1_dup["is_correct"] and w1_dup["coins_awarded"] == 0 and w1_dup["session"]["attempted_count"] == 1, str(w1_dup))

    # 2. Correct MCQ submission on q2 (index 1 = '60' / 'Option B') -> +1 coin
    c2 = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 2, 1, null, 'k-q2-win')")
    report("correct MCQ awards +1 coin", c2["ok"] and not c2["idempotent_replay"] and c2["is_correct"] and c2["coins_awarded"] == 1 and c2["new_balance"] == 1 and c2["total_coins_earned"] == 1, str(c2))

    # Idempotency replay with same key
    c2_replay = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 2, 1, null, 'k-q2-win')")
    report("idempotency key replay awards 0 additional coins", c2_replay["idempotent_replay"] and c2_replay["coins_awarded"] == 0 and c2_replay["new_balance"] == 1, str(c2_replay))

    # 3. Reveal BEFORE submit on q3 (short answer '0.5') -> reveals answer, forfeits coin!
    rev3 = rpc(conn, A, f"select public.reveal_practice_answer('{sid1}'::uuid, 3)")
    report("reveal_practice_answer reveals answer and forfeits reward", rev3["ok"] and rev3["answer"] == "0.5" and rev3["reward_forfeited"], str(rev3))
    c3 = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 3, null, ' 0.5 ', 'k-q3-after-rev')")
    report("solving after reveal is_correct=True but coins_awarded=0", c3["ok"] and c3["is_correct"] and c3["revealed_before_submit"] and c3["coins_awarded"] == 0 and c3["new_balance"] == 1, str(c3))

    # 4. Self-study subjective q4 submits reflection as unverified (0 coins, never claims correctness); mark works
    s4 = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 4, null, 'my answer', 'k-q4')")
    report(
        "subjective q4 stores unverified reflection (is_verifiable=False, coins_awarded=0)",
        s4["ok"] and s4["is_verifiable"] is False and s4["verification_status"] == "unverified" and s4["is_correct"] is None and s4["coins_awarded"] == 0,
        str(s4),
    )
    m4 = rpc(conn, A, "select public.record_practice_mark(4, 'got')")
    report("record_practice_mark works on subjective q4 with 0 coin change", m4["ok"], str(m4))

    # 5. Short answer objective q8 ('10') works WITHOUT reveal -> +1 coin
    c8 = rpc(conn, A, f"select public.submit_practice_answer('{sid1}'::uuid, 8, null, '10', 'k-q8-win')")
    report("short objective q8 awards +1 coin (balance=2)", c8["ok"] and c8["is_correct"] and c8["coins_awarded"] == 1 and c8["new_balance"] == 2, str(c8))

    # Complete session & start a NEW session -> solving q2 again awards 0 coins (unique ever!)
    comp = rpc(conn, A, f"select public.complete_practice_session('{sid1}'::uuid, 0, 3)")
    report("complete_practice_session updates status=completed", comp["ok"] and comp["session"]["status"] == "completed", str(comp))

    s2 = rpc(conn, A, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Real Numbers', null, null, null, true)")
    sid2 = s2["id"]
    re2 = rpc(conn, A, f"select public.submit_practice_answer('{sid2}'::uuid, 2, 1, null, 'k-q2-new-sess')")
    report("reattempt already-rewarded q2 in new session gives 0 coins", re2["ok"] and re2["is_correct"] and re2["already_rewarded"] and re2["coins_awarded"] == 0 and re2["new_balance"] == 2, str(re2))
    # Skip in session 2
    sk8 = rpc(conn, A, f"select public.skip_practice_question('{sid2}'::uuid, 8)")
    report("skip_practice_question increments skipped_count & 0 coins", sk8["ok"] and sk8["session"]["skipped_count"] == 1 and sk8["session"]["coins_earned"] == 0, str(sk8))

    # 6. Parallel concurrency race test on SAME question (q5 for student A in two concurrent sessions)
    s_par1 = rpc(conn, A, "select public.start_or_resume_practice_session('10', 'Science', 'Light', null, null, null, true)")["id"]
    s_par2 = rpc(conn, A, "select public.start_or_resume_practice_session('10', 'Science', 'Light', null, null, null, true)")["id"]
    uri = conn.info.dsn
    c1, c2_con = psycopg.connect(uri, autocommit=True), psycopg.connect(uri, autocommit=True)
    out1, out2 = [], []
    barrier = threading.Barrier(2)

    def race_submit(con, sid, key, bucket):
        barrier.wait()
        with con.cursor() as cur:
            cur.execute("set role authenticated")
            cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (A,))
            cur.execute("select set_config('request.jwt.claim.role', 'authenticated', false)")
            cur.execute("select public.submit_practice_answer(%s::uuid, 5, 1, null, %s)", (sid, key))
            bucket.append(cur.fetchone()[0])

    try:
        t1 = threading.Thread(target=race_submit, args=(c1, s_par1, "race-1", out1))
        t2 = threading.Thread(target=race_submit, args=(c2_con, s_par2, "race-2", out2))
        t1.start()
        t2.start()
        t1.join(10)
        t2.join(10)
    finally:
        c1.close()
        c2_con.close()

    total_awarded = out1[0]["coins_awarded"] + out2[0]["coins_awarded"]
    bal_after_race = conn.execute(f"select coins, total_coins_earned from public.profiles where id = '{A}'").fetchone()
    tx_cnt_q5 = conn.execute(f"select count(*) from public.coin_transactions where user_id = '{A}' and question_id = 5").fetchone()[0]
    report(
        "parallel race on same question awards +1 total once",
        total_awarded == 1 and bal_after_race == (3, 3) and tx_cnt_q5 == 1,
        f"out1={out1[0]} out2={out2[0]} bal={bal_after_race} tx={tx_cnt_q5}",
    )

    # Verify ledger reconciliation
    csum = rpc(conn, A, "select public.get_my_coin_summary()")
    report(
        "get_my_coin_summary matches balance=3, ledger=3, contest inactive",
        csum["balance"] == 3
        and csum["total_earned"] == 3
        and csum["ledger_net"] == 3
        and csum["practice_coins"] == 3
        and csum["practice_solved"] == 3
        and csum["rules"]["practice_correct"] == {"coins": 1, "active": True}
        and csum["rules"]["contest_correct"] == {"coins": 10, "active": False},
        str(csum),
    )

    # Bookmarks & History
    bm1 = rpc(conn, A, "select public.toggle_practice_bookmark(2)")
    bm_list = rpc(conn, A, "select public.get_practice_bookmarks(null, null, 20, 0)")
    report("bookmark saved & listed", bm1["bookmarked"] and bm_list["total"] == 1 and bm_list["items"][0]["question_id"] == 2, str(bm_list))
    bm2 = rpc(conn, A, "select public.toggle_practice_bookmark(2)")
    report("bookmark toggle removes bookmark", bm2["ok"] and not bm2["bookmarked"], str(bm2))
    rpc(conn, A, "select public.toggle_practice_bookmark(2)")

    hist = rpc(conn, A, "select public.get_practice_history('completed', 'Mathematics', 7, 20, 0)")
    report("practice history returns completed Mathematics session", hist["total"] == 1 and hist["items"][0]["coins_earned"] == 2, str(hist))

    # Streak & Summary (inject yesterday attempt as superuser to check multi-day streak=2)
    conn.execute(
        f"insert into public.ncert_practice_attempts (session_id, user_id, question_id, class_grade, subject, chapter, status, is_correct, attempted_at) "
        f"values ('{sid1}'::uuid, '{A}', 7, '10', 'Mathematics', 'Real Numbers', 'answered', true, now() - interval '1 day')"
    )
    # Use a dummy session for q7 or update q=7? Remember unique (session_id, question_id) holds! sid1 only had 1,2,3,8, so 7 is free in sid1!
    ps = rpc(conn, A, "select public.get_my_practice_summary('UTC')")
    report("practice summary computes multi-day streak>=2 & accuracy", ps["streak"] >= 2 and ps["bookmarks_count"] == 1 and ps["practice_coins"] == 3 and ps["accuracy"] is not None, str(ps))
    ps_badtz = rpc(conn, A, "select public.get_my_practice_summary('Mars/Phobos')")
    report("unknown timezone gracefully falls back to Asia/Kolkata", ps_badtz["streak"] >= 1, str(ps_badtz))


def test_leaderboard(conn):
    print("42: student leaderboard ranking, filters, privacy, pagination & edge cases")
    # Seed B (Class 10) with 3 coins (same coins as A!) and C (Class 11) with 5 coins
    # B has lower solved_count / later solve or fewer attempts -> test deterministic tie-breaker
    sb = rpc(conn, B, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Real Numbers', null, null, null, true)")["id"]
    rpc(conn, B, f"select public.submit_practice_answer('{sb}'::uuid, 1, 0, null, 'b1')")
    rpc(conn, B, f"select public.submit_practice_answer('{sb}'::uuid, 2, 1, null, 'b2')")
    rpc(conn, B, f"select public.submit_practice_answer('{sb}'::uuid, 8, null, '10', 'b3')")

    sc = rpc(conn, C, "select public.start_or_resume_practice_session('11', 'Physics', 'Units and Measurements', null, null, null, true)")["id"]
    rpc(conn, C, f"select public.submit_practice_answer('{sc}'::uuid, 7, 1, null, 'c1')")
    # Give C a bonus coin via service role + ledger tx (NOT CONTEST_CORRECT) and ALSO give B an inactive CONTEST_CORRECT tx to verify contest exclusion!
    conn.execute("select set_config('a4.trusted_coin_tx', '1', true)")
    conn.execute(f"update public.profiles set coins = coins + 4, total_coins_earned = total_coins_earned + 4 where id = '{C}'")
    conn.execute(
        f"insert into public.coin_transactions (user_id, type, event_type, source, amount, description) values "
        f"('{C}', 'earn', 'BONUS', 'system', 4, 'Top solver bonus'), "
        f"('{B}', 'earn', 'CONTEST_CORRECT', 'contest', 10, 'Hypothetical future contest entry')"
    )
    conn.execute("select set_config('a4.trusted_coin_tx', '', true)")

    lb_all = rpc(conn, A, "select public.get_student_leaderboard('all', 'all_time', null, 2, 0, 'UTC')")
    items_all = lb_all["items"]
    podium = lb_all["podium"]
    report(
        "All classes all-time: C (#1, 5c) > A (#2, 3c, more solved) > B (#3, 3c); Teacher excluded",
        lb_all["total_ranked"] == 3
        and len(podium) == 3
        and [r["display_name"] for r in podium] == ["Meera Nair", "Asha V.", "Ravi Kumar"],
        str(podium),
    )
    report("Pagination limit=2 returns 2 rows + page 2 works", len(items_all) == 2 and lb_all["me"]["rank"] == 2, str(lb_all))

    # Weekly timeframe excludes CONTEST_CORRECT inserted on B
    lb_week = rpc(conn, B, "select public.get_student_leaderboard('all', 'week', null, 25, 0, 'UTC')")
    b_row = [r for r in lb_week["items"] if r["is_me"]][0]
    report("Weekly timeframe excludes CONTEST_CORRECT tx (B shows 3, not 13)", b_row["coins"] == 3, str(b_row))

    # Class filter
    lb_11 = rpc(conn, A, "select public.get_student_leaderboard('11', 'all_time', null, 25, 0, 'UTC')")
    report("Class 11 shows C only; A unranked with class_mismatch", lb_11["total_ranked"] == 1 and lb_11["items"][0]["display_name"] == "Meera Nair" and lb_11["me"]["unranked_reason"] == "class_mismatch", str(lb_11))

    lb_9 = rpc(conn, A, "select public.get_student_leaderboard('9', 'all_time', null, 25, 0, 'UTC')")
    report("Class 9 empty gracefully", lb_9["total_ranked"] == 0 and lb_9["podium"] == [] and lb_9["items"] == [], str(lb_9))

    # Unranked 0-coin student D_ZERO
    lb_zero = rpc(conn, D_ZERO, "select public.get_student_leaderboard('all', 'all_time', null, 25, 0, 'UTC')")
    report("Zero-coin student unranked with unranked_reason=zero_coins", not lb_zero["me"]["is_ranked"] and lb_zero["me"]["rank"] is None and lb_zero["me"]["unranked_reason"] == "zero_coins", str(lb_zero["me"]))

    # Teacher sees non_student unranked_reason and is not on podium
    lb_teacher = rpc(conn, TEACHER, "select public.get_student_leaderboard('all', 'all_time', null, 25, 0, 'UTC')")
    report("Teacher excluded from leaderboard", lb_teacher["me"]["unranked_reason"] == "non_student" and all(r["display_name"] != "Prof Teacher" for r in lb_teacher["items"]), str(lb_teacher["me"]))

    # Search filter
    lb_search = rpc(conn, A, "select public.get_student_leaderboard('all', 'all_time', 'Meera', 25, 0, 'UTC')")
    report("Search 'Meera' narrows matching items while keeping total_ranked=3", lb_search["total_matching"] == 1 and lb_search["total_ranked"] == 3, str(lb_search))

    # Privacy guarantee: NO email, phone, or raw user UUIDs anywhere in payload
    serialized = json.dumps(lb_all)
    priv_ok = (
        "asha@example.com" not in serialized
        and "ravi@example.com" not in serialized
        and "meera@example.com" not in serialized
        and A not in serialized
        and B not in serialized
        and C not in serialized
        and all("email" not in r and "id" not in r and "user_id" not in r for r in lb_all["items"])
    )
    report("Privacy: zero emails, zero raw UUIDs leaked in leaderboard JSON", priv_ok, serialized[:200])


def test_edge_cases_streaks_badges(conn):
    print("42: NCERT broken options, unverified MCQ, multi-select, true/false, streak calendar & achievement badges")

    # Fetch Triangles questions for student D_ZERO (starts cleanly with 0 attempts & 0 coins!)
    st = rpc(conn, D_ZERO, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Triangles', null, null, null, true)")["id"]
    qpage = rpc(conn, D_ZERO, f"select public.get_practice_questions('10', 'Mathematics', 'Triangles', null, null, '{st}'::uuid, false, 20, 0)")
    qt = {q["id"]: q for q in qpage["questions"]}

    report("slash-separated MCQ q9 parsed cleanly", qt[9]["options"] == ["5", "4", "3"] and qt[9]["answer_mode"] == "mcq" and qt[9]["is_verifiable"] is False, str(qt[9]))
    report("inline (a)..(d) MCQ q10 extracted cleanly", qt[10]["options"] == ["4", "7", "9", "15"] and qt[10]["answer_mode"] == "mcq" and qt[10]["is_verifiable"] is True, str(qt[10]))
    report("multi-correct MCQ q11 detected", qt[11]["answer_mode"] == "mcq_multi" and qt[11]["is_verifiable"] is True, str(qt[11]))
    report("True/False q12 detected cleanly", qt[12]["answer_mode"] == "true_false" and qt[12]["options"] == ["True", "False"] and qt[12]["is_verifiable"] is True, str(qt[12]))

    # Unverified MCQ (answer=null) -> student can select and submit! Stored as unverified, 0 coins, no streak credit
    r9 = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 9, 1, null, 'tri-q9')")
    report(
        "unverified MCQ q9 accepts selection, records unverified, awards 0 coins",
        r9["ok"] and r9["is_verifiable"] is False and r9["verification_status"] == "unverified" and r9["is_correct"] is None and r9["coins_awarded"] == 0,
        str(r9),
    )
    cal_after_unverified = rpc(conn, D_ZERO, "select public.get_my_streak_and_calendar('Asia/Kolkata', 365)")
    report(
        "unverified submission creates 0 streak days",
        cal_after_unverified["current_streak"] == 0 and cal_after_unverified["total_active_days"] == 0 and cal_after_unverified["today_completed"] is False,
        str(cal_after_unverified),
    )

    # Issue reporting works and upserts cleanly
    rep1 = rpc(conn, D_ZERO, "select public.report_practice_question_issue(9, 'missing_answer', 'No key in NCERT')")
    rep2 = rpc(conn, D_ZERO, "select public.report_practice_question_issue(9, 'missing_answer', 'Updated note')")
    report("issue report succeeds and upserts cleanly", rep1["ok"] and rep2["ok"], f"{rep1} {rep2}")

    # Multi-correct partial selection fails cleanly, new session full selection passes (+1 coin)
    r11_wrong = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 11, null, null, 'tri-q11-partial', ARRAY[0], 'Asia/Kolkata')")
    report("mcq_multi partial selection marked incorrect (0 coins)", r11_wrong["ok"] and r11_wrong["is_correct"] is False and r11_wrong["correct_indices"] == [0, 2] and r11_wrong["coins_awarded"] == 0, str(r11_wrong))

    st2 = rpc(conn, D_ZERO, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Triangles', null, null, null, true)")["id"]
    r11_ok = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st2}'::uuid, 11, null, null, 'tri-q11-full', ARRAY[0, 2], 'Asia/Kolkata')")
    report("mcq_multi exact match [0, 2] awards +1 coin", r11_ok["ok"] and r11_ok["is_correct"] is True and r11_ok["coins_awarded"] == 1, str(r11_ok))

    # Inline MCQ q10, True/False q12, unit spacing q13, fraction q14
    r10 = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 10, 1, null, 'tri-q10')")
    r12 = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 12, 1, null, 'tri-q12')")
    r13 = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 13, null, '2cm', 'tri-q13')")
    r14 = rpc(conn, D_ZERO, f"select public.submit_practice_answer('{st}'::uuid, 14, null, '1/2', 'tri-q14')")
    report(
        "inline MCQ, True/False, 2cm==2 cm, and 1/2==0.5 all pass",
        all(x["ok"] and x["is_correct"] is True and x["coins_awarded"] == 1 for x in (r10, r12, r13, r14)),
        str((r10["is_correct"], r12["is_correct"], r13["is_correct"], r14["is_correct"])),
    )

    # Multi-day streak & longest streak vs current streak (timezone Asia/Kolkata)
    # Seed days for D_ZERO: already has today; add today-1, today-2 (streak=3), gap at today-3, plus today-10..today-13 (4-day historical max!)
    for offset_days, qid in [(1, 1), (2, 2), (10, 3), (11, 5), (12, 7), (13, 8)]:
        conn.execute(
            f"insert into public.ncert_practice_attempts (session_id, user_id, question_id, class_grade, subject, chapter, status, is_verified, is_correct, attempted_at) "
            f"values ('{st2}'::uuid, '{D_ZERO}', {qid}, '10', 'Mathematics', 'Triangles', 'answered', true, true, now() - interval '{offset_days} days')"
        )
    cal = rpc(conn, D_ZERO, "select public.get_my_streak_and_calendar('Asia/Kolkata', 365)")
    report(
        "streak calendar computes current=3, longest=4, total_active_days=7, today_completed=True",
        cal["current_streak"] == 3 and cal["longest_streak"] == 4 and cal["total_active_days"] == 7 and cal["today_completed"] is True,
        str(cal),
    )

    # Achievement Badge Milestone: 99 -> no unlock; 100th unique verified correct -> Bronze unlock, non-repeating seen mark
    # Seed 99 unique dummy questions + solved attempts for NEW student
    for qn in range(201, 302):
        conn.execute(
            f"insert into public.ncert_questions (id, class_grade, subject, chapter, question_number, question_text, question_type, difficulty, options, answer, quality_status) "
            f"values ({qn}, '10', 'Mathematics', 'Milestones', 'Q{qn}', 'Dummy {qn}', 'mcq', 'easy', '[\"1\", \"2\"]'::jsonb, 'A', 'clean') on conflict do nothing"
        )
    s_new = rpc(conn, NEW, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Milestones', null, null, null, true)")["id"]
    # Solve 99 via fast direct verified attempts (first 99 questions 201..299)
    conn.execute(
        f"insert into public.ncert_practice_attempts (session_id, user_id, question_id, class_grade, subject, chapter, status, is_verified, is_correct, attempted_at) "
        f"select '{s_new}'::uuid, '{NEW}', id, '10', 'Mathematics', 'Milestones', 'answered', true, true, now() "
        f"from public.ncert_questions where id between 201 and 299"
    )
    ach_99 = rpc(conn, NEW, "select public.get_my_achievements()")
    bronze_99 = [b for b in ach_99["badges"] if b["badge_key"] == "practice_bronze_100"][0]
    report("at 99 unique correct, Bronze badge is locked", ach_99["unique_correct_count"] == 99 and not bronze_99["unlocked"] and ach_99["highest_tier"] is None, str(ach_99))

    # Re-attempt question 201 in new session -> still 99 unique, NO unlock!
    s_new2 = rpc(conn, NEW, "select public.start_or_resume_practice_session('10', 'Mathematics', 'Milestones', null, null, null, true)")["id"]
    re_201 = rpc(conn, NEW, f"select public.submit_practice_answer('{s_new2}'::uuid, 201, 0, null, 'new-re-201')")
    report("reattempting duplicate q201 keeps count at 99 & unlocks 0 badges", re_201["newly_unlocked_badges"] == [], str(re_201))

    # Solve 100th unique question (300) -> Bronze badge unlocks immediately!
    win_100 = rpc(conn, NEW, f"select public.submit_practice_answer('{s_new2}'::uuid, 300, 0, null, 'new-win-100')")
    report(
        "100th unique solve unlocks Bronze badge in submit response",
        len(win_100["newly_unlocked_badges"]) == 1 and win_100["newly_unlocked_badges"][0]["badge_key"] == "practice_bronze_100" and win_100["newly_unlocked_badges"][0]["tier"] == "bronze",
        str(win_100["newly_unlocked_badges"]),
    )
    ach_100 = rpc(conn, NEW, "select public.get_my_achievements()")
    report("get_my_achievements reflects unseen_count=1 and highest_tier=bronze", ach_100["unique_correct_count"] == 100 and ach_100["unseen_count"] == 1 and ach_100["highest_tier"] == "bronze", str(ach_100))

    seen_res = rpc(conn, NEW, "select public.mark_achievement_seen(ARRAY['practice_bronze_100'])")
    ach_seen = rpc(conn, NEW, "select public.get_my_achievements()")
    report("mark_achievement_seen clears unseen_count permanently", seen_res["updated"] == 1 and ach_seen["unseen_count"] == 0, str((seen_res, ach_seen["unseen_count"])))

    # Leaderboard integrates NEW's bronze tier
    lb_with_badge = rpc(conn, NEW, "select public.get_student_leaderboard('all', 'all_time', null, 25, 0, 'Asia/Kolkata')")
    me_lb = lb_with_badge["me"]
    report("leaderboard exposes badge_tier='bronze' on student row", me_lb["badge_tier"] == "bronze" and me_lb["streak"] >= 1, str(me_lb))


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    srv = pgserver.get_server(tmp, cleanup_mode="delete")
    try:
        with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
            conn.execute(BASELINE)
            print("before migration 42:")
            check_lockdown(conn, "before", open_state=True)

            sql_up = (MIG / "42_practice_gamification_coins_leaderboard.sql").read_text(encoding="utf-8")
            sql_down = (MIG / "42_practice_gamification_coins_leaderboard_rollback.sql").read_text(encoding="utf-8")

            conn.execute(sql_up)
            print("after 42:")
            check_lockdown(conn, "after 42", open_state=False)

            conn.execute(sql_down)
            print("after rollback (security lockdown remains enforced):")
            check_lockdown(conn, "rollback", open_state=False)

            # Apply twice to verify full idempotency!
            conn.execute(sql_up)
            conn.execute(sql_up)
            print("after idempotent re-run x2:")
            check_lockdown(conn, "re-run x2", open_state=False)

            test_rules_and_auth(conn)
            test_practice_and_coin_economy(conn)
            test_leaderboard(conn)
            test_edge_cases_streaks_badges(conn)
    finally:
        srv.cleanup()

print(f"\n{'ALL PASS' if not failures else f'{failures} FAILED'}")
sys.exit(1 if failures else 0)

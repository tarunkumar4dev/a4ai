"""PostgreSQL 16 scale & concurrency micro-benchmark for migration 42.
Seeds 250 students, 15,000 practice attempts, 15,000 daily-activity rollups, and measures
p50/p95 query latency plus 25-thread concurrent answer submissions & leaderboard reads.
"""
import pathlib
import statistics
import tempfile
import threading
import time
import uuid

import pgserver
import psycopg

MIG = pathlib.Path(__file__).resolve().parents[1] / "migrations"


def percentile(samples: list[float], pct: float) -> float:
    ordered = sorted(samples)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return ordered[idx]


def run_benchmark():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="delete")
        try:
            with psycopg.connect(srv.get_uri(), autocommit=True) as conn:
                conn.execute("""
                create role anon nologin;
                create role authenticated nologin;
                create role service_role nologin bypassrls;
                create schema auth;
                create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
                create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
                create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user::text) $$;
                grant usage on schema public, auth to anon, authenticated, service_role;
                grant execute on all functions in schema auth to anon, authenticated, service_role;
                alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
                create table public.profiles (id uuid primary key, full_name text, email text, role text, coins integer default 0, total_coins_earned integer default 0, school_name text, created_at timestamptz default now(), updated_at timestamptz default now());
                alter table public.profiles enable row level security;
                create table public.coin_transactions (id uuid primary key default gen_random_uuid(), user_id uuid, type text, amount integer, description text, contest_id text, created_at timestamptz default now());
                alter table public.coin_transactions enable row level security;
                create table public.ncert_questions (id bigserial primary key, class_grade text, subject text, chapter text, question_number text, question_text text, question_type text, difficulty text, options jsonb, answer text, section text, image_url text, figure_ref text, question_table jsonb, quality_status text);
                grant all on all tables in schema public to anon, authenticated, service_role;
                grant all on all sequences in schema public to anon, authenticated, service_role;
                """)

                sql_up = (MIG / "42_practice_gamification_coins_leaderboard.sql").read_text(encoding="utf-8")
                conn.execute(sql_up)

                # Seed 250 students & 120 questions
                uids = [str(uuid.uuid4()) for _ in range(250)]
                with conn.cursor() as cur:
                    for qid in range(1, 121):
                        cur.execute(
                            "insert into public.ncert_questions (id, class_grade, subject, chapter, question_number, question_text, question_type, difficulty, options, answer, quality_status) "
                            "values (%s, '10', 'Mathematics', 'Triangles', %s, %s, 'mcq', 'medium', '[\"2\", \"4\", \"6\", \"8\"]'::jsonb, 'A', 'clean')",
                            (qid, f"Q{qid}", f"Benchmark Question {qid}"),
                        )
                    cur.execute("select setval('public.ncert_questions_id_seq', 200)")
                    cur.execute("select set_config('a4.trusted_coin_tx', '1', false)")
                    for idx, u in enumerate(uids):
                        cls = str(9 + (idx % 4))
                        solved = 60 + (idx % 60)
                        cur.execute("insert into auth.users (id, email) values (%s, %s)", (u, f"s{idx}@example.com"))
                        cur.execute(
                            "insert into public.profiles (id, full_name, email, role, class_grade, coins, total_coins_earned) values (%s, %s, %s, 'student', %s, %s, %s)",
                            (u, f"Student Benchmark {idx}", f"s{idx}@example.com", cls, solved, solved),
                        )
                        cur.execute(
                            "insert into public.student_practice_stats (user_id, unique_correct_count, verified_correct_count, verified_attempted_count, current_streak, longest_streak, total_active_days, last_active_date, highest_badge_tier, stats_timezone) "
                            "values (%s, %s, %s, %s, %s, %s, %s, current_date, %s, 'Asia/Kolkata')",
                            (u, solved, solved, solved + 5, (idx % 14) + 1, 14, 20, "bronze" if solved >= 100 else None),
                        )
                        seed_sid = str(uuid.uuid4())
                        cur.execute(
                            "insert into public.ncert_practice_sessions (id, user_id, class_grade, subject, chapter, total_questions, status) "
                            "values (%s, %s, %s, 'Mathematics', 'Triangles', 120, 'completed')",
                            (seed_sid, u, cls),
                        )
                        # 60 attempts per student => 15,000 rows in ncert_practice_attempts
                        cur.execute(
                            "insert into public.ncert_practice_attempts (session_id, user_id, question_id, class_grade, subject, chapter, status, is_verified, is_correct, coins_awarded, activity_date, attempted_at) "
                            "select %s::uuid, %s, gs, '10', 'Mathematics', 'Triangles', 'answered', true, true, 1, current_date - ((gs %% 20)::int), now() - make_interval(days => (gs %% 20)::int) "
                            "from generate_series(1, 60) gs",
                            (seed_sid, u),
                        )
                    cur.execute("select set_config('a4.trusted_coin_tx', '', false)")
                    conn.execute("analyze;")

                sample_uid = uids[10]

                # 1. Measure sequential O(1)-indexed leaderboard queries
                lb_times = []
                for _ in range(30):
                    with conn.transaction(force_rollback=True), conn.cursor() as cur:
                        cur.execute("set local role authenticated")
                        cur.execute("select set_config('request.jwt.claim.sub', %s, true)", (sample_uid,))
                        cur.execute("select set_config('request.jwt.claim.role', 'authenticated', true)")
                        t0 = time.perf_counter()
                        cur.execute("select public.get_student_leaderboard('all', 'all_time', null, 25, 0, 'Asia/Kolkata')").fetchone()
                        lb_times.append((time.perf_counter() - t0) * 1000)

                # 2. Measure 25 parallel worker threads submitting distinct answers + reading leaderboard + streak calendar
                uri = conn.info.dsn
                concurrent_lb, concurrent_sub, concurrent_cal = [], [], []
                errors = []
                barrier = threading.Barrier(25)

                def worker(w_idx: int):
                    u = uids[w_idx]
                    with psycopg.connect(uri, autocommit=True) as c:
                        with c.cursor() as cur:
                            cur.execute("set role authenticated")
                            cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (u,))
                            cur.execute("select set_config('request.jwt.claim.role', 'authenticated', false)")
                            wsid = cur.execute("select (public.start_or_resume_practice_session('10', 'Mathematics', 'Triangles', null, null, null, true)->>'id')::uuid").fetchone()[0]
                            barrier.wait()
                            try:
                                t0 = time.perf_counter()
                                cur.execute("select public.submit_practice_answer(%s::uuid, %s, 0, null, %s)", (wsid, 61 + (w_idx % 40), f"bench-{w_idx}")).fetchone()
                                concurrent_sub.append((time.perf_counter() - t0) * 1000)

                                t1 = time.perf_counter()
                                cur.execute("select public.get_my_streak_and_calendar('Asia/Kolkata', 365)").fetchone()
                                concurrent_cal.append((time.perf_counter() - t1) * 1000)

                                t2 = time.perf_counter()
                                cur.execute("select public.get_student_leaderboard('all', 'all_time', null, 25, 0, 'Asia/Kolkata')").fetchone()
                                concurrent_lb.append((time.perf_counter() - t2) * 1000)
                            except Exception as exc:
                                errors.append(str(exc))

                threads = [threading.Thread(target=worker, args=(i,)) for i in range(25)]
                for th in threads:
                    th.start()
                for th in threads:
                    th.join(30)

                print(f"Seeded rows: 250 students, 15000 attempts, 120 questions")
                print(f"Sequential leaderboard (30 runs): median={statistics.median(lb_times):.2f}ms, p95={percentile(lb_times, 95):.2f}ms")
                print(f"25-thread concurrent submit_practice_answer: median={statistics.median(concurrent_sub):.2f}ms, p95={percentile(concurrent_sub, 95):.2f}ms")
                print(f"25-thread concurrent get_my_streak_and_calendar: median={statistics.median(concurrent_cal):.2f}ms, p95={percentile(concurrent_cal, 95):.2f}ms")
                print(f"25-thread concurrent get_student_leaderboard: median={statistics.median(concurrent_lb):.2f}ms, p95={percentile(concurrent_lb, 95):.2f}ms")
                print(f"Concurrent errors: {len(errors)}")
                assert not errors, f"Concurrency errors occurred: {errors}"
        finally:
            srv.cleanup()


if __name__ == "__main__":
    run_benchmark()

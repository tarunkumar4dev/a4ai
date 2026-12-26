"""M2: SQL bench for contest mode (migration 73) on a throw-away local Postgres (pgserver; NEVER the live DB).

    <agent venv>/Scripts/python supabase/tests/contest_sql_bench.py            (pgserver + psycopg are in %TEMP%/agent-venv)
    ... --quick                                                                (smaller data, for a smoke run)

What it does
  1. builds the pre-73 schema subset from 73_contest_mode_test.py (the same BASELINE: roles, auth / realtime stubs, contests,
     contest_questions, contest_attempts with their live indexes and policies, contest_save_progress v1);
  2. loads 82 contests (50 questions each) and 3,000 attempts, then TIMES the migration itself: apply, apply again,
     rollback, apply (plus the same on 100,000 attempts to show how it grows);
  3. loads the contest-mode data set: one contest_mode + single_device contest with 3,000 in-progress attempts (device hash,
     ~25 saved answers), 81 other contests with 25 attempts each, 150,000 proctor events; ANALYZE;
  4. runs the queries the backend makes (contest_service.py / contest_proctor.py), each: EXPLAIN (ANALYZE, BUFFERS) for the
     plan (index / seq scan), plus the wall time of N real executions (median / p95, round trip over the local socket);
  5. concurrency: 16 connections saving progress (v2) and bumping total_attempts; update churn (HOT updates, dead tuples).
Not production numbers: a laptop, a local socket, no PostgREST, no network. They show plans and relative cost.
"""
import argparse
import hashlib
import json
import pathlib
import statistics
import sys
import tempfile
import threading
import time
import uuid

import pgserver
import psycopg
from psycopg.types.json import Jsonb

HERE = pathlib.Path(__file__).resolve().parent
MIG = HERE.parent / "migrations"
MAIN, ROLLBACK = "73_contest_mode.sql", "73_contest_mode_rollback.sql"

# the live-like baseline from the correctness test, without running that test (it runs its checks at import time)
_src = (HERE / "73_contest_mode_test.py").read_text(encoding="utf-8")
_v1 = _src.split('V1_BODY = """', 1)[1].split('"""', 1)[0]
T = "11111111-1111-4111-8111-111111111111"
BASELINE = (_src.split('return f"""', 1)[1].split('"""', 1)[0]
            .replace("{V1_BODY if with_v1 else ''}", _v1).replace("{T}", T).replace("{T2}", "44444444-4444-4444-8444-444444444444")
            .replace("{S2}", "33333333-3333-4333-8333-333333333333").replace("{S}", "22222222-2222-4222-8222-222222222222"))

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def sid(g):
    return str(uuid.UUID(hashlib.md5(f"s{g}".encode()).hexdigest()))


def pct(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, max(0, int(round(p / 100 * len(v) + 0.4999)) - 1))]


def table(head, rows):
    print("| " + " | ".join(head) + " |")
    print("|" + "|".join("---" for _ in head) + "|")
    for r in rows:
        print("| " + " | ".join(str(c) for c in r) + " |")
    print()


def apply_file(conn, name):
    t = time.perf_counter()
    conn.execute((MIG / name).read_text(encoding="utf-8"))
    return (time.perf_counter() - t) * 1000


def walk(node, out):
    rel, idx = node.get("Relation Name"), node.get("Index Name")
    label = node["Node Type"] + (f" using {idx}" if idx else "") + (f" on {rel}" if rel else "")
    out.append((node["Node Type"], rel, idx, label))
    for ch in node.get("Plans", []):
        walk(ch, out)
    return out


def explain(conn, sql, params=None, write=False):
    """(plan summary, seq-scanned relations, execution ms, planning ms, shared hit, shared read). Writes are rolled back."""
    with conn.transaction(force_rollback=True), conn.cursor() as cur:
        cur.execute("explain (analyze, buffers, format json) " + sql, params)
        doc = cur.fetchone()[0]
        doc = doc[0] if isinstance(doc, list) else json.loads(doc)[0]
    nodes = walk(doc["Plan"], [])
    seq = sorted({n[1] for n in nodes if n[0] == "Seq Scan"})
    # the update / insert of a write is a ModifyTable node: its child is the scan that finds the row
    labels = [n[3] for n in nodes if n[0] not in ("Result", "ModifyTable", "LockRows", "Limit", "Sort")] or [nodes[0][3]]
    plan = doc["Plan"]
    return {"plan": "; ".join(labels), "seq": seq, "exec_ms": doc["Execution Time"], "plan_ms": doc["Planning Time"],
            "hit": plan.get("Shared Hit Blocks", 0), "read": plan.get("Shared Read Blocks", 0)}


def measure(conn, sql, params_list, rollback=False):
    """Wall time (ms) of each real execution incl. fetching every row; params_list gives one parameter set per run."""
    out = []
    for p in params_list:
        t = time.perf_counter()
        if rollback:
            with conn.transaction(force_rollback=True):
                cur = conn.execute(sql, p)
                if cur.description:
                    cur.fetchall()
        else:
            cur = conn.execute(sql, p)
            if cur.description:
                cur.fetchall()
        out.append((time.perf_counter() - t) * 1000)
    return out


def load_pre(conn, n_attempts, n_all):
    conn.execute("insert into auth.users select md5('s' || g)::uuid from generate_series(1, %s) g on conflict do nothing", (n_all + 1,))
    conn.execute("""insert into contests (id, teacher_id, subject, class_grade, short_code, title, duration_minutes, scheduled_at, expires_at, total_questions)
                    select md5('c' || g)::uuid, %s, 'Science', '10', 'code' || lpad(g::text, 4, '0'), 'Contest ' || g, 60, now() - interval '1 hour', now() + interval '3 hours', 50
                      from generate_series(1, 82) g""", (T,))
    conn.execute("""insert into contest_questions (contest_id, question_number, question_text, correct_answer)
                    select md5('c' || c)::uuid, q, repeat('question text ', 12) || q, 'B' from generate_series(1, 82) c, generate_series(1, 50) q""")
    # n_attempts attempts in ONE contest: 80 % submitted with 30 answers, the rest running; one row per student
    conn.execute("""insert into contest_attempts (contest_id, student_id, status, started_at, submitted_at, score, total_marks, percentage, answers, progress, student_name)
                    select md5('c1')::uuid, md5('s' || g)::uuid, case when g %% 5 = 0 then 'in_progress' else 'submitted' end,
                           now() - interval '70 minutes' + (g %% 600) * interval '1 second',
                           case when g %% 5 <> 0 then now() - interval '20 minutes' end, g %% 31, 30, (g %% 31) * 100.0 / 30,
                           (select jsonb_agg(jsonb_build_object('questionId', md5(q::text), 'selected', 'B', 'timeSpent', 20)) from generate_series(1, 30) q),
                           case when g %% 5 = 0 then jsonb_build_object('answers', '[]'::jsonb, 'current_index', 3) end,
                           'Student ' || g
                      from generate_series(1, %s) g""", (n_attempts,))
    conn.execute("analyze")


def migration_timing(label, n_attempts):
    """A fresh cluster with the pre-73 baseline and n_attempts attempts; times apply / apply again / rollback / re-apply."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="delete")
        conn = psycopg.connect(srv.get_uri(), autocommit=True)
        conn.execute(BASELINE)
        load_pre(conn, n_attempts, n_attempts)
        rows = conn.execute("select (select count(*) from contests), (select count(*) from contest_attempts), (select count(*) from contest_questions)").fetchone()
        t_apply = apply_file(conn, MAIN)
        t_again = apply_file(conn, MAIN)
        t_rb = apply_file(conn, ROLLBACK)
        t_re = apply_file(conn, MAIN)
        conn.execute("drop index if exists contest_attempts_one_active_per_student")
        t0 = time.perf_counter()
        conn.execute("create unique index contest_attempts_one_active_per_student on public.contest_attempts (contest_id, student_id) where status = 'in_progress' and student_id is not null")
        t_idx = (time.perf_counter() - t0) * 1000
        conn.close()
        srv.cleanup()
    return [label, f"{rows[0]} / {rows[1]} / {rows[2]}", f"{t_apply:.0f}", f"{t_again:.0f}", f"{t_rb:.0f}", f"{t_re:.0f}", f"{t_idx:.1f}"]


RESULTS = []


def bench(conn, name, sql, params_list, per_attempt=False, write=False, explain_params=None):
    ex = explain(conn, sql, explain_params if explain_params is not None else params_list[0], write)
    ms = measure(conn, sql, params_list, rollback=write)
    RESULTS.append({"name": name, "per_attempt": per_attempt, **ex, "n": len(ms), "p50": statistics.median(ms), "p95": pct(ms, 95)})
    return RESULTS[-1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--attempts", type=int, default=3000)
    ap.add_argument("--events", type=int, default=150000)
    ap.add_argument("--big", type=int, default=100000, help="attempts for the second migration timing (0 = skip)")
    ap.add_argument("--runs", type=int, default=60)
    a = ap.parse_args()
    if a.quick:
        a.attempts, a.events, a.big, a.runs = 600, 20000, 0, 15
    N, E = a.attempts, a.events

    print("# Contest mode SQL bench\n")
    rows = [migration_timing(f"{N} attempts, 82 contests", N)]
    if a.big:
        rows.append(migration_timing(f"{a.big} attempts, 82 contests", a.big))
    print("## Migration 73 timing (ms; first apply on pre-73 data, apply again, rollback, re-apply, the unique-index build alone)\n")
    table(["data (contests / attempts / questions)", "rows", "apply 1st", "apply 2nd (no-op)", "rollback", "re-apply", "unique index only"], rows)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        srv = pgserver.get_server(tmp, cleanup_mode="delete")
        uri = srv.get_uri()
        conn = psycopg.connect(uri, autocommit=True)
        print(f"{conn.execute('select version()').fetchone()[0]}\n")
        conn.execute(BASELINE)
        apply_file(conn, MAIN)

        # ---- 2. the contest-mode data set -----------------------------------------------------------------------------
        conn.execute("insert into auth.users select md5('s' || g)::uuid from generate_series(1, %s) g on conflict do nothing", (max(N, 2025) + 1,))
        conn.execute("""insert into contests (id, teacher_id, subject, class_grade, short_code, title, duration_minutes, scheduled_at, expires_at, total_questions,
                                              contest_mode, shuffle_questions, shuffle_options, single_device, face_check, max_warnings)
                        select md5('c' || g)::uuid, %s, 'Science', '10', 'code' || lpad(g::text, 4, '0'), 'Contest ' || g, 60,
                               now() - interval '10 minutes', now() + interval '3 hours', 50, g = 1, g = 1, g = 1, g = 1, g = 1, 5
                          from generate_series(1, 82) g""", (T,))
        conn.execute("""insert into contest_questions (contest_id, question_number, question_text, correct_answer)
                        select md5('c' || c)::uuid, q, repeat('question text ', 12) || q, 'B' from generate_series(1, 82) c, generate_series(1, 50) q""")
        conn.execute("insert into contest_secrets (contest_id, bundle_key) select md5('c' || g)::uuid, encode(decode(md5(random()::text) || md5(random()::text), 'hex'), 'base64') from generate_series(1, 82) g")
        conn.execute("""insert into contest_attempts (contest_id, student_id, status, started_at, student_name, student_email, device_session_hash, device_session_at, progress, warning_count, warning_log)
                        select md5('c1')::uuid, md5('s' || g)::uuid, 'in_progress', now() - interval '9 minutes' + (g %% 180) * interval '1 second',
                               'Student ' || g, 's' || g || '@school.example', encode(sha256(convert_to('token-' || g, 'UTF8')), 'hex'), now() - interval '9 minutes',
                               jsonb_build_object('answers', (select jsonb_agg(jsonb_build_object('questionId', md5(q::text), 'selected', 'B', 'timeSpent', 20, 'flagged', false)) from generate_series(1, 25) q), 'current_index', 25),
                               0, '[]'::jsonb
                          from generate_series(1, %s) g""", (N,))
        conn.execute("""insert into contest_attempts (contest_id, student_id, status, started_at, submitted_at, score, total_marks, percentage, correct_count, wrong_count, left_count, answers)
                        select md5('c' || (2 + g % 81))::uuid, md5('s' || g)::uuid, 'submitted', now() - interval '3 days', now() - interval '3 days', 10, 30, 33.3, 10, 15, 5,
                               (select jsonb_agg(jsonb_build_object('questionId', md5(q::text), 'selected', 'B')) from generate_series(1, 30) q)
                          from generate_series(1, 2025) g""")
        types = "array['tab_hidden','window_blur','fullscreen_exit','camera_lost','face_away','face_back','multiple_faces','paste_blocked']"
        t0 = time.perf_counter()
        conn.execute(f"""insert into contest_proctor_events (contest_id, attempt_id, type, at, detail)
                         select a.contest_id, a.id, ({types})[1 + (g + extract(epoch from a.started_at)::int) %% 8], a.started_at + (g * 7) * interval '1 second', null
                           from (select id, contest_id, started_at from contest_attempts where contest_id = md5('c1')::uuid) a,
                                generate_series(1, %s) g""", (max(1, E // N),))
        conn.execute("analyze")
        n_events = conn.execute("select count(*) from contest_proctor_events").fetchone()[0]
        sizes = conn.execute("""select pg_size_pretty(pg_total_relation_size('contest_attempts')), pg_size_pretty(pg_total_relation_size('contest_proctor_events')),
                                       (select count(*) from contest_attempts)""").fetchone()
        print(f"## Data set\n\n82 contests, 50 questions each; contest c1 = contest_mode + single_device with {N} in-progress attempts (device hash, 25 saved answers); "
              f"{sizes[2]} attempts in all; {n_events} proctor events (loaded in {time.perf_counter() - t0:.1f} s). "
              f"contest_attempts {sizes[0]}, contest_proctor_events {sizes[1]} (with indexes).\n")

        C1 = conn.execute("select md5('c1')::uuid::text").fetchone()[0]
        atts = [r[0] for r in conn.execute("select id::text from contest_attempts where contest_id = %s order by random() limit 400", (C1,)).fetchall()]
        studs = [r[0] for r in conn.execute("select student_id::text from contest_attempts where contest_id = %s order by random() limit 400", (C1,)).fetchall()]
        ids = {r[0]: r[1] for r in conn.execute("select id::text, student_id::text from contest_attempts where contest_id = %s", (C1,)).fetchall()}
        n = a.runs
        pick = lambda xs: [xs[i % len(xs)] for i in range(n)]
        prog = Jsonb({"answers": [{"questionId": str(i), "selected": "C", "timeSpent": 30, "flagged": False} for i in range(30)], "current_index": 30})

        # ---- 3. the queries ---------------------------------------------------------------------------------------------
        # progress v2 RPC (called as service_role by PostgREST; BYPASSRLS, SECURITY DEFINER: plans are the same as the owner's)
        tokens = {}
        for aid in atts:                                      # the token of attempt row g is 'token-g': read g back from the name
            tokens[aid] = conn.execute("select 'token-' || substr(student_name, 9) from contest_attempts where id = %s", (aid,)).fetchone()[0]
        v2_params = [(C1, x, ids[x], prog, 0, Jsonb([]), tokens[x]) for x in pick(atts)]
        bench(conn, "progress v2 RPC (whole function)", "select public.contest_save_progress_v2(%s, %s, %s, %s::jsonb, %s, %s::jsonb, %s)",
              v2_params, per_attempt=True, write=True)
        bench(conn, "progress v2 inner: lock attempt + contest", """select ca.status, ca.student_id, ca.started_at, ca.warning_count, ca.warning_log, ca.device_session_hash,
                   c.duration_minutes, c.expires_at, c.max_warnings, c.single_device from contest_attempts ca join contests c on c.id = ca.contest_id
                   where ca.id = %s and ca.contest_id = %s for update of ca""", [(x, C1) for x in pick(atts)], per_attempt=True, write=True)
        bench(conn, "progress v2 inner: update progress", """update contest_attempts set progress = %s::jsonb, progress_updated_at = now(), warning_count = 0, warning_log = '[]'::jsonb
                   where id = %s""", [(prog, x) for x in pick(atts)], per_attempt=True, write=True)
        # device check
        bench(conn, "device check (events route): attempt by id + contest", "select id, student_name, device_session_hash from contest_attempts where id = %s and contest_id = %s",
              [(x, C1) for x in pick(atts)], per_attempt=True)
        bench(conn, "device check (python fallback): hash by id", "select device_session_hash from contest_attempts where id = %s", [(x,) for x in pick(atts)], per_attempt=True)
        # /start
        bench(conn, "start: resume lookup (student, in_progress)", "select * from contest_attempts where contest_id = %s and student_id = %s and status = 'in_progress'",
              [(C1, s) for s in pick(studs)], per_attempt=True)
        bench(conn, "start: history (student's attempts in the contest)", "select * from contest_attempts where contest_id = %s and student_id = %s",
              [(C1, s) for s in pick(studs)], per_attempt=True)
        bench(conn, "start: insert attempt (unique-index check)", """insert into contest_attempts (contest_id, student_id, student_name, status, device_session_hash, device_session_at)
                   values (%s, md5('s' || %s::text)::uuid, 'x', 'in_progress', 'h', now())""", [(C1, N + 1)] * n, per_attempt=True, write=True)
        bench(conn, "start: contest by short_code", "select id, title, duration_minutes, scheduled_at, expires_at, contest_mode from contests where short_code = %s", [("code0001",)] * n)
        bench(conn, "start/info: contest questions of a contest", "select * from contest_questions where contest_id = %s order by question_number", [(C1,)] * n)
        bench(conn, "bundle key by contest", "select bundle_key from contest_secrets where contest_id = %s limit 1", [(C1,)] * n)
        bench(conn, "events: insert 3 events (FK checks)", """insert into contest_proctor_events (contest_id, attempt_id, type, at) select %s, %s, t, now() from unnest(array['tab_hidden','face_away','window_blur']) t""",
              [(C1, x) for x in pick(atts)], per_attempt=True, write=True)
        # submit
        bench(conn, "submit: attempt by id + contest", "select * from contest_attempts where id = %s and contest_id = %s", [(x, C1) for x in pick(atts)], per_attempt=True)
        bench(conn, "submit: contest by id (select *)", "select * from contests where id = %s", [(C1,)] * n)
        bench(conn, "submit: finalize update (where in_progress)", """update contest_attempts set status = 'submitted', submitted_at = now(), score = 10, total_marks = 25, percentage = 40,
                   time_taken_seconds = 3500, answers = %s::jsonb, correct_count = 10, wrong_count = 10, left_count = 5 where id = %s and status = 'in_progress'""",
              [(prog, x) for x in pick(atts)], per_attempt=True, write=True)
        # leaderboard paging (_all_rows: PostgREST range -> limit/offset, 1000 rows per request, ordered by id)
        board = ("select id, student_id, student_name, student_email, status, score, total_marks, percentage, time_taken_seconds, warning_count, submitted_at, "
                 "submitted_via, late, started_at, retry_of, correct_count, wrong_count, left_count from contest_attempts where contest_id = %s order by id limit 1000 offset %s")
        for off in (0, 1000, 2000):
            if off < N:
                bench(conn, f"leaderboard page (offset {off}, 1000 rows, counts columns)", board, [(C1, off)] * max(10, n // 3))
        bench(conn, "leaderboard page 1 with the answers blobs (fallback select)", board.replace("left_count from", "left_count, answers from"), [(C1, 0)] * max(10, n // 3))
        bench(conn, "teacher attempts list page (order by started_at, id)", "select * from contest_attempts where contest_id = %s order by started_at, id limit 1000 offset %s", [(C1, 0)] * max(10, n // 3))
        # teacher live panel
        bench(conn, "live panel: attempts (id, name, status, warnings) page 0", "select id, student_name, status, warning_count from contest_attempts where contest_id = %s order by id limit 1000 offset %s", [(C1, 0)] * n)
        n_pages = (n_events + 999) // 1000
        ev = "select attempt_id, type, at from contest_proctor_events where contest_id = %s order by id limit 1000 offset %s"
        for pg in sorted({0, n_pages // 4, n_pages // 2, n_pages - 1}):
            bench(conn, f"live panel: events page {pg} of {n_pages} (offset {pg * 1000})", ev, [(C1, pg * 1000)] * max(5, n // 6))
        t0 = time.perf_counter()
        for pg in range(n_pages):
            conn.execute(ev, (C1, pg * 1000)).fetchall()
        full_scan_ms = (time.perf_counter() - t0) * 1000
        bench(conn, "live panel: newest 200 events", "select attempt_id, type, at, detail from contest_proctor_events where contest_id = %s order by at desc limit 200 offset 0", [(C1,)] * n)
        bench(conn, "live panel: newest 200 events since a time", "select attempt_id, type, at, detail from contest_proctor_events where contest_id = %s and at > now() - interval '1 minute' order by at desc limit 200 offset 0", [(C1,)] * n)
        # live panel counts: one grouped read (RPC) vs paging every event row
        bench(conn, "live panel: counts per attempt and type (contest_proctor_counts RPC, ONE jsonb value)", "select public.contest_proctor_counts(%s)", [(C1,)] * max(5, n // 6))
        counts_size = conn.execute("select length(v::text), (select count(*) from jsonb_object_keys(v)), (select count(*) from jsonb_each(v) e, jsonb_each(e.value -> 'counts') c) from (select public.contest_proctor_counts(%s) v) q", (C1,)).fetchone()
        bench(conn, "live panel: same counts, plain group by", "select attempt_id, type, count(*), max(at) from contest_proctor_events where contest_id = %s group by 1, 2", [(C1,)] * max(5, n // 6))
        # sweep of expired attempts
        sweep = "select * from contest_attempts where contest_id = %s and status = 'in_progress' and started_at < %s order by started_at limit 200"
        bench(conn, "sweep: nothing expired (cutoff before every start)", sweep, [(C1, "2000-01-01")] * n)
        bench(conn, "sweep: 200 expired of every in-progress attempt (select *)", sweep, [(C1, "2100-01-01")] * max(10, n // 3))
        # bump RPC
        bench(conn, "bump RPC (whole function)", "select public.contest_bump_attempts(%s)", [(C1,)] * n, write=True)
        bench(conn, "bump inner: update contests", "update contests set total_attempts = total_attempts + 1 where id = %s returning total_attempts", [(C1,)] * n, write=True)

        print("## Query plans and timings\n")
        print("`wall` = round trip of a real execution over the local socket incl. fetching rows (n runs); `exec` = Postgres execution time from EXPLAIN ANALYZE. "
              "Writes are rolled back after each run. `seq scan` lists relations read by a sequential scan.\n")
        table(["query", "plan", "seq scan", "exec ms", "wall p50", "wall p95", "n", "buffers hit/read"],
              [[r["name"], r["plan"], ", ".join(r["seq"]) or "none", f"{r['exec_ms']:.2f}", f"{r['p50']:.2f}", f"{r['p95']:.2f}", r["n"], f"{r['hit']}/{r['read']}"] for r in RESULTS])
        print(f"contest_proctor_counts on {n_events} events: ONE value of {counts_size[0]:,} characters ({counts_size[0] / 1024:.0f} KiB as text) for {counts_size[1]:,} attempts / {counts_size[2]:,} (attempt, type) pairs "
              f"(the table-returning draft was {counts_size[2]:,} rows, cut to 1000 by PostgREST).\n")
        print(f"Teacher live panel, every events page in a row ({n_pages} pages x 1000 rows): {full_scan_ms:.0f} ms (the backend does this once per 3 s per open teacher tab).\n")
        bad = [r["name"] for r in RESULTS if r["per_attempt"] and ("contest_attempts" in r["seq"] or "contest_proctor_events" in r["seq"])]
        print(f"**Per-attempt queries that seq-scan contest_attempts / contest_proctor_events: {len(bad)}** {bad if bad else ''}\n")

        # ---- 4. concurrency -----------------------------------------------------------------------------------------------
        def worker(items, lat, errs, kind):
            c = psycopg.connect(uri, autocommit=True)
            for it in items:
                t = time.perf_counter()
                try:
                    if kind == "save":
                        r = c.execute("select public.contest_save_progress_v2(%s, %s, %s, %s::jsonb, %s, %s::jsonb, %s)", it).fetchone()[0]
                        assert r.get("ok"), r
                    else:
                        c.execute("select public.contest_bump_attempts(%s)", it).fetchone()
                except Exception as e:
                    errs.append(str(e)[:80])
                lat.append((time.perf_counter() - t) * 1000)
            c.close()

        def run_threads(kind, per_thread_items, threads=16):
            lat, errs = [], []
            ths = [threading.Thread(target=worker, args=(per_thread_items[i], lat, errs, kind)) for i in range(threads)]
            t0 = time.perf_counter()
            [t.start() for t in ths]
            [t.join() for t in ths]
            wall = time.perf_counter() - t0
            return len(lat) / wall, statistics.median(lat), pct(lat, 95), pct(lat, 99), len(errs)

        all_atts = [(r[0], r[1], r[2]) for r in conn.execute("select id::text, student_id::text, 'token-' || substr(student_name, 9) from contest_attempts where contest_id = %s", (C1,)).fetchall()]
        conn.execute("select pg_stat_reset_single_table_counters('contest_attempts'::regclass)")
        size0 = conn.execute("select pg_total_relation_size('contest_attempts')").fetchone()[0]
        rounds = 1 if a.quick else 3
        items = [[(C1, x[0], x[1], prog, 0, Jsonb([]), x[2]) for _ in range(rounds) for x in all_atts[i::16]] for i in range(16)]
        rps, p50, p95, p99, errs = run_threads("save", items)
        time.sleep(1.5)
        st = conn.execute("select n_tup_upd, n_tup_hot_upd, n_dead_tup from pg_stat_user_tables where relname = 'contest_attempts'").fetchone()
        size1 = conn.execute("select pg_total_relation_size('contest_attempts')").fetchone()[0]
        bumps = [[(C1,)] * 200 for _ in range(16)]
        b_rps, b_p50, b_p95, b_p99, b_errs = run_threads("bump", bumps)
        print("## Concurrency (16 connections, local socket)\n")
        table(["test", "calls", "calls/s", "p50 ms", "p95 ms", "p99 ms", "errors"],
              [[f"progress v2 (distinct attempts, {rounds} round(s) over {len(all_atts)})", rounds * len(all_atts), f"{rps:.0f}", f"{p50:.1f}", f"{p95:.1f}", f"{p99:.1f}", errs],
               ["bump total_attempts (one hot row)", 16 * 200, f"{b_rps:.0f}", f"{b_p50:.1f}", f"{b_p95:.1f}", f"{b_p99:.1f}", b_errs]])
        print(f"Update churn after {st[0]} progress updates: HOT updates {st[1]} ({100 * st[1] / max(1, st[0]):.0f} %), dead tuples {st[2]}, "
              f"contest_attempts total size {size0 / 1e6:.1f} MB -> {size1 / 1e6:.1f} MB (before any vacuum). "
              f"A real 60-minute contest saving every 30 s is {120} saves per student = {120 * N} updates for {N} students.\n")
        conn.close()
        srv.cleanup()


main()

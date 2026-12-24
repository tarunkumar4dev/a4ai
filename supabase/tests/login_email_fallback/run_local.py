"""
Local test run for 69_login_email_fallback.sql on a throw-away Postgres 16 (never the live DB).
    python -m pip install pgserver          # Postgres 16 binaries, no Docker (same as supabase/tests/upload_flow)
    python supabase/tests/login_email_fallback/run_local.py
Builds: the upload_flow Supabase stub → 08_whatsapp_otp.sql (the live WhatsApp limiter) → 69 (twice: re-run must be
safe) → 69_login_email_fallback_test.sql (SQL assertions) → 69 rollback → 69 again. Then the same with
27_otp_limit_5_per_day.sql applied, so the email limit follows whichever WhatsApp limiter is live.
The cluster lives in a temp folder and is deleted at the end.
"""

import pathlib
import subprocess
import sys
import tempfile

import pgserver

HERE = pathlib.Path(__file__).resolve().parent
MIGRATIONS = HERE.parent.parent / "migrations"
STUB = HERE.parent / "upload_flow" / "00_supabase_stub.sql"
PSQL = pathlib.Path(pgserver.__file__).parent / "pginstall" / "bin" / "psql"

M08 = MIGRATIONS / "08_whatsapp_otp.sql"
M27 = MIGRATIONS / "27_otp_limit_5_per_day.sql"
M69 = MIGRATIONS / "69_login_email_fallback.sql"
R69 = MIGRATIONS / "69_login_email_fallback_rollback.sql"
TEST = HERE / "69_login_email_fallback_test.sql"

# 27 changes the WhatsApp limiter to 20 s / 5 a day: the email check must follow it
TEST_27 = """
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.99"}', false);
do $$
declare r jsonb;
begin
  r := public.a4_email_otp_check('twenty@example.com');
  assert (r ->> 'allowed')::boolean, format('first: %s', r);
  r := public.a4_email_otp_check('twenty@example.com');
  assert r ->> 'reason' = 'too_soon' and (r ->> 'retry_after_sec')::int <= 20, format('27 gap is 20 s: %s', r);
end $$;
select 'email limit follows migration 27' as result;
"""


def run(uri: str, path: pathlib.Path = None, sql: str = None) -> str:
    args = [str(PSQL), "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", uri]
    args += ["-f", str(path)] if path else ["-c", sql]
    r = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f"FAILED: {path.name if path else sql[:60]}")
    return r.stdout


def main() -> None:
    for with_27 in (False, True):
        data = tempfile.mkdtemp(prefix="a4pg_login_")
        srv = pgserver.get_server(data, cleanup_mode="delete")
        try:
            uri = srv.get_uri()
            for f in [STUB, M08] + ([M27] if with_27 else []) + [M69, M69, TEST, R69, M69]:
                out = run(uri, f)
                for line in out.splitlines():
                    if "passed" in line:
                        print(line.strip())
            if with_27:
                print(next(l.strip() for l in run(uri, sql=TEST_27).splitlines() if "follows" in l))
        finally:
            srv.cleanup()
    print("OK")


if __name__ == "__main__":
    sys.exit(main())

-- 44_ai_events_telemetry.sql — durable, queryable record of every paid AI paper/verify outcome.
--
-- Why: per-paper AI usage is written as a log line (app/core/usage_log.py log_usage) and, for DELIVERED
-- papers only, onto tests.request_payload.ai_usage. Failed attempts and verify passes live only in logs,
-- which age out on the serverless host → no durable, queryable history of cost / failure / retries.
--
-- This adds an append-only event table written by the backend (service_role) through the single function
-- every outcome already calls (log_usage). Additive: it does NOT touch tests / ncert_* / any existing table,
-- and tests.request_payload.ai_usage is unchanged. Ids + token counts only — never prompts, question text or
-- any student PII. Safe to re-run. Rollback: 44_ai_events_telemetry_rollback.sql.

begin;

create table if not exists public.ai_events (
  id             bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),
  feature        text not null,                 -- 'paper' | 'paper_cbse' | 'paper_verify'
  outcome        text not null,                 -- 'ok' | 'failed'
  user_id        uuid,                          -- NO fk: a telemetry insert must never be blocked or cascade-deleted
  institute_id   uuid,
  request_id     text,                          -- the paper's test_id, for joining to tests.id (NULL for worksheet events)
  calls          integer not null default 0,
  input_tokens   integer not null default 0,
  output_tokens  integer not null default 0,    -- includes thinking tokens (usage_log already folds them in)
  extra_attempts integer not null default 0,    -- retries + fallbacks spent (PAID_EXTRA_BUDGET)
  est_cost_usd   numeric(12,6),
  models         jsonb not null default '{}'::jsonb
);

create index if not exists ai_events_created_idx         on public.ai_events (created_at);
create index if not exists ai_events_feature_created_idx on public.ai_events (feature, created_at);
create index if not exists ai_events_institute_idx       on public.ai_events (institute_id, created_at);
-- Append-only event log: NO unique constraint. Papers can't duplicate (fresh test_id per request + one
-- log per outcome), and a paper can legitimately be verified more than once (api_cache is per-instance,
-- 6 h TTL) — each real verify pass must be recorded, not silently dropped. This index is for joins/lookups
-- by the paper's test_id only.
create index if not exists ai_events_request_idx
  on public.ai_events (request_id) where request_id is not null;

alter table public.ai_events enable row level security;
-- service_role bypasses RLS; no policies + revoked grants = no anon/authenticated access at all.
revoke all on public.ai_events from anon, authenticated;

-- Retention: keep ~180 days. Run manually or via pg_cron if available; intentionally NOT scheduled here.
--   delete from public.ai_events where created_at < now() - interval '180 days';

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (read-only; every value should be true)
-- ════════════════════════════════════════════════════════════════════
-- select
--   (select relrowsecurity from pg_class where oid='public.ai_events'::regclass)         as rls_on,
--   not has_table_privilege('anon','public.ai_events','SELECT')                          as anon_no_read,
--   not has_table_privilege('authenticated','public.ai_events','INSERT')                 as app_no_write,
--   has_table_privilege('service_role','public.ai_events','INSERT')                      as backend_can_write;
--
-- Once rows exist, real cost/reliability reporting (replaces the §6/§7/§9 guesses):
--   select feature, outcome, count(*) papers,
--          round(avg(input_tokens))  avg_in, round(avg(output_tokens)) avg_out,
--          round(avg(extra_attempts),2) avg_retries, round(sum(est_cost_usd),2) total_usd
--     from public.ai_events
--    where created_at > now() - interval '30 days'
--    group by 1,2 order by 1,2;

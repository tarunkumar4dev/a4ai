-- Real checker cost per graded copy, per session, from checker_usage_events ONLY. Read-only (one SELECT).
--
--   npx supabase db query --remote --read-only -f supabase/reports/checker_cost_per_graded_copy.sql
--
-- Why this table and not check_jobs: check_jobs rows are deleted with their session or copy, so it
-- under-reports. The log has no foreign keys and keeps everything.
--
-- What can be trusted, and from when (change `since` below only forwards):
--   * grading and marking schemes: from 11 December 2026. Earlier rows repeated a job's running total on
--     every retry, so adding them up over-counts.
--   * advice and model answers: only from the moment migration 58 is applied. Before that they were refused
--     by the table. Put that moment in `advice_since` below. Left null, the first advice event ever recorded
--     is used instead, which errs on the side of `advice_recorded = false` for sessions started around then.
--   * a session is listed only if its FIRST event is on or after `since`, so no session is half counted.
--   * not included: shadow (dry-run) rows, and calls of a run that the platform killed before it could log.
--
-- graded copy = a copy with a successful 'copy' event (a re-check adds cost, not a copy).
-- rubric_per_copy = the session's marking-scheme spend spread over its graded copies.
with params as (
  select timestamptz '2026-12-11 00:00:00+05:30' as since,
         null::timestamptz as advice_since          -- e.g. timestamptz '2026-12-18 11:00+05:30' (when 58 was applied)
),
advice_start as (
  select coalesce(p.advice_since,
                  (select min(created_at) from public.checker_usage_events where kind in ('advice', 'solutions'))) as at
    from params p
),
whole_sessions as (
  select session_id from public.checker_usage_events, params
   where session_id is not null
   group by session_id, params.since
  having min(created_at) >= params.since
),
ev as (
  select e.* from public.checker_usage_events e, params
   where e.kind <> 'shadow' and e.created_at >= params.since
     and (e.session_id is null or e.session_id in (select session_id from whole_sessions))
),
per_session as (
  select session_id,
         min(created_at) as first_event,
         count(distinct coalesce(sheet_id, job_id)) filter (where kind = 'copy' and ok)      as copies_graded,
         count(distinct coalesce(sheet_id, job_id)) filter (where kind = 'copy')             as copies_attempted,
         count(distinct sheet_id) filter (where kind = 'advice' and ok)                      as copies_with_advice,
         coalesce(sum(est_cost_inr) filter (where kind in ('copy', 'chunk')), 0)             as grading_inr,
         coalesce(sum(est_cost_inr) filter (where kind = 'rubric'), 0)                       as rubric_inr,
         coalesce(sum(est_cost_inr) filter (where kind = 'solutions'), 0)                    as solutions_inr,
         coalesce(sum(est_cost_inr) filter (where kind = 'advice'), 0)                       as advice_inr,
         coalesce(sum(est_cost_inr), 0)                                                      as total_inr,
         coalesce(bool_and(created_at >= advice_start.at), false)                            as advice_recorded
    from ev, advice_start
   group by session_id
),
all_rows as (
  select 1 as ord, coalesce(session_id::text, '(no check session: assignment-link copies)') as session,
         first_event, copies_graded, copies_attempted, copies_with_advice,
         grading_inr, rubric_inr, solutions_inr, advice_inr, total_inr, advice_recorded
    from per_session
  union all
  select 2, 'ALL SESSIONS', min(first_event), sum(copies_graded), sum(copies_attempted), sum(copies_with_advice),
         sum(grading_inr), sum(rubric_inr), sum(solutions_inr), sum(advice_inr), sum(total_inr),
         bool_and(advice_recorded)
    from per_session
)
select session,
       to_char(first_event at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') as first_event_ist,
       copies_graded, copies_attempted, copies_with_advice,
       round(grading_inr, 2) as grading_inr, round(rubric_inr, 2) as rubric_inr,
       round(solutions_inr, 2) as solutions_inr, round(advice_inr, 2) as advice_inr, round(total_inr, 2) as total_inr,
       round(grading_inr / nullif(copies_graded, 0), 3) as grading_per_copy,
       round(rubric_inr / nullif(copies_graded, 0), 3) as rubric_per_copy,
       round((advice_inr + solutions_inr) / nullif(copies_graded, 0), 3) as advice_and_solutions_per_copy,
       round(total_inr / nullif(copies_graded, 0), 3) as all_in_per_copy,
       advice_recorded
  from all_rows
 order by ord, first_event;

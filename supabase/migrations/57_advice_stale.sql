-- 57 — advice that no longer matches the marks is marked stale, so the next download rebuilds it.
--
-- Advice (the per-question fixes, the concept names, the study plan) is written FROM a copy's marks. Nothing
-- ever cleared it when the marks changed: a re-check, a teacher changing a question's marks, or giving a
-- question to the whole class (56) all rewrite check_sheets.ai_result, and request_advice kept answering
-- "ready" for the old text. On production 1 of 43 copies already has advice older than its own marks.
--
-- Design, kept as small as it can be:
--   * a trigger on the ONE column that carries the marks. Every writer — the worker saving a re-check, the
--     marks-override endpoint, the leniency apply and its undo — changes ai_result with an ordinary UPDATE,
--     so one BEFORE UPDATE OF ai_result trigger covers all of them, and runs inside whichever transaction
--     they are already in. No call site has to remember to do it.
--   * it only changes a status. It queues nothing, so a copy nobody opens costs nothing: advice is rebuilt
--     when someone downloads the report and request_advice (54) is asked, exactly as for a copy with none.
--   * the old advice is kept on the row, never drawn: the client treats anything but 'ready' as "no advice".

-- 1) 'stale' is a status ---------------------------------------------------------------------------------
alter table public.check_sheets drop constraint if exists check_sheets_advice_status;
alter table public.check_sheets add constraint check_sheets_advice_status
  check (advice_status = any (array['none'::text, 'building'::text, 'ready'::text, 'failed'::text, 'stale'::text]));

comment on column public.check_sheets.advice_status is
  'none = not built yet; building = a job is on it; ready = built from the marks the copy has now; '
  'failed = the build failed; stale = built, but the marks changed since (57). Only ''ready'' advice is drawn '
  'on a report. request_advice rebuilds none, failed and stale.';

-- 2) the trigger -----------------------------------------------------------------------------------------
-- A plain trigger function, deliberately NOT security definer: it only edits NEW. It fires only when
-- ai_result really changed (jsonb comparison is by value), so re-saving an identical result, changing a
-- name, or adding grace marks leaves the advice alone.
create or replace function public.a4_check_sheet_advice_stale()
returns trigger language plpgsql as $$
begin
  if new.advice is not null and new.advice_status = 'ready' then
    new.advice_status := 'stale';
  end if;
  -- 'building' is not handled here: a build already running was started from the old marks, and the
  -- worker that finishes it checks the marks again before calling its advice ready (save_advice).
  return new;
end $$;

-- Named so it fires before check_sheets_derive / check_sheets_final and the z_auto_queue_advice trigger,
-- none of which touch an existing advice status, so the order is not load-bearing — but it is explicit.
drop trigger if exists check_sheets_advice_stale on public.check_sheets;
create trigger check_sheets_advice_stale
  before update of ai_result on public.check_sheets
  for each row
  when (new.ai_result is distinct from old.ai_result)
  execute function public.a4_check_sheet_advice_stale();

-- 3) request_advice: stale is asked for like none --------------------------------------------------------
-- Same function as 54 with one real change. The advice job remembers it has finished in its checkpoint
-- ({"advised": true}) and, if it is queued again, trusts that and just flips the copy back to 'ready'.
-- For a stale copy that would put the OLD advice straight back. So when the job is re-queued its checkpoint
-- is cleared and it builds again from the current marks.
create or replace function public.request_advice(p_sheet_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  sh check_sheets%rowtype;
  s  check_sessions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into sh from check_sheets where id = p_sheet_id and teacher_id = auth.uid() for update;
  if not found then
    raise exception 'Copy not found.' using errcode = 'P0002';
  end if;
  select * into s from check_sessions where id = sh.session_id;
  if not found or s.report_level <> 'advanced' then
    raise exception 'This check is not an advanced check.' using errcode = '22023';
  end if;
  if sh.status not in ('checked', 'approved') or sh.ai_result is null then
    raise exception 'This copy has not been checked yet.' using errcode = '22023';
  end if;

  -- built from the marks the copy has now, or already on its way: nothing to pay for twice.
  -- 'none', 'failed' and 'stale' all fall through and are built.
  if sh.advice is not null and sh.advice_status = 'ready' then
    return jsonb_build_object('status', 'ready');
  end if;
  if sh.advice_status = 'building' then
    return jsonb_build_object('status', 'building');
  end if;

  -- model answers first: the advice job parks itself until they are ready
  if s.rubric_status = 'ready' and s.rubric is not null
     and s.solutions_status in ('none', 'failed') then
    insert into check_jobs (kind, teacher_id, session_id, idempotency_key)
    values ('solutions', s.teacher_id, s.id, 'solutions:' || s.id)
    on conflict (idempotency_key) do update
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, updated_at = now()
     where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');
    update check_sessions set solutions_status = 'building', updated_at = now() where id = s.id;
  end if;

  insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
  values ('advice', sh.teacher_id, sh.session_id, sh.id, 'advice:' || sh.id)
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
         finished_at = null, last_error_code = null, error = null, updated_at = now(),
         checkpoint = '{}'::jsonb          -- NEW: forget "advised", or the old advice is put straight back
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  update check_sheets set advice_status = 'building', updated_at = now() where id = sh.id;

  perform public.a4_checker_kick();
  return jsonb_build_object('status', 'building');
end $$;

revoke all on function public.request_advice(uuid) from public;
grant execute on function public.request_advice(uuid) to authenticated;

-- 4) backfill (optional — delete this block to leave existing copies as they are) -------------------------
-- A copy whose advice was graded BEFORE its current marks can only be one that was re-checked afterwards.
-- On production that is a single copy today. Status only: nothing is regenerated and nothing is queued,
-- so it costs nothing unless someone downloads that report.
update public.check_sheets
   set advice_status = 'stale'
 where advice is not null
   and advice_status = 'ready'
   and checked_at is not null
   and advice ->> 'graded_at' is not null
   and (advice ->> 'graded_at')::timestamptz < checked_at - interval '5 seconds';

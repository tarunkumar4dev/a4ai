-- 46_check_copies_background.sql — "Check Copies" runs on the server queue, not in the teacher's browser.
--
-- Before: the browser called the backend for the marking scheme (teacher waited on a spinner, often 1-3 min) and ran
-- the copy checks itself (3 at a time); closing the tab stopped everything. Now both are check_jobs rows, run by the
-- same worker as assignment-link copies (18_upload_flow: pg_net kick on insert + pg_cron sweep every minute):
--   * request_check_rubric(session, force)  queues the marking-scheme job of a Check Copies session (no wait).
--   * enqueue_check_sheets(sheet_ids)       queues one job per copy. A copy whose scheme is not ready waits for it
--                                           (no retry used) and is checked as soon as it is.
--   * trigger a4_check_job_direct_sync      a job that ends failed (worker, or the sweep after timeouts) shows on the
--                                           copy / session as failed with its reason, so nothing stays "checking".
-- Assignment-link copies (submission_id set) and their rubric jobs (checkpoint.assignment_id) are not touched.
--
-- Additive except the check_jobs_kind_refs constraint (a session's scheme job has no sheet yet).
-- Needs 12, 18, 26 (failed_retryable / retry_rounds). Rollback: 46_check_copies_background_rollback.sql.
-- Live bodies checked read-only on 5 Dec 2026 (constraints, triggers, cron a4-checker-sweep, pg_net 0.14).

begin;

-- ── 1. A 'check' job may have no sheet when it builds a marking scheme (checkpoint.stage = 'rubric') ──
alter table public.check_jobs drop constraint if exists check_jobs_kind_refs;
alter table public.check_jobs add constraint check_jobs_kind_refs check (
     (kind = 'check'      and teacher_id is not null and session_id is not null
                          and (sheet_id is not null or checkpoint ->> 'stage' = 'rubric'))
  or (kind = 'export_zip' and teacher_id is not null and session_id is not null)
  or (kind = 'retention'  and teacher_id is null and session_id is null and sheet_id is null and submission_id is null));

create index if not exists check_jobs_session_idx on public.check_jobs (session_id) where session_id is not null;

-- ── 2. Marking scheme of a Check Copies session → one job (idempotency key srubric:<session>) ──
create or replace function public.request_check_rubric(p_session_id uuid, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  s          check_sessions%rowtype;
  v_reopened int := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into s from check_sessions where id = p_session_id and teacher_id = auth.uid() for update;
  if not found then
    raise exception 'Check not found.' using errcode = 'P0002';
  end if;
  if s.assignment_id is not null then
    raise exception 'This check belongs to an assignment link.' using errcode = '22023';
  end if;
  if s.source = 'test' and s.test_id is null then
    raise exception 'This check has no test.' using errcode = '22023';
  end if;
  if s.source = 'upload' and coalesce(cardinality(s.qp_paths), 0) = 0 then
    raise exception 'Upload the question paper first.' using errcode = '22023';
  end if;
  if s.rubric_status = 'ready' and s.rubric is not null and not coalesce(p_force, false) then
    return jsonb_build_object('status', 'ready');
  end if;

  update check_sessions set rubric_status = 'building', rubric_error = null, updated_at = now() where id = s.id;

  -- one job per session: a finished / failed one is opened again, a queued or running one is left as it is
  insert into check_jobs (kind, teacher_id, session_id, idempotency_key, checkpoint)
  values ('check', s.teacher_id, s.id, 'srubric:' || s.id, jsonb_build_object('stage', 'rubric', 'source', 'session'))
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null, finished_at = null,
         last_error_code = null, error = null, checkpoint = excluded.checkpoint, updated_at = now()
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  -- copies that failed only because the scheme failed (KEY_MISSING) wait for the new one
  with r as (
    update check_jobs j
       set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null,
           finished_at = null, last_error_code = null, error = null, checkpoint = null, updated_at = now()
     where j.session_id = s.id and j.kind = 'check' and j.submission_id is null and j.sheet_id is not null
       and coalesce(j.checkpoint ->> 'stage', '') <> 'rubric' and not coalesce(j.checkpoint ? 'parent', false)
       and j.state = 'failed' and j.last_error_code = 'KEY_MISSING'
    returning j.sheet_id)
  update check_sheets sh set status = 'checking', error = null, updated_at = now()
    from r where sh.id = r.sheet_id and sh.status = 'failed';
  get diagnostics v_reopened = row_count;

  perform public.a4_checker_kick();
  return jsonb_build_object('status', 'building', 'reopened', v_reopened);
end $$;

-- ── 3. Copies → one job each (idempotency key copy:<sheet>) ──
create or replace function public.enqueue_check_sheets(p_sheet_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_ids uuid[];
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_sheet_ids), 0) = 0 then
    return jsonb_build_object('queued', 0);
  end if;
  if cardinality(p_sheet_ids) > 200 then
    raise exception 'At most 200 copies at a time.' using errcode = '22023';
  end if;

  -- only the caller's own copies, of their own Check Copies sessions, with pages ("Check again" may re-check an
  -- approved one: with 47 every checked copy is approved at once)
  select coalesce(array_agg(sh.id), '{}') into v_ids
    from check_sheets sh join check_sessions ss on ss.id = sh.session_id
   where sh.id = any(p_sheet_ids) and sh.teacher_id = auth.uid() and ss.teacher_id = auth.uid()
     and ss.assignment_id is null and sh.submission_id is null
     and cardinality(sh.pages) > 0 and sh.status in ('uploaded', 'failed', 'checking', 'checked', 'approved');
  if cardinality(v_ids) = 0 then
    return jsonb_build_object('queued', 0);
  end if;

  update check_sheets set status = 'checking', error = null, updated_at = now()
   where id = any(v_ids) and status <> 'checking';

  -- a done / failed job is opened again with no checkpoint (so it grades again); an active one is left as it is
  insert into check_jobs (kind, teacher_id, session_id, sheet_id, idempotency_key)
  select 'check', sh.teacher_id, sh.session_id, sh.id, 'copy:' || sh.id
    from check_sheets sh where sh.id = any(v_ids)
  on conflict (idempotency_key) do update
     set state = 'queued', retries = 0, retry_rounds = 0, next_run_at = now(), locked_at = null, finished_at = null,
         last_error_code = null, error = null, checkpoint = null, updated_at = now()
   where check_jobs.state in ('done', 'failed', 'cancelled', 'failed_retryable');

  -- the insert trigger kicks once; a few more so several copies start in parallel (the claim caps running jobs)
  perform public.a4_checker_kick() from generate_series(1, least(cardinality(v_ids), 5) - 1);
  return jsonb_build_object('queued', cardinality(v_ids));
end $$;

-- ── 4. A Check Copies job that ends failed → its copy / session says so (the worker does too; the sweep does not) ──
create or replace function public.a4_check_job_direct_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'check' or new.submission_id is not null or new.state is not distinct from old.state
     or new.state not in ('failed', 'cancelled') then
    return null;
  end if;
  if new.checkpoint ->> 'stage' = 'rubric' then
    if coalesce(new.checkpoint ->> 'assignment_id', '') = '' then        -- a session's scheme, not an assignment's
      update check_sessions
         set rubric_status = 'failed', updated_at = now(),
             rubric_error = coalesce(new.error, 'Could not prepare the marking scheme. Please try again.')
       where id = new.session_id and assignment_id is null and rubric_status <> 'ready';
    end if;
    return null;
  end if;
  if new.sheet_id is null or coalesce(new.checkpoint ? 'parent', false) then   -- chunks of assignment copies
    return null;
  end if;
  update check_sheets
     set status = 'failed', error = coalesce(new.error, 'Not checked. Tap Retry.'), updated_at = now()
   where id = new.sheet_id and submission_id is null and status = 'checking';
  return null;
end $$;

drop trigger if exists check_jobs_direct_sync on public.check_jobs;
create trigger check_jobs_direct_sync
  after update of state on public.check_jobs
  for each row execute function public.a4_check_job_direct_sync();

-- ── 5. Grants ──
revoke all on function public.request_check_rubric(uuid, boolean) from public, anon;
revoke all on function public.enqueue_check_sheets(uuid[]) from public, anon;
revoke all on function public.a4_check_job_direct_sync() from public, anon, authenticated;
grant execute on function public.request_check_rubric(uuid, boolean) to authenticated;
grant execute on function public.enqueue_check_sheets(uuid[]) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (run after; every row must say true)
-- ════════════════════════════════════════════════════════════════════
-- select 'kind_refs allows rubric jobs', pg_get_constraintdef(oid) like '%rubric%'
--   from pg_constraint where conname = 'check_jobs_kind_refs'
-- union all select 'request_check_rubric', exists (select 1 from pg_proc where proname = 'request_check_rubric')
-- union all select 'enqueue_check_sheets', exists (select 1 from pg_proc where proname = 'enqueue_check_sheets')
-- union all select 'direct sync trigger', exists (select 1 from pg_trigger where tgname = 'check_jobs_direct_sync')
-- union all select 'anon cannot enqueue', not has_function_privilege('anon', 'public.enqueue_check_sheets(uuid[])', 'execute')
-- union all select 'teachers can enqueue', has_function_privilege('authenticated', 'public.enqueue_check_sheets(uuid[])', 'execute')
-- union all select 'sweep still scheduled', exists (select 1 from cron.job where jobname = 'a4-checker-sweep');

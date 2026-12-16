-- 55 — a copy that could not be graded safely is never published on its own.
--
-- On 15 Dec a copy was sent to a parent at 0 out of 86. Its five graded pages held the printed question
-- paper and its answer key, not a student's answers; the model said so in its own remark. Nothing acted on
-- that, for two reasons, and both are fixed here and in portal_result.py:
--
--   1. review() skipped every unattempted answer before it could raise a reason, so `empty_answer` had
--      stopped being set anywhere and the copy was stored with no review reason and no confidence.
--   2. a4_check_sheet_final() promoted EVERY 'checked' copy to 'approved' with no gate at all.
--
-- Three more copies went the same way (5, 14 and 15 Dec). This migration adds the gate:
-- check_sheets.review_blocked holds a copy at 'checked' until an authorised teacher approves it.
--
-- Historical rows are untouched: the column defaults to false, so every copy already approved stays
-- approved with the marks it has. Nothing is regraded.

alter table public.check_sheets
  add column if not exists review_blocked boolean not null default false;

comment on column public.check_sheets.review_blocked is
  'Set by the checker when a structured signal says this copy may not be gradeable (no answer found '
  'anywhere, pages that carry writing but no answers, pages that never reached the grader, a backup '
  'model, a bad scan). Holds the copy at status ''checked'' until approve_checked_copy() is called. '
  'The blocking reason codes are in ai_result.review.blocking; the policy lives in portal_result.BLOCKING.';

-- The teacher's "needs your eye" list, and nothing else, reads this.
create index if not exists check_sheets_review_blocked_idx
  on public.check_sheets (teacher_id, updated_at desc)
  where review_blocked;


-- ── the gate ─────────────────────────────────────────────────────────
-- Changes from the live version, which is otherwise copied verbatim:
--   · the auto-promotion to 'approved' now skips a blocked copy
--   · promoting a blocked copy by hand needs auth.uid() to match review_approved_by
--   · review_blocked cannot be switched off except by that same approval
--   · a new result, or a copy going back to pending/uploaded/checking, clears the stale approval
create or replace function public.a4_check_sheet_final()
returns trigger language plpgsql set search_path to 'public' as $function$
declare
  v_ai  numeric;
  v_cap numeric;
  v_approving boolean;
begin
  if new.submission_id is not null then          -- assignment-link copy: its own publish flow
    return new;
  end if;

  -- An approval is only an approval when it came through approve_checked_copy(), which sets this marker
  -- for the transaction. review_approved_by = auth.uid() is NOT enough on its own: a teacher could write
  -- that column themselves in a plain update and promote a held-back copy without ever seeing it. The
  -- marker cannot be set over PostgREST, which gives each request its own transaction and one statement.
  -- coalesce, because current_setting(..., true) is NULL when the marker was never set and `not NULL`
  -- would leave every guard below NULL, which a plpgsql IF treats as false — the guards would never fire.
  v_approving := coalesce(tg_op = 'UPDATE'
                          and current_setting('a4.approve_sheet', true) = new.id::text
                          and auth.uid() is not null
                          and new.review_approved_by = auth.uid(), false);

  -- A re-upload or a re-check makes an earlier approval stale: it was given for marks that no longer
  -- exist. Clearing it here is what stops a newly blocked result inheriting an approved state, and the
  -- companion trigger below drops the parent's link to the PDF that went with those marks.
  if tg_op = 'UPDATE'
     and (new.ai_result is distinct from old.ai_result
          or new.status in ('pending', 'uploaded', 'checking')) then
    new.review_approved_by := null;
    new.review_approved_at := null;
    new.published          := false;
    new.published_at       := null;
    if new.status in ('pending', 'uploaded', 'checking') then
      new.approved_at  := null;
      new.final_marks  := null;                 -- there is no current result to total
    end if;
  end if;

  -- review_blocked is the server's. The worker sets it with each new ai_result (service role, so
  -- v_approving is false there); a teacher clears it only through approve_checked_copy(). A plain client
  -- update that names the column cannot lower it.
  if tg_op = 'UPDATE' and old.review_blocked and not coalesce(new.review_blocked, false)
     and new.ai_result is not distinct from old.ai_result and not v_approving then
    new.review_blocked := true;
  end if;

  -- Promoting a copy that WAS held back (old.review_blocked, so clearing the flag in the same statement
  -- does not get round it) must carry a real approval. The worker can never satisfy this, which is the
  -- point: no automatic publication.
  if tg_op = 'UPDATE' and old.status = 'checked' and new.status = 'approved'
     and coalesce(old.review_blocked, false) then
    if not v_approving then
      raise exception 'This copy needs a teacher to look at it before it can be published.'
        using errcode = '42501';
    end if;
    new.review_approved_at := coalesce(new.review_approved_at, now());
  end if;

  if new.status = 'checked' and new.ai_result is not null
     and not coalesce(new.review_blocked, false) then
    new.status := 'approved';                   -- no manual approval needed: the result is final
    new.approved_at := now();
  end if;
  if new.status <> 'approved' or new.ai_result is null then
    return new;
  end if;
  new.approved_at := coalesce(new.approved_at, now());

  v_ai := coalesce((new.ai_result ->> 'teacher_total')::numeric, new.ai_marks,
                   (new.ai_result ->> 'total_marks_awarded')::numeric, 0);
  if new.max_marks is not null and new.max_marks > 0 and v_ai + new.grace_marks > new.max_marks then
    if tg_op = 'UPDATE' and new.grace_marks is distinct from old.grace_marks and auth.uid() is not null then
      v_cap := greatest(floor((new.max_marks - v_ai) * 2) / 2, 0);
      raise exception 'Grace marks can be at most % here (the total can''t go above %).', v_cap, new.max_marks
        using errcode = '22023';
    end if;
    new.grace_marks := greatest(floor((new.max_marks - v_ai) * 2) / 2, 0);   -- a re-check gave more marks
  end if;
  new.final_marks := v_ai + new.grace_marks;
  return new;
end $function$;


-- The trigger fired only on status, ai_result, ai_marks, max_marks, grace_marks and final_marks, so an
-- update that touched review_blocked ALONE did not run it at all and the flag could simply be switched
-- off. Caught by test_a_client_cannot_switch_the_flag_off; the column privileges below are the first line
-- of defence, this is the second.
drop trigger if exists check_sheets_final on public.check_sheets;
create trigger check_sheets_final
  before insert or update of status, ai_result, ai_marks, max_marks, grace_marks, final_marks,
                             review_blocked, review_approved_by
  on public.check_sheets
  for each row execute function public.a4_check_sheet_final();


-- ── stale parent links ───────────────────────────────────────────────
-- resolve_parent_pdf_link() checks only the token and its expiry, never the copy, so deleting the row is
-- the only way to take a shared /p/<token> back. A signed storage URL that was handed out directly would
-- live to its expiry, but parents are only ever given the /p/ link.
create or replace function public.a4_check_sheet_revoke_links()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  delete from public.parent_pdf_links where sheet_id = new.id;
  return null;
end $function$;

revoke all on function public.a4_check_sheet_revoke_links() from public, anon, authenticated;

drop trigger if exists check_sheets_revoke_links on public.check_sheets;
create trigger check_sheets_revoke_links
  after update of status, ai_result on public.check_sheets
  for each row
  when (new.ai_result is distinct from old.ai_result
        or new.status in ('pending', 'uploaded', 'checking'))
  execute function public.a4_check_sheet_revoke_links();


-- ── publication gate, server side ────────────────────────────────────
-- Same body as the live version with one added predicate, so a blocked copy cannot be handed a link
-- even if a client skips the checks in parentCopy.ts.
create or replace function public.create_parent_pdf_link(p_sheet uuid, p_name text, p_signature text)
returns text language plpgsql security definer set search_path to '' as $function$
declare v_path text; v_token text;
begin
  if p_name is null or p_name !~ '^parent_[a-f0-9]{64}[.]pdf$'
    or p_signature is null or length(p_signature) > 4096 or p_signature !~ '^[a-zA-Z0-9._-]+$'
  then raise exception 'Invalid PDF'; end if;
  select sh.teacher_id || '/' || sh.session_id || '/' || sh.id || '/rendered/' || p_name into v_path
  from public.check_sheets sh join public.check_sessions s on s.id = sh.session_id
  where sh.id = p_sheet and sh.teacher_id = auth.uid() and s.teacher_id = auth.uid()
    and sh.status in ('approved','checked') and sh.review_blocked = false
    and sh.submission_id is null and s.assignment_id is null
    and (s.rubric->>'document_type') is distinct from 'assignment'
    and (sh.student_id is null or public.a4_can_view_student(sh.student_id));
  if v_path is null or not exists (select 1 from storage.objects where bucket_id='answer-sheets' and name=v_path)
  then raise exception 'PDF unavailable'; end if;
  delete from public.parent_pdf_links where token in
    (select token from public.parent_pdf_links where expires_at <= now() order by expires_at limit 50);
  insert into public.parent_pdf_links(sheet_id,path,signature) values (p_sheet,v_path,p_signature)
    returning token into v_token;
  return v_token;
end $function$;


-- ── the one authorised way to approve a blocked copy ─────────────────
create or replace function public.approve_checked_copy(p_sheet_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $function$
declare v_status text;
begin
  -- Ownership of BOTH the copy and its session, and `for update` so two tabs cannot approve at once.
  select sh.status into v_status
    from public.check_sheets sh
    join public.check_sessions s on s.id = sh.session_id
   where sh.id = p_sheet_id
     and sh.teacher_id = auth.uid()
     and s.teacher_id = auth.uid()
     and sh.submission_id is null
   for update of sh;
  if not found then
    raise exception 'Copy not found.' using errcode = '42501';
  end if;
  if v_status <> 'checked' then          -- already approved, or has no result yet: the only legal source state
    return jsonb_build_object('status', v_status, 'changed', false);
  end if;

  -- Tells a4_check_sheet_final() that this update really is the approval. Transaction-local, so it is
  -- gone the moment this call ends and no other statement can inherit it.
  perform set_config('a4.approve_sheet', p_sheet_id::text, true);
  update public.check_sheets
     set review_approved_by = auth.uid(), review_approved_at = now(),
         review_blocked = false, status = 'approved', updated_at = now()
   where id = p_sheet_id;
  return jsonb_build_object('status', 'approved', 'changed', true);
end $function$;

revoke all on function public.approve_checked_copy(uuid) from public, anon;
grant execute on function public.approve_checked_copy(uuid) to authenticated;


-- ── the result columns stop being client-writable ────────────────────
-- `authenticated` holds a table-level UPDATE (relacl authenticated=arwdDxt), which covers every column;
-- a column-level REVOKE cannot carve an exception out of it. So the table grant goes and the columns the
-- app actually writes are granted back. Verified against every check_sheets update in the frontend:
-- CheckSessionView.tsx:373 (student_name, roll_no), :1229 and :1243 (pages, status, updated_at) and
-- copyCheckerApi.ts:242 (grace_marks, updated_at). student_id is granted too — it is not a result column.
-- INSERT is untouched, as is service_role.
revoke update on public.check_sheets from authenticated;
grant update (pages, status, student_name, roll_no, grace_marks, student_id, updated_at)
  on public.check_sheets to authenticated;

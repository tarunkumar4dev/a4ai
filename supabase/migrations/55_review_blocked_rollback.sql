-- Rollback of 55 — back to the behaviour before the review gate.
--
-- After this, every 'checked' copy is auto-promoted to 'approved' again with no gate, which is the
-- behaviour that published four zero-mark copies (5, 13, 14 and 15 Dec). Roll back only to recover from a
-- problem the gate itself caused, and re-apply once it is understood.
--
-- Nothing in here touches marks, ai_result or any historical row.

-- ── the gate goes ────────────────────────────────────────────────────
-- Restored verbatim from the live definition captured before 55 was written.
create or replace function public.a4_check_sheet_final()
returns trigger language plpgsql set search_path to 'public' as $function$
declare
  v_ai  numeric;
  v_cap numeric;
begin
  if new.submission_id is not null then          -- assignment-link copy: its own publish flow
    return new;
  end if;
  if new.status = 'checked' and new.ai_result is not null then
    new.status := 'approved';                     -- no manual approval: the result is final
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

-- ── stale-link trigger goes ──────────────────────────────────────────
drop trigger if exists check_sheets_revoke_links on public.check_sheets;
drop function if exists public.a4_check_sheet_revoke_links();

-- ── publication gate goes (predicate removed, body otherwise identical) ──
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
    and sh.status in ('approved','checked') and sh.submission_id is null and s.assignment_id is null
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

-- ── approval RPC goes ────────────────────────────────────────────────
drop function if exists public.approve_checked_copy(uuid);

-- ── the table-level UPDATE grant comes back ──────────────────────────
-- Back to relacl authenticated=arwdDxt: the column grants 55 handed out are dropped first so the
-- privileges end up exactly as they were, not as a table grant plus leftovers.
revoke update on public.check_sheets from authenticated;
grant update on public.check_sheets to authenticated;

-- ── the trigger's column list goes back to what 47 left ──────────────
-- Before the column is dropped, or the trigger would still name it.
drop trigger if exists check_sheets_final on public.check_sheets;
create trigger check_sheets_final
  before insert or update of status, ai_result, ai_marks, max_marks, grace_marks, final_marks
  on public.check_sheets
  for each row execute function public.a4_check_sheet_final();

-- ── column goes last (nothing reads it now) ──────────────────────────
drop index if exists public.check_sheets_review_blocked_idx;
alter table public.check_sheets drop column if exists review_blocked;

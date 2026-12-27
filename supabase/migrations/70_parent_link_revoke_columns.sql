-- 70: a parent's /p/ link also dies when the marks, the name or the roll number on the copy change after it was
-- shared, and the teacher is told to send the copy again.
--
-- Needs 52 (parent_pdf_links, create_parent_pdf_link) and 55 (check_sheets_revoke_links, the review gate in
-- create_parent_pdf_link). Both are live. Independent of 67 / 68 / 69: any order. Rollback:
-- 70_parent_link_revoke_columns_rollback.sql (back to 55 exactly).
--
-- Before: the trigger fired only when ai_result changed or a re-check started. grace_marks, student_name and
-- roll_no are columns of their own, so after "Add grace marks" or a name fix the parent's link still opened the
-- old PDF with the old total (the file name is a hash of the marks, so a new send makes a new file, but the
-- old link was never taken back).
--
-- What changes:
--   1. The trigger also fires on ai_marks, max_marks, grace_marks, final_marks, student_id, student_name and
--      roll_no. `UPDATE OF` sees only the columns a statement SETS, not the ones a BEFORE trigger derives: an
--      update of ai_marks alone changes final_marks through check_sheets_final, so ai_marks and max_marks are
--      listed too. student_id: a copy moved to another student must not stay open to the first one's parent.
--   2. The trigger becomes BEFORE (it was AFTER), so it can mark the row itself in the same write. BEFORE
--      triggers run in name order: check_sheets_final runs first, so NEW.final_marks is already the new total
--      when this one compares it. No other trigger on check_sheets returns NULL, so a deleted link always goes
--      with a written row (and both roll back together on an error).
--   3. check_sheets.parent_link_revoked_at / parent_link_revoked_reason: set only when a link that still worked
--      was taken back (a copy that was never shared gets nothing to resend). Cleared by create_parent_pdf_link
--      when the teacher sends the copy again. Server-written only: `authenticated` has column UPDATE grants on
--      seven other columns since 55, and none are added here.

begin;

alter table public.check_sheets
  add column if not exists parent_link_revoked_at timestamptz,
  add column if not exists parent_link_revoked_reason text;

alter table public.check_sheets drop constraint if exists check_sheets_parent_link_revoked_reason;
alter table public.check_sheets add constraint check_sheets_parent_link_revoked_reason
  check (parent_link_revoked_reason is null or parent_link_revoked_reason in ('marks', 'student'));

comment on column public.check_sheets.parent_link_revoked_at is
  'When a parent link that still worked was taken back because the copy changed (marks, name, roll no, a re-check). '
  'Cleared when a new parent link is made. Written by triggers / create_parent_pdf_link only.';
comment on column public.check_sheets.parent_link_revoked_reason is
  'marks = the result or total changed (or a re-check); student = only the name, roll no or linked student changed.';


create or replace function public.a4_check_sheet_revoke_links()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_live   boolean;
  v_reason text;
begin
  v_reason := case
    when new.ai_result is distinct from old.ai_result
      or new.status in ('pending', 'uploaded', 'checking')
      or new.ai_marks is distinct from old.ai_marks
      or new.max_marks is distinct from old.max_marks
      or new.grace_marks is distinct from old.grace_marks
      or new.final_marks is distinct from old.final_marks then 'marks'
    else 'student' end;

  with gone as (delete from public.parent_pdf_links where sheet_id = new.id returning expires_at)
  select coalesce(bool_or(expires_at > now()), false) into v_live from gone;

  if v_live then
    new.parent_link_revoked_at := now();
    new.parent_link_revoked_reason := v_reason;
  elsif new.parent_link_revoked_at is not null and v_reason = 'marks' then
    new.parent_link_revoked_reason := 'marks';   -- still to resend, and now the marks changed too
  end if;
  return new;
end $function$;

revoke all on function public.a4_check_sheet_revoke_links() from public, anon, authenticated;

drop trigger if exists check_sheets_revoke_links on public.check_sheets;
create trigger check_sheets_revoke_links
  before update of status, ai_result, ai_marks, max_marks, grace_marks, final_marks, student_id, student_name, roll_no
  on public.check_sheets
  for each row
  when (new.ai_result is distinct from old.ai_result
        or new.status in ('pending', 'uploaded', 'checking')
        or new.ai_marks is distinct from old.ai_marks
        or new.max_marks is distinct from old.max_marks
        or new.grace_marks is distinct from old.grace_marks
        or new.final_marks is distinct from old.final_marks
        or new.student_id is distinct from old.student_id
        or new.student_name is distinct from old.student_name
        or new.roll_no is distinct from old.roll_no)
  execute function public.a4_check_sheet_revoke_links();


-- 55's body (live), plus the last statement before the insert: a new link clears "send again".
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
  -- sets only these two columns, so no check_sheets trigger runs (each lists the columns it fires on)
  update public.check_sheets set parent_link_revoked_at = null, parent_link_revoked_reason = null
    where id = p_sheet and parent_link_revoked_at is not null;
  insert into public.parent_pdf_links(sheet_id,path,signature) values (p_sheet,v_path,p_signature)
    returning token into v_token;
  return v_token;
end $function$;

revoke execute on function public.create_parent_pdf_link(uuid,text,text) from public, anon;
grant execute on function public.create_parent_pdf_link(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;

-- Verify (expect: true, false, false, t):
--   the trigger is BEFORE and lists grace_marks; a teacher cannot write the flag; anon cannot read links.
select pg_get_triggerdef(t.oid) like '%BEFORE UPDATE OF%grace_marks%' as trigger_ok,
       has_column_privilege('authenticated', 'public.check_sheets', 'parent_link_revoked_at', 'update') as teacher_can_write_flag,
       has_table_privilege('anon', 'public.parent_pdf_links', 'select') as anon_reads_links,
       has_column_privilege('authenticated', 'public.check_sheets', 'parent_link_revoked_at', 'select') as teacher_reads_flag
from pg_trigger t where t.tgname = 'check_sheets_revoke_links' and t.tgrelid = 'public.check_sheets'::regclass;

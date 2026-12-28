-- 75_parent_link_no_expiry.sql
-- Numbered 73 until the rebase (main has its own 73_*). Already applied to live under the old number: do not
-- expect a new effect from running it again (it is idempotent).
-- New parent links (/p/<token>) do not expire. No signed URL is stored for them: p.html asks the `parent-pdf`
-- Edge Function for a 60 s one on each tap, so deleting the row (a re-check, grace marks, a name change) closes
-- the link at once.
--
-- NO existing row is updated or deleted here. A link made before this keeps its expires_at and its stored 7-day
-- signed URL, opens as it did, and ends when it would have.
--
-- Needs 52 and 70. Run order: deploy the parent-pdf function → run this → deploy the frontend straight after
-- (a link made in between opens only once the frontend is out). Rollback: 75_parent_link_no_expiry_rollback.sql.
begin;

alter table public.parent_pdf_links alter column signature drop not null;
alter table public.parent_pdf_links alter column expires_at set default 'infinity';

-- 70's body. p_signature is now optional and ignored: a tab still running the old app must not be able to make a
-- link that stops working after 7 days.
create or replace function public.create_parent_pdf_link(p_sheet uuid, p_name text, p_signature text default null)
returns text language plpgsql security definer set search_path to '' as $function$
declare v_path text; v_token text;
begin
  if p_name is null or p_name !~ '^parent_[a-f0-9]{64}[.]pdf$' then raise exception 'Invalid PDF'; end if;
  select sh.teacher_id || '/' || sh.session_id || '/' || sh.id || '/rendered/' || p_name into v_path
  from public.check_sheets sh join public.check_sessions s on s.id = sh.session_id
  where sh.id = p_sheet and sh.teacher_id = auth.uid() and s.teacher_id = auth.uid()
    and sh.status in ('approved','checked') and sh.review_blocked = false
    and sh.submission_id is null and s.assignment_id is null
    and (s.rubric->>'document_type') is distinct from 'assignment'
    and (sh.student_id is null or public.a4_can_view_student(sh.student_id));
  if v_path is null or not exists (select 1 from storage.objects where bucket_id='answer-sheets' and name=v_path)
  then raise exception 'PDF unavailable'; end if;
  -- only rows already past their date; an 'infinity' row never matches
  delete from public.parent_pdf_links where token in
    (select token from public.parent_pdf_links where expires_at <= now() order by expires_at limit 50);
  -- sets only these two columns, so no check_sheets trigger runs (each lists the columns it fires on)
  update public.check_sheets set parent_link_revoked_at = null, parent_link_revoked_reason = null
    where id = p_sheet and parent_link_revoked_at is not null;
  insert into public.parent_pdf_links(sheet_id,path) values (p_sheet,v_path)
    returning token into v_token;
  return v_token;
end $function$;

revoke execute on function public.create_parent_pdf_link(uuid,text,text) from public, anon;
grant execute on function public.create_parent_pdf_link(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;

-- Verify (expect: 'infinity'::timestamp with time zone, YES, false, true, 0)
select (select column_default from information_schema.columns
         where table_schema='public' and table_name='parent_pdf_links' and column_name='expires_at') as expires_default,
       (select is_nullable from information_schema.columns
         where table_schema='public' and table_name='parent_pdf_links' and column_name='signature') as signature_nullable,
       has_function_privilege('anon','public.create_parent_pdf_link(uuid,text,text)','execute') as anon_can_create,
       has_table_privilege('service_role','public.parent_pdf_links','select') as function_can_read,
       (select count(*) from public.parent_pdf_links where expires_at = 'infinity') as new_links_so_far;

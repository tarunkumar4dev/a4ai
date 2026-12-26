-- Rollback of 70_parent_link_revoke_columns.sql: back to 55 exactly (AFTER trigger on status / ai_result only,
-- create_parent_pdf_link without the flag reset) and the two flag columns dropped. Parent links already deleted
-- stay deleted; links made after 70 keep working.

begin;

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

revoke execute on function public.create_parent_pdf_link(uuid,text,text) from public, anon;
grant execute on function public.create_parent_pdf_link(uuid,text,text) to authenticated;

alter table public.check_sheets drop constraint if exists check_sheets_parent_link_revoked_reason;
alter table public.check_sheets
  drop column if exists parent_link_revoked_at,
  drop column if exists parent_link_revoked_reason;

notify pgrst, 'reload schema';
commit;

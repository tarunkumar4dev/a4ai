-- Rollback of 75: links made from now on get 7 days and a stored signed URL again (70's function).
-- No row is updated or deleted. Links made while 75 was live keep 'infinity' and no signature, so KEEP the
-- parent-pdf function and the new p.html deployed or those links stop opening. The frontend must go back to the
-- version that sends p_signature. `signature` stays nullable because those rows have none.
begin;
alter table public.parent_pdf_links alter column expires_at set default now() + interval '7 days';

drop function if exists public.create_parent_pdf_link(uuid,text,text);
create function public.create_parent_pdf_link(p_sheet uuid, p_name text, p_signature text)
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

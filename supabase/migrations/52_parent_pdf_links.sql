-- Run before deploying /p/. The public RPC can resolve only a single opaque
-- capability. Never accept an arbitrary redirect URL or expose the link table.
begin;
create table if not exists public.parent_pdf_links (
  token text primary key default translate(encode(uuid_send(gen_random_uuid()),'base64'), '+/=', '-_'),
  sheet_id uuid not null references public.check_sheets(id) on delete cascade,
  path text not null,
  signature text not null,
  expires_at timestamptz not null default now() + interval '7 days'
);
alter table public.parent_pdf_links enable row level security;
revoke all on public.parent_pdf_links from public, anon, authenticated;
create index if not exists parent_pdf_links_sheet on public.parent_pdf_links(sheet_id);
create index if not exists parent_pdf_links_exp on public.parent_pdf_links(expires_at);

create or replace function public.create_parent_pdf_link(p_sheet uuid, p_name text, p_signature text)
returns text language plpgsql security definer set search_path = '' as $$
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
end $$;

create or replace function public.resolve_parent_pdf_link(p_token text)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('path',l.path,'signature',l.signature)
  from public.parent_pdf_links l
  where l.token = p_token and l.expires_at > now()
$$;
revoke execute on function public.create_parent_pdf_link(uuid,text,text) from public, anon;
grant execute on function public.create_parent_pdf_link(uuid,text,text) to authenticated;
revoke execute on function public.resolve_parent_pdf_link(text) from public;
grant execute on function public.resolve_parent_pdf_link(text) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
-- Verify: false, false, true
select has_table_privilege('anon','public.parent_pdf_links','select'),
  has_function_privilege('anon','public.create_parent_pdf_link(uuid,text,text)','execute'),
  has_function_privilege('anon','public.resolve_parent_pdf_link(text)','execute');

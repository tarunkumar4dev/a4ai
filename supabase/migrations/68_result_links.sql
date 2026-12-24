-- 68_result_links.sql — Phase 1 parent results from the TEACHER'S OWN WhatsApp (backend repo:
-- docs/whatsapp-parent-delivery.md, "Phase 1: teacher-number delivery"). Written 23 Dec 2026 as 66; renumbered to 68
-- on 24 Dec 2026 because main took 66 (66_roll_no_per_class) and feat/key-confirm took 67 (67_key_confirm).
-- Local test: supabase/tests/68_result_links_test.py (pgserver, never live) — not written yet (Phase 1 paused).
--
-- DEPENDENCY ORDER: needs 01 (a4_can_view_student), 12 (check_sessions / check_sheets), 52 (parent_pdf_links, left
-- untouched) and 55 (check_sheets.review_blocked) — all live as of 24 Dec 2026. Independent of 66 (roll no per class),
-- 67 (key confirm) and 69 (login email fallback): it can be applied before or after any of them; the number only keeps
-- the folder in the order the files were written.
--
-- WHAT IT ADDS (all new objects; 52_parent_pdf_links and its 7-day /p/ links are untouched and keep working)
--   result_links                — a4ai.in/r/<token> → the CURRENT marked copy of one checked sheet. The token is
--                                 random (122 bits, 22 chars) and carries no name, phone or id. One active link per
--                                 copy; 30-day expiry; the teacher can revoke it. The same row holds the send-queue
--                                 state, so the queue survives a reload or a device switch:
--                                   opened_*  = the teacher opened WhatsApp for this parent (NOT "sent": we cannot know)
--                                   viewed    = somebody opened the link (the backend records it, timestamps only)
--   parent_phone_confirmations  — a staff member confirmed "this is the parent's WhatsApp number" for one student.
--                                 It counts only while students.parent_phone still normalises to the same number,
--                                 so editing the number silently un-confirms it. students is NOT altered.
--   a4_parent_e164(text)        — the strict number normaliser (same rules as src/lib/parentNotify.ts parentE164).
--
-- WHO CALLS WHAT
--   teacher (authenticated): result_links_ensure, result_link_opened, result_link_revoke, result_link_confirm_name,
--                            confirm_parent_phone; reads parent_phone_confirmations through RLS
--   backend (service_role):  result_link_resolve, result_link_viewed (GET /r/<token>)
--   anon:                    nothing
--
-- HOW TO RUN: whole file in the SQL editor; the VERIFY block at the end must print (f, f, f, t, t).
-- Rollback: 68_result_links_rollback.sql.

begin;

-- ════════════════════════════════════════════════════════════════════
-- Tables
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.result_links (
  token              text primary key check (token ~ '^[A-Za-z0-9_-]{22}$'),
  sheet_id           uuid not null references public.check_sheets(id) on delete cascade,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null default now() + interval '30 days',
  revoked_at         timestamptz,                -- revoked by the teacher, or closed when an expired link is replaced
  first_viewed_at    timestamptz,
  last_viewed_at     timestamptz,
  view_count         int not null default 0,
  -- send-queue state
  opened_at          timestamptz,                -- first time the teacher opened WhatsApp for this parent
  last_opened_at     timestamptz,
  opened_count       int not null default 0,
  opened_total       numeric,                    -- the marks written in the last result message opened
  opened_max         numeric,
  opened_mode        text check (opened_mode in ('chat', 'picker', 'file')),
  reminded_at        timestamptz,
  name_confirmed_at  timestamptz                 -- teacher confirmed the copy is this student's despite a name mismatch
);
create unique index if not exists result_links_one_active on public.result_links (sheet_id) where revoked_at is null;
create index if not exists result_links_sheet on public.result_links (sheet_id);

create table if not exists public.parent_phone_confirmations (
  student_id    uuid primary key references public.students(id) on delete cascade,
  phone_e164    text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  confirmed_by  uuid not null,
  confirmed_at  timestamptz not null default now()
);

alter table public.result_links enable row level security;
alter table public.parent_phone_confirmations enable row level security;
revoke all on public.result_links from public, anon, authenticated;
revoke all on public.parent_phone_confirmations from public, anon, authenticated;
grant select on public.parent_phone_confirmations to authenticated;
drop policy if exists ppc_read on public.parent_phone_confirmations;
create policy ppc_read on public.parent_phone_confirmations for select to authenticated
  using (public.a4_can_view_student(student_id));

-- ════════════════════════════════════════════════════════════════════
-- Helpers
-- ════════════════════════════════════════════════════════════════════
-- 16 random bytes of a v4 uuid (122 random bits) as URL-safe base64 without padding: 22 characters.
create or replace function public.a4_result_token() returns text
language sql volatile set search_path = '' as $$
  select rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=') $$;

-- "+91XXXXXXXXXX" or null. Any letter (placeholders like "+91XXXXXXXXXX", "N/A") → null; 91 / 0 / 0091 prefixes
-- dropped; must be an Indian mobile; one digit ten times, a two-digit pattern repeated, and well-known dummy
-- numbers → null. Mirrors parentE164() in src/lib/parentNotify.ts — change both together.
create or replace function public.a4_parent_e164(p_raw text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_raw is null or p_raw ~ '[A-Za-z]' then null
    when n !~ '^[6-9][0-9]{9}$' then null
    when n ~ '^([0-9])\1{9}$' or n ~ '^([0-9]{2})\1{4}$' then null
    when n in ('9876543210', '9123456789', '9012345678', '8765432109', '7654321098') then null
    else '+91' || n
  end
  from (select case
                 when length(d) = 12 and left(d, 2) = '91' then substr(d, 3)
                 when length(d) = 11 and left(d, 1) = '0' then substr(d, 2)
                 when length(d) = 14 and left(d, 4) = '0091' then substr(d, 5)
                 else d
               end as n
        from (select regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g') as d) a) b $$;

-- ════════════════════════════════════════════════════════════════════
-- Teacher RPCs
-- ════════════════════════════════════════════════════════════════════
-- One active link for every shareable copy of the caller's session (creates the missing ones, closes expired ones),
-- then every active link of that session. Shareable = the rule create_parent_pdf_link uses (52 / 55).
create or replace function public.result_links_ensure(p_session uuid)
returns setof public.result_links language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (
       select 1 from public.check_sessions s
       where s.id = p_session and s.teacher_id = v_uid and s.assignment_id is null
         and (s.rubric->>'document_type') is distinct from 'assignment')
  then raise exception 'Check session not found'; end if;

  update public.result_links l set revoked_at = l.expires_at
  where l.revoked_at is null and l.expires_at <= now()
    and l.sheet_id in (select sh.id from public.check_sheets sh where sh.session_id = p_session);

  insert into public.result_links (token, sheet_id, created_by)
  select public.a4_result_token(), sh.id, v_uid
  from public.check_sheets sh
  where sh.session_id = p_session and sh.teacher_id = v_uid
    and sh.status in ('approved', 'checked') and sh.review_blocked = false and sh.submission_id is null
    and (sh.student_id is null or public.a4_can_view_student(sh.student_id))
    and not exists (select 1 from public.result_links l where l.sheet_id = sh.id and l.revoked_at is null)
  on conflict do nothing;

  return query
    select l.* from public.result_links l join public.check_sheets sh on sh.id = l.sheet_id
    where sh.session_id = p_session and sh.teacher_id = v_uid and l.revoked_at is null
      and sh.status in ('approved', 'checked') and sh.review_blocked = false and sh.submission_id is null;
end $$;

-- The teacher opened WhatsApp for this parent. p_total / p_max = the marks written in that message (not for a
-- reminder, which carries no marks). Returns the updated row.
create or replace function public.result_link_opened(p_token text, p_mode text, p_total numeric default null,
                                                     p_max numeric default null, p_reminder boolean default false)
returns public.result_links language plpgsql volatile security definer set search_path = '' as $$
declare v public.result_links;
begin
  if p_mode is null or p_mode not in ('chat', 'picker', 'file') then raise exception 'Invalid mode'; end if;
  update public.result_links l set
    opened_at = coalesce(l.opened_at, now()),
    last_opened_at = now(),
    opened_count = l.opened_count + 1,
    opened_total = case when coalesce(p_reminder, false) then l.opened_total else p_total end,
    opened_max = case when coalesce(p_reminder, false) then l.opened_max else p_max end,
    opened_mode = p_mode,
    reminded_at = case when coalesce(p_reminder, false) then now() else l.reminded_at end
  where l.token = p_token and l.created_by = auth.uid() and l.revoked_at is null and l.expires_at > now()
  returning l.* into v;
  if v.token is null then raise exception 'Link not found'; end if;
  return v;
end $$;

create or replace function public.result_link_revoke(p_token text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.result_links set revoked_at = now()
  where token = p_token and created_by = auth.uid() and revoked_at is null;
  if not found then raise exception 'Link not found'; end if;
end $$;

create or replace function public.result_link_confirm_name(p_token text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.result_links set name_confirmed_at = now()
  where token = p_token and created_by = auth.uid() and revoked_at is null;
  if not found then raise exception 'Link not found'; end if;
end $$;

-- "This is the parent's WhatsApp number." p_phone must still be the student's number on file (normalised), so a
-- number edited in another tab is never confirmed by mistake.
create or replace function public.confirm_parent_phone(p_student uuid, p_phone text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_on_file text;
begin
  if auth.uid() is null or not public.a4_can_view_student(p_student) then raise exception 'Student not found'; end if;
  select public.a4_parent_e164(st.parent_phone) into v_on_file from public.students st where st.id = p_student;
  if v_on_file is null or v_on_file is distinct from public.a4_parent_e164(p_phone) then
    raise exception 'The parent number changed. Refresh and check it again.';
  end if;
  insert into public.parent_phone_confirmations (student_id, phone_e164, confirmed_by, confirmed_at)
  values (p_student, v_on_file, auth.uid(), now())
  on conflict (student_id) do update set phone_e164 = excluded.phone_e164, confirmed_by = excluded.confirmed_by,
                                         confirmed_at = excluded.confirmed_at;
  return v_on_file;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Backend RPCs (GET /r/<token>, service role only)
-- ════════════════════════════════════════════════════════════════════
-- The copy behind a live link, or null (unknown, revoked, expired, or the copy is no longer shareable). One answer
-- for every failure, so a guessed token learns nothing.
create or replace function public.result_link_resolve(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('sheet_id', sh.id, 'session_id', sh.session_id, 'teacher_id', sh.teacher_id)
  from public.result_links l
  join public.check_sheets sh on sh.id = l.sheet_id
  join public.check_sessions s on s.id = sh.session_id
  where l.token = p_token and l.revoked_at is null and l.expires_at > now()
    and sh.status in ('approved', 'checked') and sh.review_blocked = false and sh.submission_id is null
    and s.assignment_id is null and (s.rubric->>'document_type') is distinct from 'assignment' $$;

-- A parent (or anyone with the link) opened it. Timestamps and a count only: no IP, no user agent.
create or replace function public.result_link_viewed(p_token text)
returns void language sql volatile security definer set search_path = '' as $$
  update public.result_links set view_count = view_count + 1, first_viewed_at = coalesce(first_viewed_at, now()),
                                 last_viewed_at = now()
  where token = p_token and revoked_at is null and expires_at > now() $$;

-- ════════════════════════════════════════════════════════════════════
-- Grants
-- ════════════════════════════════════════════════════════════════════
revoke execute on function public.a4_result_token() from public, anon, authenticated;
revoke execute on function public.result_links_ensure(uuid) from public, anon;
revoke execute on function public.result_link_opened(text, text, numeric, numeric, boolean) from public, anon;
revoke execute on function public.result_link_revoke(text) from public, anon;
revoke execute on function public.result_link_confirm_name(text) from public, anon;
revoke execute on function public.confirm_parent_phone(uuid, text) from public, anon;
revoke execute on function public.result_link_resolve(text) from public, anon, authenticated;
revoke execute on function public.result_link_viewed(text) from public, anon, authenticated;
grant execute on function public.result_links_ensure(uuid) to authenticated;
grant execute on function public.result_link_opened(text, text, numeric, numeric, boolean) to authenticated;
grant execute on function public.result_link_revoke(text) to authenticated;
grant execute on function public.result_link_confirm_name(text) to authenticated;
grant execute on function public.confirm_parent_phone(uuid, text) to authenticated;
grant execute on function public.a4_parent_e164(text) to authenticated;
grant execute on function public.result_link_resolve(text) to service_role;
grant execute on function public.result_link_viewed(text) to service_role;

notify pgrst, 'reload schema';
commit;

-- VERIFY: f, f, f, t, t
select has_table_privilege('anon', 'public.result_links', 'select'),
       has_function_privilege('anon', 'public.result_links_ensure(uuid)', 'execute'),
       has_function_privilege('authenticated', 'public.result_link_resolve(text)', 'execute'),
       has_function_privilege('authenticated', 'public.result_links_ensure(uuid)', 'execute'),
       has_function_privilege('service_role', 'public.result_link_resolve(text)', 'execute');

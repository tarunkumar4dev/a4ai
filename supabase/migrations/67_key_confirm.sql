-- 67_key_confirm.sql — Phase 3: a generated answer key is checked, pinned, versioned and confirmed once per paper.
-- Design: docs/key-confirm.md in the backend repo (RAG-BACKEND/test-generator-backend).
--
--   * check_key_versions            every marking scheme a Check Copies session was graded against, never
--                                   overwritten: version, scheme hash, source, who confirmed it and when, per-question
--                                   provenance / flag reasons / computed values, the raw solves, the questions that
--                                   changed from the previous version, and the scheme itself.
--   * check_sheets.key_version      the key a copy was graded with (also in ai_result.key), so a copy graded before
--     check_sheets.scheme_hash      a key change is shown as stale to the teacher.
--   * checker_settings              rollout switches read by the backend (60 s cache) and the app. One row:
--                                   CHECKER_KEY_CONFIRM = {"stage": "off" | "generator" | "button" | "gate",
--                                                          "gate_institutes": [institute uuids]}. Starts "off".
--   * checker_key_confirm_stage()   the stage for the signed-in teacher: with "gate" and a non-empty
--                                   gate_institutes list, teachers of other institutes get "button" (rollout step 3).
--   * backfill                      every ready Check Copies scheme becomes version 1 (teacher_key when the session
--                                   has a key file or comes from a saved test, else generated with unknown agreement).
--
-- RLS: a key version is visible to, and confirmable by, the session's owner only (check_sessions is owner-only;
-- no institute-wide sharing exists for checks, so none is added here). Rows are never deleted by the app: they go
-- with their session (on delete cascade). The backend worker writes with the service connection.
--
-- Additive only. With the stage "off" the backend writes none of this. Rollback: 67_key_confirm_rollback.sql.
--
-- Before applying, read-only:
--   select count(*) from check_sessions where rubric is not null and rubric_status = 'ready' and assignment_id is null;
--   select column_name from information_schema.columns where table_name = 'check_sheets'
--      and column_name in ('key_version', 'scheme_hash');                         -- expect none
-- After applying:
--   select stage from (select public.checker_key_confirm_stage() stage) s;        -- as a teacher: 'off'
--   select count(*) from check_key_versions;                                       -- = the first count
-- Rollout (no deploy needed; each step is undone by setting the previous stage):
--   update checker_settings set value = '{"stage": "generator", "gate_institutes": []}', updated_at = now()
--    where key = 'CHECKER_KEY_CONFIRM';

begin;

-- ── 1. key versions ──
create table if not exists public.check_key_versions (
  id                uuid primary key default gen_random_uuid(),
  session_id        uuid not null references public.check_sessions(id) on delete cascade,
  teacher_id        uuid not null references auth.users(id) on delete cascade,
  paper_fingerprint text,
  version           int  not null check (version >= 1),
  scheme_hash       text check (scheme_hash is null or scheme_hash ~ '^[0-9a-f]{16}$'),
  source            text not null check (source in ('teacher_key', 'generated', 'teacher_edited')),
  status            text not null check (status in ('teacher_key', 'generated', 'confirmed', 'skipped', 'edited')),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  confirmed_at      timestamptz,
  confirmed_by      uuid references auth.users(id) on delete set null,
  questions         jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  solves            jsonb,
  changed_questions text[] not null default '{}',
  rubric            jsonb not null,
  unique (session_id, version)
);

create index if not exists check_key_versions_paper_idx
  on public.check_key_versions (teacher_id, paper_fingerprint) where paper_fingerprint is not null;

alter table public.check_key_versions enable row level security;

drop policy if exists "own key versions read" on public.check_key_versions;
create policy "own key versions read" on public.check_key_versions
  for select to authenticated using (teacher_id = auth.uid());

drop policy if exists "own key versions add" on public.check_key_versions;
create policy "own key versions add" on public.check_key_versions
  for insert to authenticated
  with check (teacher_id = auth.uid()
              and session_id in (select id from public.check_sessions where teacher_id = auth.uid()));

drop policy if exists "own key versions confirm" on public.check_key_versions;
create policy "own key versions confirm" on public.check_key_versions
  for update to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

-- a version's content is history: only the confirmation columns can change, and nothing is deleted
revoke all on public.check_key_versions from anon, authenticated;
grant select, insert on public.check_key_versions to authenticated;
grant update (status, confirmed_at, confirmed_by) on public.check_key_versions to authenticated;

-- ── 2. which key a copy was graded with (server-written, like every result column since 55) ──
alter table public.check_sheets add column if not exists key_version int;
alter table public.check_sheets drop constraint if exists check_sheets_key_version_positive;
alter table public.check_sheets add constraint check_sheets_key_version_positive
  check (key_version is null or key_version >= 1);
alter table public.check_sheets add column if not exists scheme_hash text;

-- ── 3. rollout switches ──
create table if not exists public.checker_settings (
  key        text primary key check (key ~ '^[A-Z][A-Z0-9_]{2,60}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.checker_settings enable row level security;      -- no policies: server and the function only
revoke all on public.checker_settings from anon, authenticated;

insert into public.checker_settings (key, value)
values ('CHECKER_KEY_CONFIRM', '{"stage": "off", "gate_institutes": []}'::jsonb)
on conflict (key) do nothing;

create or replace function public.checker_key_confirm_stage()
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v    jsonb;
  s    text;
  inst uuid[];
begin
  if auth.uid() is null then
    return 'off';
  end if;
  select value into v from checker_settings where key = 'CHECKER_KEY_CONFIRM';
  s := coalesce(v ->> 'stage', 'off');
  if s not in ('off', 'generator', 'button', 'gate') then
    return 'off';
  end if;
  if s <> 'gate' then
    return s;
  end if;
  select coalesce(array_agg(x::uuid), '{}') into inst
    from jsonb_array_elements_text(coalesce(v -> 'gate_institutes', '[]'::jsonb)) x
   where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if cardinality(inst) = 0 then
    return 'gate';                                   -- step 4: everyone
  end if;
  if exists (select 1 from institutes i where i.owner_id = auth.uid() and i.id = any(inst))
     or exists (select 1 from institute_members m
                 where m.user_id = auth.uid() and m.status = 'active' and m.institute_id = any(inst)) then
    return 'gate';                                   -- step 3: the pilot institute
  end if;
  return 'button';                                   -- step 3: everyone else keeps the button
end $$;

revoke all on function public.checker_key_confirm_stage() from public, anon;
grant execute on function public.checker_key_confirm_stage() to authenticated;

-- ── 4. existing schemes become version 1 ──
insert into public.check_key_versions
  (session_id, teacher_id, paper_fingerprint, version, scheme_hash, source, status, questions, rubric, created_at)
select s.id, s.teacher_id, s.rubric ->> 'source_fingerprint', 1, null, k.kind, k.kind,
       coalesce((select jsonb_agg(jsonb_build_object(
                   'q_no', q ->> 'q_no',
                   'provenance', case when k.kind = 'teacher_key' then 'teacher_key' else 'generated_unverified' end))
                 from jsonb_array_elements(s.rubric -> 'questions') q), '[]'::jsonb),
       s.rubric - 'build', coalesce(s.updated_at, s.created_at)
  from public.check_sessions s
  cross join lateral (select case when s.source = 'test' or coalesce(cardinality(s.key_paths), 0) > 0
                                  then 'teacher_key' else 'generated' end as kind) k
 where s.rubric is not null and s.rubric_status = 'ready' and s.assignment_id is null
   and jsonb_typeof(s.rubric -> 'questions') = 'array'
on conflict (session_id, version) do nothing;

commit;

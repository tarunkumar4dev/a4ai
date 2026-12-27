-- 56 — "Give everyone full marks on this question", remembered per paper.
--
-- Sometimes a question cannot be marked fairly: the printed key is wrong, or the question admits an
-- answer the key never listed. A teacher's remedy has always been to give the question to the whole
-- class. This records that decision once and applies it to every copy of the same paper, including the
-- ones graded later.
--
-- It is the TEACHER's decision, never the system's. A rule-based detector was designed and then dropped:
-- of the 1317 sub-parts in production, `accept` is empty on every one and scheme_source is 'estimated'
-- on 45%, so the rules would have fired on nearly half the paper. The three sub-parts where every
-- student was flagged turned out to be flagged for one reason — the key printed no mark split — on
-- questions the class scored 75-83% on. Nothing was wrong with them.
--
-- Nothing here changes marks by itself. The backend applies the decision; this table only remembers it.

create table if not exists public.ambiguity_decisions (
  id                 uuid primary key default gen_random_uuid(),
  -- The owner is part of the identity, not a filter bolted on afterwards: two teachers can hold
  -- byte-identical papers, and one teacher's ruling must never reach the other's class.
  owner_id           uuid not null references auth.users(id) on delete cascade,
  source_fingerprint text not null,        -- check_sessions.rubric->>'source_fingerprint' (sha256 of paper + key)
  sub_id             text not null,        -- "5a" for a sub-part, else the question number
  -- Hash of what decides marks on this sub-part. A teacher who re-splits the marks or changes what an
  -- answer must say gets a different hash, so the ruling they made about the old wording stops applying
  -- instead of silently covering a question it was never made about.
  points_hash        text not null,
  policy_version     int  not null default 1,
  decision           text not null check (decision in ('lenient', 'normal')),
  decided_by         uuid not null references auth.users(id),
  decided_at         timestamptz not null default now(),
  note               text
);

comment on table public.ambiguity_decisions is
  'Teacher rulings of the form "give everyone full marks on this question", per paper fingerprint and '
  'marking-point hash. Rows are append-only: undoing a ruling inserts a ''normal'' row rather than '
  'changing the ''lenient'' one, so the history of what was decided and when is never lost. The ruling '
  'in force is the newest row for a key.';

-- The lookup every apply and every newly graded copy does.
create index if not exists ambiguity_decisions_current_idx
  on public.ambiguity_decisions (owner_id, source_fingerprint, points_hash, sub_id, decided_at desc);

alter table public.ambiguity_decisions enable row level security;

create policy "own decisions" on public.ambiguity_decisions
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid() and decided_by = auth.uid());

revoke all on public.ambiguity_decisions from anon;
grant select, insert on public.ambiguity_decisions to authenticated;   -- no update, no delete: append-only


-- What was actually done to each copy, for the day a parent asks why Q7 is full marks.
alter table public.check_sheets
  add column if not exists leniency_audit jsonb not null default '[]'::jsonb;

comment on column public.check_sheets.leniency_audit is
  'Per sub-part: the marks the marking gave, the marks after the teacher gave the question to the class, '
  'who decided and against which paper fingerprint and marking-point hash. Undo restores original_marks '
  'exactly and stamps undone_at; entries are never removed. The student/parent report shows no trace of '
  'any of this — the teacher view shows a small marker on the question.';

-- Deliberately NOT granted to `authenticated`. Migration 55 removed the table-level UPDATE and granted
-- back only the seven columns the app writes, so a column added now is server-only by construction —
-- which is what we want: only the backend, on a direct connection, adjusts marks.


-- The ruling in force for one paper, newest row per key. Used by the apply endpoint and by the worker
-- when a copy is graded after the decision was made.
create or replace function public.a4_leniency_in_force(p_owner uuid, p_fingerprint text)
returns table (sub_id text, points_hash text, policy_version int, decided_by uuid, decided_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.sub_id, d.points_hash, d.policy_version, d.decided_by, d.decided_at
  from (
    select distinct on (owner_id, source_fingerprint, points_hash, sub_id) *
      from public.ambiguity_decisions
     where owner_id = p_owner and source_fingerprint = p_fingerprint
     order by owner_id, source_fingerprint, points_hash, sub_id, decided_at desc
  ) d
  where d.decision = 'lenient';
$$;

revoke all on function public.a4_leniency_in_force(uuid, text) from public, anon;
grant execute on function public.a4_leniency_in_force(uuid, text) to authenticated;

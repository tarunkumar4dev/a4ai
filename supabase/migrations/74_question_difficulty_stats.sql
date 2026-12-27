-- 74_question_difficulty_stats.sql — real-result difficulty of a question (roadmap point 6): the forward link + the stats table.
-- ADDITIVE ONLY: one nullable column on public.questions, one new table. No existing column, row, policy or function changes.
-- Written 25 Dec 2026. Local test: supabase/tests/74_question_difficulty_stats_test.py (pgserver, never live).
--
-- WHY
--   Student results (checked copies, contests, practice) can only say how hard a question is when they point at a stable
--   question. A paper saved from the Test Builder or the library kept no link to the question-bank row, so a question used
--   in many teachers' papers looked like many different questions.
--
-- 1. public.questions.bank_question_id  bigint, nullable, NO foreign key (a bank row may later be hidden or re-imported; the
--    link must never block a save or a bank clean-up). Set by the Test Builder and by POST /test-generator/save for library
--    questions only (the English row's id for an English + Hindi pair); NULL for generated and manual questions. Old rows stay
--    NULL. Partial index: only linked rows are indexed. Both save paths retry once without the field when this column is
--    missing, so the order "deploy first, run this later" is safe.
-- 2. public.question_difficulty_stats  one row per question ref ('bank:<ncert_questions.id>' or 'contest:<id>'):
--    n responses, skips, sessions, teachers, raw and shrunk mean score, 90% interval, the stored label and the empirical band.
--    Written ONLY by scripts/difficulty_recalibrate.py --apply (service role; it backs the table up first). Nothing reads
--    it yet and it never changes ncert_questions.difficulty. hidden = true is how a rolled-back run retires its rows.
--    RLS on, no policy: anon and signed-in users cannot read or write it.
--
-- HOW TO RUN: whole file in the SQL editor (one transaction; safe to run twice), then
--   notify pgrst, 'reload schema';
-- Rollback: 74_question_difficulty_stats_rollback.sql (keeps the links in a4_backup_74.questions_bank_links, then drops the new objects).

begin;

alter table public.questions add column if not exists bank_question_id bigint;
create index if not exists questions_bank_question_id_idx on public.questions (bank_question_id) where bank_question_id is not null;
comment on column public.questions.bank_question_id is
  'ncert_questions.id of the question-bank row this question was copied from (library questions only; no FK). 74.';

create table if not exists public.question_difficulty_stats (
  question_ref         text primary key check (length(question_ref) between 3 and 80),
  bank_question_id     bigint,
  source               text not null check (source in ('checker', 'contest', 'practice', 'mixed')),
  n                    integer not null check (n >= 0),
  n_skipped            integer not null default 0 check (n_skipped >= 0),
  sessions             integer not null default 0 check (sessions >= 0),
  teachers             integer not null default 0 check (teachers >= 0),
  p_raw                numeric(5, 4) check (p_raw is null or p_raw between 0 and 1),
  p_shrunk             numeric(5, 4) not null check (p_shrunk between 0 and 1),
  ci_low               numeric(5, 4) check (ci_low is null or ci_low between 0 and 1),
  ci_high              numeric(5, 4) check (ci_high is null or ci_high between 0 and 1),
  labelled_difficulty  text check (labelled_difficulty in ('easy', 'medium', 'hard')),
  empirical_difficulty text not null check (empirical_difficulty in ('easy', 'medium', 'hard')),
  label_challenged     boolean not null default false,
  hidden               boolean not null default false,
  run_id               text not null,
  computed_at          timestamptz not null default now()
);
create index if not exists question_difficulty_stats_bank_idx on public.question_difficulty_stats (bank_question_id)
  where bank_question_id is not null;
create index if not exists question_difficulty_stats_run_idx on public.question_difficulty_stats (run_id);

alter table public.question_difficulty_stats enable row level security;
revoke all on public.question_difficulty_stats from anon, authenticated;
grant select, insert, update on public.question_difficulty_stats to service_role;

commit;

-- Verify:
--   select column_name from information_schema.columns where table_name = 'questions' and column_name = 'bank_question_id';  → 1 row
--   select count(*) from public.question_difficulty_stats;                                                                    → 0
--   notify pgrst, 'reload schema';

-- 74_question_difficulty_stats_rollback.sql — undo 74_question_difficulty_stats.sql. Safe to run twice.
-- Removes ONLY what 74 added: the stats table and the questions.bank_question_id column (with its index).
-- Before the column goes, every link it holds is copied to a4_backup_74.questions_bank_links (id, bank_question_id), so it
-- can be put back with:
--   alter table public.questions add column bank_question_id bigint;
--   update public.questions q set bank_question_id = b.bank_question_id from a4_backup_74.questions_bank_links b where b.id = q.id;
-- The stats rows are recomputable (scripts/difficulty_recalibrate.py) and the script keeps its own backup files; they are not copied here.
-- Afterwards the backend and the Test Builder keep saving (they retry once without the field):  notify pgrst, 'reload schema';

begin;

create schema if not exists a4_backup_74;
create table if not exists a4_backup_74.questions_bank_links (id uuid primary key, bank_question_id bigint not null);

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'questions' and column_name = 'bank_question_id') then
    insert into a4_backup_74.questions_bank_links (id, bank_question_id)
    select id, bank_question_id from public.questions where bank_question_id is not null
    on conflict (id) do update set bank_question_id = excluded.bank_question_id;
  end if;
end $$;

drop index if exists public.questions_bank_question_id_idx;
alter table public.questions drop column if exists bank_question_id;
drop table if exists public.question_difficulty_stats;

commit;

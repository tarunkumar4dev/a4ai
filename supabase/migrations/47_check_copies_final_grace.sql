-- 47_check_copies_final_grace.sql — Check Copies: a checked copy is final at once (no manual approval), the AI's
-- marks are not edited, and the teacher can add grace marks on top (the app shows them as 27+2*).
--
-- Only copies of the teacher's own Check Copies sessions (submission_id null). Assignment-link copies keep their
-- review → publish flow and are not touched.
--   * check_sheets.grace_marks   0..100 in steps of 0.5, default 0.
--   * trigger check_sheets_final (BEFORE INSERT / UPDATE of status, ai_result, ai_marks, max_marks, grace_marks,
--     final_marks): a copy that gets its result ('checked' + ai_result) becomes 'approved' at once; for an approved
--     copy final_marks = AI marks + grace_marks, always (a final_marks the app writes is replaced). Grace that takes
--     the total above max_marks is an error for the teacher; after a re-check gave more marks, the grace is lowered
--     so the total stays within max_marks. AI marks = ai_result.teacher_total when an older copy has per-question
--     changes (made before this rule), else ai_marks.
--   * backfill: direct copies that are 'checked' now become approved (final = AI marks).
-- Teacher Analytics / Institute Analytics read approved copies + final_marks, so every checked copy counts now.
-- "Check again" on an approved copy: enqueue_check_sheets (46) accepts approved copies.
--
-- Needs 12, 18, 46. Rollback: 47_check_copies_final_grace_rollback.sql.

begin;

alter table public.check_sheets add column if not exists grace_marks numeric(5,1) not null default 0;
alter table public.check_sheets drop constraint if exists check_sheets_grace_marks_range;
alter table public.check_sheets add constraint check_sheets_grace_marks_range
  check (grace_marks >= 0 and grace_marks <= 100 and grace_marks * 2 = trunc(grace_marks * 2));

create or replace function public.a4_check_sheet_final()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  v_ai  numeric;
  v_cap numeric;
begin
  if new.submission_id is not null then          -- assignment-link copy: its own publish flow
    return new;
  end if;
  if new.status = 'checked' and new.ai_result is not null then
    new.status := 'approved';                     -- no manual approval: the result is final
    new.approved_at := now();
  end if;
  if new.status <> 'approved' or new.ai_result is null then
    return new;
  end if;
  new.approved_at := coalesce(new.approved_at, now());

  v_ai := coalesce((new.ai_result ->> 'teacher_total')::numeric, new.ai_marks,
                   (new.ai_result ->> 'total_marks_awarded')::numeric, 0);
  if new.max_marks is not null and new.max_marks > 0 and v_ai + new.grace_marks > new.max_marks then
    if tg_op = 'UPDATE' and new.grace_marks is distinct from old.grace_marks and auth.uid() is not null then
      v_cap := greatest(floor((new.max_marks - v_ai) * 2) / 2, 0);
      raise exception 'Grace marks can be at most % here (the total can''t go above %).', v_cap, new.max_marks
        using errcode = '22023';
    end if;
    new.grace_marks := greatest(floor((new.max_marks - v_ai) * 2) / 2, 0);   -- a re-check gave more marks
  end if;
  new.final_marks := v_ai + new.grace_marks;
  return new;
end $$;

drop trigger if exists check_sheets_final on public.check_sheets;
create trigger check_sheets_final
  before insert or update of status, ai_result, ai_marks, max_marks, grace_marks, final_marks on public.check_sheets
  for each row execute function public.a4_check_sheet_final();

revoke all on function public.a4_check_sheet_final() from public, anon, authenticated;

-- checked copies of today → final (the trigger sets approved_at + final_marks)
update public.check_sheets set status = 'approved'
 where submission_id is null and status = 'checked' and ai_result is not null;

commit;

notify pgrst, 'reload schema';

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (run after; every row must say true)
-- ════════════════════════════════════════════════════════════════════
-- select 'grace_marks column', exists (select 1 from information_schema.columns
--          where table_name = 'check_sheets' and column_name = 'grace_marks')
-- union all select 'final trigger', exists (select 1 from pg_trigger where tgname = 'check_sheets_final')
-- union all select 'no direct copy left in checked',
--          not exists (select 1 from check_sheets where submission_id is null and status = 'checked' and ai_result is not null)
-- union all select 'approved = AI + grace', not exists (select 1 from check_sheets
--          where submission_id is null and status = 'approved' and ai_result is not null and approved_at > now() - interval '1 hour'
--            and final_marks is distinct from coalesce((ai_result ->> 'teacher_total')::numeric, ai_marks,
--                (ai_result ->> 'total_marks_awarded')::numeric, 0) + grace_marks)
-- union all select 'assignment copies untouched', not exists (select 1 from check_sheets
--          where submission_id is not null and grace_marks <> 0);

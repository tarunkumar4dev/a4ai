-- 71_contest_mode_rollback.sql — undo 71_contest_mode.sql without losing data.
--
--   dropped : contest_save_progress_v2, contest_bump_attempts, contest_proctor_counts, the realtime policy, the unique one-active-attempt
--             index and the three contest_proctor_events indexes
--   renamed : contest_proctor_events -> contest_proctor_events_rb_71, contest_secrets -> contest_secrets_rb_71
--             (rows kept, still RLS-locked; if that name is taken a timestamp is added). Their primary key and
--             identity sequence are renamed too, so applying 71 again creates fresh tables without name clashes.
--   kept    : the new columns on contests / contest_attempts (data-safe; the old code ignores them) and
--             contest_save_progress (v1), which neither 71 nor this file touches (its grants stay as they are).
-- Re-runnable. After it: notify pgrst, 'reload schema';
--
-- Careful: contest_secrets holds the key each contest's question bundle was encrypted with. If you apply 71 again
-- and want those contests readable again, copy the keys back first:
--   insert into public.contest_secrets (contest_id, bundle_key, created_at)
--   select contest_id, bundle_key, created_at from public.contest_secrets_rb_71 on conflict do nothing;
-- and the events:
--   insert into public.contest_proctor_events (contest_id, attempt_id, type, at, detail, created_at)
--   select contest_id, attempt_id, type, at, detail, created_at from public.contest_proctor_events_rb_71 order by id;

begin;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists contest_proctor_teacher_receive on realtime.messages';
  end if;
end $$;

drop function if exists public.contest_save_progress_v2(uuid, uuid, uuid, jsonb, integer, jsonb, text);
drop function if exists public.contest_bump_attempts(uuid);
drop function if exists public.contest_proctor_counts(uuid);

drop index if exists public.contest_attempts_one_active_per_student;
drop index if exists public.contest_proctor_events_contest_at_idx;
drop index if exists public.contest_proctor_events_contest_id_idx;
drop index if exists public.contest_proctor_events_attempt_idx;

do $$
declare
  t text; v_new text; v_pk text; v_seq text;
begin
  foreach t in array array['contest_proctor_events', 'contest_secrets'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    v_new := t || '_rb_71';
    if to_regclass('public.' || v_new) is not null then
      v_new := v_new || '_' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISS');
    end if;
    select conname into v_pk from pg_constraint where conrelid = ('public.' || t)::regclass and contype = 'p';
    v_seq := null;
    if t = 'contest_proctor_events' then
      v_seq := pg_get_serial_sequence('public.' || t, 'id');        -- the identity column's sequence
    end if;
    if v_pk is not null then
      execute format('alter table public.%I rename constraint %I to %I', t, v_pk, v_new || '_pkey');
    end if;
    if v_seq is not null then
      execute format('alter sequence %s rename to %I', v_seq, v_new || '_id_seq');
    end if;
    execute format('alter table public.%I rename to %I', t, v_new);
    raise notice '71 rollback: public.% kept as public.%', t, v_new;
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

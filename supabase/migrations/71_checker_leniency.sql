-- 71_checker_leniency.sql — the CBSE leniency setting of an institute, for the copy checker (Phase 4).
--
-- Used only when the backend runs with CHECKER_LENIENCY=cbse: the model then reports what the student did at each
-- marking point and fixed rules decide the marks (backend app/services/answer_checker/cbse_policy.py). This row says
-- how generous those rules are for the institute's teachers: strict / standard / lenient. Not set (null) = each
-- session's own strictness decides (easy → lenient, medium → standard, hard → strict), as before.
--
-- Independent of 66–70: any order. Needs institutes, institute_members and a4_is_inst_admin (01), all live.
-- (70 is kept for fix/parent-link-revoke-columns.)
--
--   institutes.checker_leniency          null | 'strict' | 'standard' | 'lenient'
--   a4_checker_leniency(teacher)          the level for a teacher's copies: the institute they own first, else the
--                                         newest institute they are an active member of. service_role only (backend).
--   a4_institute_checker_leniency(inst)   {level, can_edit} for the institute settings card; members only.
--   a4_set_checker_leniency(inst, level)  owner / admin only; null clears it.
-- Rollback: 71_checker_leniency_rollback.sql.

begin;

alter table public.institutes add column if not exists checker_leniency text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'institutes_checker_leniency_check') then
    alter table public.institutes add constraint institutes_checker_leniency_check
      check (checker_leniency is null or checker_leniency in ('strict', 'standard', 'lenient'));
  end if;
end $$;

comment on column public.institutes.checker_leniency is
  'Copy checker CBSE leniency (backend CHECKER_LENIENCY=cbse): strict | standard | lenient; null = each session''s strictness.';

create or replace function public.a4_checker_leniency(p_teacher uuid)
returns text language sql stable security definer set search_path = public as $$
  select i.checker_leniency
    from public.institutes i
   where i.checker_leniency is not null
     and coalesce(i.is_active, true)
     and (i.owner_id = p_teacher
          or exists (select 1 from public.institute_members m
                      where m.institute_id = i.id and m.user_id = p_teacher and m.status = 'active'))
   order by (i.owner_id = p_teacher) desc, i.updated_at desc nulls last, i.id
   limit 1
$$;
revoke all on function public.a4_checker_leniency(uuid) from public, anon, authenticated;
grant execute on function public.a4_checker_leniency(uuid) to service_role;

create or replace function public.a4_institute_checker_leniency(p_institute uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('level', i.checker_leniency, 'can_edit', public.a4_is_inst_admin(i.id))
    from public.institutes i
   where i.id = p_institute
     and (i.owner_id = auth.uid()
          or exists (select 1 from public.institute_members m
                      where m.institute_id = i.id and m.user_id = auth.uid() and m.status = 'active'))
$$;
revoke all on function public.a4_institute_checker_leniency(uuid) from public, anon;
grant execute on function public.a4_institute_checker_leniency(uuid) to authenticated;

create or replace function public.a4_set_checker_leniency(p_institute uuid, p_level text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_level is not null and p_level not in ('strict', 'standard', 'lenient') then
    raise exception 'Leniency must be strict, standard or lenient' using errcode = '22023';
  end if;
  if not public.a4_is_inst_admin(p_institute) then
    raise exception 'Only the institute''s owner or an admin can change this' using errcode = '42501';
  end if;
  update public.institutes set checker_leniency = p_level, updated_at = now() where id = p_institute;
  return p_level;
end;
$$;
revoke all on function public.a4_set_checker_leniency(uuid, text) from public, anon;
grant execute on function public.a4_set_checker_leniency(uuid, text) to authenticated;

commit;

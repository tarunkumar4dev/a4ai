-- 72_teacher_access_list_rollback.sql — anyone can be a teacher again (state before 72). The list itself is kept:
-- drop it by hand once you are sure (drop table public.teacher_access_list, public.teacher_login_misses).
begin;
drop trigger if exists a4_require_listed_staff on public.institutes;
drop trigger if exists a4_require_listed_staff on public.institute_members;
drop trigger if exists a4_profile_role_listed on public.profiles;
drop function if exists public.a4_require_listed_staff(), public.a4_profile_role_listed();
do $$ begin
  if to_regprocedure('public.a4_my_access_base()') is not null then
    drop function public.get_my_access();
    alter function public.a4_my_access_base() rename to get_my_access;
    grant execute on function public.get_my_access() to authenticated, service_role;
  end if;
end $$;
drop function if exists public.a4_teacher_login_check(text, text), public.a4_claim_staff_access(), public.a4_staff_access_of(uuid);
commit;
notify pgrst, 'reload schema';

-- 58_profile_avatars_and_settings_rollback.sql
-- Safe rollback for 58_profile_avatars_and_settings.sql.
-- Note: delete avatar bytes via Supabase Storage API before dropping the bucket if needed.

begin;

drop function if exists public.update_my_profile(
  text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, boolean, timestamptz
);
drop function if exists public.get_my_profile();

drop trigger if exists a4_guard_profile_privileged_fields on public.profiles;
drop function if exists public.a4_guard_profile_privileged_fields();

drop policy if exists a4_avatars_select_own on storage.objects;
drop policy if exists a4_avatars_delete_own on storage.objects;
drop policy if exists a4_avatars_update_own on storage.objects;
drop policy if exists a4_avatars_insert_own on storage.objects;

alter table public.profiles
  drop constraint if exists profiles_timezone_check,
  drop constraint if exists profiles_language_check,
  drop constraint if exists profiles_avatar_path_safe_check,
  drop constraint if exists profiles_phone_len_check,
  drop constraint if exists profiles_bio_len_check,
  drop column if exists timezone,
  drop column if exists language,
  drop column if exists bio,
  drop column if exists phone,
  drop column if exists avatar_path,
  drop column if exists avatar_url;

commit;

notify pgrst, 'reload schema';

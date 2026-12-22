-- 58_profile_avatars_and_settings.sql
-- Persistent user profile fields, owner-scoped Supabase Storage `avatars` bucket,
-- privileged-field protection, and optimistic concurrency update RPC.
--
-- SAFETY GUARANTEES:
--   - Additive & backward-compatible (preserves all existing profiles & save_my_student_profile).
--   - Never mutates existing user data or drops columns.
--   - Do NOT execute against production without staging verification.
--   - Rollback companion: 58_profile_avatars_and_settings_rollback.sql

begin;

-- ════════════════════════════════════════════════════════════════════════════════
-- 1. Additive columns on public.profiles
-- ════════════════════════════════════════════════════════════════════════════════

alter table public.profiles
  add column if not exists avatar_url text,
  add column if not exists avatar_path text,
  add column if not exists phone text,
  add column if not exists bio text,
  add column if not exists language text not null default 'en-IN',
  add column if not exists timezone text not null default 'Asia/Kolkata',
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_bio_len_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_bio_len_check
      check (bio is null or length(bio) <= 500);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_phone_len_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_phone_len_check
      check (phone is null or (length(phone) between 7 and 20 and phone ~ '^[0-9+\-\s()]+$'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_avatar_path_safe_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_avatar_path_safe_check
      check (avatar_path is null or (avatar_path !~ '\.\.' and avatar_path ~ '^[0-9a-fA-F-]+/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_language_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_language_check
      check (language in ('en-IN', 'hi-IN', 'en-GB'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_timezone_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_timezone_check
      check (timezone in ('Asia/Kolkata', 'Asia/Dhaka', 'Asia/Dubai', 'UTC'));
  end if;
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 2. Supabase Storage `avatars` bucket (JPEG, PNG, WebP only — NO SVG/scripts!)
-- ════════════════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152, -- 2 MB strict server limit
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 2097152,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Owner-only write/update/delete scoped strictly to `<auth.uid()>/<filename>`
drop policy if exists a4_avatars_insert_own on storage.objects;
create policy a4_avatars_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );

drop policy if exists a4_avatars_update_own on storage.objects;
create policy a4_avatars_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );

drop policy if exists a4_avatars_delete_own on storage.objects;
create policy a4_avatars_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Direct avatar URLs are public-read (bucket public=true), no anonymous bucket listing required.
drop policy if exists a4_avatars_select_own on storage.objects;
create policy a4_avatars_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ════════════════════════════════════════════════════════════════════════════════
-- 3. Guard privileged columns against direct client tampering
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_guard_profile_privileged_fields()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_trusted boolean := (
    current_user not in ('anon', 'authenticated')
    and (
      coalesce(auth.role(), '') not in ('anon', 'authenticated')
      or current_setting('a4.trusted_profile_tx', true) = '1'
    )
  );
begin
  if v_trusted or tg_op <> 'UPDATE' then
    return new;
  end if;

  if new.id is distinct from old.id then
    raise exception 'profile id cannot be changed' using errcode = '42501';
  end if;

  if new.role is distinct from old.role then
    raise exception 'role cannot be changed from client' using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists a4_guard_profile_privileged_fields on public.profiles;
create trigger a4_guard_profile_privileged_fields
  before update on public.profiles
  for each row execute function public.a4_guard_profile_privileged_fields();

-- ════════════════════════════════════════════════════════════════════════════════
-- 4. Atomic, optimistic-concurrency profile update RPC (owner-only via auth.uid())
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.get_my_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select * into v_row from public.profiles where id = v_uid;
  if not found then
    return jsonb_build_object(
      'id', v_uid,
      'full_name', null,
      'school_name', null,
      'class_grade', null,
      'phone', null,
      'bio', null,
      'language', 'en-IN',
      'timezone', 'Asia/Kolkata',
      'avatar_url', null,
      'avatar_path', null,
      'updated_at', null
    );
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'school_name', v_row.school_name,
    'class_grade', v_row.class_grade,
    'phone', v_row.phone,
    'bio', v_row.bio,
    'language', coalesce(v_row.language, 'en-IN'),
    'timezone', coalesce(v_row.timezone, 'Asia/Kolkata'),
    'avatar_url', v_row.avatar_url,
    'avatar_path', v_row.avatar_path,
    'role', v_row.role,
    'updated_at', v_row.updated_at
  );
end $$;

create or replace function public.update_my_profile(
  p_full_name text default null,
  p_school_name text default null,
  p_class_grade text default null,
  p_phone text default null,
  p_bio text default null,
  p_language text default null,
  p_timezone text default null,
  p_avatar_url text default null,
  p_avatar_path text default null,
  p_clear_avatar boolean default false,
  p_set_school boolean default false,
  p_set_class boolean default false,
  p_set_phone boolean default false,
  p_set_bio boolean default false,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cur public.profiles%rowtype;
  v_old_avatar_path text;
  v_name text;
  v_school text;
  v_cls text;
  v_phone text;
  v_bio text;
  v_lang text;
  v_tz text;
  v_av_url text;
  v_av_path text;
  v_updated public.profiles%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  perform public.a4_ensure_profile(v_uid);

  select * into v_cur from public.profiles where id = v_uid for update;
  v_old_avatar_path := v_cur.avatar_path;

  -- Optimistic concurrency check: never silently overwrite newer edits from another device/tab.
  if p_expected_updated_at is not null
     and v_cur.updated_at is not null
     and date_trunc('milliseconds', v_cur.updated_at) <> date_trunc('milliseconds', p_expected_updated_at) then
    return jsonb_build_object(
      'ok', false,
      'code', 'conflict',
      'profile', jsonb_build_object(
        'id', v_cur.id,
        'full_name', v_cur.full_name,
        'school_name', v_cur.school_name,
        'class_grade', v_cur.class_grade,
        'phone', v_cur.phone,
        'bio', v_cur.bio,
        'language', coalesce(v_cur.language, 'en-IN'),
        'timezone', coalesce(v_cur.timezone, 'Asia/Kolkata'),
        'avatar_url', v_cur.avatar_url,
        'avatar_path', v_cur.avatar_path,
        'role', v_cur.role,
        'updated_at', v_cur.updated_at
      )
    );
  end if;

  if p_full_name is not null then
    v_name := btrim(regexp_replace(left(p_full_name, 80), '\s+', ' ', 'g'));
    if length(v_name) < 2 then
      return jsonb_build_object('ok', false, 'code', 'invalid_name');
    end if;
  else
    v_name := v_cur.full_name;
  end if;

  v_school := case when p_set_school then nullif(btrim(left(coalesce(p_school_name, ''), 120)), '') else v_cur.school_name end;

  if p_set_class then
    v_cls := nullif(btrim(coalesce(p_class_grade, '')), '');
    if v_cls is not null and v_cls not in ('6', '7', '8', '9', '10', '11', '12') then
      return jsonb_build_object('ok', false, 'code', 'invalid_class');
    end if;
  else
    v_cls := v_cur.class_grade;
  end if;

  if p_set_phone then
    v_phone := nullif(btrim(left(coalesce(p_phone, ''), 20)), '');
    if v_phone is not null and (length(v_phone) < 7 or v_phone !~ '^[0-9+\-\s()]+$') then
      return jsonb_build_object('ok', false, 'code', 'invalid_phone');
    end if;
  else
    v_phone := v_cur.phone;
  end if;

  v_bio := case when p_set_bio then nullif(btrim(left(coalesce(p_bio, ''), 500)), '') else v_cur.bio end;

  if p_language is not null then
    if p_language not in ('en-IN', 'hi-IN', 'en-GB') then
      return jsonb_build_object('ok', false, 'code', 'invalid_language');
    end if;
    v_lang := p_language;
  else
    v_lang := coalesce(v_cur.language, 'en-IN');
  end if;

  if p_timezone is not null then
    if p_timezone not in ('Asia/Kolkata', 'Asia/Dhaka', 'Asia/Dubai', 'UTC') then
      return jsonb_build_object('ok', false, 'code', 'invalid_timezone');
    end if;
    v_tz := p_timezone;
  else
    v_tz := coalesce(v_cur.timezone, 'Asia/Kolkata');
  end if;

  if coalesce(p_clear_avatar, false) then
    v_av_url := null;
    v_av_path := null;
  elsif p_avatar_path is not null then
    if p_avatar_path !~ ('^' || v_uid::text || '/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$')
       or p_avatar_path like '%..%' then
      return jsonb_build_object('ok', false, 'code', 'invalid_avatar_path');
    end if;
    if p_avatar_url is null or p_avatar_url !~ '^https://' then
      return jsonb_build_object('ok', false, 'code', 'invalid_avatar_url');
    end if;
    v_av_url := p_avatar_url;
    v_av_path := p_avatar_path;
  else
    v_av_url := v_cur.avatar_url;
    v_av_path := v_cur.avatar_path;
  end if;

  update public.profiles
     set full_name = v_name,
         school_name = v_school,
         class_grade = v_cls,
         phone = v_phone,
         bio = v_bio,
         language = v_lang,
         timezone = v_tz,
         avatar_url = v_av_url,
         avatar_path = v_av_path,
         updated_at = now()
   where id = v_uid
  returning * into v_updated;

  return jsonb_build_object(
    'ok', true,
    'old_avatar_path', case
      when v_old_avatar_path is not null and v_old_avatar_path is distinct from v_updated.avatar_path
      then v_old_avatar_path
      else null
    end,
    'profile', jsonb_build_object(
      'id', v_updated.id,
      'full_name', v_updated.full_name,
      'school_name', v_updated.school_name,
      'class_grade', v_updated.class_grade,
      'phone', v_updated.phone,
      'bio', v_updated.bio,
      'language', v_updated.language,
      'timezone', v_updated.timezone,
      'avatar_url', v_updated.avatar_url,
      'avatar_path', v_updated.avatar_path,
      'role', v_updated.role,
      'updated_at', v_updated.updated_at
    )
  );
end $$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

revoke all on function public.update_my_profile(
  text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, boolean, timestamptz
) from public, anon;
grant execute on function public.update_my_profile(
  text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, boolean, timestamptz
) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ─── VERIFY (run after applying on staging) ─────────────────────────────────────
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars';
-- select policyname from pg_policies where tablename = 'objects' and policyname like 'a4_avatars_%';

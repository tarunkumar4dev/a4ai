-- 43_ncert_answer_keys.sql
-- NCERT Answer-Key Import Pipeline (Phase 1)
-- Additive, idempotent migration building cleanly on migration 42.
--
-- Security & Data Integrity Guarantees:
--   1. public.ncert_questions is preserved completely unchanged. Imported answer keys live
--      strictly in public.ncert_question_answer_keys (+ audit log public.ncert_answer_key_batches).
--   2. Unique constraint on question_id prevents duplicate answer keys per NCERT question.
--   3. RLS + REVOKE ALL prevents anon/authenticated students/teachers/institute-admins from reading
--      or mutating answer keys directly via PostgREST. Only verified platform admins
--      (a4_is_platform_admin()) can preview, import, overwrite, or verify answer keys.
--   4. Unsubmitted / unrevealed answer keys, explanations, solution_steps, and marking_points are
--      NEVER returned upfront in get_practice_questions for questions backed by answer keys.
--   5. Coins (+1 once ever per question per student) are awarded strictly server-side ONLY when:
--        - question is deterministically gradable and student answer is correct
--        - key is NOT marked review_required
--        - key is NOT unverified / model_generated / rejected
--        - student did not reveal the answer before submitting
--        - reward rule PRACTICE_CORRECT is active and student has not already earned for question_id
--   6. Contest +10 rewards remain inactive / out of scope.

begin;

-- ════════════════════════════════════════════════════════════════════════════════
-- 1. Platform Admin Authorization Helper (cannot be forged via user_metadata or institute signup)
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_is_platform_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_claims jsonb := null;
  v_uid uuid := auth.uid();
  v_set_role text := lower(coalesce(nullif(current_setting('role', true), ''), 'none'));
  v_jwt_role text := lower(coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), ''));
  v_effective_role text;
begin
  begin
    if nullif(current_setting('request.jwt.claims', true), '') is not null then
      v_claims := current_setting('request.jwt.claims', true)::jsonb;
      if v_jwt_role = '' then
        v_jwt_role := lower(coalesce(v_claims ->> 'role', ''));
      end if;
    end if;
  exception when others then
    v_claims := null;
  end;

  -- NOTE: Inside SECURITY DEFINER, current_user is the definer, so check session SET ROLE + JWT role.
  v_effective_role := coalesce(nullif(v_jwt_role, ''), case when v_set_role <> 'none' then v_set_role else lower(session_user) end);

  if v_effective_role in ('anon', 'authenticator') then
    return false;
  end if;

  if v_effective_role = 'service_role' then
    return true;
  end if;

  if v_effective_role = 'authenticated' then
    if v_uid is null then
      return false;
    end if;

    if exists (
      select 1 from public.profiles p
       where p.id = v_uid
         and lower(coalesce(p.role, '')) = 'admin'
    ) then
      return true;
    end if;

    if v_claims is not null and (
      lower(coalesce(v_claims -> 'app_metadata' ->> 'role', '')) = 'admin'
      or coalesce((v_claims -> 'app_metadata' ->> 'platform_admin')::boolean, false) is true
    ) then
      return true;
    end if;

    return false;
  end if;

  -- SQL Editor / postgres superuser maintenance session with no app JWT context
  return v_uid is null and v_effective_role in ('postgres', 'supabase_admin', 'supabase_auth_admin');
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 2. Import Batches & Dedicated Answer-Key Tables
-- ════════════════════════════════════════════════════════════════════════════════

create table if not exists public.ncert_answer_key_batches (
  id                uuid primary key default gen_random_uuid(),
  source_batch_id   text,
  class_grade       text,
  subject           text,
  chapter           text,
  metadata          jsonb not null default '{}'::jsonb,
  total_records     integer not null default 0 check (total_records >= 0),
  valid_records     integer not null default 0 check (valid_records >= 0),
  inserted_count    integer not null default 0 check (inserted_count >= 0),
  overwritten_count integer not null default 0 check (overwritten_count >= 0),
  skipped_count     integer not null default 0 check (skipped_count >= 0),
  rejected_count    integer not null default 0 check (rejected_count >= 0),
  overwrite_mode    boolean not null default false,
  rejected_summary  jsonb not null default '[]'::jsonb,
  imported_by       uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now()
);

create index if not exists ncert_answer_key_batches_created_idx
  on public.ncert_answer_key_batches (created_at desc);

alter table public.ncert_answer_key_batches enable row level security;
revoke all on public.ncert_answer_key_batches from anon, authenticated;
grant select on public.ncert_answer_key_batches to authenticated;
drop policy if exists ncert_ak_batches_admin_select on public.ncert_answer_key_batches;
create policy ncert_ak_batches_admin_select on public.ncert_answer_key_batches
  for select to authenticated using (public.a4_is_platform_admin());

create table if not exists public.ncert_question_answer_keys (
  id                  uuid primary key default gen_random_uuid(),
  question_id         bigint not null references public.ncert_questions(id) on delete cascade,
  answer_type         text not null check (answer_type in (
    'mcq', 'mcq_multi', 'true_false', 'numerical', 'fill_in_blank',
    'short_answer', 'long_answer', 'assertion_reason', 'equation', 'diagram'
  )),
  correct_option      text,
  correct_options     text[] not null default '{}'::text[],
  correct_answer      text not null check (length(btrim(correct_answer)) > 0),
  accepted_answers    text[] not null default '{}'::text[],
  unit                text,
  tolerance           numeric check (tolerance is null or tolerance >= 0),
  explanation         text,
  solution_steps      jsonb not null default '[]'::jsonb check (jsonb_typeof(solution_steps) = 'array'),
  marking_points      text[] not null default '{}'::text[],
  confidence          numeric(4, 3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  verification_status text not null default 'model_generated' check (verification_status in (
    'model_generated', 'review_required', 'unverified', 'verified', 'human_verified', 'ncert_verified', 'rejected'
  )),
  review_required     boolean not null default false,
  review_reason       text,
  source_basis        text,
  import_batch_id     uuid references public.ncert_answer_key_batches(id) on delete set null,
  created_by          uuid references auth.users(id) on delete set null,
  updated_by          uuid references auth.users(id) on delete set null,
  verified_by         uuid references auth.users(id) on delete set null,
  verified_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint ncert_question_answer_keys_question_id_uniq unique (question_id)
);

create index if not exists ncert_ak_verification_idx
  on public.ncert_question_answer_keys (verification_status, review_required);

create index if not exists ncert_ak_batch_idx
  on public.ncert_question_answer_keys (import_batch_id);

create index if not exists ncert_ak_answer_type_idx
  on public.ncert_question_answer_keys (answer_type);

alter table public.ncert_question_answer_keys enable row level security;
revoke all on public.ncert_question_answer_keys from anon, authenticated;
grant select on public.ncert_question_answer_keys to authenticated;
drop policy if exists ncert_ak_admin_select on public.ncert_question_answer_keys;
create policy ncert_ak_admin_select on public.ncert_question_answer_keys
  for select to authenticated using (public.a4_is_platform_admin());

create or replace function public.a4_touch_answer_key_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists a4_touch_answer_key_updated_at on public.ncert_question_answer_keys;
create trigger a4_touch_answer_key_updated_at
  before update on public.ncert_question_answer_keys
  for each row execute function public.a4_touch_answer_key_updated_at();

-- Additive metadata on attempts for auditability of answer-key verification & coin eligibility
alter table public.ncert_practice_attempts
  add column if not exists answer_key_id uuid references public.ncert_question_answer_keys(id) on delete set null,
  add column if not exists key_verification_status text,
  add column if not exists coin_eligible boolean;

-- ════════════════════════════════════════════════════════════════════════════════
-- 3. Deterministic Normalization & Grading Helpers
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_normalize_math_text(p_txt text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(
    regexp_replace(
      translate(
        replace(replace(coalesce(p_txt, ''), chr(215), '*'), chr(247), '/'),
        chr(8722) || chr(8211) || chr(8212) || chr(8315) || chr(8304) || chr(185) || chr(178) || chr(179) || chr(8308) || chr(8309) || chr(8310) || chr(8311) || chr(8312) || chr(8313),
        '----0123456789'
      ),
      '\s+', ' ', 'g'
    )
  )
$$;

create or replace function public.a4_parse_unit_canonical(p_raw_unit text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_u text := lower(public.a4_normalize_math_text(p_raw_unit));
begin
  if v_u = '' then
    return '';
  end if;

  v_u := regexp_replace(v_u, '[.,;]+$', '', 'g');
  v_u := regexp_replace(v_u, '\s+', ' ', 'g');
  v_u := btrim(v_u);

  if v_u in ('cm', 'centimetre', 'centimeter', 'centimetres', 'centimeters') then return 'cm'; end if;
  if v_u in ('m', 'metre', 'meter', 'metres', 'meters') then return 'm'; end if;
  if v_u in ('mm', 'millimetre', 'millimeter', 'millimetres', 'millimeters') then return 'mm'; end if;
  if v_u in ('km', 'kilometre', 'kilometer', 'kilometres', 'kilometers') then return 'km'; end if;
  if v_u in ('d', 'dioptre', 'diopter', 'dioptres', 'diopters', 'm^-1', 'm-1', '1/m') then return 'd'; end if;
  if v_u in ('m/s', 'm s^-1', 'm s-1', 'm s^- 1', 'ms^-1', 'ms-1', 'metre/second', 'meter/second', 'metres per second', 'meters per second', 'm per s') then return 'm/s'; end if;
  if v_u in ('km/h', 'kmph', 'km h^-1', 'km h-1') then return 'km/h'; end if;
  if v_u in ('deg', 'degree', 'degrees', chr(176)) then return 'deg'; end if;
  if v_u in ('%', 'percent', 'percentage') then return '%'; end if;
  if v_u in ('kg', 'kilogram', 'kilograms') then return 'kg'; end if;
  if v_u in ('g', 'gm', 'gram', 'grams') then return 'g'; end if;
  if v_u in ('s', 'sec', 'second', 'seconds') then return 's'; end if;

  return replace(v_u, ' ', '');
end $$;

create or replace function public.a4_convert_unit_factor(p_from_unit text, p_to_unit text)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_from text := public.a4_parse_unit_canonical(p_from_unit);
  v_to   text := public.a4_parse_unit_canonical(p_to_unit);
  v_len_from numeric := null;
  v_len_to   numeric := null;
  v_mass_from numeric := null;
  v_mass_to   numeric := null;
begin
  if v_from = '' or v_to = '' or v_from = v_to then
    return 1;
  end if;

  -- Length family normalized to metres
  v_len_from := case v_from when 'mm' then 0.001 when 'cm' then 0.01 when 'm' then 1 when 'km' then 1000 else null end;
  v_len_to   := case v_to   when 'mm' then 0.001 when 'cm' then 0.01 when 'm' then 1 when 'km' then 1000 else null end;
  if v_len_from is not null and v_len_to is not null then
    return v_len_from / v_len_to;
  end if;

  -- Mass family normalized to grams
  v_mass_from := case v_from when 'g' then 1 when 'kg' then 1000 else null end;
  v_mass_to   := case v_to   when 'g' then 1 when 'kg' then 1000 else null end;
  if v_mass_from is not null and v_mass_to is not null then
    return v_mass_from / v_mass_to;
  end if;

  -- Different or incompatible units
  return null;
end $$;

create or replace function public.a4_parse_numeric_quantity(p_input text)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_s text := public.a4_normalize_math_text(p_input);
  v_m text[];
  v_val numeric;
  v_mant numeric;
  v_exp integer;
  v_den numeric;
  v_unit_raw text := '';
begin
  if v_s = '' or length(v_s) > 120 then
    return jsonb_build_object('ok', false);
  end if;

  v_s := regexp_replace(v_s, '^\s*(ans(wer)?\s*[:=-]\s*)', '', 'i');
  -- Allow single leading symbol assignment such as "f = 10 cm" or "P = -0.5 D", reject multi-part "="
  if v_s ~ '^[A-Za-z][A-Za-z0-9_''′]{0,6}\s*=\s*.+$' and v_s !~ '[;]' then
    v_s := btrim(regexp_replace(v_s, '^[A-Za-z][A-Za-z0-9_''′]{0,6}\s*=\s*', ''));
  end if;

  -- Reject multiple separate quantities (except thousands commas inside digits like 200,000,000)
  if v_s ~ '[;]' or v_s ~ '[,]\s*[A-Za-z]' or v_s ~ '[A-Za-z]\s*[,]' then
    return jsonb_build_object('ok', false);
  end if;

  -- 1. Scientific notation: "2 * 10^8 m s^-1" / "2.0 x 10^-3 cm"
  v_m := regexp_match(
    v_s,
    '^\s*([+-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?|\.[0-9]+)\s*\*\s*10\s*\^\s*\(?([+-]?[0-9]{1,3})\)?(?:\s*(.*))?\s*$'
  );
  if v_m is not null then
    begin
      v_mant := replace(v_m[1], ',', '')::numeric;
      v_exp := v_m[2]::integer;
      if abs(v_exp) <= 30 then
        v_val := v_mant * power(10::numeric, v_exp);
        v_unit_raw := btrim(coalesce(v_m[3], ''));
        return jsonb_build_object(
          'ok', true,
          'value', v_val,
          'unit_raw', v_unit_raw,
          'unit_canon', public.a4_parse_unit_canonical(v_unit_raw)
        );
      end if;
    exception when others then
      null;
    end;
  end if;

  -- 2. Shorthand E notation: "2e8 m/s" / "-1.5e-2 m"
  v_m := regexp_match(
    v_s,
    '^\s*([+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)[eE][+-]?[0-9]{1,3})(?:\s*(.*))?\s*$'
  );
  if v_m is not null then
    begin
      v_val := v_m[1]::numeric;
      v_unit_raw := btrim(coalesce(v_m[2], ''));
      return jsonb_build_object(
        'ok', true,
        'value', v_val,
        'unit_raw', v_unit_raw,
        'unit_canon', public.a4_parse_unit_canonical(v_unit_raw)
      );
    exception when others then
      null;
    end;
  end if;

  -- 3. Simple rational fraction: "+1/3", "-60/7 cm"
  v_m := regexp_match(
    v_s,
    '^\s*([+-]?[0-9]+(?:\.[0-9]+)?)\s*/\s*([+-]?[0-9]+(?:\.[0-9]+)?)(?:\s*([A-Za-z%°].*))?\s*$'
  );
  if v_m is not null then
    begin
      v_den := v_m[2]::numeric;
      if v_den <> 0 then
        v_val := v_m[1]::numeric / v_den;
        v_unit_raw := btrim(coalesce(v_m[3], ''));
        return jsonb_build_object(
          'ok', true,
          'value', v_val,
          'unit_raw', v_unit_raw,
          'unit_canon', public.a4_parse_unit_canonical(v_unit_raw)
        );
      end if;
    exception when others then
      null;
    end;
  end if;

  -- 4. Standard number with optional unit: "10 cm", "-0.5 D", "+16", "200000000 m/s"
  v_m := regexp_match(
    v_s,
    '^\s*([+-]?(?:(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?|\.[0-9]+))(?:\s*(.*))?\s*$'
  );
  if v_m is not null then
    begin
      v_val := replace(v_m[1], ',', '')::numeric;
      v_unit_raw := btrim(coalesce(v_m[2], ''));
      -- Reject prose tail such as "30 cm in front of the mirror" (words besides clean units)
      if v_unit_raw ~ '\s+(in|of|at|on|from|behind|beyond|front|image|object|virtual|real|lens|mirror|concave|convex)\y' then
        return jsonb_build_object('ok', false);
      end if;
      return jsonb_build_object(
        'ok', true,
        'value', v_val,
        'unit_raw', v_unit_raw,
        'unit_canon', public.a4_parse_unit_canonical(v_unit_raw)
      );
    exception when others then
      null;
    end;
  end if;

  return jsonb_build_object('ok', false);
end $$;

create or replace function public.a4_is_single_scalar_numerical(
  p_correct_answer text,
  p_accepted_answers text[],
  p_unit text
)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_ca text := public.a4_clean_answer(p_correct_answer);
  v_parsed jsonb;
  v_var text;
begin
  if v_ca is null then
    return false;
  end if;

  v_parsed := public.a4_parse_numeric_quantity(v_ca);
  if (v_parsed->>'ok')::boolean is true then
    return true;
  end if;

  -- Also accept when primary correct_answer is short equation + at least one accepted_answer parses cleanly as single scalar
  if length(v_ca) <= 40 and p_accepted_answers is not null then
    foreach v_var in array p_accepted_answers loop
      v_parsed := public.a4_parse_numeric_quantity(v_var);
      if (v_parsed->>'ok')::boolean is true then
        return true;
      end if;
    end loop;
  end if;

  return false;
end $$;

create or replace function public.a4_check_text_variants(
  p_submitted text,
  p_correct_answer text,
  p_accepted_answers text[],
  p_preserve_case boolean default false
)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_sub text := btrim(coalesce(p_submitted, ''));
  v_cand text;
  v_all text[];
  v_n1 text;
  v_n2 text;
begin
  if v_sub = '' then
    return false;
  end if;

  if public.a4_clean_answer(p_correct_answer) is not null then
    v_all := array[p_correct_answer] || coalesce(p_accepted_answers, '{}'::text[]);
  else
    v_all := coalesce(p_accepted_answers, '{}'::text[]);
  end if;

  if coalesce(array_length(v_all, 1), 0) = 0 then
    return false;
  end if;

  if p_preserve_case then
    -- Canonicalize chemical / algebraic equation separators & spacing while preserving element case (CO vs Co)
    v_n1 := regexp_replace(public.a4_normalize_math_text(v_sub), '\s*(->|=>|→)\s*', ' -> ', 'g');
    v_n1 := regexp_replace(v_n1, '\s*([+=])\s*', ' \1 ', 'g');
    v_n1 := btrim(regexp_replace(v_n1, '\s+', ' ', 'g'), '. ');
    foreach v_cand in array v_all loop
      if public.a4_clean_answer(v_cand) is not null then
        v_n2 := regexp_replace(public.a4_normalize_math_text(v_cand), '\s*(->|=>|→)\s*', ' -> ', 'g');
        v_n2 := regexp_replace(v_n2, '\s*([+=])\s*', ' \1 ', 'g');
        v_n2 := btrim(regexp_replace(v_n2, '\s+', ' ', 'g'), '. ');
        if v_n1 <> '' and v_n1 = v_n2 then
          return true;
        end if;
      end if;
    end loop;
    return false;
  end if;

  foreach v_cand in array v_all loop
    if public.a4_clean_answer(v_cand) is not null and public.a4_check_short_answer(v_sub, v_cand) then
      return true;
    end if;
  end loop;

  return false;
end $$;

create or replace function public.a4_check_numerical_answer(
  p_submitted text,
  p_correct_answer text,
  p_accepted_answers text[],
  p_unit text,
  p_tolerance numeric default 0
)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_sub text := btrim(coalesce(p_submitted, ''));
  v_tol numeric := greatest(coalesce(p_tolerance, 0), 1e-6);
  v_sub_q jsonb;
  v_sub_val numeric;
  v_sub_unit text;
  v_exp_unit text := public.a4_parse_unit_canonical(p_unit);
  v_cand text;
  v_all text[];
  v_tgt_q jsonb;
  v_tgt_val numeric;
  v_tgt_unit text;
  v_factor numeric;
begin
  if v_sub = '' then
    return false;
  end if;

  -- 1. Try numeric comparison against parsed primary/accepted targets
  v_sub_q := public.a4_parse_numeric_quantity(v_sub);
  if (v_sub_q->>'ok')::boolean is true then
    v_sub_val := (v_sub_q->>'value')::numeric;
    v_sub_unit := coalesce(v_sub_q->>'unit_canon', '');

    v_all := array[p_correct_answer] || coalesce(p_accepted_answers, '{}'::text[]);
    foreach v_cand in array v_all loop
      if public.a4_clean_answer(v_cand) is not null then
        v_tgt_q := public.a4_parse_numeric_quantity(v_cand);
        if (v_tgt_q->>'ok')::boolean is true then
          v_tgt_val := (v_tgt_q->>'value')::numeric;
          v_tgt_unit := coalesce(nullif(v_tgt_q->>'unit_canon', ''), v_exp_unit);

          if v_sub_unit = '' or v_tgt_unit = '' then
            if abs(v_sub_val - v_tgt_val) <= v_tol then
              return true;
            end if;
          else
            v_factor := public.a4_convert_unit_factor(v_sub_unit, v_tgt_unit);
            if v_factor is not null and abs((v_sub_val * v_factor) - v_tgt_val) <= v_tol then
              return true;
            end if;
          end if;
        end if;
      end if;
    end loop;
  end if;

  -- 2. Fallback to exact normalized variant match (never substring)
  return public.a4_check_text_variants(v_sub, p_correct_answer, p_accepted_answers, false);
end $$;

-- Central evaluation-spec resolver (imported key takes structured precedence when present;
-- otherwise preserves exact migration 42 evaluation rules for existing NCERT bank questions).
create or replace function public.a4_resolve_answer_key_spec(
  p_options jsonb,
  p_q_answer text,
  p_qtype text,
  p_question_text text,
  p_ak_id uuid,
  p_ak_type text,
  p_ak_opt text,
  p_ak_opts text[],
  p_ak_answer text,
  p_ak_accepted text[],
  p_ak_unit text,
  p_ak_tol numeric,
  p_ak_explanation text,
  p_ak_steps jsonb,
  p_ak_marking text[],
  p_ak_conf numeric,
  p_ak_ver_status text,
  p_ak_rev_req boolean,
  p_ak_rev_reason text,
  p_ak_source text
)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_parsed_opts text[] := public.a4_parse_options(p_options, p_question_text, p_qtype);
  v_opt_count integer := coalesce(array_length(v_parsed_opts, 1), 0);
  v_has_ak boolean := (p_ak_id is not null);
  v_clean_ans text;
  v_mode text;
  v_is_gradable boolean := false;
  v_is_verified boolean := false;
  v_coin_eligible boolean := false;
  v_key_ver text;
  v_rev_req boolean := coalesce(p_ak_rev_req, false);
  v_cidx integer := null;
  v_cindices integer[] := '{}'::integer[];
  v_opt_item text;
  v_matched integer;
begin
  if not v_has_ak then
    v_clean_ans := public.a4_clean_answer(p_q_answer);
    v_mode := public.a4_question_answer_mode(p_options, p_q_answer, p_qtype, p_question_text);
    v_is_gradable := public.a4_is_question_verifiable(p_options, p_q_answer, p_qtype, p_question_text);
    v_is_verified := v_is_gradable;
    v_coin_eligible := v_is_gradable;
    v_key_ver := case when v_is_gradable then 'ncert_bank' else 'missing' end;

    if v_is_gradable and v_mode in ('mcq', 'true_false') then
      v_cidx := public.a4_match_option_index(v_clean_ans, v_parsed_opts);
      if v_cidx is not null then v_cindices := array[v_cidx]; end if;
    elsif v_is_gradable and v_mode = 'mcq_multi' then
      v_cindices := public.a4_match_option_indices(v_clean_ans, v_parsed_opts);
      if coalesce(array_length(v_cindices, 1), 0) = 1 then v_cidx := v_cindices[1]; end if;
    end if;

    return jsonb_build_object(
      'has_answer_key', false,
      'answer_key_id', null,
      'answer_mode', v_mode,
      'source_answer_type', lower(coalesce(nullif(btrim(p_qtype), ''), 'question')),
      'is_gradable', v_is_gradable,
      'is_verified', v_is_verified,
      'coin_eligible', v_coin_eligible,
      'key_verification_status', v_key_ver,
      'review_required', false,
      'review_reason', null,
      'effective_answer', v_clean_ans,
      'accepted_answers', '[]'::jsonb,
      'correct_index', v_cidx,
      'correct_indices', to_jsonb(v_cindices),
      'unit', null,
      'tolerance', null,
      'explanation', null,
      'solution_steps', '[]'::jsonb,
      'marking_points', '[]'::jsonb,
      'confidence', null,
      'source_basis', null
    );
  end if;

  -- Imported answer key exists
  v_clean_ans := public.a4_clean_answer(p_ak_answer);
  v_key_ver := coalesce(nullif(btrim(p_ak_ver_status), ''), 'unverified');
  if v_key_ver in ('review_required', 'rejected') then
    v_rev_req := true;
  end if;

  -- Resolve option indices if question has interactive options
  if v_opt_count >= 2 then
    if coalesce(array_length(p_ak_opts, 1), 0) > 0 then
      foreach v_opt_item in array p_ak_opts loop
        v_matched := public.a4_match_option_index(v_opt_item, v_parsed_opts);
        if v_matched is not null and not (v_matched = any(v_cindices)) then
          v_cindices := array_append(v_cindices, v_matched);
        end if;
      end loop;
      if coalesce(array_length(v_cindices, 1), 0) > 0 then
        v_cindices := (select array_agg(x order by x) from unnest(v_cindices) x);
      end if;
    end if;

    if coalesce(array_length(v_cindices, 1), 0) = 0 and public.a4_clean_answer(p_ak_opt) is not null then
      v_matched := public.a4_match_option_index(p_ak_opt, v_parsed_opts);
      if v_matched is not null then
        v_cindices := array[v_matched];
      end if;
    end if;

    if coalesce(array_length(v_cindices, 1), 0) = 0 and v_clean_ans is not null then
      v_cindices := public.a4_match_option_indices(v_clean_ans, v_parsed_opts);
    end if;

    if coalesce(array_length(v_cindices, 1), 0) = 1 then
      v_cidx := v_cindices[1];
    end if;

    if p_ak_type = 'mcq_multi' or coalesce(array_length(v_cindices, 1), 0) >= 2 then
      v_mode := 'mcq_multi';
    elsif v_opt_count = 2 and lower(v_parsed_opts[1]) = 'true' and lower(v_parsed_opts[2]) = 'false' then
      v_mode := 'true_false';
    else
      v_mode := 'mcq';
    end if;

    v_is_gradable := (
      not v_rev_req
      and v_key_ver not in ('review_required', 'unverified', 'rejected')
      and (
        (v_mode in ('mcq', 'true_false') and v_cidx is not null)
        or (v_mode = 'mcq_multi' and coalesce(array_length(v_cindices, 1), 0) >= 1)
      )
    );
  elsif p_ak_type = 'true_false' then
    v_mode := 'true_false';
    v_cidx := case
      when lower(coalesce(v_clean_ans, '')) in ('true', 't', '(a)', 'a') then 0
      when lower(coalesce(v_clean_ans, '')) in ('false', 'f', '(b)', 'b') then 1
      else null
    end;
    if v_cidx is not null then v_cindices := array[v_cidx]; end if;
    v_is_gradable := (
      not v_rev_req
      and v_key_ver not in ('review_required', 'unverified', 'rejected')
      and v_cidx is not null
    );
  elsif p_ak_type = 'numerical' and not v_rev_req and public.a4_is_single_scalar_numerical(v_clean_ans, p_ak_accepted, p_ak_unit) then
    v_mode := 'numerical';
    v_is_gradable := (v_key_ver not in ('review_required', 'unverified', 'rejected'));
  elsif p_ak_type = 'fill_in_blank' and v_clean_ans is not null then
    v_mode := 'short';
    v_is_gradable := (
      not v_rev_req
      and v_key_ver not in ('review_required', 'unverified', 'rejected')
      and length(v_clean_ans) <= 80
    );
  elsif p_ak_type = 'equation' and v_clean_ans is not null and length(v_clean_ans) <= 100 and v_clean_ans !~ '[\n\r]' and v_clean_ans !~* '\y(explain|because|therefore|hence)\y' then
    v_mode := 'short';
    v_is_gradable := (
      not v_rev_req
      and v_key_ver not in ('review_required', 'unverified', 'rejected')
    );
  elsif p_ak_type = 'short_answer'
    and v_clean_ans is not null
    and length(v_clean_ans) <= 45
    and v_clean_ans !~ '[\n\r.;]'
    and v_clean_ans !~* '\y(prove|show that|explain|because|therefore|hence|assume|let |figure|diagram)\y' then
    v_mode := 'short';
    v_is_gradable := (
      not v_rev_req
      and v_key_ver not in ('review_required', 'unverified', 'rejected')
    );
  else
    -- Descriptive short_answer, long_answer, diagram, multi-part numerical word problems, or review_required -> self-review
    v_mode := 'self_study';
    v_is_gradable := false;
  end if;

  -- Strictly enforce Phase 5 coin rules:
  -- Only independently verified, non-review-required, deterministically gradable keys award automatic coins.
  v_coin_eligible := (
    v_is_gradable
    and not v_rev_req
    and v_key_ver in ('verified', 'human_verified', 'ncert_verified')
  );
  v_is_verified := v_coin_eligible;

  return jsonb_build_object(
    'has_answer_key', true,
    'answer_key_id', p_ak_id,
    'answer_mode', v_mode,
    'source_answer_type', p_ak_type,
    'is_gradable', v_is_gradable,
    'is_verified', v_is_verified,
    'coin_eligible', v_coin_eligible,
    'key_verification_status', v_key_ver,
    'review_required', v_rev_req,
    'review_reason', p_ak_rev_reason,
    'effective_answer', v_clean_ans,
    'accepted_answers', to_jsonb(coalesce(p_ak_accepted, '{}'::text[])),
    'correct_index', v_cidx,
    'correct_indices', to_jsonb(v_cindices),
    'unit', nullif(btrim(coalesce(p_ak_unit, '')), ''),
    'tolerance', p_ak_tol,
    'explanation', nullif(btrim(coalesce(p_ak_explanation, '')), ''),
    'solution_steps', coalesce(p_ak_steps, '[]'::jsonb),
    'marking_points', to_jsonb(coalesce(p_ak_marking, '{}'::text[])),
    'confidence', p_ak_conf,
    'source_basis', p_ak_source
  );
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 4. Admin RPCs (Preview, Idempotent Batch Import, Status Verification)
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.get_my_answer_key_admin_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_auth boolean := public.a4_is_platform_admin();
  v_role text := null;
begin
  if v_uid is null then
    return jsonb_build_object('authorized', false, 'role', null);
  end if;
  select p.role into v_role from public.profiles p where p.id = v_uid;
  return jsonb_build_object(
    'authorized', v_auth,
    'role', coalesce(v_role, 'none')
  );
end $$;

create or replace function public.admin_preview_ncert_answer_keys(p_question_ids bigint[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ids bigint[];
  v_questions jsonb;
  v_existing jsonb;
begin
  if not public.a4_is_platform_admin() then
    raise exception 'platform administrator access required' using errcode = '42501';
  end if;

  select coalesce(array_agg(sub.x order by sub.x), '{}'::bigint[])
    into v_ids
    from (
      select distinct x
        from unnest(coalesce(p_question_ids, '{}'::bigint[])) as x
       where x is not null
       order by x
       limit 500
    ) sub;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return jsonb_build_object('questions', '[]'::jsonb, 'existing_keys', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'class_grade', q.class_grade,
    'subject', q.subject,
    'chapter', q.chapter,
    'question_number', q.question_number,
    'question_text', q.question_text,
    'question_type', q.question_type,
    'difficulty', q.difficulty,
    'options', to_jsonb(public.a4_parse_options(q.options, q.question_text, q.question_type)),
    'raw_options', q.options,
    'existing_bank_answer', q.answer,
    'quality_status', q.quality_status
  ) order by q.id), '[]'::jsonb)
    into v_questions
    from public.ncert_questions q
   where q.id = any(v_ids);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', ak.id,
    'question_id', ak.question_id,
    'answer_type', ak.answer_type,
    'correct_option', ak.correct_option,
    'correct_options', to_jsonb(ak.correct_options),
    'correct_answer', ak.correct_answer,
    'verification_status', ak.verification_status,
    'review_required', ak.review_required,
    'review_reason', ak.review_reason,
    'confidence', ak.confidence,
    'import_batch_id', ak.import_batch_id,
    'updated_at', ak.updated_at
  ) order by ak.question_id), '[]'::jsonb)
    into v_existing
    from public.ncert_question_answer_keys ak
   where ak.question_id = any(v_ids);

  return jsonb_build_object(
    'questions', coalesce(v_questions, '[]'::jsonb),
    'existing_keys', coalesce(v_existing, '[]'::jsonb)
  );
end $$;

create or replace function public.admin_get_ncert_answer_key_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.a4_is_platform_admin() then
    raise exception 'platform administrator access required' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'total_keys', (select count(*)::int from public.ncert_question_answer_keys),
      'verified_keys', (select count(*)::int from public.ncert_question_answer_keys where verification_status in ('verified', 'human_verified', 'ncert_verified') and not review_required),
      'model_generated_keys', (select count(*)::int from public.ncert_question_answer_keys where verification_status = 'model_generated' and not review_required),
      'review_required_keys', (select count(*)::int from public.ncert_question_answer_keys where review_required or verification_status = 'review_required'),
      'recent_batches', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', b.id,
          'source_batch_id', b.source_batch_id,
          'class_grade', b.class_grade,
          'subject', b.subject,
          'chapter', b.chapter,
          'total_records', b.total_records,
          'inserted_count', b.inserted_count,
          'overwritten_count', b.overwritten_count,
          'skipped_count', b.skipped_count,
          'rejected_count', b.rejected_count,
          'overwrite_mode', b.overwrite_mode,
          'created_at', b.created_at
        ) order by b.created_at desc)
        from (select * from public.ncert_answer_key_batches order by created_at desc limit 10) b
      ), '[]'::jsonb)
    )
  );
end $$;

create or replace function public.admin_import_ncert_answer_keys(
  p_batch_metadata jsonb,
  p_records jsonb,
  p_overwrite boolean default false,
  p_fail_on_error boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_meta jsonb := coalesce(p_batch_metadata, '{}'::jsonb);
  v_overwrite boolean := coalesce(p_overwrite, false);
  v_fail_on_error boolean := coalesce(p_fail_on_error, false);
  v_batch_id uuid;
  v_total integer := 0;
  v_valid integer := 0;
  v_inserted integer := 0;
  v_overwritten integer := 0;
  v_skipped integer := 0;
  v_rejected integer := 0;
  v_rejected_list jsonb := '[]'::jsonb;
  v_skipped_list jsonb := '[]'::jsonb;
  v_seen_qids bigint[] := '{}'::bigint[];
  v_rec jsonb;
  v_idx integer := -1;
  v_qid bigint;
  v_q record;
  v_opts text[];
  v_opt_count integer;
  v_type text;
  v_copt text;
  v_copts text[];
  v_cans text;
  v_accepted text[];
  v_unit text;
  v_tol numeric;
  v_exp text;
  v_steps jsonb;
  v_mp text[];
  v_conf numeric;
  v_ver text;
  v_rev boolean;
  v_rev_reason text;
  v_source text;
  v_exists_id uuid;
  v_matched integer;
  v_opt_val text;
  v_err text;
begin
  if not public.a4_is_platform_admin() then
    raise exception 'platform administrator access required' using errcode = '42501';
  end if;

  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'invalid_records_payload');
  end if;

  v_total := jsonb_array_length(p_records);
  if v_total = 0 then
    return jsonb_build_object('ok', false, 'code', 'empty_records');
  end if;
  if v_total > 500 then
    return jsonb_build_object('ok', false, 'code', 'batch_limit_exceeded');
  end if;

  insert into public.ncert_answer_key_batches (
    source_batch_id, class_grade, subject, chapter, metadata,
    total_records, overwrite_mode, imported_by
  ) values (
    nullif(btrim(coalesce(v_meta->>'batch_id', '')), ''),
    nullif(btrim(coalesce(v_meta->>'class', v_meta->>'class_grade', '')), ''),
    nullif(btrim(coalesce(v_meta->>'subject', '')), ''),
    nullif(btrim(coalesce(v_meta->>'chapter', '')), ''),
    v_meta,
    v_total,
    v_overwrite,
    v_uid
  )
  returning id into v_batch_id;

  for v_rec in select value from jsonb_array_elements(p_records) loop
    v_idx := v_idx + 1;
    v_err := null;
    v_qid := null;

    begin
      if jsonb_typeof(v_rec) <> 'object' then
        v_err := 'record_not_object';
      else
        if (v_rec->>'question_id') ~ '^[0-9]+$' then
          v_qid := (v_rec->>'question_id')::bigint;
        else
          v_err := 'invalid_question_id';
        end if;
      end if;

      if v_err is null and v_qid = any(v_seen_qids) then
        v_err := 'duplicate_question_id_in_batch';
      end if;

      if v_err is null then
        v_seen_qids := array_append(v_seen_qids, v_qid);
        select q.id, q.question_text, q.question_type, q.options
          into v_q
          from public.ncert_questions q
         where q.id = v_qid;
        if not found then
          v_err := 'unknown_question_id';
        end if;
      end if;

      if v_err is null then
        v_type := lower(btrim(coalesce(v_rec->>'answer_type', '')));
        if v_type not in ('mcq', 'mcq_multi', 'true_false', 'numerical', 'fill_in_blank', 'short_answer', 'long_answer', 'assertion_reason', 'equation', 'diagram') then
          v_err := 'invalid_answer_type';
        end if;
      end if;

      if v_err is null then
        v_cans := nullif(btrim(coalesce(v_rec->>'correct_answer', '')), '');
        if v_cans is null then
          v_err := 'missing_correct_answer';
        end if;
      end if;

      if v_err is null and nullif(btrim(coalesce(v_rec->>'confidence', '')), '') is not null then
        begin
          v_conf := btrim(v_rec->>'confidence')::numeric;
          if v_conf < 0 or v_conf > 1 then
            v_err := 'confidence_out_of_range';
          end if;
        exception when others then
          v_err := 'invalid_confidence';
        end;
      else
        v_conf := null;
      end if;

      if v_err is null and nullif(btrim(coalesce(v_rec->>'tolerance', '')), '') is not null then
        begin
          v_tol := btrim(v_rec->>'tolerance')::numeric;
          if v_tol < 0 then
            v_err := 'negative_tolerance';
          end if;
        exception when others then
          v_err := 'invalid_tolerance';
        end;
      else
        v_tol := null;
      end if;

      if v_err is null then
        v_ver := lower(btrim(coalesce(nullif(v_rec->>'verification_status', ''), 'model_generated')));
        if v_ver not in ('model_generated', 'review_required', 'unverified', 'verified', 'human_verified', 'ncert_verified', 'rejected') then
          v_err := 'invalid_verification_status';
        end if;
      end if;

      v_copt := nullif(btrim(coalesce(v_rec->>'correct_option', '')), '');
      select coalesce(array_agg(btrim(x)), '{}'::text[])
        into v_copts
        from jsonb_array_elements_text(
          case when jsonb_typeof(v_rec->'correct_options') = 'array' then v_rec->'correct_options' else '[]'::jsonb end
        ) as t(x)
       where btrim(x) <> '';

      if v_err is null then
        v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
        v_opt_count := coalesce(array_length(v_opts, 1), 0);

        if v_type = 'mcq' and v_opt_count >= 2 then
          if v_copt is not null then
            v_matched := public.a4_match_option_index(v_copt, v_opts);
            if v_matched is null then
              v_err := 'invalid_mcq_option_id';
            end if;
          else
            v_matched := public.a4_match_option_index(v_cans, v_opts);
            if v_matched is null then
              v_err := 'missing_or_invalid_mcq_option';
            end if;
          end if;
        elsif v_type = 'mcq_multi' and v_opt_count >= 2 then
          if coalesce(array_length(v_copts, 1), 0) = 0 then
            v_err := 'missing_mcq_multi_options';
          else
            foreach v_opt_val in array v_copts loop
              if public.a4_match_option_index(v_opt_val, v_opts) is null then
                v_err := 'invalid_mcq_multi_option_id';
                exit;
              end if;
            end loop;
          end if;
        elsif v_type = 'mcq' and v_opt_count = 0 and v_copt is null then
          v_err := 'missing_mcq_option';
        end if;
      end if;
    exception when others then
      v_err := coalesce(v_err, 'malformed_record');
    end;

    if v_err is not null then
      v_rejected := v_rejected + 1;
      v_rejected_list := v_rejected_list || jsonb_build_array(jsonb_build_object(
        'index', v_idx,
        'question_id', v_qid,
        'reason', v_err
      ));
      if v_fail_on_error then
        raise exception 'import validation failed at question_id %: %', coalesce(v_qid::text, 'unknown'), v_err using errcode = '22023';
      end if;
      continue;
    end if;

    v_valid := v_valid + 1;

    select coalesce(array_agg(btrim(x)), '{}'::text[])
      into v_accepted
      from jsonb_array_elements_text(
        case when jsonb_typeof(v_rec->'accepted_answers') = 'array' then v_rec->'accepted_answers' else '[]'::jsonb end
      ) as t(x)
     where btrim(x) <> '';

    select coalesce(array_agg(btrim(x)), '{}'::text[])
      into v_mp
      from jsonb_array_elements_text(
        case when jsonb_typeof(v_rec->'marking_points') = 'array' then v_rec->'marking_points' else '[]'::jsonb end
      ) as t(x)
     where btrim(x) <> '';

    v_steps := case when jsonb_typeof(v_rec->'solution_steps') = 'array' then v_rec->'solution_steps' else '[]'::jsonb end;
    v_unit := nullif(btrim(coalesce(v_rec->>'unit', '')), '');
    v_exp := nullif(btrim(coalesce(v_rec->>'explanation', '')), '');
    v_rev := coalesce((v_rec->>'review_required')::boolean, false) or v_ver = 'review_required';
    v_rev_reason := nullif(btrim(coalesce(v_rec->>'review_reason', '')), '');
    v_source := nullif(btrim(coalesce(v_rec->>'source_basis', '')), '');

    select ak.id into v_exists_id
      from public.ncert_question_answer_keys ak
     where ak.question_id = v_qid
     for update;

    if found then
      if not v_overwrite then
        v_skipped := v_skipped + 1;
        v_skipped_list := v_skipped_list || jsonb_build_array(jsonb_build_object(
          'question_id', v_qid,
          'existing_id', v_exists_id,
          'reason', 'existing_answer_key_skipped'
        ));
        continue;
      end if;

      update public.ncert_question_answer_keys
         set answer_type         = v_type,
             correct_option      = v_copt,
             correct_options     = coalesce(v_copts, '{}'::text[]),
             correct_answer      = v_cans,
             accepted_answers    = coalesce(v_accepted, '{}'::text[]),
             unit                = v_unit,
             tolerance           = v_tol,
             explanation         = v_exp,
             solution_steps      = v_steps,
             marking_points      = coalesce(v_mp, '{}'::text[]),
             confidence          = v_conf,
             verification_status = v_ver,
             review_required     = v_rev,
             review_reason       = v_rev_reason,
             source_basis        = v_source,
             import_batch_id     = v_batch_id,
             updated_by          = v_uid,
             verified_by         = case when v_ver in ('verified', 'human_verified', 'ncert_verified') and not v_rev then v_uid else null end,
             verified_at         = case when v_ver in ('verified', 'human_verified', 'ncert_verified') and not v_rev then now() else null end
       where id = v_exists_id;

      v_overwritten := v_overwritten + 1;
    else
      insert into public.ncert_question_answer_keys (
        question_id, answer_type, correct_option, correct_options, correct_answer,
        accepted_answers, unit, tolerance, explanation, solution_steps, marking_points,
        confidence, verification_status, review_required, review_reason, source_basis,
        import_batch_id, created_by, updated_by, verified_by, verified_at
      ) values (
        v_qid, v_type, v_copt, coalesce(v_copts, '{}'::text[]), v_cans,
        coalesce(v_accepted, '{}'::text[]), v_unit, v_tol, v_exp, v_steps, coalesce(v_mp, '{}'::text[]),
        v_conf, v_ver, v_rev, v_rev_reason, v_source,
        v_batch_id, v_uid, v_uid,
        case when v_ver in ('verified', 'human_verified', 'ncert_verified') and not v_rev then v_uid else null end,
        case when v_ver in ('verified', 'human_verified', 'ncert_verified') and not v_rev then now() else null end
      );

      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update public.ncert_answer_key_batches
     set valid_records     = v_valid,
         inserted_count    = v_inserted,
         overwritten_count = v_overwritten,
         skipped_count     = v_skipped,
         rejected_count    = v_rejected,
         rejected_summary  = v_rejected_list
   where id = v_batch_id;

  return jsonb_build_object(
    'ok', true,
    'batch_id', v_batch_id,
    'total_records', v_total,
    'valid_records', v_valid,
    'inserted_count', v_inserted,
    'overwritten_count', v_overwritten,
    'skipped_count', v_skipped,
    'rejected_count', v_rejected,
    'skipped_records', v_skipped_list,
    'rejected_records', v_rejected_list
  );
end $$;

create or replace function public.admin_set_ncert_answer_key_verification(
  p_question_ids bigint[],
  p_verification_status text,
  p_review_required boolean default false,
  p_review_reason text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text := lower(btrim(coalesce(p_verification_status, '')));
  v_rev boolean := coalesce(p_review_required, false) or v_status in ('review_required', 'rejected');
  v_updated integer := 0;
begin
  if not public.a4_is_platform_admin() then
    raise exception 'platform administrator access required' using errcode = '42501';
  end if;

  if v_status not in ('model_generated', 'review_required', 'unverified', 'verified', 'human_verified', 'ncert_verified', 'rejected') then
    return jsonb_build_object('ok', false, 'code', 'invalid_verification_status');
  end if;

  update public.ncert_question_answer_keys
     set verification_status = v_status,
         review_required     = v_rev,
         review_reason       = case when v_rev then coalesce(nullif(btrim(coalesce(p_review_reason, '')), ''), review_reason) else null end,
         updated_by          = v_uid,
         verified_by         = case when v_status in ('verified', 'human_verified', 'ncert_verified') and not v_rev then v_uid else null end,
         verified_at         = case when v_status in ('verified', 'human_verified', 'ncert_verified') and not v_rev then now() else null end
   where question_id = any(coalesce(p_question_ids, '{}'::bigint[]));

  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', true, 'updated_count', v_updated, 'verification_status', v_status, 'review_required', v_rev);
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 5. Verified-Only Streak & Stats Integrity + Upgraded Practice RPCs
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_student_streak(p_uid uuid, p_tz text default 'Asia/Kolkata')
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_dates date[];
  v_anchor date;
  v_streak integer := 0;
  v_expected date;
  d date;
begin
  -- Streak rule: only independently verified correct practice answers count.
  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = p_uid
         and a.status = 'answered'
         and a.is_verified = true
         and a.is_correct = true
         and a.attempted_at >= (now() - interval '400 days')
    ) t;

  if v_dates is null or array_length(v_dates, 1) is null then
    return 0;
  end if;

  v_anchor := v_dates[1];
  if v_anchor < v_today - 1 then
    return 0;
  end if;

  v_expected := v_anchor;
  foreach d in array v_dates loop
    if d = v_expected then
      v_streak := v_streak + 1;
      v_expected := v_expected - 1;
    else
      exit;
    end if;
  end loop;

  return v_streak;
end $$;

create or replace function public.a4_recompute_student_stats(p_uid uuid, p_tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_dates date[];
  v_total_days integer := 0;
  v_current_streak integer := 0;
  v_longest_streak integer := 0;
  v_run integer := 0;
  v_prev_date date := null;
  v_expected date;
  d date;
  v_last_active date := null;
  v_prev_active date := null;
  v_today_completed boolean := false;
  v_unique_correct integer := 0;
  v_verified_attempted integer := 0;
  v_verified_correct integer := 0;
  v_highest_tier text := null;
  v_unlocked_keys text[] := '{}'::text[];
  v_newly_unlocked jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('student_stats:' || p_uid::text));

  select
    coalesce(count(distinct a.question_id) filter (where a.is_verified = true and a.is_correct = true), 0)::int,
    coalesce(count(*) filter (where a.is_verified = true and a.is_correct is not null), 0)::int,
    coalesce(count(*) filter (where a.is_verified = true and a.is_correct = true), 0)::int
    into v_unique_correct, v_verified_attempted, v_verified_correct
    from public.ncert_practice_attempts a
   where a.user_id = p_uid
     and a.status = 'answered';

  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = p_uid
         and a.status = 'answered'
         and a.is_verified = true
         and a.is_correct = true
    ) t;

  if v_dates is not null and array_length(v_dates, 1) is not null then
    v_total_days := array_length(v_dates, 1);
    v_last_active := v_dates[1];
    v_today_completed := (v_last_active = v_today);

    if v_today_completed and v_total_days >= 2 then
      v_prev_active := v_dates[2];
    elsif not v_today_completed then
      v_prev_active := v_last_active;
    end if;

    if v_last_active >= v_today - 1 then
      v_expected := v_last_active;
      foreach d in array v_dates loop
        if d = v_expected then
          v_current_streak := v_current_streak + 1;
          v_expected := v_expected - 1;
        else
          exit;
        end if;
      end loop;
    end if;

    foreach d in array v_dates loop
      if v_prev_date is not null and (v_prev_date - d) = 1 then
        v_run := v_run + 1;
      else
        v_run := 1;
      end if;
      if v_run > v_longest_streak then
        v_longest_streak := v_run;
      end if;
      v_prev_date := d;
    end loop;
  end if;

  with ins as (
    insert into public.student_achievement_badges (user_id, badge_key, unique_solved_at_unlock)
    select p_uid, d.badge_key, v_unique_correct
      from public.achievement_badge_definitions d
     where d.is_active = true
       and d.threshold <= v_unique_correct
    on conflict (user_id, badge_key) do nothing
    returning badge_key
  )
  select coalesce(array_agg(badge_key), '{}'::text[])
    into v_unlocked_keys
    from ins;

  if coalesce(array_length(v_unlocked_keys, 1), 0) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'badge_key', d.badge_key,
      'tier', d.tier,
      'title', d.name,
      'subtitle', d.description,
      'milestone_count', d.threshold
    ) order by d.sort_order asc), '[]'::jsonb)
      into v_newly_unlocked
      from public.achievement_badge_definitions d
     where d.badge_key = any(v_unlocked_keys);
  end if;

  select d.tier
    into v_highest_tier
    from public.student_achievement_badges b
    join public.achievement_badge_definitions d on d.badge_key = b.badge_key
   where b.user_id = p_uid
   order by d.sort_order desc
   limit 1;

  insert into public.student_practice_stats (
    user_id, current_streak, longest_streak, total_active_days, last_active_date,
    unique_correct_count, verified_attempted_count, verified_correct_count,
    highest_badge_tier, stats_timezone, updated_at
  ) values (
    p_uid, v_current_streak, v_longest_streak, v_total_days, v_last_active,
    v_unique_correct, v_verified_attempted, v_verified_correct,
    v_highest_tier, v_tz, now()
  )
  on conflict (user_id) do update
     set current_streak = excluded.current_streak,
         longest_streak = excluded.longest_streak,
         total_active_days = excluded.total_active_days,
         last_active_date = excluded.last_active_date,
         unique_correct_count = excluded.unique_correct_count,
         verified_attempted_count = excluded.verified_attempted_count,
         verified_correct_count = excluded.verified_correct_count,
         highest_badge_tier = excluded.highest_badge_tier,
         stats_timezone = excluded.stats_timezone,
         updated_at = now();

  return jsonb_build_object(
    'current_streak', v_current_streak,
    'longest_streak', v_longest_streak,
    'total_active_days', v_total_days,
    'today_completed', v_today_completed,
    'last_active_date', v_last_active,
    'previous_active_day', v_prev_active,
    'unique_correct_count', v_unique_correct,
    'verified_attempted_count', v_verified_attempted,
    'verified_correct_count', v_verified_correct,
    'highest_badge_tier', v_highest_tier,
    'newly_unlocked_badges', v_newly_unlocked
  );
end $$;

create or replace function public.get_practice_questions(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_bookmarked_only boolean default false,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_total integer;
  v_questions jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if p_session_id is not null and not exists (
    select 1 from public.ncert_practice_sessions s where s.id = p_session_id and s.user_id = v_uid
  ) then
    raise exception 'forbidden session' using errcode = '42501';
  end if;

  with filtered as (
    select q.id, q.question_number, q.question_text, q.question_type, q.difficulty,
           q.answer, q.options, q.image_url, q.figure_ref, q.question_table, q.section,
           public.a4_parse_options(q.options, q.question_text, q.question_type) as parsed_options
      from public.ncert_questions q
     where q.class_grade = p_class
       and q.subject = any(v_spells)
       and q.chapter = p_chapter
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
       and (v_type is null or q.question_type = v_type)
       and (v_diff is null or lower(coalesce(q.difficulty, '')) = v_diff)
       and (not coalesce(p_bookmarked_only, false) or exists (
            select 1 from public.ncert_practice_bookmarks b
             where b.user_id = v_uid and b.question_id = q.id
       ))
  ),
  counted as (
    select count(*)::int as total from filtered
  ),
  paged as (
    select f.*,
           public.a4_resolve_answer_key_spec(
             f.options, f.answer, f.question_type, f.question_text,
             ak.id, ak.answer_type, ak.correct_option, ak.correct_options, ak.correct_answer,
             ak.accepted_answers, ak.unit, ak.tolerance, ak.explanation, ak.solution_steps,
             ak.marking_points, ak.confidence, ak.verification_status, ak.review_required,
             ak.review_reason, ak.source_basis
           ) as spec,
           a.status as attempt_status,
           a.selected_option,
           a.selected_options,
           a.submitted_answer,
           a.is_correct,
           a.is_verified as attempt_is_verified_col,
           coalesce(a.is_revealed, false) as is_revealed,
           coalesce(a.coins_awarded, 0) as session_coins_awarded,
           exists (
             select 1 from public.ncert_practice_rewards r
              where r.user_id = v_uid and r.question_id = f.id
           ) as already_rewarded,
           exists (
             select 1 from public.ncert_practice_bookmarks b
              where b.user_id = v_uid and b.question_id = f.id
           ) as is_bookmarked,
           m.result as mark_result
      from filtered f
      left join public.ncert_question_answer_keys ak
        on ak.question_id = f.id
      left join public.ncert_practice_attempts a
        on a.session_id = p_session_id and a.question_id = f.id and a.user_id = v_uid
      left join public.ncert_practice_marks m
        on m.user_id = v_uid and m.question_id = f.id
     order by f.id
     limit v_limit offset v_offset
  )
  select
    (select total from counted),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'question_number', p.question_number,
        'question_text', p.question_text,
        'question_type', p.question_type,
        'difficulty', p.difficulty,
        'options', case
          when (p.spec->>'answer_mode') = 'true_false' and coalesce(array_length(p.parsed_options, 1), 0) = 0
          then jsonb_build_array('True', 'False')
          else to_jsonb(p.parsed_options)
        end,
        'image_url', p.image_url,
        'figure_missing', (p.image_url is null and nullif(btrim(coalesce(p.figure_ref, '')), '') is not null),
        'question_table', p.question_table,
        'section', p.section,
        'answer_mode', p.spec->>'answer_mode',
        'source_answer_type', p.spec->>'source_answer_type',
        'is_verifiable', (p.spec->>'is_gradable')::boolean,
        'has_answer_key', (p.spec->>'has_answer_key')::boolean,
        'key_verification_status', p.spec->>'key_verification_status',
        'coin_eligible', (p.spec->>'coin_eligible')::boolean,
        'review_required', (p.spec->>'review_required')::boolean,
        'review_reason', p.spec->'review_reason',
        'unit', p.spec->'unit',
        -- Security & Performance Gate: NEVER expose imported answer, solution, or explanation
        -- before the student submits an answer or explicitly reveals the question.
        'answer', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'effective_answer'
          when not (p.spec->>'has_answer_key')::boolean and not (p.spec->>'is_gradable')::boolean then p.spec->'effective_answer'
          else null
        end,
        'explanation', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'explanation'
          else null
        end,
        'solution_steps', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'solution_steps'
          else '[]'::jsonb
        end,
        'marking_points', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'marking_points'
          else '[]'::jsonb
        end,
        'tolerance', case
          when (p.attempt_status = 'answered' or p.is_revealed) then p.spec->'tolerance'
          else null
        end,
        'correct_index', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then p.spec->'correct_index'
          else null
        end,
        'correct_indices', case
          when (p.spec->>'is_gradable')::boolean and (p.spec->>'answer_mode') in ('mcq', 'mcq_multi', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then p.spec->'correct_indices'
          else null
        end,
        'attempt', case when p.attempt_status is not null then jsonb_build_object(
          'status', p.attempt_status,
          'selected_option', p.selected_option,
          'selected_options', to_jsonb(coalesce(p.selected_options, case when p.selected_option is not null then array[p.selected_option] else '{}'::integer[] end)),
          'submitted_answer', p.submitted_answer,
          'is_verified', coalesce(p.attempt_is_verified_col, (p.spec->>'is_verified')::boolean),
          'is_correct', p.is_correct,
          'is_revealed', p.is_revealed,
          'coins_awarded', p.session_coins_awarded
        ) else null end,
        'already_rewarded', p.already_rewarded,
        'is_bookmarked', p.is_bookmarked,
        'mark', p.mark_result
      ) order by p.id)
      from paged p
    ), '[]'::jsonb)
  into v_total, v_questions;

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'hasMore', (v_offset + v_limit) < coalesce(v_total, 0),
    'questions', coalesce(v_questions, '[]'::jsonb)
  );
end $$;

create or replace function public.submit_practice_answer(
  p_session_id uuid,
  p_question_id bigint,
  p_selected_option integer default null,
  p_submitted_answer text default null,
  p_idempotency_key text default null,
  p_selected_options integer[] default null,
  p_tz text default 'Asia/Kolkata'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_sess public.ncert_practice_sessions%rowtype;
  v_q record;
  v_ak public.ncert_question_answer_keys%rowtype;
  v_has_ak boolean := false;
  v_spec jsonb;
  v_opts text[];
  v_opt_count integer := 0;
  v_mode text;
  v_gradable boolean := false;
  v_is_verified boolean := false;
  v_coin_eligible boolean := false;
  v_review_req boolean := false;
  v_key_ver text := 'missing';
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
  v_clean_ans text;
  v_accepted text[] := '{}'::text[];
  v_existing public.ncert_practice_attempts%rowtype;
  v_existing_id uuid := null;
  v_idem text := nullif(left(btrim(coalesce(p_idempotency_key, '')), 128), '');
  v_is_correct boolean := null;
  v_verification_status text := 'unverified';
  v_was_revealed boolean := false;
  v_already_rewarded boolean := false;
  v_rule_coins integer := 0;
  v_rule_active boolean := false;
  v_coins_awarded integer := 0;
  v_attempt_id uuid;
  v_reward_uid uuid;
  v_new_balance integer := 0;
  v_total_earned integer := 0;
  v_sub_text text := nullif(left(btrim(coalesce(p_submitted_answer, '')), 500), '');
  v_sel_opt integer := p_selected_option;
  v_sel_opts integer[] := '{}'::integer[];
  v_raw_idx integer;
  v_stats_json jsonb := null;
  v_unlocked jsonb := '[]'::jsonb;
  v_sess_json jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('practice_answer:' || v_uid::text || ':' || p_question_id::text));

  select * into v_sess
    from public.ncert_practice_sessions s
   where s.id = p_session_id and s.user_id = v_uid
   for update;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select * into v_ak
    from public.ncert_question_answer_keys ak
   where ak.question_id = p_question_id;
  v_has_ak := found;

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_opt_count := coalesce(array_length(v_opts, 1), 0);

  if v_has_ak then
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      v_ak.id, v_ak.answer_type, v_ak.correct_option, v_ak.correct_options, v_ak.correct_answer,
      v_ak.accepted_answers, v_ak.unit, v_ak.tolerance, v_ak.explanation, v_ak.solution_steps,
      v_ak.marking_points, v_ak.confidence, v_ak.verification_status, v_ak.review_required,
      v_ak.review_reason, v_ak.source_basis
    );
    v_accepted := coalesce(v_ak.accepted_answers, '{}'::text[]);
  else
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      null, null, null, null, null, null, null, null, null, null, null, null, null, false, null, null
    );
  end if;

  v_mode := v_spec->>'answer_mode';
  v_gradable := (v_spec->>'is_gradable')::boolean;
  v_is_verified := (v_spec->>'is_verified')::boolean;
  v_coin_eligible := (v_spec->>'coin_eligible')::boolean;
  v_review_req := (v_spec->>'review_required')::boolean;
  v_key_ver := v_spec->>'key_verification_status';
  v_clean_ans := v_spec->>'effective_answer';
  v_correct_idx := (v_spec->>'correct_index')::integer;
  if jsonb_typeof(v_spec->'correct_indices') = 'array' then
    select coalesce(array_agg((x)::integer), '{}'::integer[])
      into v_correct_indices
      from jsonb_array_elements_text(v_spec->'correct_indices') as t(x);
  end if;

  perform public.a4_ensure_profile(v_uid);
  select coalesce(coins, 0), coalesce(total_coins_earned, 0)
    into v_new_balance, v_total_earned
    from public.profiles
   where id = v_uid
   for update;

  -- 1. Check request-level idempotency replay
  if v_idem is not null then
    select * into v_existing
      from public.ncert_practice_attempts a
     where a.user_id = v_uid and a.idempotency_key = v_idem;
    if found then
      v_sess_json := public.a4_recompute_practice_session(p_session_id);
      return jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'locked', true,
        'attempt_id', v_existing.id,
        'answer_mode', v_mode,
        'is_verifiable', v_gradable,
        'coin_eligible', v_coin_eligible,
        'key_verification_status', v_key_ver,
        'review_required', v_review_req,
        'review_reason', v_spec->'review_reason',
        'verification_status', case
          when v_review_req then 'review_required'
          when v_existing.is_correct is true then 'correct'
          when v_existing.is_correct is false then 'incorrect'
          else 'unverified'
        end,
        'is_correct', v_existing.is_correct,
        'correct_index', case when v_gradable or v_existing.is_revealed then v_correct_idx else null end,
        'correct_indices', case when v_gradable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
        'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
        'answer', case when v_gradable or v_has_ak or v_existing.is_revealed then v_clean_ans else null end,
        'explanation', v_spec->'explanation',
        'solution_steps', v_spec->'solution_steps',
        'marking_points', v_spec->'marking_points',
        'unit', v_spec->'unit',
        'tolerance', v_spec->'tolerance',
        'coins_awarded', 0,
        'original_coins_awarded', v_existing.coins_awarded,
        'already_rewarded', exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = p_question_id),
        'revealed_before_submit', v_existing.is_revealed,
        'new_balance', v_new_balance,
        'total_coins_earned', v_total_earned,
        'newly_unlocked_badges', '[]'::jsonb,
        'session', v_sess_json
      );
    end if;
  end if;

  -- 2. Check existing attempt for (session_id, question_id)
  select * into v_existing
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id and a.question_id = p_question_id;

  if found then
    v_existing_id := v_existing.id;
  end if;

  if v_existing_id is not null and v_existing.status = 'answered' then
    v_sess_json := public.a4_recompute_practice_session(p_session_id);
    return jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'locked', true,
      'attempt_id', v_existing.id,
      'answer_mode', v_mode,
      'is_verifiable', v_gradable,
      'coin_eligible', v_coin_eligible,
      'key_verification_status', v_key_ver,
      'review_required', v_review_req,
      'review_reason', v_spec->'review_reason',
      'verification_status', case
        when v_review_req then 'review_required'
        when v_existing.is_correct is true then 'correct'
        when v_existing.is_correct is false then 'incorrect'
        else 'unverified'
      end,
      'is_correct', v_existing.is_correct,
      'correct_index', case when v_gradable or v_existing.is_revealed then v_correct_idx else null end,
      'correct_indices', case when v_gradable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
      'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
      'answer', case when v_gradable or v_has_ak or v_existing.is_revealed then v_clean_ans else null end,
      'explanation', v_spec->'explanation',
      'solution_steps', v_spec->'solution_steps',
      'marking_points', v_spec->'marking_points',
      'unit', v_spec->'unit',
      'tolerance', v_spec->'tolerance',
      'coins_awarded', 0,
      'original_coins_awarded', v_existing.coins_awarded,
      'already_rewarded', exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = p_question_id),
      'revealed_before_submit', v_existing.is_revealed,
      'new_balance', v_new_balance,
      'total_coins_earned', v_total_earned,
      'newly_unlocked_badges', '[]'::jsonb,
      'session', v_sess_json
    );
  end if;

  -- 3. Validate and evaluate submission according to resolved mode & key verification status
  if v_mode in ('mcq', 'true_false') and v_opt_count >= 2 then
    if v_sel_opt is null and p_selected_options is not null and coalesce(array_length(p_selected_options, 1), 0) = 1 then
      v_sel_opt := p_selected_options[1];
    end if;
    if v_sel_opt is null or v_sel_opt < 0 or v_sel_opt >= v_opt_count then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := array[v_sel_opt];
    if v_gradable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'true_false' and v_opt_count = 0 then
    if v_sel_opt is not null then
      if v_sel_opt not in (0, 1) then
        return jsonb_build_object('ok', false, 'code', 'invalid_option');
      end if;
      v_sel_opts := array[v_sel_opt];
    elsif v_sub_text is not null then
      if lower(v_sub_text) in ('true', 't') then v_sel_opt := 0; v_sel_opts := array[0];
      elsif lower(v_sub_text) in ('false', 'f') then v_sel_opt := 1; v_sel_opts := array[1];
      else return jsonb_build_object('ok', false, 'code', 'invalid_option'); end if;
    else
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    if v_gradable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'mcq_multi' then
    if p_selected_options is not null then
      foreach v_raw_idx in array p_selected_options loop
        if v_raw_idx is null or v_raw_idx < 0 or v_raw_idx >= v_opt_count then
          return jsonb_build_object('ok', false, 'code', 'invalid_option');
        end if;
        if not (v_raw_idx = any(v_sel_opts)) then
          v_sel_opts := array_append(v_sel_opts, v_raw_idx);
        end if;
      end loop;
    elsif v_sel_opt is not null then
      if v_sel_opt < 0 or v_sel_opt >= v_opt_count then
        return jsonb_build_object('ok', false, 'code', 'invalid_option');
      end if;
      v_sel_opts := array[v_sel_opt];
    end if;
    if coalesce(array_length(v_sel_opts, 1), 0) = 0 then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := (select array_agg(x order by x) from unnest(v_sel_opts) x);
    v_sel_opt := v_sel_opts[1];
    if v_gradable then
      v_is_correct := (v_sel_opts = v_correct_indices);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode = 'numerical' then
    if v_sub_text is null then
      return jsonb_build_object('ok', false, 'code', 'empty_answer');
    end if;
    if v_gradable then
      v_is_correct := public.a4_check_numerical_answer(v_sub_text, v_clean_ans, v_accepted, v_ak.unit, v_ak.tolerance);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  elsif v_mode in ('short', 'self_study') then
    if v_sub_text is null then
      return jsonb_build_object('ok', false, 'code', 'empty_answer');
    end if;
    if v_gradable and v_mode = 'short' then
      if v_has_ak then
        v_is_correct := public.a4_check_text_variants(
          v_sub_text, v_clean_ans, v_accepted,
          (v_ak.answer_type = 'equation')
        );
      else
        v_is_correct := public.a4_check_short_answer(v_sub_text, v_clean_ans);
      end if;
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := case when v_review_req then 'review_required' else 'unverified' end;
    end if;
  else
    return jsonb_build_object('ok', false, 'code', 'not_auto_gradable');
  end if;

  v_was_revealed := case when v_existing_id is not null then coalesce(v_existing.is_revealed, false) else false end;
  v_already_rewarded := exists (
    select 1 from public.ncert_practice_rewards r
     where r.user_id = v_uid and r.question_id = p_question_id
  );

  if v_existing_id is not null then
    update public.ncert_practice_attempts
       set status = 'answered',
           selected_option = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
           selected_options = case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
           submitted_answer = case when v_mode in ('short', 'numerical', 'self_study') then v_sub_text else null end,
           is_verified = v_is_verified,
           is_correct = v_is_correct,
           answer_key_id = case when v_has_ak then v_ak.id else null end,
           key_verification_status = v_key_ver,
           coin_eligible = v_coin_eligible,
           activity_date = v_today,
           idempotency_key = coalesce(v_idem, idempotency_key),
           attempted_at = now()
     where id = v_existing_id
     returning id into v_attempt_id;
  else
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter,
      status, selected_option, selected_options, submitted_answer,
      is_verified, is_correct, is_revealed, coins_awarded,
      answer_key_id, key_verification_status, coin_eligible,
      activity_date, idempotency_key
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter),
      'answered',
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
      case when v_mode in ('short', 'numerical', 'self_study') then v_sub_text else null end,
      v_is_verified, v_is_correct, false, 0,
      case when v_has_ak then v_ak.id else null end, v_key_ver, v_coin_eligible,
      v_today, v_idem
    )
    returning id into v_attempt_id;
  end if;

  -- 4. Trusted server-side coin reward (+1 ONLY for verified, non-review-required, deterministic correct solves)
  select coins, is_active into v_rule_coins, v_rule_active
    from public.coin_reward_rules
   where rule_key = 'PRACTICE_CORRECT';

  if v_coin_eligible and v_gradable and v_is_correct is true and not v_was_revealed and not v_already_rewarded and coalesce(v_rule_active, false) and coalesce(v_rule_coins, 0) > 0 then
    v_reward_uid := null;
    insert into public.ncert_practice_rewards (user_id, question_id, session_id, attempt_id, coins)
    values (v_uid, p_question_id, p_session_id, v_attempt_id, v_rule_coins)
    on conflict (user_id, question_id) do nothing
    returning user_id into v_reward_uid;

    if v_reward_uid is not null then
      v_coins_awarded := v_rule_coins;

      update public.ncert_practice_attempts
         set coins_awarded = v_coins_awarded
       where id = v_attempt_id;

      perform set_config('a4.trusted_coin_tx', '1', true);
      update public.profiles
         set coins = greatest(0, coalesce(coins, 0) + v_coins_awarded),
             total_coins_earned = greatest(0, coalesce(total_coins_earned, 0) + v_coins_awarded),
             updated_at = now()
       where id = v_uid
      returning coins, total_coins_earned into v_new_balance, v_total_earned;
      perform set_config('a4.trusted_coin_tx', '', true);

      insert into public.coin_transactions (
        user_id, type, event_type, source, amount, question_id, session_id, idempotency_key, description, metadata
      ) values (
        v_uid, 'earn', 'PRACTICE_CORRECT', 'practice', v_coins_awarded, p_question_id, p_session_id,
        'practice:' || v_uid::text || ':' || p_question_id::text,
        'Solved NCERT practice question (' || coalesce(v_q.subject, 'Practice') || ' · ' || coalesce(v_q.chapter, 'Chapter') || ')',
        jsonb_build_object('class_grade', v_q.class_grade, 'subject', v_q.subject, 'chapter', v_q.chapter, 'key_verification_status', v_key_ver)
      )
      on conflict (idempotency_key) where idempotency_key is not null do nothing;

      v_already_rewarded := true;
    else
      v_already_rewarded := true;
    end if;
  end if;

  -- 5. Daily activity rollup & materialized streak / badge milestone recomputation
  -- Only verified (coin-eligible) correct answers contribute to daily streaks and badge thresholds.
  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  ) values (
    v_uid, v_today, 1,
    case when v_is_verified and v_is_correct is true then 1 else 0 end,
    v_coins_awarded, now()
  )
  on conflict (user_id, activity_date) do update
     set attempted_count = public.ncert_practice_daily_activity.attempted_count + 1,
         correct_count = public.ncert_practice_daily_activity.correct_count + excluded.correct_count,
         coins_earned = public.ncert_practice_daily_activity.coins_earned + excluded.coins_earned,
         updated_at = now();

  if v_is_verified then
    v_stats_json := public.a4_recompute_student_stats(v_uid, v_tz);
    v_unlocked := coalesce(v_stats_json->'newly_unlocked_badges', '[]'::jsonb);
  end if;

  v_sess_json := public.a4_recompute_practice_session(p_session_id);

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'locked', true,
    'attempt_id', v_attempt_id,
    'answer_mode', v_mode,
    'is_verifiable', v_gradable,
    'coin_eligible', v_coin_eligible,
    'key_verification_status', v_key_ver,
    'review_required', v_review_req,
    'review_reason', v_spec->'review_reason',
    'verification_status', v_verification_status,
    'is_correct', v_is_correct,
    'correct_index', case when v_gradable then v_correct_idx else null end,
    'correct_indices', case when v_gradable then to_jsonb(v_correct_indices) else '[]'::jsonb end,
    'selected_options', to_jsonb(v_sel_opts),
    'answer', case when v_gradable or v_has_ak then v_clean_ans else null end,
    'explanation', v_spec->'explanation',
    'solution_steps', v_spec->'solution_steps',
    'marking_points', v_spec->'marking_points',
    'unit', v_spec->'unit',
    'tolerance', v_spec->'tolerance',
    'coins_awarded', v_coins_awarded,
    'already_rewarded', v_already_rewarded,
    'revealed_before_submit', v_was_revealed,
    'new_balance', v_new_balance,
    'total_coins_earned', v_total_earned,
    'newly_unlocked_badges', v_unlocked,
    'stats', v_stats_json,
    'session', v_sess_json
  );
end $$;

create or replace function public.reveal_practice_answer(p_session_id uuid, p_question_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sess public.ncert_practice_sessions%rowtype;
  v_q record;
  v_ak public.ncert_question_answer_keys%rowtype;
  v_has_ak boolean := false;
  v_spec jsonb;
  v_existing public.ncert_practice_attempts%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select * into v_sess
    from public.ncert_practice_sessions s
   where s.id = p_session_id and s.user_id = v_uid;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;

  select q.id, q.class_grade, q.subject, q.chapter, q.question_text, q.question_type, q.options, q.answer
    into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select * into v_ak
    from public.ncert_question_answer_keys ak
   where ak.question_id = p_question_id;
  v_has_ak := found;

  if v_has_ak then
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      v_ak.id, v_ak.answer_type, v_ak.correct_option, v_ak.correct_options, v_ak.correct_answer,
      v_ak.accepted_answers, v_ak.unit, v_ak.tolerance, v_ak.explanation, v_ak.solution_steps,
      v_ak.marking_points, v_ak.confidence, v_ak.verification_status, v_ak.review_required,
      v_ak.review_reason, v_ak.source_basis
    );
  else
    v_spec := public.a4_resolve_answer_key_spec(
      v_q.options, v_q.answer, v_q.question_type, v_q.question_text,
      null, null, null, null, null, null, null, null, null, null, null, null, null, false, null, null
    );
  end if;

  select * into v_existing
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id and a.question_id = p_question_id;

  if not found then
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter, status, is_revealed, coins_awarded
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter), 'revealed', true, 0
    );
  elsif v_existing.status <> 'answered' then
    update public.ncert_practice_attempts
       set is_revealed = true,
           status = case when status = 'skipped' then 'revealed' else status end
     where id = v_existing.id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'answer', v_spec->'effective_answer',
    'explanation', v_spec->'explanation',
    'solution_steps', v_spec->'solution_steps',
    'marking_points', v_spec->'marking_points',
    'unit', v_spec->'unit',
    'tolerance', v_spec->'tolerance',
    'key_verification_status', v_spec->>'key_verification_status',
    'review_required', (v_spec->>'review_required')::boolean,
    'review_reason', v_spec->'review_reason',
    'coin_eligible', (v_spec->>'coin_eligible')::boolean,
    'correct_index', v_spec->'correct_index',
    'correct_indices', v_spec->'correct_indices',
    'reward_forfeited', coalesce(v_existing.status, 'revealed') <> 'answered'
  );
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 6. Explicit Function Execute Permissions
-- ════════════════════════════════════════════════════════════════════════════════

revoke all on function public.a4_is_platform_admin() from public, anon;
grant execute on function public.a4_is_platform_admin() to authenticated;
revoke all on function public.a4_normalize_math_text(text) from public, anon, authenticated;
revoke all on function public.a4_parse_unit_canonical(text) from public, anon, authenticated;
revoke all on function public.a4_convert_unit_factor(text, text) from public, anon, authenticated;
revoke all on function public.a4_parse_numeric_quantity(text) from public, anon, authenticated;
revoke all on function public.a4_is_single_scalar_numerical(text, text[], text) from public, anon, authenticated;
revoke all on function public.a4_check_text_variants(text, text, text[], boolean) from public, anon, authenticated;
revoke all on function public.a4_check_numerical_answer(text, text, text[], text, numeric) from public, anon, authenticated;
revoke all on function public.a4_resolve_answer_key_spec(jsonb, text, text, text, uuid, text, text, text[], text, text[], text, numeric, text, jsonb, text[], numeric, text, boolean, text, text) from public, anon, authenticated;
revoke all on function public.a4_student_streak(uuid, text) from public, anon, authenticated;
revoke all on function public.a4_recompute_student_stats(uuid, text) from public, anon, authenticated;

revoke all on function public.get_my_answer_key_admin_status() from public, anon;
revoke all on function public.admin_preview_ncert_answer_keys(bigint[]) from public, anon;
revoke all on function public.admin_get_ncert_answer_key_stats() from public, anon;
revoke all on function public.admin_import_ncert_answer_keys(jsonb, jsonb, boolean, boolean) from public, anon;
revoke all on function public.admin_set_ncert_answer_key_verification(bigint[], text, boolean, text) from public, anon;

grant execute on function public.get_my_answer_key_admin_status() to authenticated;
grant execute on function public.admin_preview_ncert_answer_keys(bigint[]) to authenticated;
grant execute on function public.admin_get_ncert_answer_key_stats() to authenticated;
grant execute on function public.admin_import_ncert_answer_keys(jsonb, jsonb, boolean, boolean) to authenticated;
grant execute on function public.admin_set_ncert_answer_key_verification(bigint[], text, boolean, text) to authenticated;

revoke all on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) from public, anon;
revoke all on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) from public, anon;
revoke all on function public.reveal_practice_answer(uuid, bigint) from public, anon;

grant execute on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) to authenticated;
grant execute on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) to authenticated;
grant execute on function public.reveal_practice_answer(uuid, bigint) to authenticated;

commit;

notify pgrst, 'reload schema';

-- ─── VERIFY (run after) ───────────────────────────────────────────────────────────────────────────
-- select relname, relrowsecurity from pg_class where relname in ('ncert_answer_key_batches', 'ncert_question_answer_keys'); -- both true
-- select has_table_privilege('anon', 'public.ncert_question_answer_keys', 'select'); -- false
-- select has_table_privilege('authenticated', 'public.ncert_question_answer_keys', 'insert'); -- false
-- select proname, has_function_privilege('anon', oid, 'execute') anon, has_function_privilege('authenticated', oid, 'execute') auth
--   from pg_proc where proname in ('admin_import_ncert_answer_keys', 'admin_preview_ncert_answer_keys', 'get_my_answer_key_admin_status'); -- anon false, auth true (admin check inside)

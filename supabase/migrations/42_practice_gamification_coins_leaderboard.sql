-- 42_practice_gamification_coins_leaderboard.sql
-- Production Student Practice Gamification, Server-Trusted Coin Economy & Student Leaderboard.
--
-- Builds cleanly on migrations 13 (role hardening), 19 (ncert_questions quality_status),
-- 30 (coin/legacy practice lockdown), and 31 (ncert_practice_marks). Safe to run whether 30/31
-- were already applied or not, and safe to re-run (idempotent).
--
-- Key guarantees:
--   1. Coins ONLY change inside server-side SECURITY DEFINER RPCs (or service_role / SQL editor).
--      Direct client updates to profiles.coins / total_coins_earned or inserts into coin_transactions
--      remain blocked via trigger + revoked privileges.
--   2. Every correctly solved verifiable practice question awards +1 coin ONCE EVER per student
--      (PRIMARY KEY (user_id, question_id) on ncert_practice_rewards + unique idempotency_key on
--      coin_transactions + transaction-scoped advisory lock + FOR UPDATE row lock).
--   3. Incorrect, skipped, abandoned, revealed-before-submit, and reattempted questions award 0 coins.
--   4. Contest +10 coin rule is registered in coin_reward_rules with is_active = false (INACTIVE).
--   5. Legacy tables (practice_questions, practice_attempts, practice_profiles) remain locked down
--      and untouched; new NCERT tables use distinct ncert_practice_* names.
--   6. Leaderboard exposes only privacy-safe public fields via SECURITY DEFINER RPC (no email/phone/raw uid).

begin;

-- ════════════════════════════════════════════════════════════════════════════════
-- 1. Enforce coins & legacy practice lockdown (idempotent with migration 30)
-- ════════════════════════════════════════════════════════════════════════════════

alter table public.profiles
  add column if not exists coins integer not null default 0,
  add column if not exists total_coins_earned integer not null default 0,
  add column if not exists school_name text,
  add column if not exists class_grade text,
  add column if not exists updated_at timestamptz default now(),
  add column if not exists created_at timestamptz default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_class_grade_check'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_class_grade_check
      check (class_grade is null or class_grade in ('6', '7', '8', '9', '10', '11', '12'));
  end if;
end $$;

create or replace function public.a4_guard_profile_coins()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_trusted boolean := (
    current_user not in ('anon', 'authenticated')
    and (
      coalesce(auth.role(), '') not in ('anon', 'authenticated')
      or current_setting('a4.trusted_coin_tx', true) = '1'
    )
  );
begin
  if v_trusted then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.coins := 0;
    new.total_coins_earned := 0;
    return new;
  end if;

  if new.coins is distinct from old.coins
     or new.total_coins_earned is distinct from old.total_coins_earned then
    raise exception 'coins cannot be changed from the app' using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists a4_guard_profile_coins on public.profiles;
create trigger a4_guard_profile_coins
  before insert or update on public.profiles
  for each row execute function public.a4_guard_profile_coins();

-- Ensure coin_transactions exists and cannot be written by clients
create table if not exists public.coin_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null default 'earn',
  amount integer not null,
  description text,
  contest_id text,
  created_at timestamptz not null default now()
);

alter table public.coin_transactions enable row level security;
drop policy if exists "insert own transactions" on public.coin_transactions;
drop policy if exists "read own transactions" on public.coin_transactions;
create policy "read own transactions" on public.coin_transactions
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete, truncate, references, trigger on public.coin_transactions from anon, authenticated;
grant select on public.coin_transactions to authenticated;

-- Legacy practice_* tables: lock down if present
do $$
begin
  if to_regclass('public.practice_questions') is not null then
    alter table public.practice_questions enable row level security;
    revoke insert, update, delete, truncate, references, trigger on public.practice_questions from anon, authenticated;
  end if;
  if to_regclass('public.practice_attempts') is not null then
    alter table public.practice_attempts enable row level security;
    revoke insert, update, delete, truncate, references, trigger on public.practice_attempts from anon, authenticated;
  end if;
  if to_regclass('public.practice_profiles') is not null then
    alter table public.practice_profiles enable row level security;
    revoke insert, update, delete, truncate, references, trigger on public.practice_profiles from anon, authenticated;
  end if;
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 2. Reward Rules (Practice +1 ACTIVE; Contest +10 INACTIVE future schema)
-- ════════════════════════════════════════════════════════════════════════════════

create table if not exists public.coin_reward_rules (
  rule_key    text primary key,
  coins       integer not null check (coins >= 0),
  is_active   boolean not null default false,
  description text not null,
  updated_at  timestamptz not null default now()
);

alter table public.coin_reward_rules enable row level security;
revoke all on public.coin_reward_rules from anon, authenticated;
grant select on public.coin_reward_rules to authenticated;
drop policy if exists coin_reward_rules_read on public.coin_reward_rules;
create policy coin_reward_rules_read on public.coin_reward_rules
  for select to authenticated using (true);

insert into public.coin_reward_rules (rule_key, coins, is_active, description)
values
  ('PRACTICE_CORRECT', 1, true, '1 coin for each uniquely solved verifiable practice question.'),
  ('CONTEST_CORRECT', 10, false, 'Future feature (currently inactive): 10 coins per correctly solved contest question.')
on conflict (rule_key) do update
  set coins = excluded.coins,
      is_active = excluded.is_active,
      description = excluded.description,
      updated_at = now();

-- ════════════════════════════════════════════════════════════════════════════════
-- 3. Practice Sessions, Attempts, Rewards, Bookmarks & Marks (31)
-- ════════════════════════════════════════════════════════════════════════════════

-- 3a. Self-study marks (compatible with migration 31)
create table if not exists public.ncert_practice_marks (
  user_id     uuid   not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.ncert_questions(id) on delete cascade,
  result      text   not null check (result in ('got', 'review')),
  class_grade text   not null,
  subject     text   not null,
  chapter     text   not null,
  updated_at  timestamptz not null default now(),
  constraint ncert_practice_marks_pkey primary key (user_id, question_id)
);
create index if not exists ncert_practice_marks_user_time
  on public.ncert_practice_marks (user_id, updated_at desc);
alter table public.ncert_practice_marks enable row level security;
revoke all on public.ncert_practice_marks from anon, authenticated;
grant select on public.ncert_practice_marks to authenticated;
drop policy if exists ncert_practice_marks_own_select on public.ncert_practice_marks;
create policy ncert_practice_marks_own_select on public.ncert_practice_marks
  for select to authenticated using (user_id = auth.uid());

-- 3b. Practice sessions
create table if not exists public.ncert_practice_sessions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  class_grade      text not null,
  subject          text not null,
  chapter          text not null,
  question_type    text,
  difficulty       text,
  status           text not null default 'in_progress' check (status in ('in_progress', 'completed', 'abandoned')),
  total_questions  integer not null default 0 check (total_questions >= 0),
  attempted_count  integer not null default 0 check (attempted_count >= 0),
  correct_count    integer not null default 0 check (correct_count >= 0),
  incorrect_count  integer not null default 0 check (incorrect_count >= 0),
  skipped_count    integer not null default 0 check (skipped_count >= 0),
  coins_earned     integer not null default 0 check (coins_earned >= 0),
  current_page     integer not null default 0 check (current_page >= 0),
  current_index    integer not null default 0 check (current_index >= 0),
  started_at       timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  completed_at     timestamptz
);

create index if not exists ncert_practice_sessions_user_activity_idx
  on public.ncert_practice_sessions (user_id, last_activity_at desc);
create index if not exists ncert_practice_sessions_user_lookup_idx
  on public.ncert_practice_sessions (user_id, class_grade, subject, chapter, status, last_activity_at desc);

alter table public.ncert_practice_sessions enable row level security;
revoke all on public.ncert_practice_sessions from anon, authenticated;
grant select on public.ncert_practice_sessions to authenticated;
drop policy if exists ncert_practice_sessions_own_select on public.ncert_practice_sessions;
create policy ncert_practice_sessions_own_select on public.ncert_practice_sessions
  for select to authenticated using (user_id = auth.uid());

-- 3c. Practice attempts (one locked attempt per question per session)
create table if not exists public.ncert_practice_attempts (
  id               uuid primary key default gen_random_uuid(),
  session_id       uuid not null references public.ncert_practice_sessions(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  question_id      bigint not null references public.ncert_questions(id) on delete cascade,
  class_grade      text not null,
  subject          text not null,
  chapter          text not null,
  status           text not null check (status in ('answered', 'skipped', 'revealed')),
  selected_option  integer,
  selected_options integer[],
  submitted_answer text,
  is_correct       boolean,
  is_verified      boolean not null default false,
  is_revealed      boolean not null default false,
  coins_awarded    integer not null default 0 check (coins_awarded >= 0),
  idempotency_key  text,
  activity_date    date,
  attempted_at     timestamptz not null default now(),
  constraint ncert_practice_attempts_session_q_uidx unique (session_id, question_id)
);

alter table public.ncert_practice_attempts
  add column if not exists selected_options integer[],
  add column if not exists is_verified boolean not null default false,
  add column if not exists activity_date date;

update public.ncert_practice_attempts
   set is_verified = true
 where status = 'answered'
   and is_correct is not null
   and is_verified = false;

update public.ncert_practice_attempts
   set activity_date = coalesce(activity_date, (attempted_at at time zone 'Asia/Kolkata')::date)
 where activity_date is null;

create unique index if not exists ncert_practice_attempts_idempotency_uidx
  on public.ncert_practice_attempts (user_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists ncert_practice_attempts_user_time_idx
  on public.ncert_practice_attempts (user_id, attempted_at desc);
create index if not exists ncert_practice_attempts_user_q_idx
  on public.ncert_practice_attempts (user_id, question_id);
create index if not exists ncert_practice_attempts_lb_idx
  on public.ncert_practice_attempts (user_id, attempted_at, is_correct)
  where status = 'answered';
create index if not exists ncert_practice_attempts_verified_date_idx
  on public.ncert_practice_attempts (user_id, activity_date, question_id)
  where status = 'answered' and is_verified = true and is_correct = true;

alter table public.ncert_practice_attempts enable row level security;
revoke all on public.ncert_practice_attempts from anon, authenticated;
grant select on public.ncert_practice_attempts to authenticated;
drop policy if exists ncert_practice_attempts_own_select on public.ncert_practice_attempts;
create policy ncert_practice_attempts_own_select on public.ncert_practice_attempts
  for select to authenticated using (user_id = auth.uid());

-- 3d. Practice rewards (lifetime 1-coin-per-question uniqueness guarantee)
create table if not exists public.ncert_practice_rewards (
  user_id     uuid not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.ncert_questions(id) on delete cascade,
  session_id  uuid references public.ncert_practice_sessions(id) on delete set null,
  attempt_id  uuid references public.ncert_practice_attempts(id) on delete set null,
  coins       integer not null default 1 check (coins = 1),
  created_at  timestamptz not null default now(),
  constraint ncert_practice_rewards_pkey primary key (user_id, question_id)
);

create index if not exists ncert_practice_rewards_user_created_idx
  on public.ncert_practice_rewards (user_id, created_at desc);

alter table public.ncert_practice_rewards enable row level security;
revoke all on public.ncert_practice_rewards from anon, authenticated;
grant select on public.ncert_practice_rewards to authenticated;
drop policy if exists ncert_practice_rewards_own_select on public.ncert_practice_rewards;
create policy ncert_practice_rewards_own_select on public.ncert_practice_rewards
  for select to authenticated using (user_id = auth.uid());

-- 3e. Bookmarks / Saved questions
create table if not exists public.ncert_practice_bookmarks (
  user_id     uuid not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.ncert_questions(id) on delete cascade,
  class_grade text not null,
  subject     text not null,
  chapter     text not null,
  created_at  timestamptz not null default now(),
  constraint ncert_practice_bookmarks_pkey primary key (user_id, question_id)
);

create index if not exists ncert_practice_bookmarks_user_created_idx
  on public.ncert_practice_bookmarks (user_id, created_at desc);

alter table public.ncert_practice_bookmarks enable row level security;
revoke all on public.ncert_practice_bookmarks from anon, authenticated;
grant select on public.ncert_practice_bookmarks to authenticated;
drop policy if exists ncert_practice_bookmarks_own_select on public.ncert_practice_bookmarks;
create policy ncert_practice_bookmarks_own_select on public.ncert_practice_bookmarks
  for select to authenticated using (user_id = auth.uid());

-- 3f. Daily streak & heatmap activity rollup (one row per student + calendar date)
create table if not exists public.ncert_practice_daily_activity (
  user_id         uuid not null references auth.users(id) on delete cascade,
  activity_date   date not null,
  correct_count   integer not null default 0 check (correct_count >= 0),
  attempted_count integer not null default 0 check (attempted_count >= 0),
  coins_earned    integer not null default 0 check (coins_earned >= 0),
  updated_at      timestamptz not null default now(),
  constraint ncert_practice_daily_activity_pkey primary key (user_id, activity_date)
);

create index if not exists ncert_practice_daily_activity_user_date_idx
  on public.ncert_practice_daily_activity (user_id, activity_date desc);

alter table public.ncert_practice_daily_activity enable row level security;
revoke all on public.ncert_practice_daily_activity from anon, authenticated;
grant select on public.ncert_practice_daily_activity to authenticated;
drop policy if exists ncert_practice_daily_activity_own_select on public.ncert_practice_daily_activity;
create policy ncert_practice_daily_activity_own_select on public.ncert_practice_daily_activity
  for select to authenticated using (user_id = auth.uid());

-- 3g. Compact per-student cached summary for O(1) leaderboard & dashboard reads
create table if not exists public.student_practice_stats (
  user_id                  uuid primary key references auth.users(id) on delete cascade,
  unique_correct_count     integer not null default 0 check (unique_correct_count >= 0),
  verified_correct_count   integer not null default 0 check (verified_correct_count >= 0),
  verified_attempted_count integer not null default 0 check (verified_attempted_count >= 0),
  current_streak           integer not null default 0 check (current_streak >= 0),
  longest_streak           integer not null default 0 check (longest_streak >= 0),
  total_active_days        integer not null default 0 check (total_active_days >= 0),
  last_active_date         date,
  highest_badge_tier       text,
  stats_timezone           text not null default 'Asia/Kolkata',
  updated_at               timestamptz not null default now()
);

alter table public.student_practice_stats enable row level security;
revoke all on public.student_practice_stats from anon, authenticated;
grant select on public.student_practice_stats to authenticated;
drop policy if exists student_practice_stats_own_select on public.student_practice_stats;
create policy student_practice_stats_own_select on public.student_practice_stats
  for select to authenticated using (user_id = auth.uid());

-- 3h. Configurable milestone achievement badges & permanent per-student unlocks
create table if not exists public.achievement_badge_definitions (
  badge_key   text primary key,
  tier        text not null check (tier in ('bronze', 'silver', 'gold', 'platinum')),
  name        text not null,
  threshold   integer not null check (threshold > 0),
  theme       text not null,
  description text not null,
  sort_order  integer not null,
  is_active   boolean not null default true
);

alter table public.achievement_badge_definitions enable row level security;
revoke all on public.achievement_badge_definitions from anon, authenticated;
grant select on public.achievement_badge_definitions to authenticated;
drop policy if exists achievement_badge_definitions_read on public.achievement_badge_definitions;
create policy achievement_badge_definitions_read on public.achievement_badge_definitions
  for select to authenticated using (true);

insert into public.achievement_badge_definitions (badge_key, tier, name, threshold, theme, description, sort_order, is_active)
values
  ('practice_bronze_100', 'bronze', 'Bronze Scholar', 100, 'bronze', 'Solve 100 unique verifiable NCERT questions correctly.', 1, true),
  ('practice_silver_500', 'silver', 'Silver Solver', 500, 'silver', 'Solve 500 unique verifiable NCERT questions correctly.', 2, true),
  ('practice_gold_1000', 'gold', 'Gold Master', 1000, 'gold', 'Solve 1,000 unique verifiable NCERT questions correctly.', 3, true),
  ('practice_platinum_2500', 'platinum', 'Platinum Grandmaster', 2500, 'platinum', 'Solve 2,500 unique verifiable NCERT questions correctly.', 4, true)
on conflict (badge_key) do update
  set tier = excluded.tier,
      name = excluded.name,
      threshold = excluded.threshold,
      theme = excluded.theme,
      description = excluded.description,
      sort_order = excluded.sort_order,
      is_active = excluded.is_active;

create table if not exists public.student_achievement_badges (
  user_id                  uuid not null references auth.users(id) on delete cascade,
  badge_key                text not null references public.achievement_badge_definitions(badge_key) on delete cascade,
  unlocked_at              timestamptz not null default now(),
  unique_solved_at_unlock  integer not null check (unique_solved_at_unlock >= 0),
  unlock_seen_at           timestamptz,
  constraint student_achievement_badges_pkey primary key (user_id, badge_key)
);

create index if not exists student_achievement_badges_user_idx
  on public.student_achievement_badges (user_id, unlocked_at desc);

alter table public.student_achievement_badges enable row level security;
revoke all on public.student_achievement_badges from anon, authenticated;
grant select on public.student_achievement_badges to authenticated;
drop policy if exists student_achievement_badges_own_select on public.student_achievement_badges;
create policy student_achievement_badges_own_select on public.student_achievement_badges
  for select to authenticated using (user_id = auth.uid());

-- 3i. Lightweight student data-quality report table (never mutates questions directly)
create table if not exists public.ncert_practice_issue_reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  question_id bigint not null references public.ncert_questions(id) on delete cascade,
  issue_type  text not null check (issue_type in ('missing_answer_key', 'missing_options', 'incorrect_key', 'broken_image', 'other')),
  note        text,
  created_at  timestamptz not null default now(),
  constraint ncert_practice_issue_reports_uniq unique (user_id, question_id, issue_type)
);

alter table public.ncert_practice_issue_reports enable row level security;
revoke all on public.ncert_practice_issue_reports from anon, authenticated;
grant select on public.ncert_practice_issue_reports to authenticated;
drop policy if exists ncert_practice_issue_reports_own_select on public.ncert_practice_issue_reports;
create policy ncert_practice_issue_reports_own_select on public.ncert_practice_issue_reports
  for select to authenticated using (user_id = auth.uid());

-- ════════════════════════════════════════════════════════════════════════════════
-- 4. Coin Transaction Ledger Extensions & Indexes
-- ════════════════════════════════════════════════════════════════════════════════

alter table public.coin_transactions
  add column if not exists event_type text not null default 'ADJUSTMENT',
  add column if not exists source text not null default 'system',
  add column if not exists question_id bigint references public.ncert_questions(id) on delete set null,
  add column if not exists session_id uuid references public.ncert_practice_sessions(id) on delete set null,
  add column if not exists idempotency_key text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'coin_transactions_event_type_check'
       and conrelid = 'public.coin_transactions'::regclass
  ) then
    alter table public.coin_transactions
      add constraint coin_transactions_event_type_check
      check (event_type in ('PRACTICE_CORRECT', 'CONTEST_CORRECT', 'BONUS', 'ADJUSTMENT', 'REVERSAL'));
  end if;
end $$;

-- Backfill legacy rows cleanly without falsely marking anything as CONTEST_CORRECT
update public.coin_transactions
   set event_type = case when type = 'earn' then 'BONUS' else 'ADJUSTMENT' end,
       source = case when contest_id is not null then 'contest' else 'legacy' end
 where event_type = 'ADJUSTMENT'
   and source = 'system'
   and question_id is null
   and session_id is null;

create unique index if not exists coin_transactions_idempotency_uidx
  on public.coin_transactions (idempotency_key)
  where idempotency_key is not null;
create index if not exists coin_transactions_user_created_idx
  on public.coin_transactions (user_id, created_at desc, id desc);
create index if not exists coin_transactions_positive_created_idx
  on public.coin_transactions (created_at desc, user_id)
  where amount > 0;
drop index if exists public.profiles_student_lb_idx;
create index if not exists profiles_student_lb_idx
  on public.profiles (total_coins_earned desc, coins desc, created_at asc, id asc)
  where (role = 'student' or role is null);
create index if not exists ncert_questions_practice_lookup_idx
  on public.ncert_questions (class_grade, subject, chapter, id)
  where (quality_status is null or quality_status not in ('duplicate', 'junk'));

-- ════════════════════════════════════════════════════════════════════════════════
-- 5. Internal Helper Functions (revoked from clients)
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.a4_resolve_tz(p_tz text)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_cand text;
begin
  foreach v_cand in array array[nullif(btrim(coalesce(p_tz, '')), ''), 'Asia/Kolkata', 'UTC'] loop
    if v_cand is null then
      continue;
    end if;
    begin
      perform now() at time zone v_cand;
      return v_cand;
    exception when others then
      null;
    end;
  end loop;
  return 'UTC';
end $$;

create or replace function public.a4_subject_spellings(p_subject text)
returns text[]
language sql
immutable
set search_path = public
as $$
  select case lower(btrim(coalesce(p_subject, '')))
    when 'math' then array['Mathematics', 'Math', 'Maths']
    when 'maths' then array['Mathematics', 'Math', 'Maths']
    when 'mathematics' then array['Mathematics', 'Math', 'Maths']
    when 'physics' then array['Physics', 'Physics-I', 'Physics-II']
    when 'physics-i' then array['Physics', 'Physics-I', 'Physics-II']
    when 'physics-ii' then array['Physics', 'Physics-I', 'Physics-II']
    when 'chemistry' then array['Chemistry', 'Chemistry-I', 'Chemistry-II']
    when 'chemistry-i' then array['Chemistry', 'Chemistry-I', 'Chemistry-II']
    when 'chemistry-ii' then array['Chemistry', 'Chemistry-I', 'Chemistry-II']
    when 'political science' then array['Political Science', 'Political_Science']
    when 'political_science' then array['Political Science', 'Political_Science']
    else array[btrim(coalesce(p_subject, ''))]
  end
$$;

create or replace function public.a4_norm_text(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(lower(regexp_replace(coalesce(p_text, ''), '<[^>]+>', '', 'g')), '[^[:alnum:]]+', ' ', 'g'))
$$;

drop function if exists public.a4_parse_options(jsonb);
create or replace function public.a4_parse_options(
  p_raw jsonb,
  p_question_text text default null,
  p_qtype text default null
)
returns text[]
language plpgsql
immutable
set search_path = public
as $$
declare
  v_val jsonb := p_raw;
  v_out text[] := '{}'::text[];
  v_split text[];
  v_elem jsonb;
  v_txt text;
  v_qtxt text := btrim(coalesce(p_question_text, ''));
  v_qlow text := lower(coalesce(p_question_text, ''));
  v_idx int := 0;
  v_m text[];
  v_letter text;
  v_rest text;
  v_body text;
  v_parts text[];
  i int;
begin
  if v_val is not null then
    for i in 1..3 loop
      exit when jsonb_typeof(v_val) <> 'string';
      begin
        v_val := (v_val #>> '{}')::jsonb;
      exception when others then
        v_val := null;
        exit;
      end;
    end loop;

    if v_val is not null and jsonb_typeof(v_val) = 'object' then
      if v_val ? 'options' and jsonb_typeof(v_val->'options') = 'array' then
        v_val := v_val->'options';
      elsif v_val ? 'choices' and jsonb_typeof(v_val->'choices') = 'array' then
        v_val := v_val->'choices';
      else
        v_val := coalesce(
          (select jsonb_agg(e.value order by e.key) from jsonb_each(v_val) e),
          '[]'::jsonb
        );
      end if;
    end if;

    if v_val is not null and jsonb_typeof(v_val) = 'array' then
      for v_elem in select value from jsonb_array_elements(v_val) loop
        if jsonb_typeof(v_elem) = 'string' then
          v_txt := v_elem #>> '{}';
        elsif jsonb_typeof(v_elem) = 'object' then
          v_txt := coalesce(v_elem->>'text', v_elem->>'label', '');
        else
          v_txt := '';
        end if;
        v_txt := btrim(coalesce(v_txt, ''));
        if v_txt <> '' then
          v_out := array_append(v_out, v_txt);
        end if;
      end loop;
    end if;
  end if;

  -- Real NCERT fix 1: single element containing slash-separated choices e.g. ["5 / 4 / 3"] or ["Yes/No/Not always"]
  if coalesce(array_length(v_out, 1), 0) = 1 then
    v_txt := v_out[1];
    if (length(v_txt) - length(replace(v_txt, '/', '')) >= 2 and v_txt !~* 'https?://' and v_txt !~ '^\s*[0-9]+\s*/\s*[0-9]+\s*$')
       or v_txt ~* '^\s*(yes\s*/\s*no|true\s*/\s*false)\s*$' then
      v_split := regexp_split_to_array(v_txt, '\s*/\s*');
      if coalesce(array_length(v_split, 1), 0) >= 2 then
        v_out := '{}'::text[];
        foreach v_txt in array v_split loop
          v_txt := btrim(coalesce(v_txt, ''));
          if v_txt <> '' then
            v_out := array_append(v_out, v_txt);
          end if;
        end loop;
      end if;
    end if;
  end if;

  -- Real NCERT fix 2: inline (a)...(b)...(c)...(d) alternatives when options column was stored empty on an MCQ
  if coalesce(array_length(v_out, 1), 0) = 0 and v_qtxt <> '' then
    if (lower(coalesce(p_qtype, '')) = 'mcq' or v_qlow ~* 'choose the correct')
       and v_qtxt ~* '\(\s*a\s*\).*\(\s*b\s*\)'
       and v_qtxt !~* '\(\s*i\s*\).*\(\s*ii\s*\)' then
      v_m := regexp_match(v_qtxt, '(?:\n|:|\?|—)\s*(\(\s*[Aa]\s*\).*)$');
      v_body := coalesce(v_m[1], '');
      if v_body <> '' then
        v_parts := regexp_split_to_array(
          btrim(regexp_replace(v_body, '\s*(\(\s*[A-Fa-f]\s*\))', chr(1) || '\1', 'g'), chr(1)),
          chr(1)
        );
        if coalesce(array_length(v_parts, 1), 0) between 2 and 6 then
          foreach v_txt in array v_parts loop
            v_txt := btrim(coalesce(v_txt, ''));
            if v_txt <> '' then
              v_out := array_append(v_out, v_txt);
            end if;
          end loop;
        end if;
      end if;
    elsif v_qlow ~* '^\s*(say|state(?:\s+whether)?|write)\s+true\s*(?:or|/)\s*false'
          and v_qtxt !~* '\(\s*(ii|b)\s*\)' then
      v_out := array['True', 'False'];
    end if;
  end if;

  -- Collapse doubled prefixes "(A) (A) text" and strip own-letter prefix "(A) " / "A. " / "A) "
  v_parts := v_out;
  v_out := '{}'::text[];
  v_idx := 0;
  if v_parts is not null and coalesce(array_length(v_parts, 1), 0) > 0 then
    foreach v_txt in array v_parts loop
      v_txt := btrim(regexp_replace(v_txt, '^\s*\(\s*([A-Za-z]|[0-9]{1,2})\s*\)(?:\s*\(\s*\1\s*\)){1,3}\s*', '(\1) ', 'i'));
      v_m := regexp_match(v_txt, '^\s*(?:\(\s*([A-Fa-f])\s*\)|([A-Fa-f])\s*[.)])\s*(.*)$');
      if v_m is not null then
        v_letter := upper(coalesce(v_m[1], v_m[2]));
        v_rest := btrim(coalesce(v_m[3], ''));
        if v_letter = chr(65 + v_idx) and v_rest <> '' then
          v_txt := v_rest;
        end if;
      end if;
      v_out := array_append(v_out, v_txt);
      v_idx := v_idx + 1;
    end loop;
  end if;

  return v_out;
end $$;

create or replace function public.a4_clean_answer(p_answer text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_answer is null or btrim(p_answer) = '' then null
    when btrim(p_answer) ~* '^(none|null|n/a|-|undefined)$' then null
    else btrim(p_answer)
  end
$$;

create or replace function public.a4_match_option_index(p_answer text, p_options text[])
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  v_ans text := public.a4_clean_answer(p_answer);
  v_letter text;
  v_idx integer;
  v_norm_ans text;
  i integer;
begin
  if v_ans is null or p_options is null or coalesce(array_length(p_options, 1), 0) = 0 then
    return null;
  end if;

  if array_length(p_options, 1) = 2
     and lower(p_options[1]) = 'true'
     and lower(p_options[2]) = 'false' then
    if lower(v_ans) in ('true', 't') then return 0; end if;
    if lower(v_ans) in ('false', 'f') then return 1; end if;
  end if;

  if length(v_ans) <= 40 and v_ans !~* '^\s*\(?[A-Ha-h]\)?\s*(?:,|&|and)\s*\(?[A-Ha-h]\)?' then
    v_letter := coalesce(
      substring(v_ans from '^\(\s*([A-Ha-h])\s*\)(?:\s|$)'),
      substring(v_ans from '^\(\s*([A-Ha-h])\s*\)[^&,]'),
      substring(v_ans from '^([A-Ha-h])\s*[).:](?:\s|$)'),
      substring(v_ans from '^[Oo][Pp][Tt][Ii][Oo][Nn]\s*\(?([A-Ha-h])\)?(?:\s|$|[.:])')
    );

    if v_letter is not null then
      v_idx := ascii(lower(v_letter)) - ascii('a');
      if v_idx >= 0 and v_idx < array_length(p_options, 1) then
        return v_idx;
      end if;
    end if;
  end if;

  v_norm_ans := public.a4_norm_text(v_ans);
  if v_norm_ans <> '' then
    for i in 1..array_length(p_options, 1) loop
      if public.a4_norm_text(p_options[i]) = v_norm_ans then
        return i - 1;
      end if;
    end loop;
  end if;

  -- Fall back to bare single option letter ('A', 'B', 'c') only if no option text itself matched
  v_letter := substring(v_ans from '^\s*([A-Ha-h])\s*$');
  if v_letter is not null then
    v_idx := ascii(lower(v_letter)) - ascii('a');
    if v_idx >= 0 and v_idx < array_length(p_options, 1) then
      return v_idx;
    end if;
  end if;

  return null;
end $$;

create or replace function public.a4_match_option_indices(p_answer text, p_options text[])
returns integer[]
language plpgsql
immutable
set search_path = public
as $$
declare
  v_ans text := public.a4_clean_answer(p_answer);
  v_single integer;
  v_out integer[] := '{}'::integer[];
  v_m text[];
  v_idx integer;
  v_n integer := coalesce(array_length(p_options, 1), 0);
begin
  if v_ans is null or v_n = 0 then
    return v_out;
  end if;

  v_single := public.a4_match_option_index(v_ans, p_options);
  if v_single is not null then
    return array[v_single];
  end if;

  if length(v_ans) <= 40 and v_ans ~* '^\s*(?:both\s+)?\(?[A-Ha-h]\)?(?:\s*(?:,|&|and)\s*\(?[A-Ha-h]\)?)+\s*$' then
    for v_m in select regexp_matches(v_ans, '\y([A-Ha-h])\y', 'g') loop
      v_idx := ascii(lower(v_m[1])) - ascii('a');
      if v_idx >= 0 and v_idx < v_n and not (v_idx = any(v_out)) then
        v_out := array_append(v_out, v_idx);
      end if;
    end loop;
    if coalesce(array_length(v_out, 1), 0) >= 1 then
      return (select array_agg(x order by x) from unnest(v_out) x);
    end if;
  end if;

  return '{}'::integer[];
end $$;

drop function if exists public.a4_question_answer_mode(jsonb, text, text);
create or replace function public.a4_question_answer_mode(
  p_options jsonb,
  p_answer text,
  p_qtype text,
  p_question_text text default null
)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_ans text := public.a4_clean_answer(p_answer);
  v_opts text[] := public.a4_parse_options(p_options, p_question_text, p_qtype);
  v_indices integer[];
begin
  -- CRITICAL FIX: MCQs ALWAYS render interactive selectable options even when answer key is NULL/missing!
  if coalesce(array_length(v_opts, 1), 0) >= 2 then
    if v_ans is not null then
      v_indices := public.a4_match_option_indices(v_ans, v_opts);
      if coalesce(array_length(v_indices, 1), 0) >= 2 then
        return 'mcq_multi';
      end if;
    end if;
    if v_opts = array['True', 'False'] then
      return 'true_false';
    end if;
    return 'mcq';
  end if;

  if v_ans is not null
     and length(v_ans) <= 50
     and v_ans !~ '[\n\r]'
     and v_ans !~* '(prove|show that|explain|because|therefore|hence|assume|let |figure|diagram|\(i\)|\(ii\))'
     and (
       lower(coalesce(p_qtype, '')) in ('fillblank', 'mcq', 'short_answer', 'numerical', 'integer', 'decimal')
       or v_ans ~ '^-?[0-9,]+([./][0-9]+)?(\s*[A-Za-z°%²³]+)?$'
     ) then
    return 'short';
  end if;

  return 'self_study';
end $$;

create or replace function public.a4_is_question_verifiable(
  p_options jsonb,
  p_answer text,
  p_qtype text,
  p_question_text text default null
)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_ans text := public.a4_clean_answer(p_answer);
  v_opts text[] := public.a4_parse_options(p_options, p_question_text, p_qtype);
  v_mode text := public.a4_question_answer_mode(p_options, p_answer, p_qtype, p_question_text);
begin
  if v_ans is null then
    return false;
  end if;
  if v_mode in ('mcq', 'true_false') then
    return public.a4_match_option_index(v_ans, v_opts) is not null;
  elsif v_mode = 'mcq_multi' then
    return coalesce(array_length(public.a4_match_option_indices(v_ans, v_opts), 1), 0) >= 2;
  elsif v_mode = 'short' then
    return true;
  end if;
  return false;
end $$;

create or replace function public.a4_check_short_answer(p_submitted text, p_expected text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_sub text := btrim(coalesce(p_submitted, ''));
  v_exp text := public.a4_clean_answer(p_expected);
  v_num_sub numeric;
  v_num_exp numeric;
  v_frac text[];
  v_n1 text;
  v_n2 text;
begin
  if v_sub = '' or v_exp is null then
    return false;
  end if;

  v_sub := regexp_replace(v_sub, '^\s*(ans(wer)?\s*[:=-]\s*)', '', 'i');
  v_exp := regexp_replace(v_exp, '^\s*(ans(wer)?\s*[:=-]\s*)', '', 'i');

  -- Parse fractions e.g. 1/2 -> 0.5 or numbers with thousands commas
  begin
    v_n1 := replace(v_sub, ',', '');
    v_n2 := replace(v_exp, ',', '');
    if v_n1 ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*/\s*-?[0-9]+(\.[0-9]+)?\s*$' then
      v_frac := regexp_match(v_n1, '^\s*(-?[0-9]+(?:\.[0-9]+)?)\s*/\s*(-?[0-9]+(?:\.[0-9]+)?)\s*$');
      if v_frac[2]::numeric <> 0 then
        v_num_sub := v_frac[1]::numeric / v_frac[2]::numeric;
      end if;
    elsif v_n1 ~ '^-?([0-9]+(\.[0-9]+)?|\.[0-9]+)$' then
      v_num_sub := v_n1::numeric;
    end if;

    if v_n2 ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*/\s*-?[0-9]+(\.[0-9]+)?\s*$' then
      v_frac := regexp_match(v_n2, '^\s*(-?[0-9]+(?:\.[0-9]+)?)\s*/\s*(-?[0-9]+(?:\.[0-9]+)?)\s*$');
      if v_frac[2]::numeric <> 0 then
        v_num_exp := v_frac[1]::numeric / v_frac[2]::numeric;
      end if;
    elsif v_n2 ~ '^-?([0-9]+(\.[0-9]+)?|\.[0-9]+)$' then
      v_num_exp := v_n2::numeric;
    end if;

    if v_num_sub is not null and v_num_exp is not null then
      return abs(v_num_sub - v_num_exp) <= 1e-6;
    end if;
  exception when others then
    null;
  end;

  -- Compact unit comparison (e.g. "2 cm" vs "2cm") and case-insensitive normalized string match
  v_n1 := lower(regexp_replace(regexp_replace(v_sub, '\s+', ' ', 'g'), '[.\s]+$', '', 'g'));
  v_n2 := lower(regexp_replace(regexp_replace(v_exp, '\s+', ' ', 'g'), '[.\s]+$', '', 'g'));
  if v_n1 <> '' and v_n1 = v_n2 then
    return true;
  end if;
  if replace(v_n1, ' ', '') <> '' and replace(v_n1, ' ', '') = replace(v_n2, ' ', '')
     and v_n1 ~ '[0-9]' and v_n2 ~ '[0-9]' then
    return true;
  end if;

  return false;
end $$;

create or replace function public.a4_ensure_profile(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_email text;
  v_role text;
begin
  if exists (select 1 from public.profiles where id = p_uid) then
    return;
  end if;
  select
    coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), nullif(btrim(u.raw_user_meta_data->>'name'), ''), ''),
    u.email,
    case when u.raw_user_meta_data->>'role' in ('student', 'teacher', 'institute')
         then u.raw_user_meta_data->>'role'
         else 'student' end
    into v_name, v_email, v_role
    from auth.users u
   where u.id = p_uid;

  perform set_config('a4.trusted_coin_tx', '1', true);
  insert into public.profiles (id, full_name, email, role, coins, total_coins_earned, created_at, updated_at)
  values (p_uid, coalesce(v_name, ''), v_email, coalesce(v_role, 'student'), 0, 0, now(), now())
  on conflict (id) do nothing;
  perform set_config('a4.trusted_coin_tx', '', true);
exception when undefined_column then
  -- Minimal test schemas where auth.users has only id
  perform set_config('a4.trusted_coin_tx', '1', true);
  insert into public.profiles (id, full_name, role, coins, total_coins_earned)
  values (p_uid, '', 'student', 0, 0)
  on conflict (id) do nothing;
  perform set_config('a4.trusted_coin_tx', '', true);
end $$;

create or replace function public.a4_recompute_practice_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.ncert_practice_sessions%rowtype;
  v_att integer := 0;
  v_cor integer := 0;
  v_inc integer := 0;
  v_skp integer := 0;
  v_coins integer := 0;
  v_verified_total integer := 0;
begin
  select
    coalesce(count(*) filter (where a.status = 'answered'), 0)::int,
    coalesce(count(*) filter (where a.status = 'answered' and a.is_correct = true), 0)::int,
    coalesce(count(*) filter (where a.status = 'answered' and a.is_correct = false), 0)::int,
    coalesce(count(*) filter (where a.status = 'skipped'), 0)::int,
    coalesce(sum(a.coins_awarded), 0)::int
    into v_att, v_cor, v_inc, v_skp, v_coins
    from public.ncert_practice_attempts a
   where a.session_id = p_session_id;

  update public.ncert_practice_sessions s
     set attempted_count = v_att,
         correct_count   = v_cor,
         incorrect_count = v_inc,
         skipped_count   = v_skp,
         coins_earned    = v_coins,
         last_activity_at = now()
   where s.id = p_session_id
  returning * into v_row;

  v_verified_total := coalesce(v_row.correct_count, 0) + coalesce(v_row.incorrect_count, 0);

  return jsonb_build_object(
    'id', v_row.id,
    'class_grade', v_row.class_grade,
    'subject', v_row.subject,
    'chapter', v_row.chapter,
    'question_type', v_row.question_type,
    'difficulty', v_row.difficulty,
    'status', v_row.status,
    'total_questions', v_row.total_questions,
    'attempted_count', v_row.attempted_count,
    'correct_count', v_row.correct_count,
    'incorrect_count', v_row.incorrect_count,
    'unverified_count', greatest(0, coalesce(v_row.attempted_count, 0) - v_verified_total),
    'skipped_count', v_row.skipped_count,
    'coins_earned', v_row.coins_earned,
    'accuracy', case when v_verified_total > 0 then round((v_row.correct_count::numeric / v_verified_total) * 100)::int else null end,
    'current_page', v_row.current_page,
    'current_index', v_row.current_index,
    'started_at', v_row.started_at,
    'last_activity_at', v_row.last_activity_at,
    'completed_at', v_row.completed_at
  );
end $$;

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
  -- Streak rule: counted strictly per day with at least one verified correct practice answer.
  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = p_uid
         and a.status = 'answered'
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
    coalesce(count(distinct a.question_id) filter (where a.is_correct = true), 0)::int,
    coalesce(count(*) filter (where a.is_correct is not null), 0)::int,
    coalesce(count(*) filter (where a.is_correct = true), 0)::int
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

    -- Current streak (active today or yesterday)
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

    -- All-time longest streak (v_dates is strictly descending)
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

create or replace function public.a4_safe_display_name(p_full_name text, p_ref text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_clean text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
begin
  if length(v_clean) < 2
     or v_clean like '%@%'
     or lower(v_clean) in ('user', 'student', 'teacher', 'guest', 'test', 'name', 'new user', 'educator') then
    return 'Student #' || upper(left(coalesce(p_ref, '0000'), 4));
  end if;
  return left(v_clean, 40);
end $$;

revoke all on function public.a4_resolve_tz(text) from public, anon, authenticated;
revoke all on function public.a4_subject_spellings(text) from public, anon, authenticated;
revoke all on function public.a4_norm_text(text) from public, anon, authenticated;
revoke all on function public.a4_parse_options(jsonb, text, text) from public, anon, authenticated;
revoke all on function public.a4_clean_answer(text) from public, anon, authenticated;
revoke all on function public.a4_match_option_index(text, text[]) from public, anon, authenticated;
revoke all on function public.a4_match_option_indices(text, text[]) from public, anon, authenticated;
revoke all on function public.a4_question_answer_mode(jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.a4_is_question_verifiable(jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.a4_check_short_answer(text, text) from public, anon, authenticated;
revoke all on function public.a4_ensure_profile(uuid) from public, anon, authenticated;
revoke all on function public.a4_recompute_practice_session(uuid) from public, anon, authenticated;
revoke all on function public.a4_student_streak(uuid, text) from public, anon, authenticated;
revoke all on function public.a4_recompute_student_stats(uuid, text) from public, anon, authenticated;
revoke all on function public.a4_safe_display_name(text, text) from public, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════════
-- 6. Public Authenticated RPCs: Profile, Discovery, Session, Answer, Bookmarks
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.set_my_practice_class(p_class text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cls text := nullif(btrim(coalesce(p_class, '')), '');
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if v_cls is not null and v_cls not in ('6', '7', '8', '9', '10', '11', '12') then
    return jsonb_build_object('ok', false, 'code', 'invalid_class');
  end if;
  perform public.a4_ensure_profile(v_uid);
  update public.profiles
     set class_grade = v_cls,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'class_grade', v_cls);
end $$;

create or replace function public.save_my_student_profile(
  p_full_name text,
  p_school_name text default null,
  p_class_grade text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(left(coalesce(p_full_name, ''), 80), '\s+', ' ', 'g'));
  v_school text := nullif(btrim(left(coalesce(p_school_name, ''), 120)), '');
  v_cls text := nullif(btrim(coalesce(p_class_grade, '')), '');
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  if v_cls is not null and v_cls not in ('6', '7', '8', '9', '10', '11', '12') then
    return jsonb_build_object('ok', false, 'code', 'invalid_class');
  end if;
  perform public.a4_ensure_profile(v_uid);
  update public.profiles
     set full_name = v_name,
         school_name = v_school,
         class_grade = coalesce(v_cls, class_grade),
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'full_name', v_name, 'school_name', v_school, 'class_grade', v_cls);
end $$;

create or replace function public.get_practice_chapter_stats(p_class text, p_subject text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_spells text[] := public.a4_subject_spellings(p_subject);
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  return (
    with visible_q as (
      select q.id,
             q.chapter as chapter,
             coalesce(nullif(lower(btrim(q.question_type)), ''), 'question') as qtype,
             nullif(lower(btrim(q.difficulty)), '') as diff
        from public.ncert_questions q
       where q.class_grade = p_class
         and q.subject = any(v_spells)
         and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
         and nullif(btrim(coalesce(q.chapter, '')), '') is not null
    ),
    ch_agg as (
      select v.chapter,
             count(*)::int as total,
             (regexp_match(v.chapter, '^\s*(\d+)[.\s]'))[1]::int as chapter_no
        from visible_q v
       group by v.chapter
    ),
    type_agg as (
      select v.chapter, v.qtype as name, count(*)::int as cnt
        from visible_q v
       group by v.chapter, v.qtype
    ),
    diff_agg as (
      select v.chapter, v.diff as name, count(*)::int as cnt
        from visible_q v
       where v.diff in ('easy', 'medium', 'hard')
       group by v.chapter, v.diff
    ),
    solved_agg as (
      select v.chapter, count(distinct r.question_id)::int as solved_count
        from visible_q v
        join public.ncert_practice_rewards r
          on r.question_id = v.id and r.user_id = v_uid
       group by v.chapter
    ),
    bm_agg as (
      select v.chapter, count(distinct b.question_id)::int as bookmarked_count
        from visible_q v
        join public.ncert_practice_bookmarks b
          on b.question_id = v.id and b.user_id = v_uid
       group by v.chapter
    )
    select jsonb_build_object(
      'chapters', coalesce((
        select jsonb_agg(jsonb_build_object(
          'chapter', c.chapter,
          'chapter_no', c.chapter_no,
          'total', c.total,
          'solved_count', coalesce(s.solved_count, 0),
          'bookmarked_count', coalesce(bm.bookmarked_count, 0),
          'types', coalesce((
            select jsonb_agg(jsonb_build_object('name', t.name, 'count', t.cnt) order by t.cnt desc, t.name)
              from type_agg t where t.chapter = c.chapter
          ), '[]'::jsonb),
          'difficulties', coalesce((
            select jsonb_agg(jsonb_build_object('name', d.name, 'count', d.cnt) order by d.name)
              from diff_agg d where d.chapter = c.chapter
          ), '[]'::jsonb)
        ) order by coalesce(c.chapter_no, 999), c.chapter)
        from ch_agg c
        left join solved_agg s on s.chapter = c.chapter
        left join bm_agg bm on bm.chapter = c.chapter
      ), '[]'::jsonb)
    )
  );
end $$;

create or replace function public.start_or_resume_practice_session(
  p_class text,
  p_subject text,
  p_chapter text,
  p_type text default null,
  p_difficulty text default null,
  p_session_id uuid default null,
  p_new_session boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_type text := nullif(btrim(coalesce(p_type, '')), '');
  v_diff text := nullif(lower(btrim(coalesce(p_difficulty, ''))), '');
  v_spells text[] := public.a4_subject_spellings(p_subject);
  v_sess public.ncert_practice_sessions%rowtype;
  v_total integer;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if v_diff is not null and v_diff not in ('easy', 'medium', 'hard') then
    v_diff := null;
  end if;

  perform public.a4_ensure_profile(v_uid);
  if p_class in ('6', '7', '8', '9', '10', '11', '12') then
    update public.profiles
       set class_grade = coalesce(class_grade, p_class)
     where id = v_uid and class_grade is null;
  end if;

  if p_session_id is not null then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.id = p_session_id and s.user_id = v_uid;
    if found then
      return public.a4_recompute_practice_session(v_sess.id);
    end if;
  end if;

  if not coalesce(p_new_session, false) then
    select * into v_sess
      from public.ncert_practice_sessions s
     where s.user_id = v_uid
       and s.class_grade = p_class
       and lower(s.subject) = lower(btrim(p_subject))
       and s.chapter = p_chapter
       and coalesce(s.question_type, '') = coalesce(v_type, '')
       and coalesce(s.difficulty, '') = coalesce(v_diff, '')
       and s.status = 'in_progress'
     order by s.last_activity_at desc
     limit 1;
    if found then
      return public.a4_recompute_practice_session(v_sess.id);
    end if;
  end if;

  select count(*)::int into v_total
    from public.ncert_questions q
   where q.class_grade = p_class
     and q.subject = any(v_spells)
     and q.chapter = p_chapter
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
     and (v_type is null or q.question_type = v_type)
     and (v_diff is null or lower(coalesce(q.difficulty, '')) = v_diff);

  insert into public.ncert_practice_sessions (
    user_id, class_grade, subject, chapter, question_type, difficulty, total_questions
  ) values (
    v_uid, p_class, btrim(p_subject), p_chapter, v_type, v_diff, v_total
  )
  returning * into v_sess;

  return public.a4_recompute_practice_session(v_sess.id);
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
           public.a4_parse_options(q.options, q.question_text, q.question_type) as parsed_options,
           public.a4_question_answer_mode(q.options, q.answer, q.question_type, q.question_text) as answer_mode,
           public.a4_is_question_verifiable(q.options, q.answer, q.question_type, q.question_text) as is_verifiable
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
           a.status as attempt_status,
           a.selected_option,
           a.selected_options,
           a.submitted_answer,
           a.is_correct,
           coalesce(a.is_verified, f.is_verifiable) as attempt_is_verified,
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
        'options', to_jsonb(p.parsed_options),
        'image_url', p.image_url,
        'figure_missing', (p.image_url is null and nullif(btrim(coalesce(p.figure_ref, '')), '') is not null),
        'question_table', p.question_table,
        'section', p.section,
        'answer_mode', p.answer_mode,
        'is_verifiable', p.is_verifiable,
        -- Note: ncert_questions currently has no explanation column; expose null honestly.
        'explanation', null::text,
        -- Security: do not leak answer upfront for verifiable interactive questions until answered or revealed
        'answer', case
          when p.is_verifiable and p.attempt_status is distinct from 'answered' and not p.is_revealed
          then null
          else public.a4_clean_answer(p.answer)
        end,
        'correct_index', case
          when p.is_verifiable and p.answer_mode in ('mcq', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then public.a4_match_option_index(p.answer, p.parsed_options)
          else null
        end,
        'correct_indices', case
          when p.is_verifiable and p.answer_mode in ('mcq', 'mcq_multi', 'true_false') and (p.attempt_status = 'answered' or p.is_revealed)
          then to_jsonb(public.a4_match_option_indices(p.answer, p.parsed_options))
          else null
        end,
        'attempt', case when p.attempt_status is not null then jsonb_build_object(
          'status', p.attempt_status,
          'selected_option', p.selected_option,
          'selected_options', to_jsonb(coalesce(p.selected_options, case when p.selected_option is not null then array[p.selected_option] else '{}'::integer[] end)),
          'submitted_answer', p.submitted_answer,
          'is_verified', p.attempt_is_verified,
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

drop function if exists public.submit_practice_answer(uuid, bigint, integer, text, text);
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
  v_opts text[];
  v_opt_count integer := 0;
  v_mode text;
  v_verifiable boolean := false;
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
  v_clean_ans text;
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

  -- Serialize same-student + same-question concurrent requests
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

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_opt_count := coalesce(array_length(v_opts, 1), 0);
  v_clean_ans := public.a4_clean_answer(v_q.answer);
  v_mode := public.a4_question_answer_mode(v_q.options, v_q.answer, v_q.question_type, v_q.question_text);
  v_verifiable := public.a4_is_question_verifiable(v_q.options, v_q.answer, v_q.question_type, v_q.question_text);

  if v_verifiable and v_mode in ('mcq', 'true_false') then
    v_correct_idx := public.a4_match_option_index(v_clean_ans, v_opts);
    if v_correct_idx is not null then
      v_correct_indices := array[v_correct_idx];
    end if;
  elsif v_verifiable and v_mode = 'mcq_multi' then
    v_correct_indices := public.a4_match_option_indices(v_clean_ans, v_opts);
    if coalesce(array_length(v_correct_indices, 1), 0) = 1 then
      v_correct_idx := v_correct_indices[1];
    end if;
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
        'is_verifiable', v_verifiable,
        'verification_status', case
          when v_existing.is_correct is true then 'correct'
          when v_existing.is_correct is false then 'incorrect'
          else 'unverified'
        end,
        'is_correct', v_existing.is_correct,
        'correct_index', case when v_verifiable or v_existing.is_revealed then v_correct_idx else null end,
        'correct_indices', case when v_verifiable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
        'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
        'answer', case when v_verifiable or v_existing.is_revealed then v_clean_ans else null end,
        'explanation', null::text,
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
      'is_verifiable', v_verifiable,
      'verification_status', case
        when v_existing.is_correct is true then 'correct'
        when v_existing.is_correct is false then 'incorrect'
        else 'unverified'
      end,
      'is_correct', v_existing.is_correct,
      'correct_index', case when v_verifiable or v_existing.is_revealed then v_correct_idx else null end,
      'correct_indices', case when v_verifiable or v_existing.is_revealed then to_jsonb(v_correct_indices) else '[]'::jsonb end,
      'selected_options', to_jsonb(coalesce(v_existing.selected_options, case when v_existing.selected_option is not null then array[v_existing.selected_option] else '{}'::integer[] end)),
      'answer', case when v_verifiable or v_existing.is_revealed then v_clean_ans else null end,
      'explanation', null::text,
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

  -- 3. Validate and evaluate submission according to question mode
  if v_mode in ('mcq', 'true_false') then
    if v_sel_opt is null and p_selected_options is not null and coalesce(array_length(p_selected_options, 1), 0) = 1 then
      v_sel_opt := p_selected_options[1];
    end if;
    if v_sel_opt is null or v_sel_opt < 0 or v_sel_opt >= v_opt_count then
      return jsonb_build_object('ok', false, 'code', 'invalid_option');
    end if;
    v_sel_opts := array[v_sel_opt];
    if v_verifiable then
      v_is_correct := (v_sel_opt = v_correct_idx);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      -- Honest handling: answer key missing/unparseable -> never claim fake correctness or grant coins
      v_is_correct := null;
      v_verification_status := 'unverified';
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
    if v_verifiable then
      v_is_correct := (v_sel_opts = v_correct_indices);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
    end if;
  elsif v_mode in ('short', 'self_study') then
    if v_sub_text is null then
      return jsonb_build_object('ok', false, 'code', 'empty_answer');
    end if;
    if v_verifiable then
      v_is_correct := public.a4_check_short_answer(v_sub_text, v_clean_ans);
      v_verification_status := case when v_is_correct then 'correct' else 'incorrect' end;
    else
      v_is_correct := null;
      v_verification_status := 'unverified';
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
           submitted_answer = case when v_mode in ('short', 'self_study') then v_sub_text else null end,
           is_verified = v_verifiable,
           is_correct = v_is_correct,
           activity_date = v_today,
           idempotency_key = coalesce(v_idem, idempotency_key),
           attempted_at = now()
     where id = v_existing_id
     returning id into v_attempt_id;
  else
    insert into public.ncert_practice_attempts (
      session_id, user_id, question_id, class_grade, subject, chapter,
      status, selected_option, selected_options, submitted_answer,
      is_verified, is_correct, is_revealed, coins_awarded, activity_date, idempotency_key
    ) values (
      p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
      coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter),
      'answered',
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opt else null end,
      case when v_mode in ('mcq', 'true_false', 'mcq_multi') then v_sel_opts else null end,
      case when v_mode in ('short', 'self_study') then v_sub_text else null end,
      v_verifiable, v_is_correct, false, 0, v_today, v_idem
    )
    returning id into v_attempt_id;
  end if;

  -- 4. Trusted server-side coin reward (+1 max once per unique verified correct question)
  select coins, is_active into v_rule_coins, v_rule_active
    from public.coin_reward_rules
   where rule_key = 'PRACTICE_CORRECT';

  if v_verifiable and v_is_correct is true and not v_was_revealed and not v_already_rewarded and coalesce(v_rule_active, false) and coalesce(v_rule_coins, 0) > 0 then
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
        jsonb_build_object('class_grade', v_q.class_grade, 'subject', v_q.subject, 'chapter', v_q.chapter)
      )
      on conflict (idempotency_key) where idempotency_key is not null do nothing;

      v_already_rewarded := true;
    else
      v_already_rewarded := true;
    end if;
  end if;

  -- 5. Daily activity rollup & materialized streak / badge milestone recomputation
  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  ) values (
    v_uid, v_today, 1,
    case when v_verifiable and v_is_correct is true then 1 else 0 end,
    v_coins_awarded, now()
  )
  on conflict (user_id, activity_date) do update
     set attempted_count = public.ncert_practice_daily_activity.attempted_count + 1,
         correct_count = public.ncert_practice_daily_activity.correct_count + excluded.correct_count,
         coins_earned = public.ncert_practice_daily_activity.coins_earned + excluded.coins_earned,
         updated_at = now();

  if v_verifiable then
    v_stats_json := public.a4_recompute_student_stats(v_uid, v_tz);
    v_unlocked := coalesce(v_stats_json->'newly_unlocked_badges', '[]'::jsonb);
  end if;

  v_sess_json := public.a4_recompute_practice_session(p_session_id);

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'locked', true,
    'attempt_id', v_attempt_id,
    'is_verifiable', v_verifiable,
    'verification_status', v_verification_status,
    'is_correct', v_is_correct,
    'correct_index', case when v_verifiable then v_correct_idx else null end,
    'correct_indices', case when v_verifiable then to_jsonb(v_correct_indices) else '[]'::jsonb end,
    'selected_options', to_jsonb(v_sel_opts),
    'answer', case when v_verifiable then v_clean_ans else null end,
    'explanation', null::text,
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
  v_existing public.ncert_practice_attempts%rowtype;
  v_clean_ans text;
  v_opts text[];
  v_correct_idx integer;
  v_correct_indices integer[] := '{}'::integer[];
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

  v_opts := public.a4_parse_options(v_q.options, v_q.question_text, v_q.question_type);
  v_clean_ans := public.a4_clean_answer(v_q.answer);
  v_correct_idx := public.a4_match_option_index(v_clean_ans, v_opts);
  v_correct_indices := public.a4_match_option_indices(v_clean_ans, v_opts);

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
    'answer', v_clean_ans,
    'explanation', null::text,
    'correct_index', v_correct_idx,
    'correct_indices', to_jsonb(v_correct_indices),
    'reward_forfeited', coalesce(v_existing.status, 'revealed') <> 'answered'
  );
end $$;

create or replace function public.skip_practice_question(p_session_id uuid, p_question_id bigint)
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

  select q.id, q.class_grade, q.subject, q.chapter into v_q
    from public.ncert_questions q
   where q.id = p_question_id
     and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  insert into public.ncert_practice_attempts (
    session_id, user_id, question_id, class_grade, subject, chapter, status, coins_awarded
  ) values (
    p_session_id, v_uid, p_question_id, coalesce(v_q.class_grade, v_sess.class_grade),
    coalesce(v_q.subject, v_sess.subject), coalesce(v_q.chapter, v_sess.chapter), 'skipped', 0
  )
  on conflict (session_id, question_id) do nothing;

  return jsonb_build_object('ok', true, 'session', public.a4_recompute_practice_session(p_session_id));
end $$;

create or replace function public.update_practice_session_cursor(
  p_session_id uuid,
  p_page integer,
  p_index integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  update public.ncert_practice_sessions
     set current_page = greatest(0, coalesce(p_page, 0)),
         current_index = greatest(0, coalesce(p_index, 0)),
         last_activity_at = now()
   where id = p_session_id and user_id = v_uid;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.complete_practice_session(
  p_session_id uuid,
  p_page integer default null,
  p_index integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  update public.ncert_practice_sessions
     set status = 'completed',
         completed_at = coalesce(completed_at, now()),
         current_page = coalesce(greatest(0, p_page), current_page),
         current_index = coalesce(greatest(0, p_index), current_index),
         last_activity_at = now()
   where id = p_session_id and user_id = v_uid;
  if not found then
    raise exception 'practice session not found or unauthorized' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'session', public.a4_recompute_practice_session(p_session_id));
end $$;

create or replace function public.toggle_practice_bookmark(p_question_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_q record;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if exists (select 1 from public.ncert_practice_bookmarks where user_id = v_uid and question_id = p_question_id) then
    delete from public.ncert_practice_bookmarks where user_id = v_uid and question_id = p_question_id;
    return jsonb_build_object('ok', true, 'bookmarked', false);
  end if;

  select class_grade, subject, chapter into v_q
    from public.ncert_questions
   where id = p_question_id
     and (quality_status is null or quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  insert into public.ncert_practice_bookmarks (user_id, question_id, class_grade, subject, chapter)
  values (v_uid, p_question_id, coalesce(v_q.class_grade, ''), coalesce(v_q.subject, ''), coalesce(v_q.chapter, ''))
  on conflict (user_id, question_id) do nothing;

  return jsonb_build_object('ok', true, 'bookmarked', true);
end $$;

create or replace function public.get_practice_bookmarks(
  p_class text default null,
  p_subject text default null,
  p_limit integer default 20,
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
  v_cls text := nullif(btrim(coalesce(p_class, '')), '');
  v_subj text := nullif(btrim(coalesce(p_subject, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total integer;
  v_items jsonb;
  v_subjects jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  with mine as (
    select b.question_id, b.class_grade, b.subject, b.chapter, b.created_at,
           q.question_number, q.question_text, q.question_type, q.difficulty, q.answer, q.options,
           exists (select 1 from public.ncert_practice_rewards r where r.user_id = v_uid and r.question_id = b.question_id) as already_rewarded
      from public.ncert_practice_bookmarks b
      join public.ncert_questions q on q.id = b.question_id
     where b.user_id = v_uid
       and (q.quality_status is null or q.quality_status not in ('duplicate', 'junk'))
       and (v_cls is null or b.class_grade = v_cls)
       and (v_subj is null or lower(b.subject) = lower(v_subj))
  )
  select
    (select count(*)::int from mine),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'question_id', m.question_id,
        'class_grade', m.class_grade,
        'subject', m.subject,
        'chapter', m.chapter,
        'question_number', m.question_number,
        'question_text', m.question_text,
        'question_type', m.question_type,
        'difficulty', m.difficulty,
        'options', to_jsonb(public.a4_parse_options(m.options)),
        'has_answer', public.a4_clean_answer(m.answer) is not null,
        'already_rewarded', m.already_rewarded,
        'saved_at', m.created_at
      ) order by m.created_at desc)
      from (select * from mine order by created_at desc limit v_limit offset v_offset) m
    ), '[]'::jsonb)
  into v_total, v_items;

  select coalesce(jsonb_agg(distinct b.subject order by b.subject), '[]'::jsonb)
    into v_subjects
    from public.ncert_practice_bookmarks b
   where b.user_id = v_uid
     and (v_cls is null or b.class_grade = v_cls);

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'items', coalesce(v_items, '[]'::jsonb),
    'subjects', coalesce(v_subjects, '[]'::jsonb)
  );
end $$;

create or replace function public.get_practice_history(
  p_status text default null,
  p_subject text default null,
  p_days integer default null,
  p_limit integer default 20,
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
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_subj text := nullif(btrim(coalesce(p_subject, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_since timestamptz := case when p_days is not null and p_days > 0 then now() - make_interval(days => p_days) else null end;
  v_total integer;
  v_items jsonb;
  v_subjects jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  with mine as (
    select s.*
      from public.ncert_practice_sessions s
     where s.user_id = v_uid
       and (s.attempted_count > 0 or s.skipped_count > 0 or s.status = 'completed')
       and (v_status is null or s.status = v_status)
       and (v_subj is null or lower(s.subject) = lower(v_subj))
       and (v_since is null or s.last_activity_at >= v_since)
  )
  select
    (select count(*)::int from mine),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'class_grade', m.class_grade,
        'subject', m.subject,
        'chapter', m.chapter,
        'question_type', m.question_type,
        'difficulty', m.difficulty,
        'status', m.status,
        'total_questions', m.total_questions,
        'attempted_count', m.attempted_count,
        'correct_count', m.correct_count,
        'incorrect_count', m.incorrect_count,
        'skipped_count', m.skipped_count,
        'coins_earned', m.coins_earned,
        'accuracy', case when m.attempted_count > 0 then round((m.correct_count::numeric / m.attempted_count) * 100)::int else null end,
        'current_page', m.current_page,
        'current_index', m.current_index,
        'started_at', m.started_at,
        'last_activity_at', m.last_activity_at,
        'completed_at', m.completed_at
      ) order by m.last_activity_at desc)
      from (select * from mine order by last_activity_at desc limit v_limit offset v_offset) m
    ), '[]'::jsonb)
  into v_total, v_items;

  select coalesce(jsonb_agg(distinct s.subject order by s.subject), '[]'::jsonb)
    into v_subjects
    from public.ncert_practice_sessions s
   where s.user_id = v_uid
     and (s.attempted_count > 0 or s.skipped_count > 0 or s.status = 'completed');

  return jsonb_build_object(
    'total', coalesce(v_total, 0),
    'items', coalesce(v_items, '[]'::jsonb),
    'subjects', coalesce(v_subjects, '[]'::jsonb)
  );
end $$;

-- Compatible with migration 31 + enriched with real verified attempts, streak & bookmarks
create or replace function public.record_practice_mark(p_question_id bigint, p_result text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  q record;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_result is null or p_result not in ('got', 'review') then
    return jsonb_build_object('ok', false, 'code', 'invalid_result');
  end if;
  select class_grade, subject, chapter into q from public.ncert_questions
   where id = p_question_id and (quality_status is null or quality_status not in ('duplicate', 'junk'));
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  insert into public.ncert_practice_marks as m (user_id, question_id, result, class_grade, subject, chapter, updated_at)
  values (v_uid, p_question_id, p_result, q.class_grade, q.subject, coalesce(q.chapter, ''), now())
  on conflict (user_id, question_id) do update set result = excluded.result, updated_at = now();
  return jsonb_build_object('ok', true, 'result', p_result);
end $$;

create or replace function public.clear_practice_mark(p_question_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  delete from public.ncert_practice_marks where user_id = auth.uid() and question_id = p_question_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.get_my_practice_summary(p_tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_streak integer;
  v_sps public.student_practice_stats%rowtype;
  v_sps_found boolean := false;
  v_last_sess jsonb;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select * into v_sps
    from public.student_practice_stats
   where user_id = v_uid;
  v_sps_found := found;

  if v_sps_found and v_sps.stats_timezone = v_tz then
    v_streak := case
      when v_sps.last_active_date is not null and v_sps.last_active_date >= v_today - 1
      then coalesce(v_sps.current_streak, 0)
      else 0
    end;
  else
    v_streak := public.a4_student_streak(v_uid, v_tz);
  end if;

  select jsonb_build_object(
    'id', s.id,
    'class_grade', s.class_grade,
    'subject', s.subject,
    'chapter', s.chapter,
    'question_type', s.question_type,
    'difficulty', s.difficulty,
    'current_page', s.current_page,
    'current_index', s.current_index,
    'attempted_count', s.attempted_count,
    'total_questions', s.total_questions,
    'last_activity_at', s.last_activity_at
  )
    into v_last_sess
    from public.ncert_practice_sessions s
   where s.user_id = v_uid and s.status = 'in_progress'
   order by s.last_activity_at desc
   limit 1;

  return (
    with marks as (select * from public.ncert_practice_marks where user_id = v_uid),
         att as (select * from public.ncert_practice_attempts where user_id = v_uid and status = 'answered'),
         rew as (select * from public.ncert_practice_rewards where user_id = v_uid)
    select jsonb_build_object(
      'got',              (select count(*) from marks where result = 'got'),
      'review',           (select count(*) from marks where result = 'review'),
      'today_marks',      (select count(*) from marks where (updated_at at time zone v_tz)::date = v_today),
      'today_solved',     (select count(*) from att where is_correct = true and (attempted_at at time zone v_tz)::date = v_today),
      'today_attempted',  (select count(*) from att where (attempted_at at time zone v_tz)::date = v_today),
      'today_completed',  exists (select 1 from att where is_correct = true and (attempted_at at time zone v_tz)::date = v_today),
      'today',            greatest(
                            (select count(*) from att where (attempted_at at time zone v_tz)::date = v_today),
                            (select count(*) from marks where (updated_at at time zone v_tz)::date = v_today)
                          ),
      'solved_total',     (select count(distinct question_id) from att where is_correct = true),
      'rewarded_total',   (select count(*) from rew),
      'attempted_total',  (select count(*) from att),
      'correct_total',    (select count(*) from att where is_correct = true),
      'accuracy',         (
                            select case
                              when count(*) filter (where is_correct is not null) > 0
                              then round((count(*) filter (where is_correct = true)::numeric / count(*) filter (where is_correct is not null)) * 100)::int
                              else null
                            end
                              from att
                          ),
      'practice_coins',   coalesce((select sum(coins) from rew), 0),
      'bookmarks_count',  (select count(*) from public.ncert_practice_bookmarks where user_id = v_uid),
      'streak',           v_streak,
      'longest_streak',   greatest(coalesce(case when v_sps_found then v_sps.longest_streak else 0 end, 0), v_streak),
      'total_active_days', coalesce(
                            case when v_sps_found then v_sps.total_active_days else null end,
                            (select count(distinct (attempted_at at time zone v_tz)::date)::int from att where is_correct = true)
                          ),
      'highest_badge_tier', case when v_sps_found then v_sps.highest_badge_tier else null end,
      'last_session',     v_last_sess,
      'week',             (select jsonb_agg(jsonb_build_object(
                             'day', d::date,
                             'count', greatest(
                               (select count(*) from att where (attempted_at at time zone v_tz)::date = d::date),
                               (select count(*) from marks where (updated_at at time zone v_tz)::date = d::date)
                             ),
                             'solved', (select count(*) from att where is_correct = true and (attempted_at at time zone v_tz)::date = d::date)
                           ) order by d)
                           from generate_series(v_today - 6, v_today, interval '1 day') d),
      'by_subject',       coalesce((select jsonb_agg(jsonb_build_object(
                             'subject', subject, 'got', g, 'review', r, 'solved', sv, 'attempted', at_cnt
                           ) order by sv + g + r desc)
                           from (
                             select coalesce(m.subject, a.subject) as subject,
                                    coalesce(m.g, 0) as g,
                                    coalesce(m.r, 0) as r,
                                    coalesce(a.sv, 0) as sv,
                                    coalesce(a.at_cnt, 0) as at_cnt
                               from (
                                 select subject,
                                        count(*) filter (where result = 'got') as g,
                                        count(*) filter (where result = 'review') as r
                                   from marks group by subject
                               ) m
                               full outer join (
                                 select subject,
                                        count(*) filter (where is_correct = true) as sv,
                                        count(*) as at_cnt
                                   from att group by subject
                               ) a on lower(a.subject) = lower(m.subject)
                           ) s), '[]'::jsonb),
      'last_at',          greatest((select max(attempted_at) from att), (select max(updated_at) from marks))
    )
  );
end $$;

create or replace function public.get_my_streak_and_calendar(
  p_tz text default 'Asia/Kolkata',
  p_days integer default 365
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_window integer := least(greatest(coalesce(p_days, 365), 30), 400);
  v_dates date[];
  v_total_days integer := 0;
  v_current_streak integer := 0;
  v_longest_streak integer := 0;
  v_run integer := 0;
  v_prev_date date := null;
  v_expected date;
  v_last_active date := null;
  v_prev_active date := null;
  v_today_completed boolean := false;
  v_days_json jsonb := '[]'::jsonb;
  d date;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select array_agg(day order by day desc)
    into v_dates
    from (
      select distinct (a.attempted_at at time zone v_tz)::date as day
        from public.ncert_practice_attempts a
       where a.user_id = v_uid
         and a.status = 'answered'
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', to_char(day, 'YYYY-MM-DD'),
    'count', correct_cnt,
    'coins', coin_cnt
  ) order by day asc), '[]'::jsonb)
    into v_days_json
    from (
      select (a.attempted_at at time zone v_tz)::date as day,
             count(*)::int as correct_cnt,
             coalesce(sum(a.coins_awarded), 0)::int as coin_cnt
        from public.ncert_practice_attempts a
       where a.user_id = v_uid
         and a.status = 'answered'
         and a.is_correct = true
         and (a.attempted_at at time zone v_tz)::date >= (v_today - (v_window - 1))
       group by (a.attempted_at at time zone v_tz)::date
    ) agg;

  return jsonb_build_object(
    'current_streak', v_current_streak,
    'longest_streak', v_longest_streak,
    'total_active_days', v_total_days,
    'today_completed', v_today_completed,
    'last_active_date', v_last_active,
    'previous_active_day', v_prev_active,
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'timezone', v_tz,
    'days', v_days_json
  );
end $$;

create or replace function public.get_my_achievements()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_unique_correct integer := 0;
  v_badges jsonb := '[]'::jsonb;
  v_highest text := null;
  v_unseen integer := 0;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select coalesce(count(distinct a.question_id), 0)::int
    into v_unique_correct
    from public.ncert_practice_attempts a
   where a.user_id = v_uid
     and a.status = 'answered'
     and a.is_correct = true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'badge_key', d.badge_key,
    'tier', d.tier,
    'title', d.name,
    'subtitle', d.description,
    'milestone_count', d.threshold,
    'sort_order', d.sort_order,
    'unlocked', (b.badge_key is not null or v_unique_correct >= d.threshold),
    'unlocked_at', b.unlocked_at,
    'unlock_seen_at', b.unlock_seen_at
  ) order by d.sort_order asc), '[]'::jsonb)
    into v_badges
    from public.achievement_badge_definitions d
    left join public.student_achievement_badges b
      on b.badge_key = d.badge_key and b.user_id = v_uid
   where d.is_active = true;

  select d.tier
    into v_highest
    from public.achievement_badge_definitions d
    left join public.student_achievement_badges b
      on b.badge_key = d.badge_key and b.user_id = v_uid
   where d.is_active = true
     and (b.badge_key is not null or v_unique_correct >= d.threshold)
   order by d.sort_order desc
   limit 1;

  select count(*)::int
    into v_unseen
    from public.student_achievement_badges b
   where b.user_id = v_uid and b.unlock_seen_at is null;

  return jsonb_build_object(
    'unique_correct_count', v_unique_correct,
    'highest_tier', v_highest,
    'unseen_count', coalesce(v_unseen, 0),
    'badges', v_badges
  );
end $$;

create or replace function public.mark_achievement_seen(p_badge_keys text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer := 0;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  update public.student_achievement_badges
     set unlock_seen_at = coalesce(unlock_seen_at, now())
   where user_id = v_uid
     and badge_key = any(coalesce(p_badge_keys, '{}'::text[]))
     and unlock_seen_at is null;

  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', true, 'updated', v_updated);
end $$;

create or replace function public.report_practice_question_issue(
  p_question_id bigint,
  p_issue_type text,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_type text := lower(btrim(coalesce(p_issue_type, '')));
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  v_type := case v_type
    when 'missing_answer' then 'missing_answer_key'
    when 'broken_options' then 'missing_options'
    when 'wrong_answer' then 'incorrect_key'
    when 'missing_figure' then 'broken_image'
    when 'missing_explanation' then 'other'
    else v_type
  end;

  if v_type not in ('missing_answer_key', 'missing_options', 'incorrect_key', 'broken_image', 'other') then
    return jsonb_build_object('ok', false, 'code', 'invalid_issue_type');
  end if;

  if not exists (select 1 from public.ncert_questions q where q.id = p_question_id) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  insert into public.ncert_practice_issue_reports (user_id, question_id, issue_type, note)
  values (v_uid, p_question_id, v_type, v_note)
  on conflict (user_id, question_id, issue_type) do update
     set note = coalesce(excluded.note, public.ncert_practice_issue_reports.note);

  return jsonb_build_object('ok', true, 'question_id', p_question_id, 'issue_type', v_type);
end $$;

create or replace function public.get_my_coin_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_bal integer := 0;
  v_earned integer := 0;
  v_ledger_sum integer := 0;
  v_practice_coins integer := 0;
  v_practice_solved integer := 0;
  v_contest_rule record;
  v_practice_rule record;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  select coalesce(coins, 0), coalesce(total_coins_earned, 0)
    into v_bal, v_earned
    from public.profiles
   where id = v_uid;

  select coalesce(sum(amount), 0)::int
    into v_ledger_sum
    from public.coin_transactions
   where user_id = v_uid;

  select count(*)::int, coalesce(sum(coins), 0)::int
    into v_practice_solved, v_practice_coins
    from public.ncert_practice_rewards
   where user_id = v_uid;

  select coins, is_active into v_practice_rule from public.coin_reward_rules where rule_key = 'PRACTICE_CORRECT';
  select coins, is_active into v_contest_rule from public.coin_reward_rules where rule_key = 'CONTEST_CORRECT';

  return jsonb_build_object(
    'balance', coalesce(v_bal, 0),
    'total_earned', coalesce(v_earned, 0),
    'ledger_net', v_ledger_sum,
    'practice_coins', v_practice_coins,
    'practice_solved', v_practice_solved,
    'rules', jsonb_build_object(
      'practice_correct', jsonb_build_object('coins', coalesce(v_practice_rule.coins, 1), 'active', coalesce(v_practice_rule.is_active, true)),
      'contest_correct', jsonb_build_object('coins', coalesce(v_contest_rule.coins, 10), 'active', coalesce(v_contest_rule.is_active, false))
    )
  );
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 7. Student Leaderboard RPC (Server-Side Ranking, Privacy-Safe, Deterministic)
-- ════════════════════════════════════════════════════════════════════════════════

create or replace function public.get_student_leaderboard(
  p_class text default 'all',
  p_timeframe text default 'all_time',
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0,
  p_tz text default 'Asia/Kolkata'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cls text := lower(btrim(coalesce(p_class, 'all')));
  v_tf text := lower(btrim(coalesce(p_timeframe, 'all_time')));
  v_tz text := public.a4_resolve_tz(p_tz);
  v_today date := (now() at time zone v_tz)::date;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_q text := nullif(btrim(left(coalesce(p_search, ''), 60)), '');
  v_like text;
  v_since timestamptz := null;
  v_total_ranked integer := 0;
  v_total_matching integer := 0;
  v_podium jsonb;
  v_items jsonb;
  v_me jsonb;
  v_my_profile record;
  v_my_sps public.student_practice_stats%rowtype;
  v_my_has_sps boolean := false;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if v_cls not in ('all', '9', '10', '11', '12') then
    raise exception 'invalid class filter' using errcode = '22023';
  end if;
  if v_tf not in ('all_time', 'month', 'week') then
    raise exception 'invalid timeframe filter' using errcode = '22023';
  end if;

  if v_tf = 'week' then
    v_since := date_trunc('week', now() at time zone v_tz) at time zone v_tz;
  elsif v_tf = 'month' then
    v_since := date_trunc('month', now() at time zone v_tz) at time zone v_tz;
  end if;

  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  with students as (
    select p.id, p.full_name, p.class_grade,
           coalesce(p.coins, 0) as coin_balance,
           greatest(coalesce(p.total_coins_earned, 0), coalesce(p.coins, 0)) as lifetime_coins,
           p.created_at,
           left(encode(sha256(p.id::text::bytea), 'hex'), 10) as student_ref
      from public.profiles p
     where (p.role = 'student' or p.role is null)
       and (v_cls = 'all' or p.class_grade = v_cls)
  ),
  tx_window as (
    select t.user_id,
           coalesce(sum(t.amount), 0)::int as period_coins,
           max(t.created_at) as last_tx_at
      from public.coin_transactions t
     where v_since is not null
       and t.amount > 0
       and coalesce(t.event_type, 'ADJUSTMENT') <> 'CONTEST_CORRECT'
       and t.created_at >= v_since
     group by t.user_id
  ),
  att_stats as (
    select a.user_id,
           count(*) filter (where a.is_correct = true)::int as correct_attempts,
           count(*) filter (where a.is_correct is not null)::int as verified_attempts,
           count(*)::int as total_attempts,
           count(distinct a.question_id) filter (where a.is_correct = true)::int as solved_count,
           max(a.attempted_at) filter (where a.is_correct = true) as last_solved_at
      from public.ncert_practice_attempts a
     where a.status = 'answered'
       and (
         (v_since is not null and a.attempted_at >= v_since)
         or (
           v_since is null
           and not exists (select 1 from public.student_practice_stats sps0 where sps0.user_id = a.user_id)
         )
       )
     group by a.user_id
  ),
  metrics as (
    select s.id,
           s.student_ref,
           public.a4_safe_display_name(s.full_name, s.student_ref) as display_name,
           s.class_grade,
           s.coin_balance,
           case when v_since is null then s.lifetime_coins else coalesce(tw.period_coins, 0) end as coins,
           case
             when v_since is null and sps.user_id is not null then sps.unique_correct_count
             else coalesce(ast.solved_count, 0)
           end as solved_count,
           case
             when v_since is null and sps.user_id is not null then sps.verified_attempted_count
             else coalesce(ast.total_attempts, 0)
           end as attempted_count,
           case
             when v_since is null and sps.user_id is not null then (
               case when sps.verified_attempted_count >= 5
                    then round((sps.verified_correct_count::numeric / sps.verified_attempted_count) * 100, 1)
                    else null end
             )
             when coalesce(ast.verified_attempts, 0) >= 5
             then round((ast.correct_attempts::numeric / ast.verified_attempts) * 100, 1)
             else null
           end as accuracy,
           coalesce(tw.last_tx_at, ast.last_solved_at, sps.updated_at, s.created_at) as achieved_at,
           s.created_at,
           (sps.user_id is not null and sps.stats_timezone = v_tz) as has_stats,
           case
             when sps.last_active_date is not null and sps.last_active_date >= v_today - 1
             then coalesce(sps.current_streak, 0)
             else 0
           end as stats_streak,
           sps.highest_badge_tier as stats_badge_tier
      from students s
      left join tx_window tw on tw.user_id = s.id
      left join att_stats ast on ast.user_id = s.id
      left join public.student_practice_stats sps on sps.user_id = s.id
  ),
  ranked as (
    select m.*,
           row_number() over (
             order by
               m.coins desc,
               m.solved_count desc,
               coalesce(m.accuracy, -1) desc,
               m.achieved_at asc nulls last,
               m.created_at asc nulls last,
               m.id asc
           )::int as rank
      from metrics m
     where m.coins > 0
  ),
  searched as (
    select * from ranked r
     where v_like is null
        or r.display_name ilike v_like
        or r.student_ref ilike v_like
  )
  select
    (select count(*)::int from ranked),
    (select count(*)::int from searched),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', r.rank,
        'student_ref', r.student_ref,
        'display_name', r.display_name,
        'class_grade', r.class_grade,
        'coins', r.coins,
        'coin_balance', r.coin_balance,
        'solved_count', r.solved_count,
        'attempted_count', r.attempted_count,
        'accuracy', r.accuracy,
        'streak', case when r.has_stats then r.stats_streak else public.a4_student_streak(r.id, v_tz) end,
        'badge_tier', coalesce(r.stats_badge_tier, (
          select d.tier
            from public.student_achievement_badges b
            join public.achievement_badge_definitions d on d.badge_key = b.badge_key
           where b.user_id = r.id
           order by d.sort_order desc
           limit 1
        )),
        'is_me', (r.id = v_uid)
      ) order by r.rank)
      from ranked r
      where r.rank <= 3
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', p.rank,
        'student_ref', p.student_ref,
        'display_name', p.display_name,
        'class_grade', p.class_grade,
        'coins', p.coins,
        'coin_balance', p.coin_balance,
        'solved_count', p.solved_count,
        'attempted_count', p.attempted_count,
        'accuracy', p.accuracy,
        'streak', case when p.has_stats then p.stats_streak else public.a4_student_streak(p.id, v_tz) end,
        'badge_tier', coalesce(p.stats_badge_tier, (
          select d.tier
            from public.student_achievement_badges b
            join public.achievement_badge_definitions d on d.badge_key = b.badge_key
           where b.user_id = p.id
           order by d.sort_order desc
           limit 1
        )),
        'is_me', (p.id = v_uid)
      ) order by p.rank)
      from (select * from searched order by rank limit v_limit offset v_offset) p
    ), '[]'::jsonb),
    (
      select jsonb_build_object(
        'rank', r.rank,
        'student_ref', r.student_ref,
        'display_name', r.display_name,
        'class_grade', r.class_grade,
        'coins', r.coins,
        'coin_balance', r.coin_balance,
        'solved_count', r.solved_count,
        'attempted_count', r.attempted_count,
        'accuracy', r.accuracy,
        'streak', case when r.has_stats then r.stats_streak else public.a4_student_streak(r.id, v_tz) end,
        'badge_tier', coalesce(r.stats_badge_tier, (
          select d.tier
            from public.student_achievement_badges b
            join public.achievement_badge_definitions d on d.badge_key = b.badge_key
           where b.user_id = r.id
           order by d.sort_order desc
           limit 1
        )),
        'is_ranked', true,
        'is_me', true
      )
      from ranked r
      where r.id = v_uid
    )
  into v_total_ranked, v_total_matching, v_podium, v_items, v_me;

  if v_me is null then
    select p.id, p.full_name, p.role, p.class_grade,
           coalesce(p.coins, 0) as coin_balance,
           greatest(coalesce(p.total_coins_earned, 0), coalesce(p.coins, 0)) as lifetime_coins
      into v_my_profile
      from public.profiles p
     where p.id = v_uid;

    if found and (v_my_profile.role = 'student' or v_my_profile.role is null) then
      select * into v_my_sps from public.student_practice_stats where user_id = v_uid;
      v_my_has_sps := found;

      v_me := jsonb_build_object(
        'rank', null,
        'student_ref', left(encode(sha256(v_uid::text::bytea), 'hex'), 10),
        'display_name', public.a4_safe_display_name(v_my_profile.full_name, left(encode(sha256(v_uid::text::bytea), 'hex'), 10)),
        'class_grade', v_my_profile.class_grade,
        'coins', case
          when v_since is null then v_my_profile.lifetime_coins
          else coalesce((select sum(t.amount)::int from public.coin_transactions t where t.user_id = v_uid and t.amount > 0 and coalesce(t.event_type, 'ADJUSTMENT') <> 'CONTEST_CORRECT' and t.created_at >= v_since), 0)
        end,
        'coin_balance', v_my_profile.coin_balance,
        'solved_count', coalesce((select count(distinct a.question_id)::int from public.ncert_practice_attempts a where a.user_id = v_uid and a.status = 'answered' and a.is_correct = true and (v_since is null or a.attempted_at >= v_since)), 0),
        'attempted_count', coalesce((select count(*)::int from public.ncert_practice_attempts a where a.user_id = v_uid and a.status = 'answered' and (v_since is null or a.attempted_at >= v_since)), 0),
        'accuracy', (
          select case
            when count(*) filter (where a.is_correct is not null) >= 5
            then round((count(*) filter (where a.is_correct = true)::numeric / count(*) filter (where a.is_correct is not null)) * 100, 1)
            else null
          end
            from public.ncert_practice_attempts a
           where a.user_id = v_uid and a.status = 'answered' and (v_since is null or a.attempted_at >= v_since)
        ),
        'streak', case
          when v_my_has_sps and v_my_sps.stats_timezone = v_tz
          then case when v_my_sps.last_active_date >= v_today - 1 then coalesce(v_my_sps.current_streak, 0) else 0 end
          else public.a4_student_streak(v_uid, v_tz)
        end,
        'badge_tier', case when v_my_has_sps then v_my_sps.highest_badge_tier else null end,
        'is_ranked', false,
        'is_me', true,
        'unranked_reason', case
          when v_cls <> 'all' and coalesce(v_my_profile.class_grade, '') <> v_cls then 'class_mismatch'
          else 'zero_coins'
        end
      );
    else
      v_me := jsonb_build_object(
        'rank', null,
        'is_ranked', false,
        'is_me', true,
        'unranked_reason', 'non_student'
      );
    end if;
  end if;

  return jsonb_build_object(
    'class_filter', v_cls,
    'timeframe', v_tf,
    'total_ranked', coalesce(v_total_ranked, 0),
    'total_matching', coalesce(v_total_matching, 0),
    'limit', v_limit,
    'offset', v_offset,
    'podium', coalesce(v_podium, '[]'::jsonb),
    'items', coalesce(v_items, '[]'::jsonb),
    'me', v_me
  );
end $$;

-- ════════════════════════════════════════════════════════════════════════════════
-- 8. Explicit Execute Grants (authenticated only; never anon)
-- ════════════════════════════════════════════════════════════════════════════════

revoke all on function public.set_my_practice_class(text) from public, anon;
revoke all on function public.save_my_student_profile(text, text, text) from public, anon;
revoke all on function public.get_practice_chapter_stats(text, text) from public, anon;
revoke all on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean) from public, anon;
revoke all on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) from public, anon;
revoke all on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) from public, anon;
revoke all on function public.reveal_practice_answer(uuid, bigint) from public, anon;
revoke all on function public.skip_practice_question(uuid, bigint) from public, anon;
revoke all on function public.update_practice_session_cursor(uuid, integer, integer) from public, anon;
revoke all on function public.complete_practice_session(uuid, integer, integer) from public, anon;
revoke all on function public.toggle_practice_bookmark(bigint) from public, anon;
revoke all on function public.get_practice_bookmarks(text, text, integer, integer) from public, anon;
revoke all on function public.get_practice_history(text, text, integer, integer, integer) from public, anon;
revoke all on function public.record_practice_mark(bigint, text) from public, anon;
revoke all on function public.clear_practice_mark(bigint) from public, anon;
revoke all on function public.get_my_practice_summary(text) from public, anon;
revoke all on function public.get_my_streak_and_calendar(text, integer) from public, anon;
revoke all on function public.get_my_achievements() from public, anon;
revoke all on function public.mark_achievement_seen(text[]) from public, anon;
revoke all on function public.report_practice_question_issue(bigint, text, text) from public, anon;
revoke all on function public.get_my_coin_summary() from public, anon;
revoke all on function public.get_student_leaderboard(text, text, text, integer, integer, text) from public, anon;

grant execute on function public.set_my_practice_class(text) to authenticated;
grant execute on function public.save_my_student_profile(text, text, text) to authenticated;
grant execute on function public.get_practice_chapter_stats(text, text) to authenticated;
grant execute on function public.start_or_resume_practice_session(text, text, text, text, text, uuid, boolean) to authenticated;
grant execute on function public.get_practice_questions(text, text, text, text, text, uuid, boolean, integer, integer) to authenticated;
grant execute on function public.submit_practice_answer(uuid, bigint, integer, text, text, integer[], text) to authenticated;
grant execute on function public.reveal_practice_answer(uuid, bigint) to authenticated;
grant execute on function public.skip_practice_question(uuid, bigint) to authenticated;
grant execute on function public.update_practice_session_cursor(uuid, integer, integer) to authenticated;
grant execute on function public.complete_practice_session(uuid, integer, integer) to authenticated;
grant execute on function public.toggle_practice_bookmark(bigint) to authenticated;
grant execute on function public.get_practice_bookmarks(text, text, integer, integer) to authenticated;
grant execute on function public.get_practice_history(text, text, integer, integer, integer) to authenticated;
grant execute on function public.record_practice_mark(bigint, text) to authenticated;
grant execute on function public.clear_practice_mark(bigint) to authenticated;
grant execute on function public.get_my_practice_summary(text) to authenticated;
grant execute on function public.get_my_streak_and_calendar(text, integer) to authenticated;
grant execute on function public.get_my_achievements() to authenticated;
grant execute on function public.mark_achievement_seen(text[]) to authenticated;
grant execute on function public.report_practice_question_issue(bigint, text, text) to authenticated;
grant execute on function public.get_my_coin_summary() to authenticated;
grant execute on function public.get_student_leaderboard(text, text, text, integer, integer, text) to authenticated;

-- Idempotent backfill if migration runs atop pre-existing attempt rows
do $$
declare
  v_uid uuid;
begin
  insert into public.ncert_practice_daily_activity (
    user_id, activity_date, attempted_count, correct_count, coins_earned, updated_at
  )
  select a.user_id,
         coalesce(a.activity_date, (a.attempted_at at time zone 'Asia/Kolkata')::date) as activity_date,
         count(*)::int,
         count(*) filter (where a.is_correct = true)::int,
         coalesce(sum(a.coins_awarded), 0)::int,
         now()
    from public.ncert_practice_attempts a
   where a.status = 'answered'
   group by a.user_id, coalesce(a.activity_date, (a.attempted_at at time zone 'Asia/Kolkata')::date)
  on conflict (user_id, activity_date) do nothing;

  for v_uid in
    select distinct a.user_id
      from public.ncert_practice_attempts a
     where not exists (select 1 from public.student_practice_stats s where s.user_id = a.user_id)
  loop
    perform public.a4_recompute_student_stats(v_uid, 'Asia/Kolkata');
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

-- ─── VERIFY (run after) ───────────────────────────────────────────────────────────────────────────
-- select rule_key, coins, is_active from public.coin_reward_rules order by rule_key;
--   -- CONTEST_CORRECT | 10 | false ; PRACTICE_CORRECT | 1 | true
-- select relname, relrowsecurity from pg_class
--  where relname in ('coin_reward_rules','ncert_practice_marks','ncert_practice_sessions','ncert_practice_attempts','ncert_practice_rewards','ncert_practice_bookmarks','coin_transactions'); -- all true
-- select proname, has_function_privilege('anon', oid, 'execute') anon, has_function_privilege('authenticated', oid, 'execute') auth
--   from pg_proc where proname in ('submit_practice_answer','get_student_leaderboard','get_my_practice_summary','get_my_coin_summary'); -- anon false, auth true

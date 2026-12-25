-- 70_entitlements_metering.sql — Phase 1 (A1): one meter, checked and counted BEFORE the paid AI call
-- (24 Dec 2026)  NOT APPLIED. Needs 20261001200000_payment_pipeline.sql. Replaces 32 (never run 32 after this).
--
-- Why
--   * Papers were check_usage (read) → generate 20–60 s → record_usage (+1): parallel requests all passed on the last
--     credit, and a failed record_usage meant a free paper.
--   * A plan's limits were one column (plans.test_limit): nothing else could be limited or even counted.
--   * WhatsApp papers had the same check-then-count gap.
--
-- What
--   entitlement_features   every metered feature has a key here (label + unit for the "limit" card)
--   entitlements           plan → feature → limit.  -1 = unlimited, 0 = not in this plan (locked), N = per month.
--                          A custom plan = one row in plans + its rows here. No row = the feature's default_limit;
--                          default_limit NULL = COUNTED BUT NOT LIMITED (see "Turning a limit on" at the end).
--   usage_reservations     one row per paid request (idempotency key): reserved → consumed | released
--   a4_reserve_usage       lock + limit check + count in one transaction; refusal carries used / limit / upgrade_to
--   whatsapp_paper_reserve / _release   the same for papers asked on WhatsApp
--   a4_usage_reconcile     daily: counted units vs logged AI calls (ai_events, 44). calls > counted = hole in the meter
--   a4_usage_backfill      accounts whose papers were not all counted this month (dry run by default)
--
-- Nothing gets stricter on apply: papers keep plans.test_limit (same number, now race-free), every other feature
-- starts as "counted, not limited".
-- Accounts already over their limit keep their count and their papers; their next request is refused.
-- Safe to re-run. Rollback: 70_entitlements_metering_rollback.sql. Local test: supabase/tests/70_entitlements_test.py

begin;

-- ── 0. Guards: stop before changing anything if live is not what this file expects ──────────────────────────────
do $$
declare v_def text;
begin
  if to_regprocedure('public.a4_effective_plan(uuid)') is null then
    raise exception '70 needs 20261001200000_payment_pipeline.sql first (a4_effective_plan is missing)';
  end if;
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.usage_records'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) ilike '%action_type%' limit 1;
  if v_def is not null then
    raise exception '70: usage_records.action_type only allows fixed values (%). Drop that check first.', v_def;
  end if;
  if not exists (
    select 1 from pg_index i
     where i.indrelid = 'public.usage_records'::regclass and i.indisunique and i.indpred is null
       and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
             where a.attrelid = i.indrelid and a.attnum = any(i.indkey))
           = array['action_type', 'billing_period', 'user_id']) then
    raise exception '70: usage_records needs a unique (user_id, action_type, billing_period)';
  end if;
end $$;

-- ── 1. Features and plan limits ─────────────────────────────────────────────────────────────────────────────────
create table if not exists public.entitlement_features (
  feature_key   text primary key check (feature_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label         text not null,                                   -- the feature's real name on the card
  unit          text not null,                                   -- "papers", "copies" …
  default_limit integer check (default_limit >= -1),             -- plan without a row; NULL = count, don't limit
  created_at    timestamptz not null default now()
);
comment on table public.entitlement_features is
  'Every metered feature. A new paid feature adds its key here on day one (same key = usage_records.action_type).';

create table if not exists public.entitlements (
  plan_id     uuid not null references public.plans(id) on delete cascade,
  feature_key text not null references public.entitlement_features(feature_key) on update cascade,
  limit_value integer not null check (limit_value >= -1),
  updated_at  timestamptz not null default now(),
  primary key (plan_id, feature_key)
);
comment on column public.entitlements.limit_value is 'Per calendar month. -1 = unlimited, 0 = not in this plan.';

alter table public.entitlement_features enable row level security;   -- no policies: backend only
alter table public.entitlements         enable row level security;
revoke all on public.entitlement_features, public.entitlements from anon, authenticated;
grant all on public.entitlement_features, public.entitlements to service_role;

insert into public.entitlement_features (feature_key, label, unit, default_limit) values
  ('test_generated',   'Test papers & worksheets',    'papers',    0),      -- every plan has a row (section 2)
  ('sheet_checked',    'Answer sheet checking',       'copies',    null),
  ('module_processed', 'Modules',                     'modules',   null),
  ('quiz_generated',   'Quiz from a video',           'quizzes',   null),
  ('voice_query',      'Voice questions',             'questions', 0),      -- same as 32: not in a plan until set
  -- registered, not metered yet (Phase 2): the agent has its own daily limits, PYQ is still read directly
  ('agent_message',    'Ask a4ai',                    'messages',  null),
  ('pyq_access',       'Previous year questions',     'questions', null)
on conflict (feature_key) do nothing;

-- ── 2. Papers: plans.test_limit and the entitlement are the same number ─────────────────────────────────────────
-- PaymentPage, a4_effective_plan and get_user_plan_status read plans.test_limit. Changing either place updates the
-- other ("is distinct from" ends the ping-pong), so the limit shown and the limit enforced can't disagree.
create or replace function public.a4_paper_limit_from_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into entitlements (plan_id, feature_key, limit_value)
  values (new.id, 'test_generated', greatest(new.test_limit, -1))
  on conflict (plan_id, feature_key) do update set limit_value = excluded.limit_value, updated_at = now()
   where entitlements.limit_value is distinct from excluded.limit_value;
  return null;
end $$;

create or replace function public.a4_paper_limit_to_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update plans set test_limit = new.limit_value
   where id = new.plan_id and test_limit is distinct from new.limit_value;
  return null;
end $$;

insert into public.entitlements (plan_id, feature_key, limit_value)
select id, 'test_generated', greatest(test_limit, -1) from public.plans where test_limit is not null
on conflict (plan_id, feature_key) do update set limit_value = excluded.limit_value, updated_at = now()
 where entitlements.limit_value is distinct from excluded.limit_value;

drop trigger if exists a4_paper_limit_from_plan on public.plans;
create trigger a4_paper_limit_from_plan after insert or update of test_limit on public.plans
  for each row when (new.test_limit is not null) execute function public.a4_paper_limit_from_plan();
drop trigger if exists a4_paper_limit_to_plan on public.entitlements;
create trigger a4_paper_limit_to_plan after insert or update of limit_value on public.entitlements
  for each row when (new.feature_key = 'test_generated') execute function public.a4_paper_limit_to_plan();

-- If 32 was applied by hand: keep the voice numbers that were set there.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'plans' and column_name = 'voice_monthly_limit') then
    execute $q$insert into public.entitlements (plan_id, feature_key, limit_value)
               select id, 'voice_query', greatest(voice_monthly_limit, -1) from public.plans
                where voice_monthly_limit is not null
               on conflict (plan_id, feature_key) do nothing$q$;
  end if;
end $$;

-- ── 3. Ledger of paid requests (same table as 32) ───────────────────────────────────────────────────────────────
create table if not exists public.usage_reservations (
  request_id     text primary key,                       -- the client's Idempotency-Key, or a server id
  user_id        uuid not null,
  action_type    text not null,
  billing_period text not null,
  state          text not null check (state in ('reserved', 'consumed', 'released')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists usage_reservations_user_idx    on public.usage_reservations (user_id, created_at desc);
create index if not exists usage_reservations_updated_idx on public.usage_reservations (updated_at);
alter table public.usage_reservations enable row level security;     -- no policies: backend only
revoke all on public.usage_reservations from anon, authenticated;
grant all on public.usage_reservations to service_role;
comment on table public.usage_reservations is
  'One row per paid AI request: reserved at the check, consumed on success, released on failure. Ids only.';

-- ── 4. Limit and upgrade lookup ─────────────────────────────────────────────────────────────────────────────────
drop function if exists public.a4_action_limit(uuid, text);          -- 32's version
create or replace function public.a4_feature_limit(p_user_id uuid, p_feature text)
returns table (plan_id uuid, plan_slug text, label text, unit text, limit_value integer)
language sql stable security definer set search_path = public as $$
  select p.plan_id, p.slug, f.label, f.unit, coalesce(e.limit_value, f.default_limit)
    from a4_effective_plan(p_user_id) p
    join entitlement_features f on f.feature_key = p_feature
    left join entitlements e on e.plan_id = p.plan_id and e.feature_key = f.feature_key;
$$;

-- Cheapest active plan of the same kind that gives more of this feature; null when there is none.
create or replace function public.a4_upgrade_for(p_plan_id uuid, p_feature text, p_limit integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slug', p.slug, 'name', p.display_name, 'price_paise', p.price_paise,
                            'extra_paise', p.price_paise - cur.price_paise, 'limit', coalesce(l.v, -1))
    from plans cur
    join plans p on p.id <> cur.id and p.is_active and p.price_paise > cur.price_paise
     and (to_jsonb(cur) ->> 'category' is null
          or to_jsonb(p) ->> 'category' is not distinct from to_jsonb(cur) ->> 'category')
    join entitlement_features f on f.feature_key = p_feature
    left join entitlements e on e.plan_id = p.id and e.feature_key = p_feature
    cross join lateral (select coalesce(e.limit_value, f.default_limit) as v) l
   where cur.id = p_plan_id and (l.v is null or l.v = -1 or l.v > p_limit)
   order by p.price_paise, p.slug
   limit 1;
$$;

-- ── 5. Reserve: lock, check, count ──────────────────────────────────────────────────────────────────────────────
-- status: reserved | limit_reached | duplicate (+ state).
--   Same request_id again: consumed → duplicate (already delivered). released (it failed) → counted again as a new
--   try. reserved → duplicate while it may still run; after 10 minutes (a request lives ≤ 5) the run is dead and its
--   unit, already counted, is handed to the retry.
--   p_reopen (server-made ids only, e.g. a copy checked again): a consumed id starts a new unit.
drop function if exists public.a4_reserve_usage(uuid, text, text);   -- 32's version; two versions = ambiguous call
create or replace function public.a4_reserve_usage(p_user_id uuid, p_action text, p_request_id text,
                                                   p_reopen boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_period text := to_char(now(), 'YYYY-MM');
  v_lim    record;
  v_res    usage_reservations%rowtype;
  v_used   integer;
  v_base   jsonb;
begin
  if p_user_id is null or coalesce(length(p_request_id), 0) not between 1 and 80 then
    raise exception 'a4_reserve_usage: bad user or request id' using errcode = '22023';
  end if;
  select * into v_lim from a4_feature_limit(p_user_id, p_action);
  if not found then
    raise exception 'a4_reserve_usage: unknown feature % (add it to entitlement_features) or no free plan', p_action
      using errcode = '22023';
  end if;

  -- usage_records.user_id references teacher_profiles; some accounts never got a row
  insert into teacher_profiles (id) select p_user_id
   where not exists (select 1 from teacher_profiles where id = p_user_id)
  on conflict do nothing;

  -- the (user, feature, month) row is the lock: parallel requests queue here
  insert into usage_records (user_id, action_type, billing_period, count, created_at, updated_at)
  values (p_user_id, p_action, v_period, 0, now(), now())
  on conflict (user_id, action_type, billing_period) do nothing;
  select count into v_used from usage_records
   where user_id = p_user_id and action_type = p_action and billing_period = v_period for update;

  v_base := jsonb_build_object(
    'feature_key', p_action, 'feature', v_lim.label, 'unit', v_lim.unit, 'plan', v_lim.plan_slug,
    'limit', coalesce(v_lim.limit_value, -1), 'enforced', v_lim.limit_value is not null, 'period', v_period);

  select * into v_res from usage_reservations where request_id = p_request_id;
  if found then
    if v_res.user_id <> p_user_id or v_res.action_type <> p_action then
      return v_base || jsonb_build_object('status', 'duplicate', 'state', 'other', 'allowed', false, 'used', v_used);
    elsif v_res.state = 'reserved' and v_res.updated_at < now() - interval '10 minutes' then
      update usage_reservations set updated_at = now() where request_id = p_request_id;
      return v_base || jsonb_build_object('status', 'reserved', 'allowed', true, 'used', v_used, 'remaining',
        case when coalesce(v_lim.limit_value, -1) < 0 then -1 else greatest(v_lim.limit_value - v_used, 0) end);
    elsif v_res.state = 'reserved' or (v_res.state = 'consumed' and not p_reopen) then
      return v_base || jsonb_build_object('status', 'duplicate', 'state', v_res.state, 'allowed', false, 'used', v_used);
    end if;
  end if;

  if v_lim.limit_value >= 0 and v_used >= v_lim.limit_value then      -- NULL = not limited
    return v_base || jsonb_build_object(
      'status', 'limit_reached', 'allowed', false, 'used', v_used, 'remaining', 0,
      'resets_at', (date_trunc('month', now() at time zone 'utc') + interval '1 month') at time zone 'utc',
      'upgrade_to', a4_upgrade_for(v_lim.plan_id, p_action, v_lim.limit_value));
  end if;

  update usage_records set count = count + 1, updated_at = now()
   where user_id = p_user_id and action_type = p_action and billing_period = v_period;
  insert into usage_reservations (request_id, user_id, action_type, billing_period, state)
  values (p_request_id, p_user_id, p_action, v_period, 'reserved')
  on conflict (request_id) do update
     set state = 'reserved', billing_period = excluded.billing_period, created_at = now(), updated_at = now();

  return v_base || jsonb_build_object(
    'status', 'reserved', 'allowed', true, 'used', v_used + 1,
    'remaining', case when coalesce(v_lim.limit_value, -1) < 0 then -1 else v_lim.limit_value - (v_used + 1) end);
end $$;

create or replace function public.a4_consume_usage(p_user_id uuid, p_request_id text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  update usage_reservations set state = 'consumed', updated_at = now()
   where request_id = p_request_id and user_id = p_user_id and state = 'reserved';
  return jsonb_build_object('consumed', found);
end $$;

-- Gives the unit back once. Locks usage_records first, like reserve (no deadlock between the two).
create or replace function public.a4_release_usage(p_user_id uuid, p_request_id text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare r usage_reservations%rowtype;
begin
  select * into r from usage_reservations where request_id = p_request_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('released', false);
  end if;
  perform 1 from usage_records
    where user_id = p_user_id and action_type = r.action_type and billing_period = r.billing_period for update;
  update usage_reservations set state = 'released', updated_at = now()
   where request_id = p_request_id and user_id = p_user_id and state = 'reserved';
  if not found then
    return jsonb_build_object('released', false);
  end if;
  update usage_records set count = greatest(count - 1, 0), updated_at = now()
   where user_id = p_user_id and action_type = r.action_type and billing_period = r.billing_period;
  return jsonb_build_object('released', true);
end $$;

-- Check + count in one call (POST /payment/check-usage, older backends' WhatsApp path): same lock as everything else.
create or replace function public.increment_usage(p_user_id uuid, p_action text default 'test_generated')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_id text := 'inc:' || gen_random_uuid();
  r    jsonb := a4_reserve_usage(p_user_id, p_action, v_id);
begin
  if not (r ->> 'allowed')::boolean then
    return r || jsonb_build_object('error', 'limit_reached');
  end if;
  perform a4_consume_usage(p_user_id, v_id);
  return r;
end $$;

-- Voice allowance read by the agent (32's function, now from entitlements).
create or replace function public.a4_voice_allowance(p_user_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'limit', coalesce(l.limit_value, 0),
    'used',  coalesce((select sum(count) from usage_records
                        where user_id = p_user_id and action_type = 'voice_query'
                          and billing_period = to_char(now(), 'YYYY-MM')), 0),
    'plan',  l.plan_slug)
  from a4_feature_limit(p_user_id, 'voice_query') l;
$$;

-- ── 6. WhatsApp papers: count first, give back on failure ───────────────────────────────────────────────────────
create or replace function public.a4_whatsapp_user(p_phone text)
returns uuid language sql stable security definer set search_path = public as $$
  -- last 10 digits, so "919876543210", "+91 98765 43210" and "9876543210" agree (same rule as whatsapp_paper_quota)
  select id from teacher_profiles
   where length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 10
     and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10)
         = right(regexp_replace(p_phone, '\D', '', 'g'), 10)
   order by updated_at desc limit 1;
$$;

create or replace function public.whatsapp_paper_reserve(p_phone text, p_request_id text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_user   uuid;
  v_period text := to_char(now(), 'YYYY-MM');
  v_used   integer;
  v_limit  integer;
begin
  if length(v_digits) < 10 then
    return jsonb_build_object('allowed', false, 'error', 'invalid_phone');
  end if;
  v_user := a4_whatsapp_user(v_digits);
  if v_user is not null then
    return a4_reserve_usage(v_user, 'test_generated', p_request_id) || jsonb_build_object('linked', true, 'user_id', v_user);
  end if;

  select test_limit into v_limit from plans where slug = 'free' limit 1;
  v_limit := coalesce(v_limit, 0);
  insert into whatsapp_usage (phone, billing_period, count) values (v_digits, v_period, 0)
  on conflict (phone, billing_period) do nothing;
  select count into v_used from whatsapp_usage where phone = v_digits and billing_period = v_period for update;
  if v_limit >= 0 and v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'status', 'limit_reached', 'used', v_used, 'limit', v_limit,
                              'remaining', 0, 'plan', 'free', 'period', v_period, 'linked', false);
  end if;
  update whatsapp_usage set count = count + 1, updated_at = now() where phone = v_digits and billing_period = v_period;
  return jsonb_build_object('allowed', true, 'status', 'reserved', 'used', v_used + 1, 'limit', v_limit,
                            'plan', 'free', 'period', v_period, 'linked', false);
end $$;

-- p_period: the 'period' the reserve answered. A phone linked in between is handled by the request id.
create or replace function public.whatsapp_paper_release(p_phone text, p_request_id text, p_period text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_user uuid;
begin
  select user_id into v_user from usage_reservations where request_id = p_request_id;
  if found then
    return a4_release_usage(v_user, p_request_id);
  end if;
  update whatsapp_usage set count = count - 1, updated_at = now()
   where phone = regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') and billing_period = p_period and count > 0;
  return jsonb_build_object('released', found);
end $$;

-- ── 7. Daily reconcile: counted units vs AI calls that really happened ──────────────────────────────────────────
create table if not exists public.usage_reconcile_runs (
  day            date primary key,                        -- IST day
  ran_at         timestamptz not null default now(),
  counted        integer not null,                        -- units kept (reserved + consumed)
  ai_calls       integer not null,                        -- successful paid calls in ai_events
  holes          integer not null,                        -- calls nobody was charged for. Must be 0.
  stale_reserved integer not null,                        -- still 'reserved' an hour later: the server died mid-request
  detail         jsonb not null default '[]'::jsonb       -- worst 50: {user_id, feature_key, counted, ai_calls}
);
alter table public.usage_reconcile_runs enable row level security;   -- no policies: backend only
revoke all on public.usage_reconcile_runs from anon, authenticated;
grant all on public.usage_reconcile_runs to service_role;

-- ai_events.feature → metered feature. Calls that are not a unit of their own (one regenerated question, the answer
-- check of a paper, OCR of a module) are left out.
create or replace function public.a4_event_feature(p_feature text) returns text
language sql immutable set search_path = public as $$
  select case p_feature when 'paper' then 'test_generated' when 'paper_cbse' then 'test_generated'
                        when 'worksheet_direct' then 'test_generated' when 'worksheet_module' then 'test_generated'
                        when 'module_test' then 'test_generated' when 'module_process' then 'module_processed' end;
$$;

create or replace function public.a4_usage_reconcile(p_day date default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_day  date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date - 1);
  v_from timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
  v_to   timestamptz := (v_day + 1)::timestamp at time zone 'Asia/Kolkata';
  r      usage_reconcile_runs%rowtype;
begin
  if to_regclass('public.ai_events') is null then
    raise warning 'a4_usage_reconcile: public.ai_events is missing (run 44_ai_events_telemetry.sql)';
    return jsonb_build_object('ok', false, 'error', 'ai_events_missing');
  end if;
  with units as (
    select user_id, action_type as feature_key, count(*)::int as n from usage_reservations
     where updated_at >= v_from and updated_at < v_to and state in ('reserved', 'consumed') group by 1, 2
  ), calls as (
    select user_id, a4_event_feature(feature) as feature_key, count(distinct coalesce(request_id, id::text))::int as n
      from ai_events
     where created_at >= v_from and created_at < v_to and outcome = 'ok' and user_id is not null
       and a4_event_feature(feature) is not null group by 1, 2
  ), both_sides as (
    select coalesce(u.user_id, c.user_id) as user_id, coalesce(u.feature_key, c.feature_key) as feature_key,
           coalesce(u.n, 0) as counted, coalesce(c.n, 0) as ai_calls
      from units u full join calls c on c.user_id = u.user_id and c.feature_key = u.feature_key
     -- only features whose calls are logged can be compared
     where coalesce(u.feature_key, c.feature_key) in ('test_generated', 'module_processed')
  ), worst as (
    select * from both_sides where ai_calls > counted order by ai_calls - counted desc limit 50
  )
  insert into usage_reconcile_runs (day, counted, ai_calls, holes, stale_reserved, detail)
  select v_day, coalesce(sum(counted), 0), coalesce(sum(ai_calls), 0), coalesce(sum(greatest(ai_calls - counted, 0)), 0),
         (select count(*) from usage_reservations
           where state = 'reserved' and updated_at >= v_from and updated_at < least(v_to, now() - interval '1 hour')),
         coalesce((select jsonb_agg(to_jsonb(w)) from worst w), '[]'::jsonb)
    from both_sides
  on conflict (day) do update set ran_at = now(), counted = excluded.counted, ai_calls = excluded.ai_calls,
    holes = excluded.holes, stale_reserved = excluded.stale_reserved, detail = excluded.detail
  returning * into r;
  if r.holes > 0 then
    raise warning 'a4_usage_reconcile %: % paid AI calls were not counted against any plan', v_day, r.holes;
  end if;
  return jsonb_build_object('ok', r.holes = 0) || to_jsonb(r);
end $$;

-- ── 8. Accounts that were under-counted (record_usage used to fail silently) ────────────────────────────────────
-- Dry run by default: lists accounts whose delivered AI papers this month exceed their counter. With p_apply the
-- counter is raised to the real number (never lowered): nobody loses a paper, the next request over the limit is refused.
create or replace function public.a4_usage_backfill(p_period text default to_char(now(), 'YYYY-MM'),
                                                    p_apply boolean default false)
returns table (user_id uuid, plan_slug text, plan_limit integer, counted integer, real_papers integer)
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
begin
  if to_regclass('public.ai_events') is null then
    raise exception 'a4_usage_backfill needs ai_events (44_ai_events_telemetry.sql)';
  end if;
  return query
  with calls as (
    select e.user_id, count(distinct coalesce(e.request_id, e.id::text))::int as n from ai_events e
     where e.outcome = 'ok' and e.user_id is not null and a4_event_feature(e.feature) = 'test_generated'
       and to_char(e.created_at, 'YYYY-MM') = p_period
       and exists (select 1 from teacher_profiles t where t.id = e.user_id) group by 1
  ), short as (
    select c.user_id, c.n, coalesce(u.count, 0) as had from calls c
      left join usage_records u on u.user_id = c.user_id and u.action_type = 'test_generated' and u.billing_period = p_period
     where c.n > coalesce(u.count, 0)
  ), fixed as (
    insert into usage_records (user_id, action_type, billing_period, count, created_at, updated_at)
    select s.user_id, 'test_generated', p_period, s.n, now(), now() from short s where p_apply
    on conflict (user_id, action_type, billing_period)
    do update set count = greatest(usage_records.count, excluded.count), updated_at = now()
    returning 1
  )
  select s.user_id, l.plan_slug, l.limit_value, s.had, s.n
    from short s cross join lateral a4_feature_limit(s.user_id, 'test_generated') l
   order by s.n - s.had desc;
end $$;

-- ── 9. Grants: backend (service_role) only ──────────────────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'a4_feature_limit(uuid, text)', 'a4_upgrade_for(uuid, text, integer)',
    'a4_reserve_usage(uuid, text, text, boolean)', 'a4_consume_usage(uuid, text)', 'a4_release_usage(uuid, text)',
    'increment_usage(uuid, text)', 'a4_voice_allowance(uuid)', 'a4_whatsapp_user(text)',
    'whatsapp_paper_reserve(text, text)', 'whatsapp_paper_release(text, text, text)', 'a4_event_feature(text)',
    'a4_usage_reconcile(date)', 'a4_usage_backfill(text, boolean)', 'a4_paper_limit_from_plan()', 'a4_paper_limit_to_plan()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
-- The voice agent reads a4_voice_allowance with its own role; when voice goes live:
--   grant execute on function public.a4_voice_allowance(uuid) to agent_ro;

-- ── 10. Schedule (only when pg_cron is enabled, like 18 and 62) ─────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('a4-usage-reconcile', '45 20 * * *', 'select public.a4_usage_reconcile()');   -- 02:15 IST
  else
    raise notice '70: pg_cron is NOT enabled → the daily reconcile is not scheduled. Enable it and re-run this file.';
  end if;
end $$;

commit;

-- After running:  notify pgrst, 'reload schema';
--
-- ════════════════════════════════════════════════════════════════════
-- VERIFY (read-only; every row should say true)
-- ════════════════════════════════════════════════════════════════════
-- select 'every plan has a paper limit' as check, not exists (select 1 from plans p where p.test_limit is not null
--          and not exists (select 1 from entitlements e where e.plan_id = p.id and e.feature_key = 'test_generated'
--                             and e.limit_value = greatest(p.test_limit, -1))) as ok
-- union all select 'one a4_reserve_usage', (select count(*) = 1 from pg_proc where proname = 'a4_reserve_usage')
-- union all select 'app cannot reserve', not has_function_privilege('authenticated', 'public.a4_reserve_usage(uuid,text,text,boolean)', 'execute')
-- union all select 'app cannot release', not has_function_privilege('authenticated', 'public.a4_release_usage(uuid,text)', 'execute')
-- union all select 'anon cannot change limits', not has_table_privilege('anon', 'public.entitlements', 'insert')
-- union all select 'app cannot write the meter', not has_table_privilege('authenticated', 'public.usage_records', 'update')
--                                              or (select relrowsecurity from pg_class where oid = 'public.usage_records'::regclass)
-- union all select 'backend can reserve', has_function_privilege('service_role', 'public.a4_reserve_usage(uuid,text,text,boolean)', 'execute')
-- union all select 'ai_events exists (reconcile)', to_regclass('public.ai_events') is not null
-- union all select 'free plan resolves', (select slug from a4_effective_plan('00000000-0000-4000-8000-000000000000')) = 'free';
--
-- Who can write usage_records / subscriptions / plans from the browser? Must return no INSERT/UPDATE/DELETE/ALL row
-- that lets a user touch their own meter or plan:
--   select tablename, policyname, cmd, roles, qual, with_check from pg_policies
--    where schemaname = 'public' and tablename in ('usage_records', 'subscriptions', 'plans', 'payments');
--
-- Under-counted accounts this month (dry run), then apply:
--   select * from a4_usage_backfill();
--   select * from a4_usage_backfill(p_apply => true);
--
-- ════════════════════════════════════════════════════════════════════
-- TURNING A LIMIT ON (no deploy needed; the next request sees it)
-- ════════════════════════════════════════════════════════════════════
-- See a month of real use first:
--   select action_type, count(*) users, sum(count) units, max(count) top_user from usage_records
--    where billing_period = to_char(now(), 'YYYY-MM') group by 1;
-- Then per plan (example numbers, not decided):
--   insert into entitlements (plan_id, feature_key, limit_value)
--   select id, 'sheet_checked', 20 from plans where slug = 'free'
--   on conflict (plan_id, feature_key) do update set limit_value = excluded.limit_value, updated_at = now();
-- CAREFUL: a teacher of a paying institute has no subscription of their own, so they resolve to Free until Phase 2
-- links institute plans. A Free limit on copies or modules would stop them too.

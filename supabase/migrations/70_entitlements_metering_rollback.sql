-- 70_entitlements_metering_rollback.sql — undo 70_entitlements_metering.sql.
-- The backend notices the missing functions (PGRST202) and goes back to check_usage / record_usage by itself, so papers
-- stay limited (but not race-free) and the other features are no longer counted. usage_records keeps its counts.
-- plans.test_limit keeps its current numbers. usage_reservations and usage_reconcile_runs are kept (history only);
-- drop them by hand if not wanted. After running:  notify pgrst, 'reload schema';

begin;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'a4-usage-reconcile';
  end if;
end $$;

drop trigger if exists a4_paper_limit_from_plan on public.plans;
drop trigger if exists a4_paper_limit_to_plan on public.entitlements;

drop function if exists public.whatsapp_paper_release(text, text, text);
drop function if exists public.whatsapp_paper_reserve(text, text);
drop function if exists public.a4_whatsapp_user(text);
drop function if exists public.a4_usage_backfill(text, boolean);
drop function if exists public.a4_usage_reconcile(date);
drop function if exists public.a4_event_feature(text);
drop function if exists public.a4_voice_allowance(uuid);

-- the body from 20261001200000_payment_pipeline.sql
create or replace function public.increment_usage(p_user_id uuid, p_action text default 'test_generated')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan record;
  v_period text := to_char(now(), 'YYYY-MM');
  v_used integer;
begin
  select * into v_plan from a4_effective_plan(p_user_id);

  select coalesce(sum(count), 0) into v_used
  from usage_records
  where user_id = p_user_id and action_type = p_action and billing_period = v_period;

  if v_plan.test_limit >= 0 and v_used >= v_plan.test_limit then
    return jsonb_build_object('allowed', false, 'error', 'limit_reached', 'plan', v_plan.slug,
                              'used', v_used, 'limit', v_plan.test_limit);
  end if;

  insert into usage_records (user_id, action_type, billing_period, count)
  values (p_user_id, p_action, v_period, 1)
  on conflict (user_id, action_type, billing_period)
  do update set count = usage_records.count + 1, updated_at = now();

  return jsonb_build_object(
    'allowed', true,
    'used', v_used + 1,
    'limit', v_plan.test_limit,
    'remaining', case when v_plan.test_limit < 0 then -1 else v_plan.test_limit - (v_used + 1) end,
    'plan', v_plan.slug);
end;
$$;

drop function if exists public.a4_release_usage(uuid, text);
drop function if exists public.a4_consume_usage(uuid, text);
drop function if exists public.a4_reserve_usage(uuid, text, text, boolean);
drop function if exists public.a4_upgrade_for(uuid, text, integer);
drop function if exists public.a4_feature_limit(uuid, text);
drop function if exists public.a4_paper_limit_from_plan();
drop function if exists public.a4_paper_limit_to_plan();
drop table if exists public.entitlements;
drop table if exists public.entitlement_features;

commit;

-- 63_fee_agent_rollback.sql — undoes 63_fee_agent.sql. fee_agent_actions (the agent's confirmed-action audit) is
-- dropped; the payments / waivers / reversals those actions made stay (they are 60's rows with their own audit).

begin;
drop function if exists public.fee_agent_action_cancel(uuid);
drop function if exists public.fee_agent_action_execute(uuid);
drop function if exists public.fee_agent_action_create(text, jsonb, text);
drop function if exists public.fee_find_payment(text);
drop function if exists public.fee_discount_students(uuid);
drop function if exists public.fee_unpaid_for_period(text, uuid, uuid);
drop function if exists public.fee_payments_on_date(date, uuid);
drop function if exists public.fee_find_classes(text, uuid);
drop function if exists public.fee_find_students(text, int, uuid);
drop table if exists public.fee_agent_actions;
commit;

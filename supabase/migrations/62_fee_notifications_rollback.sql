-- 62_fee_notifications_rollback.sql — undoes 62_fee_notifications.sql.
-- Drops the outbox (fee_messages), the run log and receipt links. fee_reminders rows stay; their message_id /
-- payment_id columns are dropped and triggered_by goes back to 60's values (receipt rows are deleted first).
-- Payments, installments and every other 60 / 61 object are untouched.

begin;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname in
      ('a4-fee-generate-installments', 'a4-fee-late-fees', 'a4-fee-weekly-summary', 'a4-fee-dispatch');
  end if;
end $$;

drop trigger if exists fee_payments_queue_receipt on public.fee_payments;
drop trigger if exists fee_payments_reversed_note on public.fee_payments;
drop trigger if exists fee_messages_sync on public.fee_messages;

drop function if exists public.fee_health(uuid);
drop function if exists public.fee_ensure_installments(uuid);
drop function if exists public.fee_cron_dispatch();
drop function if exists public.fee_cron_weekly_owner_summary();
drop function if exists public.fee_cron_apply_late_fees();
drop function if exists public.fee_cron_generate_installments();
drop function if exists public.a4_fee_message_sync_trg();
drop function if exists public.fee_message_status(text, text, text);
drop function if exists public.fee_message_finish(uuid, boolean, text, text, boolean);
drop function if exists public.fee_message_claim(int);
drop function if exists public.a4_fee_payment_reversed_trg();
drop function if exists public.a4_fee_payment_receipt_trg();
drop function if exists public.a4_fee_queue_receipt(uuid);
drop function if exists public.fee_receipt_by_token(text);
drop function if exists public.fee_receipt_link(uuid);
drop function if exists public.a4_fee_receipt_token(uuid);
drop function if exists public.fee_receipt_data(uuid);
drop function if exists public.a4_fee_require_payment_reader(uuid);
drop function if exists public.a4_fee_receipt_json(uuid);
drop function if exists public.fee_reminder_send(uuid[], text);
drop function if exists public.fee_reminder_preview(uuid[], uuid[], boolean);
drop function if exists public.a4_fee_reminder_scope(jsonb);
drop function if exists public.a4_fee_reminder_rows(uuid[], uuid[], boolean);
drop function if exists public.a4_fee_job_end(bigint, text, int, text, jsonb);
drop function if exists public.a4_fee_job_begin(text);
drop function if exists public.a4_fee_dispatch_kick();
drop function if exists public.a4_fee_day_start(date);
drop function if exists public.a4_fee_wa_param(text);
drop function if exists public.a4_fee_inr(numeric);
drop function if exists public.a4_fee_norm_phone(text);

delete from public.fee_reminders where triggered_by = 'receipt';
alter table public.fee_reminders drop constraint if exists fee_reminders_triggered_by_check;
alter table public.fee_reminders add constraint fee_reminders_triggered_by_check check (triggered_by in ('auto', 'manual', 'agent_command'));
drop index if exists public.fee_reminders_message;
alter table public.fee_reminders drop column if exists message_id;
alter table public.fee_reminders drop column if exists payment_id;

drop table if exists public.fee_receipt_links;
drop table if exists public.fee_messages;
drop table if exists public.fee_job_runs;

commit;

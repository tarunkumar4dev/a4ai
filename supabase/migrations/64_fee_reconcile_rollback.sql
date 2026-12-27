-- 64_fee_reconcile_rollback.sql — undoes 64_fee_reconcile.sql (one read-only function; no data).
begin;
drop function if exists public.fee_reconcile(uuid);
commit;

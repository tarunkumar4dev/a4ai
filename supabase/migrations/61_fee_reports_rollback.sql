-- 61_fee_reports_rollback.sql — undoes 61_fee_reports.sql. Drops only the report functions; no data is touched.

begin;

drop function if exists public.fee_recent_payments(int, uuid);
drop function if exists public.fee_student_ledger(uuid);
drop function if exists public.fee_collection_summary(int, int, uuid);
drop function if exists public.fee_defaulters(int, uuid);
drop function if exists public.fee_dues_summary(uuid, text);
drop function if exists public.fee_dues_by_class(uuid);
drop function if exists public.a4_fee_allocation_summary(uuid);
drop function if exists public.a4_fee_staff_name(uuid, uuid);
drop function if exists public.a4_fee_teaches_class(uuid);
drop function if exists public.a4_fee_rows(uuid);
drop function if exists public.a4_fee_reader_scope(uuid);
drop function if exists public.a4_fee_admin_institute(uuid);

commit;

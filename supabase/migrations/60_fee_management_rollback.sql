-- 60_fee_management_rollback.sql — undoes 60_fee_management.sql.
-- DESTRUCTIVE: drops every fee table. All fee structures, installments, payments, receipts and reminders are lost.
-- Take a backup first if any real payment was recorded (into an a4_backup_* schema, never into public).
-- Nothing outside 60 is touched.

begin;

drop function if exists public.fee_waive_installment(uuid, numeric, text);
drop function if exists public.fee_reverse_payment(uuid, text);
drop function if exists public.fee_record_payment(uuid, numeric, date, text, text, text, jsonb, text);
drop function if exists public.fee_payment_json(uuid);
drop function if exists public.fee_update_assignment(uuid, uuid, numeric, date);
drop function if exists public.fee_assign_class(uuid, uuid, date, uuid);
drop function if exists public.fee_assign_class_preview(uuid, uuid);
drop function if exists public.fee_assign_students(uuid, uuid[], date, uuid, numeric);
drop function if exists public.a4_fee_check_discount(public.fee_structures, uuid, numeric);
drop function if exists public.fee_set_discount_active(uuid, boolean);
drop function if exists public.fee_save_discount(uuid, uuid, text, text, numeric, uuid[]);
drop function if exists public.fee_set_structure_active(uuid, boolean);
drop function if exists public.fee_structure_impact(uuid);
drop function if exists public.fee_save_structure(uuid, uuid, text, text, text, numeric, text, int, numeric, int, uuid[]);
drop function if exists public.fee_apply_late_fees();
drop function if exists public.fee_generate_for_institute(uuid);
drop function if exists public.fee_generate_institute_installments(uuid);
drop function if exists public.fee_generate_installments(uuid, date);

drop view if exists public.fee_installment_status;

-- the append-only / immutable triggers would block the cascading deletes, so drop the tables outright
drop table if exists public.fee_reminders;
drop table if exists public.fee_receipt_counters;
drop table if exists public.fee_waivers;
drop table if exists public.fee_payment_reversals;
drop table if exists public.fee_payment_allocations;
drop table if exists public.fee_payments;
drop table if exists public.fee_installments;
drop table if exists public.fee_assignments;
drop table if exists public.fee_discount_structures;
drop table if exists public.fee_discounts;
drop table if exists public.fee_structure_classes;
drop table if exists public.fee_structures;

drop function if exists public.a4_fee_check_installment_cap();
drop function if exists public.a4_fee_check_payment_balanced();
drop function if exists public.a4_fee_installment_paid(uuid);
drop function if exists public.a4_fee_installments_guard();
drop function if exists public.a4_fee_append_only();
drop function if exists public.a4_fee_payments_immutable();
drop function if exists public.a4_fee_check_amount(numeric, text, boolean);
drop function if exists public.a4_fee_require_admin(uuid);
drop function if exists public.a4_fee_is_member(uuid);
drop function if exists public.fee_valid_academic_year(text);
drop function if exists public.fee_academic_year_start(text);
drop function if exists public.fee_academic_year_of(date);
drop function if exists public.fee_today();

commit;

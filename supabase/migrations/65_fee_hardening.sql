-- 65_fee_hardening.sql — Fee Management hardening on top of 60–64 (which are already on live; this never edits them).
-- ADDITIVE ONLY: 3 new columns + CREATE OR REPLACE of 2 existing functions (atomic on live). Needs 60 + 62.
-- Written 23 Dec 2026. Local test: supabase/tests/65_fee_hardening_test.py (pgserver, never live).
--
-- WHY
--   1. Late-fee audit: 62's late fee leaves no timestamp of its own (installments.updated_at moves on any change).
--      When a parent asks "ye ₹500 late fee kab lagi?", there was no exact answer. New column late_fee_applied_at,
--      set once by fee_apply_late_fees (still idempotent — the late_fee_applied = 0 guard is unchanged).
--   2. Receipt contact: a receipt should carry the institute's PUBLIC contact, not the owner's personal number.
--      institutes.contact_phone / contact_email (nullable; shown on the receipt only when set), added to the
--      receipt JSON every receipt path already uses (dashboard, parent link, WhatsApp).
--
-- HOW TO RUN: whole file in the SQL editor (after 64), then the VERIFY block, then notify pgrst, 'reload schema';
-- Rollback: 65_fee_hardening_rollback.sql (restores 60/62's function bodies and drops the 3 columns).

begin;

-- ════════════════════════════════════════════════════════════════════
-- Columns
-- ════════════════════════════════════════════════════════════════════
alter table public.fee_installments add column if not exists late_fee_applied_at timestamptz;
alter table public.institutes add column if not exists contact_phone text;
alter table public.institutes add column if not exists contact_email text;

-- ════════════════════════════════════════════════════════════════════
-- Late fee now stamps WHEN it was applied (same idempotent guard: only rows with late_fee_applied = 0)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_apply_late_fees() returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  update fee_installments i set late_fee_applied = s.late_fee_amount, late_fee_applied_at = now()
  from fee_assignments a join fee_structures s on s.id = a.fee_structure_id
  where a.id = i.student_fee_assignment_id
    and i.late_fee_applied = 0
    and s.late_fee_amount > 0
    and i.due_date + s.late_fee_after_days < public.fee_today()
    and i.net_amount - i.waived_amount - public.a4_fee_installment_paid(i.id) > 0;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Receipt JSON carries the institute's public contact (shown only when set). Every receipt path uses this.
-- ════════════════════════════════════════════════════════════════════
create or replace function public.a4_fee_receipt_json(p_payment_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'payment_id', p.id, 'receipt_number', p.receipt_number, 'payment_date', p.payment_date, 'academic_year', p.academic_year,
    'institute', jsonb_build_object('name', i.name, 'logo_url', i.logo_url,
                                    'contact_phone', i.contact_phone, 'contact_email', i.contact_email),
    'student', jsonb_build_object('name', st.name, 'roll_no', st.roll_no, 'class_name', d.name),
    'parent_name', st.parent_name,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('fee_name', v.fee_name, 'period', v.installment_label, 'amount', a.amount,
                                          'balance_now', v.outstanding) order by v.due_date, v.fee_name)
      from fee_payment_allocations a join fee_installment_status v on v.id = a.fee_installment_id
      where a.payment_id = p.id), '[]'::jsonb),
    'total', p.total_amount, 'mode', p.payment_mode, 'reference', p.reference_number, 'remarks', p.remarks,
    'received_by_name', public.a4_fee_staff_name(p.received_by, p.institute_id),
    'is_reversed', p.is_reversed,
    'reversal', (select jsonb_build_object('reason', r.reason, 'reversed_at', r.reversed_at) from fee_payment_reversals r where r.payment_id = p.id),
    'generated_at', now())
  from fee_payments p
  join institutes i on i.id = p.institute_id
  join students st on st.id = p.student_id
  left join departments d on d.id = st.department_id
  where p.id = p_payment_id $$;

-- a4_fee_receipt_json keeps its 62 grants (none to clients; the receipt RPCs wrap it). fee_apply_late_fees keeps
-- its 60 revoke (internal; cron only). CREATE OR REPLACE preserves both.

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (every value should be true)
-- ════════════════════════════════════════════════════════════════════
-- select
--   (select count(*) = 1 from information_schema.columns where table_name = 'fee_installments' and column_name = 'late_fee_applied_at') as installment_col,
--   (select count(*) = 2 from information_schema.columns where table_name = 'institutes' and column_name in ('contact_phone','contact_email')) as institute_cols,
--   not has_function_privilege('authenticated', 'public.fee_apply_late_fees()', 'execute') as late_fee_still_internal,
--   not has_function_privilege('anon', 'public.a4_fee_receipt_json(uuid)', 'execute') as receipt_json_still_internal;

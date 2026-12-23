-- 65_fee_hardening_rollback.sql — undoes 65. Restores 60's fee_apply_late_fees and 62's a4_fee_receipt_json
-- (verbatim), then drops the 3 columns. No fee data is lost (late_fee_applied_at / institute contacts are dropped).

begin;

create or replace function public.fee_apply_late_fees() returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  update fee_installments i set late_fee_applied = s.late_fee_amount
  from fee_assignments a join fee_structures s on s.id = a.fee_structure_id
  where a.id = i.student_fee_assignment_id
    and i.late_fee_applied = 0
    and s.late_fee_amount > 0
    and i.due_date + s.late_fee_after_days < public.fee_today()
    and i.net_amount - i.waived_amount - public.a4_fee_installment_paid(i.id) > 0;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.a4_fee_receipt_json(p_payment_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'payment_id', p.id, 'receipt_number', p.receipt_number, 'payment_date', p.payment_date, 'academic_year', p.academic_year,
    'institute', jsonb_build_object('name', i.name, 'logo_url', i.logo_url),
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

alter table public.fee_installments drop column if exists late_fee_applied_at;
alter table public.institutes drop column if exists contact_phone;
alter table public.institutes drop column if exists contact_email;

commit;

-- 64_fee_reconcile.sql — Fee Management S6: "does every total equal the sum of its ledger rows?" Needs 60–62.
-- ADDITIVE ONLY: one read-only function. Written 22 Dec 2026. Local test: supabase/tests/64_fee_reconcile_test.py.
--
-- fee_reconcile(p_institute_id?) (admin) → {ok, checks: [{name, ok, discrepancy, details}]}, computed straight from the
-- base tables (fee_payments, fee_payment_allocations, fee_installments), independently of the report code paths:
--   1 allocations_equal_payments  Σ non-reversed allocations = Σ non-reversed payments.total_amount
--   2 each_payment_balanced       every payment's allocations add up to its total (reversed ones included)
--   3 installment_paid_matches    per installment: the status view's paid = Σ its non-reversed allocations,
--                                 and the report helper (61's a4_fee_rows) agrees
--   4 no_over_allocation          no installment has received more than net − waived
--   5 summary_matches_classes     fee_dues_summary totals = Σ its class rows, for every academic year with fees
--   6 monthly_collection_matches  fee_collection_summary total = Σ that month's non-reversed payments, every month
--                                 with payments
-- If the money model is right this always passes and nobody looks at it — that is the point. Shown in Fees →
-- Settings → System health.
--
-- HOW TO RUN: after 62 (and 61 for checks 3/5/6), then  select public.fee_reconcile();  on the EMPTY system — it
-- must pass; if it fails with no data the checks themselves are wrong. Rollback: 64_fee_reconcile_rollback.sql.

begin;

create or replace function public.fee_reconcile(p_institute_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_inst uuid := public.a4_fee_admin_institute(p_institute_id);
  v_checks jsonb := '[]';
  v_a numeric; v_b numeric; v_n int; v_det jsonb; r record; s jsonb; c jsonb; v_bad jsonb;
begin
  -- 1
  select coalesce(sum(a.amount), 0) into v_a from fee_payment_allocations a join fee_payments p on p.id = a.payment_id
  where p.institute_id = v_inst and not p.is_reversed;
  select coalesce(sum(total_amount), 0) into v_b from fee_payments where institute_id = v_inst and not is_reversed;
  v_checks := v_checks || jsonb_build_object('name', 'allocations_equal_payments', 'ok', v_a = v_b, 'discrepancy', v_a - v_b,
                                             'details', jsonb_build_object('allocations', v_a, 'payments', v_b));
  -- 2
  select count(*), coalesce(jsonb_agg(jsonb_build_object('receipt', x.receipt_number, 'total', x.total_amount, 'allocated', x.alloc)) filter (where true), '[]')
  into v_n, v_det
  from (select p.receipt_number, p.total_amount, coalesce(sum(a.amount), 0) as alloc
        from fee_payments p left join fee_payment_allocations a on a.payment_id = p.id
        where p.institute_id = v_inst group by p.id, p.receipt_number, p.total_amount
        having coalesce(sum(a.amount), 0) <> p.total_amount limit 20) x;
  v_checks := v_checks || jsonb_build_object('name', 'each_payment_balanced', 'ok', v_n = 0, 'discrepancy', v_n, 'details', v_det);
  -- 3
  with direct as (
    select i.id, coalesce(sum(a.amount) filter (where not p.is_reversed), 0) as paid
    from fee_installments i left join fee_payment_allocations a on a.fee_installment_id = i.id
    left join fee_payments p on p.id = a.payment_id
    where i.institute_id = v_inst group by i.id),
  bad as (
    select d.id, d.paid, v.paid_amount, rr.paid as rows_paid
    from direct d join fee_installment_status v on v.id = d.id
    left join public.a4_fee_rows(v_inst) rr on rr.id = d.id
    where v.paid_amount <> d.paid or rr.paid is distinct from d.paid)
  select count(*), coalesce(jsonb_agg(jsonb_build_object('installment_id', id, 'direct', paid, 'view', paid_amount, 'reports', rows_paid)) filter (where true), '[]')
  into v_n, v_det from (select * from bad limit 20) b;
  v_checks := v_checks || jsonb_build_object('name', 'installment_paid_matches', 'ok', v_n = 0, 'discrepancy', v_n, 'details', v_det);
  -- 4
  select count(*), coalesce(jsonb_agg(jsonb_build_object('installment_id', id, 'over_by', over_by)) filter (where true), '[]')
  into v_n, v_det
  from (select i.id, coalesce(sum(a.amount) filter (where not p.is_reversed), 0) - (i.net_amount - i.waived_amount) as over_by
        from fee_installments i left join fee_payment_allocations a on a.fee_installment_id = i.id
        left join fee_payments p on p.id = a.payment_id
        where i.institute_id = v_inst group by i.id, i.net_amount, i.waived_amount
        having coalesce(sum(a.amount) filter (where not p.is_reversed), 0) > i.net_amount - i.waived_amount limit 20) x;
  v_checks := v_checks || jsonb_build_object('name', 'no_over_allocation', 'ok', v_n = 0, 'discrepancy', v_n, 'details', v_det);
  -- 5
  v_bad := '[]';
  for r in select distinct s2.academic_year from fee_structures s2 where s2.institute_id = v_inst loop
    s := public.fee_dues_summary(v_inst, r.academic_year);
    select jsonb_build_object('academic_year', r.academic_year,
             'due', (s->>'total_due')::numeric - coalesce(sum((x->>'total_due')::numeric), 0),
             'collected', (s->>'total_collected')::numeric - coalesce(sum((x->>'total_collected')::numeric), 0),
             'outstanding', (s->>'total_outstanding')::numeric - coalesce(sum((x->>'outstanding')::numeric), 0),
             'overdue', (s->>'total_overdue')::numeric - coalesce(sum((x->>'overdue')::numeric), 0),
             'students', (s->>'student_count')::int - coalesce(sum((x->>'student_count')::int), 0))
    into c from jsonb_array_elements(s->'classes') x;
    if (c->>'due')::numeric <> 0 or (c->>'collected')::numeric <> 0 or (c->>'outstanding')::numeric <> 0
       or (c->>'overdue')::numeric <> 0 or (c->>'students')::int <> 0 then
      v_bad := v_bad || c;
    end if;
  end loop;
  v_checks := v_checks || jsonb_build_object('name', 'summary_matches_classes', 'ok', jsonb_array_length(v_bad) = 0,
                                             'discrepancy', jsonb_array_length(v_bad), 'details', v_bad);
  -- 6
  v_bad := '[]';
  for r in select distinct extract(year from payment_date)::int as y, extract(month from payment_date)::int as m
           from fee_payments where institute_id = v_inst loop
    s := public.fee_collection_summary(r.m, r.y, v_inst);
    select coalesce(sum(total_amount), 0) into v_a from fee_payments
    where institute_id = v_inst and not is_reversed and extract(year from payment_date) = r.y and extract(month from payment_date) = r.m;
    if (s->>'total_collected')::numeric <> v_a
       or (select coalesce(sum((d->>'amount')::numeric), 0) from jsonb_array_elements(s->'days') d) <> v_a
       or (select coalesce(sum((d->>'amount')::numeric), 0) from jsonb_array_elements(s->'modes') d) <> v_a then
      v_bad := v_bad || jsonb_build_object('month', r.m, 'year', r.y, 'report', s->'total_collected', 'payments', v_a);
    end if;
  end loop;
  v_checks := v_checks || jsonb_build_object('name', 'monthly_collection_matches', 'ok', jsonb_array_length(v_bad) = 0,
                                             'discrepancy', jsonb_array_length(v_bad), 'details', v_bad);

  return jsonb_build_object('institute_id', v_inst, 'checked_at', now(),
                            'ok', (select bool_and((x->>'ok')::boolean) from jsonb_array_elements(v_checks) x),
                            'checks', v_checks);
end $$;

revoke execute on function public.fee_reconcile(uuid) from public, anon;
grant execute on function public.fee_reconcile(uuid) to authenticated;

commit;

-- VERIFY:  select public.fee_reconcile();   (as an institute admin)  →  "ok": true

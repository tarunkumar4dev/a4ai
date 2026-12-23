-- 61_fee_reports.sql — Fee Management S2: read-only report RPCs on top of 60_fee_management.sql.
-- ADDITIVE ONLY: new functions. 60's tables, view, triggers and RPCs are not changed.
-- Written 22 Dec 2026. Local test: supabase/tests/61_fee_reports_test.py (pgserver, never live). Needs 60.
--
-- RULES (same numbers everywhere — every report is built on a4_fee_rows):
--   paid        = non-reversed allocations of the installment
--   outstanding = net − waived − paid (never below 0)
--   overdue     = outstanding > 0 AND today (IST) > due_date + the fee's grace days (= 60's view "overdue")
--   days overdue = today − the OLDEST overdue installment's due date
-- WHO SEES WHAT
--   Admin / owner: the whole institute. Institute-wide reports take an optional p_institute_id; it only picks
--   WHICH institute (the caller must be its admin). Without it the caller's own institute is used (error if they
--   manage several).
--   Teachers (proctor / HOD too): only students they can see (a4_can_view_student — the rule of 60's
--   fee_record_payment). fee_dues_by_class also needs them to teach in that class.
--   dues / defaulters / ledger cover EVERY academic year (old dues are still owed); fee_dues_summary is for one
--   academic year (default: the current one).
--
-- HOW TO RUN: whole file in the SQL editor (after 60), then the VERIFY block at the end, then
--   notify pgrst, 'reload schema';
-- Rollback: 61_fee_reports_rollback.sql (drops only these functions; no data is touched).

begin;

-- ════════════════════════════════════════════════════════════════════
-- Internal helpers (not callable by clients)
-- ════════════════════════════════════════════════════════════════════

-- the institute an admin-only report is about
create or replace function public.a4_fee_admin_institute(p_institute_id uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_institute_id is not null then
    perform public.a4_fee_require_admin(p_institute_id);
    return p_institute_id;
  end if;
  select array_agg(distinct x) into v_ids from public.a4_my_admin_inst_ids() x;
  if v_ids is null then
    raise exception 'Only the institute owner or admin can do this' using errcode = '42501';
  end if;
  if cardinality(v_ids) > 1 then
    raise exception 'You manage more than one institute — choose one' using errcode = '22023';
  end if;
  return v_ids[1];
end $$;

-- the institutes a teacher-or-admin report reads, and whether the caller is admin there
create or replace function public.a4_fee_reader_scope(p_institute_id uuid)
returns table (institute_id uuid, is_admin boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_admin uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_institute_id is not null then
    if public.a4_is_inst_admin(p_institute_id) then
      return query select p_institute_id, true;
    elsif public.a4_fee_is_member(p_institute_id) then
      return query select p_institute_id, false;
    else
      raise exception 'You are not a member of this institute' using errcode = '42501';
    end if;
    return;
  end if;
  select array_agg(distinct x) into v_admin from public.a4_my_admin_inst_ids() x;
  if cardinality(v_admin) > 1 then
    raise exception 'You manage more than one institute — choose one' using errcode = '22023';
  end if;
  if v_admin is not null then
    return query select v_admin[1], true;
    return;
  end if;
  return query select distinct m.institute_id, false from institute_members m
               where m.user_id = auth.uid() and m.status = 'active' and m.institute_id is not null;
  if not found then
    raise exception 'You are not a member of any institute' using errcode = '42501';
  end if;
end $$;

-- one row per installment of an institute, with the derived numbers (one pass over allocations)
create or replace function public.a4_fee_rows(p_institute_id uuid)
returns table (id uuid, student_id uuid, assignment_id uuid, fee_structure_id uuid, fee_name text, academic_year text,
               installment_label text, due_date date, net_amount numeric, waived_amount numeric, paid numeric,
               outstanding numeric, is_overdue boolean, days_past_due int, is_settled boolean)
language sql stable security definer set search_path = public as $$
  with paid as (
    select a.fee_installment_id, sum(a.amount) as paid
    from fee_payment_allocations a join fee_payments p on p.id = a.payment_id
    where p.institute_id = p_institute_id and not p.is_reversed
    group by a.fee_installment_id)
  select i.id, i.student_id, fa.id, s.id, s.name, s.academic_year, i.installment_label, i.due_date,
         i.net_amount, i.waived_amount, coalesce(pd.paid, 0),
         greatest(i.net_amount - i.waived_amount - coalesce(pd.paid, 0), 0),
         i.net_amount - i.waived_amount - coalesce(pd.paid, 0) > 0 and public.fee_today() > i.due_date + s.late_fee_after_days,
         greatest(public.fee_today() - i.due_date, 0),
         i.net_amount - i.waived_amount - coalesce(pd.paid, 0) <= 0
  from fee_installments i
  join fee_assignments fa on fa.id = i.student_fee_assignment_id
  join fee_structures s on s.id = fa.fee_structure_id
  left join paid pd on pd.fee_installment_id = i.id
  where i.institute_id = p_institute_id $$;

-- a teacher "teaches this class": a batch of the class, the class's HOD / a proctor of one of its sections,
-- or any student of the class they can see (their batch has no class set)
create or replace function public.a4_fee_teaches_class(p_class_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from batches b where b.department_id = p_class_id and b.id in (select public.a4_my_teaching_batch_ids()))
      or p_class_id in (select public.a4_my_hod_dept_ids())
      or exists (select 1 from sections s where s.department_id = p_class_id and s.id in (select public.a4_my_proctor_section_ids()))
      or exists (select 1 from students st where st.department_id = p_class_id and public.a4_can_view_student(st.id)) $$;

-- "Owner Sir" / "Meena" for received_by: the member name in that institute, else the profile name
create or replace function public.a4_fee_staff_name(p_user_id uuid, p_institute_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(btrim(m.user_name), '') from institute_members m
     where m.user_id = p_user_id and m.institute_id = p_institute_id order by (m.status = 'active') desc limit 1),
    (select nullif(btrim(p.full_name), '') from profiles p where p.id = p_user_id),
    'Staff') $$;

-- "December Tuition", "Dec + Jan Tuition", "Apr–Mar Tuition (12)", "Admission", joined with ", " per fee
create or replace function public.a4_fee_allocation_summary(p_payment_id uuid) returns text
language sql stable security definer set search_path = public as $$
  with a as (
    select s.name as fee, i.installment_label as lbl, i.due_date,
           regexp_replace(i.installment_label, ' [0-9]{4}$', '') as short
    from fee_payment_allocations al
    join fee_installments i on i.id = al.fee_installment_id
    join fee_assignments fa on fa.id = i.student_fee_assignment_id
    join fee_structures s on s.id = fa.fee_structure_id
    where al.payment_id = p_payment_id),
  f as (
    select fee, count(*) as n, min(due_date) as first_due, bool_or(lbl = fee) as label_is_fee,
           (array_agg(short order by due_date))[1] as s1, (array_agg(short order by due_date desc))[1] as sl
    from a group by fee),
  g as (
    select fee, n, first_due, label_is_fee, s1, sl,
           case when s1 ~ '^(January|February|March|April|May|June|July|August|September|October|November|December)$'
                then left(s1, 3) else s1 end as a1,
           case when sl ~ '^(January|February|March|April|May|June|July|August|September|October|November|December)$'
                then left(sl, 3) else sl end as al
    from f)
  select string_agg(case
           when n = 1 and label_is_fee then fee
           when n = 1 then s1 || ' ' || fee
           when n = 2 then a1 || ' + ' || al || ' ' || fee
           else a1 || '–' || al || ' ' || fee || ' (' || n || ')' end, ', ' order by first_due, fee)
  from g $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 1: dues of one class (admin, or a teacher of the class — then only students they can see)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_dues_by_class(p_class_id uuid)
returns table (student_id uuid, student_name text, roll_no text, class_name text, parent_name text, parent_phone text,
               total_due numeric, total_paid numeric, total_waived numeric, outstanding numeric,
               oldest_overdue_date date, days_overdue int, last_payment_date date,
               installment_count int, paid_count int, overdue_count int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare d departments; v_admin boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from departments where departments.id = p_class_id;
  if d.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  v_admin := public.a4_is_inst_admin(d.institute_id);
  if not v_admin and not public.a4_fee_teaches_class(d.id) then
    raise exception 'You can see fees only for classes you teach' using errcode = '42501';
  end if;

  return query
  with st as (
    select s.id, s.name, s.roll_no, s.parent_name, s.parent_phone from students s
    where s.department_id = d.id and s.institute_id = d.institute_id and coalesce(s.is_active, true)
      and (v_admin or public.a4_can_view_student(s.id))),
  r as (select * from public.a4_fee_rows(d.institute_id) r where r.student_id in (select st.id from st)),
  lp as (select p.student_id, max(p.payment_date) as last_date from fee_payments p
         where p.institute_id = d.institute_id and not p.is_reversed and p.student_id in (select st.id from st)
         group by p.student_id)
  select st.id, st.name, st.roll_no, d.name, st.parent_name, st.parent_phone,
         coalesce(sum(r.net_amount), 0)::numeric(12,2),
         coalesce(sum(r.paid), 0)::numeric(12,2),
         coalesce(sum(r.waived_amount), 0)::numeric(12,2),
         coalesce(sum(r.outstanding), 0)::numeric(12,2),
         min(r.due_date) filter (where r.is_overdue),
         coalesce(public.fee_today() - min(r.due_date) filter (where r.is_overdue), 0),
         lp.last_date,
         count(r.id)::int,
         (count(r.id) filter (where r.is_settled))::int,
         (count(r.id) filter (where r.is_overdue))::int
  from st
  left join r on r.student_id = st.id
  left join lp on lp.student_id = st.id
  group by st.id, st.name, st.roll_no, st.parent_name, st.parent_phone, lp.last_date
  order by coalesce(sum(r.outstanding), 0) desc, st.name;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 2: institute summary for one academic year (admin)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_dues_summary(p_institute_id uuid default null, p_academic_year text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_inst uuid; v_ay text; v_result jsonb;
begin
  v_inst := public.a4_fee_admin_institute(p_institute_id);
  v_ay := coalesce(nullif(btrim(p_academic_year), ''), public.fee_academic_year_of(public.fee_today()));
  if not public.fee_valid_academic_year(v_ay) then
    raise exception 'Academic year must look like 2026-27' using errcode = '22023';
  end if;

  with r as (select * from public.a4_fee_rows(v_inst) r where r.academic_year = v_ay),
  members as (   -- students with an active fee of this year (also those whose first installment hasn't started)
    select distinct fa.student_id from fee_assignments fa join fee_structures s on s.id = fa.fee_structure_id
    where fa.institute_id = v_inst and fa.is_active and s.academic_year = v_ay
    union select r.student_id from r),
  per_student as (
    select m.student_id, st.department_id,
           coalesce(sum(r.net_amount), 0) as due, coalesce(sum(r.paid), 0) as paid,
           coalesce(sum(r.waived_amount), 0) as waived, coalesce(sum(r.outstanding), 0) as outstanding,
           coalesce(sum(r.outstanding) filter (where r.is_overdue), 0) as overdue,
           bool_or(coalesce(r.is_overdue, false)) as defaulter
    from members m join students st on st.id = m.student_id
    left join r on r.student_id = m.student_id
    group by m.student_id, st.department_id),
  per_class as (
    select ps.department_id, d.name as class_name, count(*) as students,
           sum(ps.due) as due, sum(ps.paid) as paid, sum(ps.outstanding) as outstanding, sum(ps.overdue) as overdue
    from per_student ps left join departments d on d.id = ps.department_id
    group by ps.department_id, d.name)
  select jsonb_build_object(
    'institute_id', v_inst,
    'academic_year', v_ay,
    'total_due', coalesce((select sum(due) from per_student), 0)::numeric(12,2),
    'total_collected', coalesce((select sum(paid) from per_student), 0)::numeric(12,2),
    'total_waived', coalesce((select sum(waived) from per_student), 0)::numeric(12,2),
    'total_outstanding', coalesce((select sum(outstanding) from per_student), 0)::numeric(12,2),
    'total_overdue', coalesce((select sum(overdue) from per_student), 0)::numeric(12,2),
    'student_count', (select count(*) from per_student),
    'defaulter_count', (select count(*) from per_student where defaulter),
    'collection_rate', (select round(sum(paid) / nullif(sum(due), 0) * 100, 1) from per_student),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_id', pc.department_id, 'class_name', coalesce(pc.class_name, 'No class'),
               'student_count', pc.students, 'total_due', pc.due::numeric(12,2),
               'total_collected', pc.paid::numeric(12,2), 'outstanding', pc.outstanding::numeric(12,2),
               'overdue', pc.overdue::numeric(12,2), 'collection_rate', round(pc.paid / nullif(pc.due, 0) * 100, 1))
             order by pc.class_name nulls last)
      from per_class pc), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 3: defaulters — students whose oldest overdue installment is at least p_min_overdue_days old
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_defaulters(p_min_overdue_days int default 1, p_institute_id uuid default null)
returns table (student_id uuid, student_name text, roll_no text, class_id uuid, class_name text,
               parent_name text, parent_phone text, overdue_amount numeric, total_outstanding numeric,
               days_overdue int, overdue_installment_count int, last_payment_date date, last_reminder_date timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_min int := coalesce(p_min_overdue_days, 1);
begin
  if v_min < 0 or v_min > 3650 then
    raise exception 'Days must be between 0 and 3650' using errcode = '22023';
  end if;
  return query
  with sc as (select * from public.a4_fee_reader_scope(p_institute_id)),
  r as (select sc.institute_id as inst, x.* from sc cross join lateral public.a4_fee_rows(sc.institute_id) x
        where sc.is_admin or public.a4_can_view_student(x.student_id)),
  per as (
    select r.student_id, r.inst,
           sum(r.outstanding) filter (where r.is_overdue) as overdue_amount,
           sum(r.outstanding) as total_outstanding,
           max(r.days_past_due) filter (where r.is_overdue) as days_overdue,
           count(*) filter (where r.is_overdue) as n_overdue
    from r group by r.student_id, r.inst
    having max(r.days_past_due) filter (where r.is_overdue) >= v_min)
  select st.id, st.name, st.roll_no, st.department_id, d.name, st.parent_name, st.parent_phone,
         per.overdue_amount::numeric(12,2), per.total_outstanding::numeric(12,2), per.days_overdue::int,
         per.n_overdue::int,
         (select max(p.payment_date) from fee_payments p where p.student_id = st.id and not p.is_reversed),
         (select max(fr.sent_at) from fee_reminders fr where fr.student_id = st.id and fr.sent_at is not null)
  from per join students st on st.id = per.student_id
  left join departments d on d.id = st.department_id
  order by per.days_overdue desc, per.overdue_amount desc, st.name;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 4: collections of one month (admin)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_collection_summary(p_month int, p_year int, p_institute_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_inst uuid; v_start date; v_end date; v_prev_start date; v_cur numeric; v_prev numeric; v_count int;
        v_result jsonb;
begin
  v_inst := public.a4_fee_admin_institute(p_institute_id);
  if p_month is null or p_month not between 1 and 12 or p_year is null or p_year not between 2000 and 2100 then
    raise exception 'Choose a valid month and year' using errcode = '22023';
  end if;
  v_start := make_date(p_year, p_month, 1);
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  v_prev_start := (v_start - interval '1 month')::date;

  select coalesce(sum(total_amount), 0), count(*) into v_cur, v_count from fee_payments
  where institute_id = v_inst and not is_reversed and payment_date between v_start and v_end;
  select coalesce(sum(total_amount), 0) into v_prev from fee_payments
  where institute_id = v_inst and not is_reversed and payment_date between v_prev_start and v_start - 1;

  with pm as (
    select p.*, st.department_id from fee_payments p join students st on st.id = p.student_id
    where p.institute_id = v_inst and not p.is_reversed and p.payment_date between v_start and v_end),
  outst as (
    select st.department_id, sum(r.outstanding) as outstanding
    from public.a4_fee_rows(v_inst) r join students st on st.id = r.student_id group by st.department_id),
  cls as (
    select coalesce(c.department_id, o.department_id) as department_id,
           coalesce(c.collected, 0) as collected, coalesce(o.outstanding, 0) as outstanding
    from (select department_id, sum(total_amount) as collected from pm group by department_id) c
    -- coalesce to a fixed uuid: FULL JOIN needs a plain "=" (IS NOT DISTINCT FROM isn't hash/merge-joinable)
    full join outst o on coalesce(o.department_id, '00000000-0000-0000-0000-000000000000'::uuid)
                       = coalesce(c.department_id, '00000000-0000-0000-0000-000000000000'::uuid))
  select jsonb_build_object(
    'institute_id', v_inst, 'month', p_month, 'year', p_year,
    'total_collected', v_cur::numeric(12,2),
    'total_transactions', v_count,
    'previous_month_collected', v_prev::numeric(12,2),
    'change_percent', case when v_prev > 0 then round((v_cur - v_prev) / v_prev * 100, 1) end,
    'modes', (select jsonb_agg(jsonb_build_object('mode', x.mode, 'amount', x.amount, 'count', x.n) order by x.ord)
              from (select m.mode, m.ord, coalesce(sum(pm.total_amount), 0)::numeric(12,2) as amount, count(pm.id) as n
                    from (values ('cash', 1), ('upi', 2), ('cheque', 3), ('bank_transfer', 4), ('other', 5)) m(mode, ord)
                    left join pm on pm.payment_mode = m.mode
                    group by m.mode, m.ord) x),
    'days', (select jsonb_agg(jsonb_build_object('date', x.day, 'amount', x.amount, 'count', x.n) order by x.day)
             from (select g.day::date as day, coalesce(sum(pm.total_amount), 0)::numeric(12,2) as amount, count(pm.id) as n
                   from generate_series(v_start::timestamp, v_end::timestamp, interval '1 day') g(day)
                   left join pm on pm.payment_date = g.day::date
                   group by g.day) x),
    'classes', coalesce((select jsonb_agg(jsonb_build_object('class_id', cls.department_id,
                                                             'class_name', coalesce(d.name, 'No class'),
                                                             'collected', cls.collected::numeric(12,2),
                                                             'outstanding', cls.outstanding::numeric(12,2))
                                          order by d.name nulls last)
                         from cls left join departments d on d.id = cls.department_id
                         where cls.collected > 0 or cls.outstanding > 0), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 5: one student's ledger (admin, or staff who can see the student — 60's payment rule)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_student_ledger(p_student_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st students; v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into st from students where id = p_student_id;
  if st.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if not (public.a4_is_inst_admin(st.institute_id) or public.a4_can_view_student(st.id)) then
    raise exception 'You can see fees only for your own students' using errcode = '42501';
  end if;

  with r as (select * from public.a4_fee_rows(st.institute_id) r where r.student_id = st.id)
  select jsonb_build_object(
    'student', jsonb_build_object('id', st.id, 'name', st.name, 'roll_no', st.roll_no, 'class_id', st.department_id,
                                  'class_name', (select d.name from departments d where d.id = st.department_id),
                                  'parent_name', st.parent_name, 'parent_phone', st.parent_phone,
                                  'institute_id', st.institute_id),
    'summary', jsonb_build_object(
      'total_due', coalesce((select sum(net_amount) from r), 0)::numeric(12,2),
      'total_paid', coalesce((select sum(paid) from r), 0)::numeric(12,2),
      'total_waived', coalesce((select sum(waived_amount) from r), 0)::numeric(12,2),
      'outstanding', coalesce((select sum(outstanding) from r), 0)::numeric(12,2),
      'overdue', coalesce((select sum(outstanding) from r where is_overdue), 0)::numeric(12,2)),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', fa.id, 'fee_structure_id', s.id, 'fee_name', s.name, 'fee_type', s.fee_type,
        'recurrence', s.recurrence, 'academic_year', s.academic_year, 'is_active', fa.is_active,
        'effective_from', fa.effective_from, 'effective_until', fa.effective_until, 'custom_amount', fa.custom_amount,
        'discount_name', dc.name,
        'discount_value', case dc.discount_type when 'percentage' then trim_scale(dc.value)::text || '%'
                                                 when 'fixed_amount' then '₹' || trim_scale(dc.value)::text end,
        'installments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', i.id, 'label', i.installment_label, 'due_date', i.due_date, 'base_amount', i.base_amount,
            'discount_amount', i.discount_amount, 'late_fee', i.late_fee_applied, 'net_amount', i.net_amount,
            'waived', i.waived_amount, 'paid', r.paid::numeric(12,2), 'balance', r.outstanding::numeric(12,2),
            'payment_status', case when r.is_settled then case when r.paid = 0 and i.waived_amount > 0 then 'waived' else 'paid' end
                                   when r.paid > 0 then 'partially_paid' else 'unpaid' end,
            'due_status', case when r.is_settled then case when i.due_date > public.fee_today() then 'upcoming' else 'past_due' end
                               when i.due_date > public.fee_today() then 'upcoming'
                               when r.is_overdue then 'overdue' else 'due' end,
            'days_past_due', r.days_past_due) order by i.due_date, i.installment_label)
          from fee_installments i join r on r.id = i.id
          where i.student_fee_assignment_id = fa.id), '[]'::jsonb))
        order by s.academic_year desc, s.name)
      from fee_assignments fa
      join fee_structures s on s.id = fa.fee_structure_id
      left join fee_discounts dc on dc.id = fa.discount_id
      where fa.student_id = st.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'receipt_number', p.receipt_number, 'date', p.payment_date, 'amount', p.total_amount,
        'mode', p.payment_mode, 'reference', p.reference_number, 'remarks', p.remarks,
        'received_by_name', public.a4_fee_staff_name(p.received_by, p.institute_id),
        'is_reversed', p.is_reversed, 'reversal_reason', rv.reason, 'reversed_at', rv.reversed_at,
        'created_at', p.created_at,
        'allocations', coalesce((
          select jsonb_agg(jsonb_build_object('fee_name', s.name, 'period', i.installment_label, 'amount', al.amount)
                           order by i.due_date)
          from fee_payment_allocations al join fee_installments i on i.id = al.fee_installment_id
          join fee_assignments fa on fa.id = i.student_fee_assignment_id join fee_structures s on s.id = fa.fee_structure_id
          where al.payment_id = p.id), '[]'::jsonb))
        order by p.payment_date desc, p.created_at desc)
      from fee_payments p left join fee_payment_reversals rv on rv.payment_id = p.id
      where p.student_id = st.id), '[]'::jsonb),
    'waivers', coalesce((
      select jsonb_agg(jsonb_build_object('installment_id', w.fee_installment_id, 'period', i.installment_label,
                                          'amount', w.amount, 'reason', w.reason, 'waived_at', w.waived_at,
                                          'waived_by_name', public.a4_fee_staff_name(w.waived_by, w.institute_id))
                       order by w.waived_at desc)
      from fee_waivers w join fee_installments i on i.id = w.fee_installment_id
      where w.student_id = st.id), '[]'::jsonb),
    'reminders', coalesce((
      select jsonb_agg(jsonb_build_object('sent_at', fr.sent_at, 'via', fr.sent_via, 'status', fr.delivery_status,
                                          'triggered_by', fr.triggered_by) order by coalesce(fr.sent_at, fr.created_at) desc)
      from fee_reminders fr where fr.student_id = st.id), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC 6: recent payments (admin: institute; staff: payments they recorded or of students they can see)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_recent_payments(p_limit int default 20, p_institute_id uuid default null)
returns table (payment_id uuid, receipt_number text, student_id uuid, student_name text, class_name text,
               amount numeric, payment_mode text, reference_number text, payment_date date, created_at timestamptz,
               received_by_name text, is_reversed boolean, allocation_summary text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_limit int := coalesce(p_limit, 20);
begin
  if v_limit < 1 or v_limit > 200 then raise exception 'Limit must be 1–200' using errcode = '22023'; end if;
  return query
  select p.id, p.receipt_number, p.student_id, st.name, d.name, p.total_amount, p.payment_mode, p.reference_number,
         p.payment_date, p.created_at, public.a4_fee_staff_name(p.received_by, p.institute_id), p.is_reversed,
         public.a4_fee_allocation_summary(p.id)
  from public.a4_fee_reader_scope(p_institute_id) sc
  join fee_payments p on p.institute_id = sc.institute_id
  join students st on st.id = p.student_id
  left join departments d on d.id = st.department_id
  where sc.is_admin or p.received_by = auth.uid() or public.a4_can_view_student(p.student_id)
  order by p.created_at desc, p.receipt_number desc
  limit v_limit;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Grants
-- ════════════════════════════════════════════════════════════════════
revoke execute on function public.a4_fee_admin_institute(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_reader_scope(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_rows(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_teaches_class(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_staff_name(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_allocation_summary(uuid) from public, anon, authenticated;

revoke execute on function public.fee_dues_by_class(uuid) from public, anon;
revoke execute on function public.fee_dues_summary(uuid, text) from public, anon;
revoke execute on function public.fee_defaulters(int, uuid) from public, anon;
revoke execute on function public.fee_collection_summary(int, int, uuid) from public, anon;
revoke execute on function public.fee_student_ledger(uuid) from public, anon;
revoke execute on function public.fee_recent_payments(int, uuid) from public, anon;
grant execute on function public.fee_dues_by_class(uuid) to authenticated;
grant execute on function public.fee_dues_summary(uuid, text) to authenticated;
grant execute on function public.fee_defaulters(int, uuid) to authenticated;
grant execute on function public.fee_collection_summary(int, int, uuid) to authenticated;
grant execute on function public.fee_student_ledger(uuid) to authenticated;
grant execute on function public.fee_recent_payments(int, uuid) to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (every value should be true)
-- ════════════════════════════════════════════════════════════════════
-- select
--   has_function_privilege('authenticated', 'public.fee_dues_summary(uuid,text)', 'execute')        as staff_summary,
--   not has_function_privilege('anon', 'public.fee_dues_summary(uuid,text)', 'execute')             as anon_no_summary,
--   not has_function_privilege('anon', 'public.fee_student_ledger(uuid)', 'execute')                as anon_no_ledger,
--   not has_function_privilege('authenticated', 'public.a4_fee_rows(uuid)', 'execute')              as rows_internal,
--   not has_function_privilege('authenticated', 'public.a4_fee_admin_institute(uuid)', 'execute')   as scope_internal;

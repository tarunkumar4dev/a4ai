-- 63_fee_agent.sql — Fee Management S5: what the a4ai Agent needs to talk about fees. Needs 60 + 61 + 62.
-- ADDITIVE ONLY: one table (fee_agent_actions) + functions. Nothing in 60–62 changes.
-- Written 22 Dec 2026. Local test: supabase/tests/63_fee_agent_test.py (pgserver, never live).
--
-- THE AGENT IS NOT PRIVILEGED. It calls these RPCs (and 60–62's) through PostgREST with the signed-in user's own JWT,
-- so auth.uid(), the institute scope and every check are exactly the UI's. There is no service-role path.
--
-- LOOKUPS (read, same scope as 61: admin = institute; staff = students they can see):
--   fee_find_students · fee_find_classes · fee_payments_on_date (admin) · fee_unpaid_for_period ·
--   fee_discount_students (admin) · fee_find_payment (admin, by receipt number)
-- WRITES = INTERPRET → CONFIRM → EXECUTE
--   The agent resolves everything first, then fee_agent_action_create stores the exact plan (action + args +
--   the summary shown to the user) for 15 minutes. Only an explicit "yes" runs fee_agent_action_execute(id), which
--   calls the real RPC (fee_record_payment / fee_waive_installment / fee_reverse_payment / fee_save_structure /
--   fee_reminder_send) as the same user, in ONE transaction that also marks the action used. A replayed "yes"
--   returns the stored result; a payment also carries idempotency key 'agent:<action id>'. Only the user who
--   created an action can execute or cancel it. Every action row is an audit record (who, what, when, result).
--
-- HOW TO RUN: whole file in the SQL editor (after 62), VERIFY block at the end, notify pgrst, 'reload schema';
-- Rollback: 63_fee_agent_rollback.sql (drops fee_agent_actions — its audit rows are lost — and the functions).

begin;

create table if not exists public.fee_agent_actions (
  id           uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete cascade,
  user_id      uuid not null,
  action       text not null check (action in ('record_payment', 'waive', 'reverse', 'set_structure_amount', 'send_reminders')),
  args         jsonb not null,
  summary      text not null check (char_length(summary) <= 2000),
  status       text not null default 'pending' check (status in ('pending', 'executed', 'cancelled')),
  result       jsonb,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '15 minutes',
  decided_at   timestamptz
);
create index if not exists fee_agent_actions_user on public.fee_agent_actions (user_id, created_at desc);
create index if not exists fee_agent_actions_institute on public.fee_agent_actions (institute_id, created_at desc);
alter table public.fee_agent_actions enable row level security;
revoke all on public.fee_agent_actions from public, anon, authenticated;
grant select on public.fee_agent_actions to authenticated;
drop policy if exists fee_agent_actions_select on public.fee_agent_actions;
create policy fee_agent_actions_select on public.fee_agent_actions for select to authenticated
  using (user_id = auth.uid() or public.a4_is_inst_admin(institute_id));

-- ════════════════════════════════════════════════════════════════════
-- Lookups
-- ════════════════════════════════════════════════════════════════════
-- Students by name (every word must match; honorifics ignored) or roll no., within the caller's scope, with their
-- class and what they owe. Exact full-name matches first. The agent asks when more than one comes back.
create or replace function public.fee_find_students(p_query text, p_limit int default 6, p_institute_id uuid default null)
returns table (student_id uuid, name text, roll_no text, class_id uuid, class_name text, parent_name text,
               has_parent_phone boolean, outstanding numeric, overdue numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_q text; v_words text[]; v_limit int := least(greatest(coalesce(p_limit, 6), 1), 20);
begin
  v_q := lower(btrim(regexp_replace(coalesce(p_query, ''), '\m(ji|sir|madam|mam|shri|smt|mr|mrs|ms|kumari)\M\.?', ' ', 'gi')));
  v_q := btrim(regexp_replace(v_q, '\s+', ' ', 'g'));
  if char_length(v_q) < 2 then raise exception 'Say at least 2 letters of the name' using errcode = '22023'; end if;
  v_words := string_to_array(v_q, ' ');
  return query
  with sc as (select * from public.a4_fee_reader_scope(p_institute_id)),
  st as (
    select s.*, sc.institute_id as inst from sc join students s on s.institute_id = sc.institute_id
    where coalesce(s.is_active, true)
      and (sc.is_admin or public.a4_can_view_student(s.id))
      and ((select bool_and(lower(s.name) like '%' || w || '%') from unnest(v_words) w) or lower(coalesce(s.roll_no, '')) = v_q)),
  owed as (
    select r.student_id, sum(r.outstanding) as outstanding, sum(r.outstanding) filter (where r.is_overdue) as overdue
    from (select distinct inst from st) i cross join lateral public.a4_fee_rows(i.inst) r
    where r.student_id in (select st.id from st) group by r.student_id)
  select st.id, st.name, st.roll_no, st.department_id, d.name, st.parent_name, public.a4_fee_norm_phone(st.parent_phone) is not null,
         coalesce(o.outstanding, 0)::numeric(12,2), coalesce(o.overdue, 0)::numeric(12,2)
  from st left join departments d on d.id = st.department_id left join owed o on o.student_id = st.id
  order by (lower(st.name) = v_q) desc, st.name
  limit v_limit;
end $$;

-- Classes by name. "Class 10" / "10" / "dasvi" style input: a number must match a number in the class name
-- ("10th class", "Class 10", "X-A" is not guessed). Admin: every class; staff: classes they teach in.
create or replace function public.fee_find_classes(p_query text, p_institute_id uuid default null)
returns table (class_id uuid, name text, student_count int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_q text := lower(btrim(coalesce(p_query, ''))); v_num text; v_words text[];
begin
  v_num := substring(v_q from '(\d{1,2})');
  v_words := array(select w from unnest(string_to_array(
                     regexp_replace(v_q, '\m(\d+(st|nd|rd|th)?|class|kaksha|ki|ka|ke|wali|wale)\M', ' ', 'g'), ' ')) w
                   where char_length(w) >= 2);
  return query
  select d.id, d.name, (select count(*)::int from students s where s.department_id = d.id and coalesce(s.is_active, true))
  from public.a4_fee_reader_scope(p_institute_id) sc
  join departments d on d.institute_id = sc.institute_id
  where (sc.is_admin or public.a4_fee_teaches_class(d.id))
    and (v_q = '' or (
          (v_num is null or lower(d.name) ~ ('(^|\D)' || v_num || '(\D|$)'))
      and (coalesce(cardinality(v_words), 0) = 0 or (select bool_and(lower(d.name) like '%' || w || '%') from unnest(v_words) w))))
  order by d.name;
end $$;

-- every payment recorded on one day (admin): "aaj / kal ki fee entries"
create or replace function public.fee_payments_on_date(p_date date, p_institute_id uuid default null)
returns table (payment_id uuid, receipt_number text, student_name text, class_name text, amount numeric, payment_mode text,
               is_reversed boolean, received_by_name text, allocation_summary text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_inst uuid := public.a4_fee_admin_institute(p_institute_id);
begin
  if p_date is null then raise exception 'Which day?' using errcode = '22023'; end if;
  return query
  select p.id, p.receipt_number, st.name, d.name, p.total_amount, p.payment_mode, p.is_reversed,
         public.a4_fee_staff_name(p.received_by, p.institute_id), public.a4_fee_allocation_summary(p.id), p.created_at
  from fee_payments p join students st on st.id = p.student_id left join departments d on d.id = st.department_id
  where p.institute_id = v_inst and p.payment_date = p_date
  order by p.created_at;
end $$;

-- "December ki fees kisne nahi di": the latest period whose label starts with p_period ("December" → the most
-- recent "December YYYY"; "Q3" → latest "Q3 …"), and the students (optionally of one class) still owing on it.
create or replace function public.fee_unpaid_for_period(p_period text, p_class_id uuid default null, p_institute_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_p text := btrim(coalesce(p_period, '')); v_label text; v_out jsonb;
begin
  if char_length(v_p) < 2 then raise exception 'Which month or period?' using errcode = '22023'; end if;
  with sc as (select * from public.a4_fee_reader_scope(p_institute_id)),
  r as (
    select x.*, sc.is_admin from sc cross join lateral public.a4_fee_rows(sc.institute_id) x
    where lower(x.installment_label) like lower(v_p) || '%'
      and (sc.is_admin or public.a4_can_view_student(x.student_id)))
  select installment_label into v_label from r order by due_date desc limit 1;
  if v_label is null then
    return jsonb_build_object('period', null, 'students', '[]'::jsonb, 'count', 0, 'total', 0);
  end if;
  with sc as (select * from public.a4_fee_reader_scope(p_institute_id)),
  r as (
    select x.* from sc cross join lateral public.a4_fee_rows(sc.institute_id) x
    where x.installment_label = v_label and x.outstanding > 0
      and (sc.is_admin or public.a4_can_view_student(x.student_id))),
  per as (
    select st.id, st.name, d.name as class_name, st.department_id, sum(r.outstanding) as outstanding, max(r.days_past_due) as days
    from r join students st on st.id = r.student_id left join departments d on d.id = st.department_id
    where p_class_id is null or st.department_id = p_class_id
    group by st.id, st.name, d.name, st.department_id)
  select jsonb_build_object('period', v_label, 'count', count(*), 'total', coalesce(sum(outstanding), 0)::numeric(12,2),
           'students', coalesce(jsonb_agg(jsonb_build_object('student_id', id, 'name', name, 'class_name', class_name,
                                 'outstanding', outstanding::numeric(12,2), 'days_overdue', days) order by outstanding desc, name), '[]'))
  into v_out from per;
  return v_out;
end $$;

-- students with an active discount (admin): "scholarship wale students"
create or replace function public.fee_discount_students(p_institute_id uuid default null)
returns table (student_id uuid, student_name text, class_name text, fee_name text, discount_name text, discount_value text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_inst uuid := public.a4_fee_admin_institute(p_institute_id);
begin
  return query
  select st.id, st.name, d.name, s.name, dc.name,
         case dc.discount_type when 'percentage' then trim_scale(dc.value)::text || '%' else '₹' || trim_scale(dc.value)::text end
  from fee_assignments fa join fee_discounts dc on dc.id = fa.discount_id
  join fee_structures s on s.id = fa.fee_structure_id join students st on st.id = fa.student_id
  left join departments d on d.id = st.department_id
  where fa.institute_id = v_inst and fa.is_active and dc.is_active
  order by dc.name, st.name;
end $$;

-- a payment by its receipt number (admin) — reversals go by receipt number only, never by a guess
create or replace function public.fee_find_payment(p_receipt_number text)
returns table (payment_id uuid, receipt_number text, student_id uuid, student_name text, amount numeric, payment_date date,
               payment_mode text, is_reversed boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_r text := upper(regexp_replace(coalesce(p_receipt_number, ''), '\s+', '', 'g'));
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return query
  select p.id, p.receipt_number, st.id, st.name, p.total_amount, p.payment_date, p.payment_mode, p.is_reversed
  from fee_payments p join students st on st.id = p.student_id
  where upper(p.receipt_number) = v_r and p.institute_id in (select public.a4_my_admin_inst_ids());
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Confirmed actions
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_agent_action_create(p_action text, p_args jsonb, p_summary text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_inst uuid; v_student uuid; v_row fee_agent_actions; v_ids uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_args is null or jsonb_typeof(p_args) <> 'object' then raise exception 'args must be an object' using errcode = '22023'; end if;
  if char_length(coalesce(p_summary, '')) not between 1 and 2000 then raise exception 'A summary is required' using errcode = '22023'; end if;
  case p_action
    when 'record_payment' then
      v_student := (p_args->>'student_id')::uuid;
      select institute_id into v_inst from students where id = v_student;
      if v_inst is null or not (public.a4_is_inst_admin(v_inst) or public.a4_can_view_student(v_student)) then
        raise exception 'You can record payments only for your own students' using errcode = '42501';
      end if;
    when 'waive' then
      select institute_id into v_inst from fee_installments where id = (p_args->>'installment_id')::uuid;
      perform public.a4_fee_require_admin(v_inst);
    when 'reverse' then
      select institute_id into v_inst from fee_payments where id = (p_args->>'payment_id')::uuid;
      perform public.a4_fee_require_admin(v_inst);
    when 'set_structure_amount' then
      select institute_id into v_inst from fee_structures where id = (p_args->>'structure_id')::uuid;
      perform public.a4_fee_require_admin(v_inst);
    when 'send_reminders' then
      select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(coalesce(p_args->'installment_ids', '[]')) x;
      if v_ids is null then raise exception 'Nothing to remind' using errcode = '22023'; end if;
      select min(institute_id::text)::uuid into v_inst from fee_installments where id = any (v_ids);
      if v_inst is null or exists (select 1 from fee_installments i where i.id = any (v_ids)
             and (i.institute_id <> v_inst or not (public.a4_is_inst_admin(i.institute_id) or public.a4_can_view_student(i.student_id)))) then
        raise exception 'You can send reminders only for your own students' using errcode = '42501';
      end if;
    else
      raise exception 'Unknown action %', p_action using errcode = '22023';
  end case;
  insert into fee_agent_actions (institute_id, user_id, action, args, summary)
  values (v_inst, auth.uid(), p_action, p_args, p_summary) returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'action', v_row.action, 'expires_at', v_row.expires_at, 'summary', v_row.summary);
end $$;

-- the user's explicit "yes": runs the stored plan once, as the same user
create or replace function public.fee_agent_action_execute(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare a fee_agent_actions; r jsonb; s fee_structures; v_classes uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into a from fee_agent_actions where id = p_id for update;
  if a.id is null or a.user_id <> auth.uid() then raise exception 'Action not found' using errcode = 'P0002'; end if;
  if a.status = 'executed' then return coalesce(a.result, '{}'::jsonb) || jsonb_build_object('replayed', true); end if;
  if a.status = 'cancelled' then raise exception 'This action was cancelled' using errcode = '22023'; end if;
  if a.expires_at < now() then raise exception 'This confirmation expired — ask again' using errcode = '22023'; end if;

  case a.action
    when 'record_payment' then
      r := public.fee_record_payment((a.args->>'student_id')::uuid, (a.args->>'total_amount')::numeric, (a.args->>'payment_date')::date,
                                     a.args->>'payment_mode', a.args->>'reference_number', a.args->>'remarks', a.args->'allocations',
                                     'agent:' || a.id::text);
    when 'waive' then
      r := public.fee_waive_installment((a.args->>'installment_id')::uuid, (a.args->>'amount')::numeric, a.args->>'reason');
    when 'reverse' then
      r := public.fee_reverse_payment((a.args->>'payment_id')::uuid, a.args->>'reason');
    when 'set_structure_amount' then
      select * into s from fee_structures where id = (a.args->>'structure_id')::uuid;
      select coalesce(array_agg(department_id), '{}') into v_classes from fee_structure_classes where fee_structure_id = s.id;
      r := public.fee_save_structure(s.institute_id, s.id, s.name, s.fee_type, s.recurrence, (a.args->>'amount')::numeric,
                                     s.academic_year, s.due_day, s.late_fee_amount, s.late_fee_after_days, v_classes);
    when 'send_reminders' then
      r := public.fee_reminder_send(array(select x::uuid from jsonb_array_elements_text(a.args->'installment_ids') x), 'agent_command');
  end case;

  update fee_agent_actions set status = 'executed', result = r, decided_at = now() where id = a.id;
  return r || jsonb_build_object('replayed', false);
end $$;

create or replace function public.fee_agent_action_cancel(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update fee_agent_actions set status = 'cancelled', decided_at = now()
  where id = p_id and user_id = auth.uid() and status = 'pending';
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Grants
-- ════════════════════════════════════════════════════════════════════
revoke execute on function public.fee_find_students(text, int, uuid) from public, anon;
revoke execute on function public.fee_find_classes(text, uuid) from public, anon;
revoke execute on function public.fee_payments_on_date(date, uuid) from public, anon;
revoke execute on function public.fee_unpaid_for_period(text, uuid, uuid) from public, anon;
revoke execute on function public.fee_discount_students(uuid) from public, anon;
revoke execute on function public.fee_find_payment(text) from public, anon;
revoke execute on function public.fee_agent_action_create(text, jsonb, text) from public, anon;
revoke execute on function public.fee_agent_action_execute(uuid) from public, anon;
revoke execute on function public.fee_agent_action_cancel(uuid) from public, anon;
grant execute on function public.fee_find_students(text, int, uuid) to authenticated;
grant execute on function public.fee_find_classes(text, uuid) to authenticated;
grant execute on function public.fee_payments_on_date(date, uuid) to authenticated;
grant execute on function public.fee_unpaid_for_period(text, uuid, uuid) to authenticated;
grant execute on function public.fee_discount_students(uuid) to authenticated;
grant execute on function public.fee_find_payment(text) to authenticated;
grant execute on function public.fee_agent_action_create(text, jsonb, text) to authenticated;
grant execute on function public.fee_agent_action_execute(uuid) to authenticated;
grant execute on function public.fee_agent_action_cancel(uuid) to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (every value should be true)
-- ════════════════════════════════════════════════════════════════════
-- select
--   (select relrowsecurity from pg_class where oid = 'public.fee_agent_actions'::regclass)                          as rls_on,
--   not has_table_privilege('authenticated', 'public.fee_agent_actions', 'insert')                                  as no_direct_insert,
--   not has_function_privilege('anon', 'public.fee_agent_action_execute(uuid)', 'execute')                         as anon_no_execute,
--   has_function_privilege('authenticated', 'public.fee_find_students(text,int,uuid)', 'execute')                  as staff_lookup;

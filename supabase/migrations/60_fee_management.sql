-- 60_fee_management.sql — Fee Management Phase 1, session 1: tables, RLS, core money RPCs.
-- ADDITIVE ONLY: new fee_* tables, one view, new fee_* / a4_fee_* functions. No existing object is changed.
-- Written 22 Dec 2026. Local test: supabase/tests/60_fee_management_test.py (pgserver, never live).
--
-- DECISIONS (22 Dec 2026)
--   * Fees attach to a CLASS = public.departments (a student is in one class but many subject batches).
--   * No REST API: the frontend calls these RPCs. The institute is always taken from the row being changed;
--     where a new row needs an institute (structure, discount) the p_institute_id argument is only a selector
--     and the caller must be its admin (a4_is_inst_admin). Clients can't write any fee table directly.
--   * Roles: institute admin / owner = everything. Teacher (and proctor / HOD) = read + record payments for
--     students they can see (a4_can_view_student). No accountant role exists yet.
--   * Money = numeric(12,2); RPCs refuse more than 2 decimals instead of rounding.
--   * Installments are created per period WHEN THE PERIOD STARTS (fee_generate_installments up to today),
--     with base_amount / discount_amount snapshotted then — so changing a fee changes only months that have
--     not started yet. Until the cron of session 5 exists, the dashboard calls fee_generate_for_institute
--     on open (idempotent).
--   * Academic year "2026-27" = 1 Apr 2026 – 31 Mar 2027. Quarters start Apr / Jul / Oct / Jan.
--   * Installment status is DERIVED (view fee_installment_status), never stored.
--   * Payments are immutable (trigger): only is_reversed false → true via fee_reverse_payment.
--     Allocations / reversals / waivers can't be changed or deleted by anyone, SQL editor included.
--   * A payment's allocations must add up to its total, and an installment can't receive more than
--     net − waived: checked in the RPC under FOR UPDATE locks AND by deferred constraint triggers.
--   * Waivers are logged in fee_waivers (who, how much, why) — not in the original spec, but money
--     shouldn't change without a trail.
--   * fee_reminders is created now; its RPCs come in session 4 (WhatsApp = wa.me links for now).
--
-- HOW TO RUN: whole file in the SQL editor (one transaction), then the VERIFY block at the end, then
--   notify pgrst, 'reload schema';
-- Rollback: 60_fee_management_rollback.sql (DROPS every fee table — all fee data is lost).

begin;

-- ════════════════════════════════════════════════════════════════════
-- Small helpers
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_today() returns date
language sql stable set search_path = public as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- "2026-27" for any date from 1 Apr 2026 to 31 Mar 2027
create or replace function public.fee_academic_year_of(p_date date) returns text
language sql immutable set search_path = public as $$
  select y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select case when extract(month from p_date) >= 4 then extract(year from p_date)::int
                    else extract(year from p_date)::int - 1 end as y) t $$;

create or replace function public.fee_academic_year_start(p_academic_year text) returns date
language sql immutable set search_path = public as $$ select make_date(left(p_academic_year, 4)::int, 4, 1) $$;

create or replace function public.fee_valid_academic_year(p_academic_year text) returns boolean
language sql immutable set search_path = public as $$
  select p_academic_year ~ '^[0-9]{4}-[0-9]{2}$'
     and right(p_academic_year, 2)::int = (left(p_academic_year, 4)::int + 1) % 100 $$;

-- admin / owner, or any active member (teachers read fee names to record payments)
create or replace function public.a4_fee_is_member(p_institute_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.a4_is_inst_admin(p_institute_id)
      or exists (select 1 from institute_members m where m.institute_id = p_institute_id
                   and m.user_id = auth.uid() and m.status = 'active') $$;

create or replace function public.a4_fee_require_admin(p_institute_id uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or p_institute_id is null or not public.a4_is_inst_admin(p_institute_id) then
    raise exception 'Only the institute owner or admin can do this' using errcode = '42501';
  end if;
end $$;

-- rejects NULL, <= 0 and more than 2 decimals (numeric(12,2) would round silently)
create or replace function public.a4_fee_check_amount(p_amount numeric, p_label text, p_allow_zero boolean default false)
returns void language plpgsql immutable set search_path = public as $$
begin
  if p_amount is null or p_amount < 0 or (p_amount = 0 and not p_allow_zero) then
    raise exception '% must be more than ₹0', p_label using errcode = '22023';
  end if;
  if p_amount <> round(p_amount, 2) then
    raise exception '% can have at most 2 decimals', p_label using errcode = '22023';
  end if;
  if p_amount > 9999999999.99 then
    raise exception '% is too large', p_label using errcode = '22023';
  end if;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Tables
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.fee_structures (
  id                  uuid primary key default gen_random_uuid(),
  institute_id        uuid not null references public.institutes(id) on delete cascade,
  name                text not null check (char_length(btrim(name)) between 1 and 80),
  fee_type            text not null check (fee_type in ('recurring', 'one_time')),
  recurrence          text check (recurrence in ('monthly', 'quarterly', 'half_yearly', 'yearly')),
  amount              numeric(12,2) not null check (amount > 0),
  academic_year       text not null check (public.fee_valid_academic_year(academic_year)),
  due_day             int not null default 10 check (due_day between 1 and 28),
  late_fee_amount     numeric(12,2) not null default 0 check (late_fee_amount >= 0),
  late_fee_after_days int not null default 0 check (late_fee_after_days between 0 and 365),
  is_active           boolean not null default true,
  created_by          uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint fee_structures_recurrence_matches_type
    check ((fee_type = 'one_time' and recurrence is null) or (fee_type = 'recurring' and recurrence is not null)),
  unique (institute_id, name, academic_year)
);

create table if not exists public.fee_structure_classes (
  id               uuid primary key default gen_random_uuid(),
  fee_structure_id uuid not null references public.fee_structures(id) on delete cascade,
  department_id    uuid not null references public.departments(id) on delete cascade,
  unique (fee_structure_id, department_id)
);
create index if not exists fee_structure_classes_dept on public.fee_structure_classes (department_id);

create table if not exists public.fee_discounts (
  id            uuid primary key default gen_random_uuid(),
  institute_id  uuid not null references public.institutes(id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  discount_type text not null check (discount_type in ('percentage', 'fixed_amount')),
  value         numeric(12,2) not null check (value > 0),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint fee_discounts_percentage_max check (discount_type <> 'percentage' or value <= 100)
);
create index if not exists fee_discounts_institute on public.fee_discounts (institute_id);

create table if not exists public.fee_discount_structures (
  id               uuid primary key default gen_random_uuid(),
  discount_id      uuid not null references public.fee_discounts(id) on delete cascade,
  fee_structure_id uuid not null references public.fee_structures(id) on delete cascade,
  unique (discount_id, fee_structure_id)
);
create index if not exists fee_discount_structures_structure on public.fee_discount_structures (fee_structure_id);

-- StudentFeeAssignment. institute_id is copied from the student (set only by RPCs) for RLS + indexes.
create table if not exists public.fee_assignments (
  id               uuid primary key default gen_random_uuid(),
  institute_id     uuid not null references public.institutes(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete cascade,
  fee_structure_id uuid not null references public.fee_structures(id) on delete restrict,
  discount_id      uuid references public.fee_discounts(id) on delete restrict,
  custom_amount    numeric(12,2) check (custom_amount > 0),
  effective_from   date not null,
  effective_until  date,
  is_active        boolean not null default true,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  constraint fee_assignments_dates check (effective_until is null or effective_until >= effective_from),
  unique (student_id, fee_structure_id, effective_from)
);
-- "already has an active assignment for this fee" — also the race guard for two admins assigning at once
create unique index if not exists fee_assignments_one_active
  on public.fee_assignments (student_id, fee_structure_id) where is_active;
create index if not exists fee_assignments_student on public.fee_assignments (student_id);
create index if not exists fee_assignments_structure on public.fee_assignments (fee_structure_id);
create index if not exists fee_assignments_institute on public.fee_assignments (institute_id) where is_active;

-- FeeInstallment: base / discount snapshotted at creation; net is computed by Postgres.
create table if not exists public.fee_installments (
  id                        uuid primary key default gen_random_uuid(),
  student_fee_assignment_id uuid not null references public.fee_assignments(id) on delete cascade,
  institute_id              uuid not null references public.institutes(id) on delete cascade,
  student_id                uuid not null references public.students(id) on delete cascade,
  installment_label         text not null check (char_length(installment_label) between 1 and 60),
  due_date                  date not null,
  base_amount               numeric(12,2) not null check (base_amount > 0),
  discount_amount           numeric(12,2) not null default 0 check (discount_amount >= 0),
  late_fee_applied          numeric(12,2) not null default 0 check (late_fee_applied >= 0),
  net_amount                numeric(12,2) generated always as (base_amount - discount_amount + late_fee_applied) stored,
  waived_amount             numeric(12,2) not null default 0 check (waived_amount >= 0),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint fee_installments_discount_le_base check (discount_amount <= base_amount),
  constraint fee_installments_waived_le_net check (waived_amount <= base_amount - discount_amount + late_fee_applied),
  unique (student_fee_assignment_id, installment_label)
);
create index if not exists fee_installments_assignment on public.fee_installments (student_fee_assignment_id);
create index if not exists fee_installments_student on public.fee_installments (student_id, due_date);
create index if not exists fee_installments_institute_due on public.fee_installments (institute_id, due_date);
-- the daily late-fee job only looks at installments without a late fee yet
create index if not exists fee_installments_late_pending on public.fee_installments (due_date) where late_fee_applied = 0;

create table if not exists public.fee_payments (
  id               uuid primary key default gen_random_uuid(),
  institute_id     uuid not null references public.institutes(id) on delete restrict,
  student_id       uuid not null references public.students(id) on delete restrict,
  total_amount     numeric(12,2) not null check (total_amount > 0),
  payment_date     date not null,
  payment_mode     text not null check (payment_mode in ('cash', 'upi', 'cheque', 'bank_transfer', 'other')),
  reference_number text check (char_length(reference_number) <= 80),
  remarks          text check (char_length(remarks) <= 500),
  received_by      uuid not null,
  receipt_number   text not null,
  academic_year    text not null check (public.fee_valid_academic_year(academic_year)),
  is_reversed      boolean not null default false,
  idempotency_key  text check (char_length(idempotency_key) between 8 and 100),
  created_at       timestamptz not null default now(),
  unique (institute_id, receipt_number)
);
create unique index if not exists fee_payments_idempotency on public.fee_payments (institute_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists fee_payments_institute_date on public.fee_payments (institute_id, payment_date);
create index if not exists fee_payments_student on public.fee_payments (student_id, payment_date);

create table if not exists public.fee_payment_allocations (
  id                 uuid primary key default gen_random_uuid(),
  payment_id         uuid not null references public.fee_payments(id) on delete restrict,
  fee_installment_id uuid not null references public.fee_installments(id) on delete restrict,
  amount             numeric(12,2) not null check (amount > 0),
  created_at         timestamptz not null default now(),
  unique (payment_id, fee_installment_id)
);
create index if not exists fee_payment_allocations_installment on public.fee_payment_allocations (fee_installment_id);
create index if not exists fee_payment_allocations_payment on public.fee_payment_allocations (payment_id);

create table if not exists public.fee_payment_reversals (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null unique references public.fee_payments(id) on delete restrict,
  reason      text not null check (char_length(btrim(reason)) between 3 and 500),
  reversed_by uuid not null,
  reversed_at timestamptz not null default now()
);

create table if not exists public.fee_waivers (
  id                 uuid primary key default gen_random_uuid(),
  fee_installment_id uuid not null references public.fee_installments(id) on delete restrict,
  institute_id       uuid not null references public.institutes(id) on delete restrict,
  student_id         uuid not null references public.students(id) on delete restrict,
  amount             numeric(12,2) not null check (amount > 0),
  reason             text check (char_length(reason) <= 500),
  waived_by          uuid not null,
  waived_at          timestamptz not null default now()
);
create index if not exists fee_waivers_installment on public.fee_waivers (fee_installment_id);

-- receipt numbers: one counter per institute + academic year, bumped under the row lock of the upsert
create table if not exists public.fee_receipt_counters (
  institute_id  uuid not null references public.institutes(id) on delete cascade,
  academic_year text not null,
  last_no       int not null check (last_no > 0),
  primary key (institute_id, academic_year)
);

create table if not exists public.fee_reminders (
  id                 uuid primary key default gen_random_uuid(),
  fee_installment_id uuid not null references public.fee_installments(id) on delete cascade,
  institute_id       uuid not null references public.institutes(id) on delete cascade,
  student_id         uuid not null references public.students(id) on delete cascade,
  sent_at            timestamptz,
  sent_via           text not null default 'whatsapp' check (sent_via in ('whatsapp', 'sms')),
  message_content    text not null check (char_length(message_content) <= 2000),
  delivery_status    text not null default 'queued' check (delivery_status in ('queued', 'sent', 'delivered', 'failed')),
  triggered_by       text not null check (triggered_by in ('auto', 'manual', 'agent_command')),
  dedup_key          text not null unique check (char_length(dedup_key) <= 200),
  created_by         uuid,
  created_at         timestamptz not null default now()
);
create index if not exists fee_reminders_student on public.fee_reminders (student_id, created_at);
create index if not exists fee_reminders_installment on public.fee_reminders (fee_installment_id);

-- ════════════════════════════════════════════════════════════════════
-- Integrity triggers (fire for everyone, SECURITY DEFINER functions and the SQL editor included)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.a4_fee_payments_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Payments are never deleted — reverse it instead' using errcode = '42501';
  end if;
  if row(new.id, new.institute_id, new.student_id, new.total_amount, new.payment_date, new.payment_mode,
         new.reference_number, new.remarks, new.received_by, new.receipt_number, new.academic_year,
         new.idempotency_key, new.created_at)
     is distinct from
     row(old.id, old.institute_id, old.student_id, old.total_amount, old.payment_date, old.payment_mode,
         old.reference_number, old.remarks, old.received_by, old.receipt_number, old.academic_year,
         old.idempotency_key, old.created_at) then
    raise exception 'A recorded payment can''t be edited — reverse it and record a new one' using errcode = '42501';
  end if;
  if old.is_reversed and not new.is_reversed then
    raise exception 'A reversed payment stays reversed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists fee_payments_immutable on public.fee_payments;
create trigger fee_payments_immutable before update or delete on public.fee_payments
  for each row execute function public.a4_fee_payments_immutable();

create or replace function public.a4_fee_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception '% rows can''t be changed or deleted', tg_table_name using errcode = '42501';
end $$;
drop trigger if exists fee_allocations_append_only on public.fee_payment_allocations;
create trigger fee_allocations_append_only before update or delete on public.fee_payment_allocations
  for each row execute function public.a4_fee_append_only();
drop trigger if exists fee_reversals_append_only on public.fee_payment_reversals;
create trigger fee_reversals_append_only before update or delete on public.fee_payment_reversals
  for each row execute function public.a4_fee_append_only();
drop trigger if exists fee_waivers_append_only on public.fee_waivers;
create trigger fee_waivers_append_only before update or delete on public.fee_waivers
  for each row execute function public.a4_fee_append_only();

-- snapshot fields of an installment never change; the late fee is set once; a waiver is never taken back
create or replace function public.a4_fee_installments_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if row(new.id, new.student_fee_assignment_id, new.institute_id, new.student_id, new.installment_label,
         new.due_date, new.base_amount, new.discount_amount, new.created_at)
     is distinct from
     row(old.id, old.student_fee_assignment_id, old.institute_id, old.student_id, old.installment_label,
         old.due_date, old.base_amount, old.discount_amount, old.created_at) then
    raise exception 'An installment''s amount and due date are locked when it is created' using errcode = '42501';
  end if;
  if new.late_fee_applied <> old.late_fee_applied and old.late_fee_applied <> 0 then
    raise exception 'The late fee is applied only once' using errcode = '42501';
  end if;
  if new.waived_amount < old.waived_amount then
    raise exception 'A waiver can''t be taken back' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists fee_installments_guard on public.fee_installments;
create trigger fee_installments_guard before update on public.fee_installments
  for each row execute function public.a4_fee_installments_guard();

create or replace function public.a4_fee_installment_paid(p_installment_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(a.amount), 0) from fee_payment_allocations a join fee_payments p on p.id = a.payment_id
  where a.fee_installment_id = p_installment_id and not p.is_reversed $$;

-- at COMMIT: allocations of a payment = its total.
-- SECURITY DEFINER on both checks: a deferred trigger runs as the CALLER at commit (after the RPC returned),
-- and as the caller RLS would hide rows from the sums.
create or replace function public.a4_fee_check_payment_balanced() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_payment uuid; v_total numeric; v_sum numeric;
begin
  -- IF, not CASE: a CASE would make PL/pgSQL resolve new.payment_id on fee_payments too
  if tg_table_name = 'fee_payments' then v_payment := new.id; else v_payment := new.payment_id; end if;
  select total_amount into v_total from fee_payments where id = v_payment;
  if v_total is null then return null; end if;
  select coalesce(sum(amount), 0) into v_sum from fee_payment_allocations where payment_id = v_payment;
  if v_sum <> v_total then
    raise exception 'Payment allocations (₹%) must add up to the payment total (₹%)', v_sum, v_total using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists fee_payments_balanced on public.fee_payments;
create constraint trigger fee_payments_balanced after insert on public.fee_payments
  deferrable initially deferred for each row execute function public.a4_fee_check_payment_balanced();
drop trigger if exists fee_allocations_balanced on public.fee_payment_allocations;
create constraint trigger fee_allocations_balanced after insert on public.fee_payment_allocations
  deferrable initially deferred for each row execute function public.a4_fee_check_payment_balanced();

-- at COMMIT: an installment never receives more than net − waived (reversed payments don't count)
create or replace function public.a4_fee_check_installment_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cap numeric;
begin
  if tg_table_name = 'fee_installments' then v_id := new.id; else v_id := new.fee_installment_id; end if;
  select net_amount - waived_amount into v_cap from fee_installments where id = v_id;
  if v_cap is not null and public.a4_fee_installment_paid(v_id) > v_cap then
    raise exception 'An installment can''t receive more than its pending amount' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists fee_allocations_cap on public.fee_payment_allocations;
create constraint trigger fee_allocations_cap after insert on public.fee_payment_allocations
  deferrable initially deferred for each row execute function public.a4_fee_check_installment_cap();
drop trigger if exists fee_installments_cap on public.fee_installments;
create constraint trigger fee_installments_cap after update of waived_amount, late_fee_applied on public.fee_installments
  deferrable initially deferred for each row execute function public.a4_fee_check_installment_cap();

-- ════════════════════════════════════════════════════════════════════
-- Derived status (security_invoker: the caller's RLS applies)
-- ════════════════════════════════════════════════════════════════════
create or replace view public.fee_installment_status with (security_invoker = true) as
select i.id, i.institute_id, i.student_id, i.student_fee_assignment_id, a.fee_structure_id,
       s.name as fee_name, i.installment_label, i.due_date,
       i.base_amount, i.discount_amount, i.late_fee_applied, i.net_amount, i.waived_amount,
       coalesce(p.paid, 0)::numeric(12,2) as paid_amount,
       greatest(i.net_amount - i.waived_amount - coalesce(p.paid, 0), 0)::numeric(12,2) as outstanding,
       case when i.net_amount - i.waived_amount - coalesce(p.paid, 0) <= 0
              then case when coalesce(p.paid, 0) = 0 and i.waived_amount > 0 then 'waived' else 'paid' end
            when coalesce(p.paid, 0) > 0 then 'partially_paid'
            else 'unpaid' end as payment_status,
       case when i.net_amount - i.waived_amount - coalesce(p.paid, 0) <= 0 then null
            when i.due_date > public.fee_today() then 'upcoming'
            when public.fee_today() > i.due_date + s.late_fee_after_days then 'overdue'
            else 'due' end as due_status,
       greatest(public.fee_today() - i.due_date, 0) as days_past_due
from public.fee_installments i
join public.fee_assignments a on a.id = i.student_fee_assignment_id
join public.fee_structures s on s.id = a.fee_structure_id
left join lateral (
  select sum(al.amount) as paid from public.fee_payment_allocations al
  join public.fee_payments pm on pm.id = al.payment_id
  where al.fee_installment_id = i.id and not pm.is_reversed
) p on true;

-- ════════════════════════════════════════════════════════════════════
-- RLS: clients read only; every write goes through the RPCs below
-- ════════════════════════════════════════════════════════════════════
alter table public.fee_structures enable row level security;
alter table public.fee_structure_classes enable row level security;
alter table public.fee_discounts enable row level security;
alter table public.fee_discount_structures enable row level security;
alter table public.fee_assignments enable row level security;
alter table public.fee_installments enable row level security;
alter table public.fee_payments enable row level security;
alter table public.fee_payment_allocations enable row level security;
alter table public.fee_payment_reversals enable row level security;
alter table public.fee_waivers enable row level security;
alter table public.fee_receipt_counters enable row level security;
alter table public.fee_reminders enable row level security;

revoke all on public.fee_structures, public.fee_structure_classes, public.fee_discounts, public.fee_discount_structures,
  public.fee_assignments, public.fee_installments, public.fee_payments, public.fee_payment_allocations,
  public.fee_payment_reversals, public.fee_waivers, public.fee_receipt_counters, public.fee_reminders,
  public.fee_installment_status
  from public, anon, authenticated;
grant select on public.fee_structures, public.fee_structure_classes, public.fee_discounts, public.fee_discount_structures,
  public.fee_assignments, public.fee_installments, public.fee_payments, public.fee_payment_allocations,
  public.fee_payment_reversals, public.fee_waivers, public.fee_reminders, public.fee_installment_status
  to authenticated;

drop policy if exists fee_structures_select on public.fee_structures;
create policy fee_structures_select on public.fee_structures for select to authenticated
  using (public.a4_fee_is_member(institute_id));
drop policy if exists fee_structure_classes_select on public.fee_structure_classes;
create policy fee_structure_classes_select on public.fee_structure_classes for select to authenticated
  using (exists (select 1 from public.fee_structures s where s.id = fee_structure_id));
drop policy if exists fee_discounts_select on public.fee_discounts;
create policy fee_discounts_select on public.fee_discounts for select to authenticated
  using (public.a4_fee_is_member(institute_id));
drop policy if exists fee_discount_structures_select on public.fee_discount_structures;
create policy fee_discount_structures_select on public.fee_discount_structures for select to authenticated
  using (exists (select 1 from public.fee_discounts d where d.id = discount_id));

drop policy if exists fee_assignments_select on public.fee_assignments;
create policy fee_assignments_select on public.fee_assignments for select to authenticated
  using (public.a4_is_inst_admin(institute_id) or public.a4_can_view_student(student_id));
drop policy if exists fee_installments_select on public.fee_installments;
create policy fee_installments_select on public.fee_installments for select to authenticated
  using (public.a4_is_inst_admin(institute_id) or public.a4_can_view_student(student_id));
drop policy if exists fee_payments_select on public.fee_payments;
create policy fee_payments_select on public.fee_payments for select to authenticated
  using (public.a4_is_inst_admin(institute_id) or public.a4_can_view_student(student_id));
drop policy if exists fee_payment_allocations_select on public.fee_payment_allocations;
create policy fee_payment_allocations_select on public.fee_payment_allocations for select to authenticated
  using (exists (select 1 from public.fee_payments p where p.id = payment_id));
drop policy if exists fee_payment_reversals_select on public.fee_payment_reversals;
create policy fee_payment_reversals_select on public.fee_payment_reversals for select to authenticated
  using (exists (select 1 from public.fee_payments p where p.id = payment_id));
drop policy if exists fee_waivers_select on public.fee_waivers;
create policy fee_waivers_select on public.fee_waivers for select to authenticated
  using (public.a4_is_inst_admin(institute_id) or public.a4_can_view_student(student_id));
drop policy if exists fee_reminders_select on public.fee_reminders;
create policy fee_reminders_select on public.fee_reminders for select to authenticated
  using (public.a4_is_inst_admin(institute_id) or public.a4_can_view_student(student_id));
-- fee_receipt_counters: no policy = no client access

-- ════════════════════════════════════════════════════════════════════
-- Installment generation (internal)
-- ════════════════════════════════════════════════════════════════════
-- Creates every period of the assignment that has STARTED by p_until and doesn't exist yet. Amounts are
-- snapshotted now: base = custom_amount or the fee's amount, discount = the assignment's discount if it is
-- still active and still linked to this fee. Returns how many installments were created.
create or replace function public.fee_generate_installments(p_assignment_id uuid, p_until date) returns int
language plpgsql security definer set search_path = public as $$
declare
  a fee_assignments; s fee_structures; d fee_discounts;
  v_ay_start date; v_step int; v_start date; v_end date; v_due date; v_label text;
  v_base numeric; v_disc numeric; v_n int := 0; v_rows int; k int;
begin
  select * into a from fee_assignments where id = p_assignment_id;
  if a.id is null or not a.is_active then return 0; end if;
  select * into s from fee_structures where id = a.fee_structure_id;
  if not s.is_active then return 0; end if;

  v_base := coalesce(a.custom_amount, s.amount);
  v_disc := 0;
  if a.discount_id is not null then
    select dd.* into d from fee_discounts dd
    where dd.id = a.discount_id and dd.is_active
      and exists (select 1 from fee_discount_structures x where x.discount_id = dd.id and x.fee_structure_id = s.id);
    if d.id is not null then
      v_disc := case d.discount_type when 'percentage' then round(v_base * d.value / 100, 2) else least(d.value, v_base) end;
    end if;
  end if;

  v_ay_start := fee_academic_year_start(s.academic_year);
  if s.fee_type = 'one_time' then
    if a.effective_from <= p_until then
      insert into fee_installments (student_fee_assignment_id, institute_id, student_id, installment_label, due_date,
                                    base_amount, discount_amount)
      values (a.id, a.institute_id, a.student_id, s.name, a.effective_from, v_base, v_disc)
      on conflict (student_fee_assignment_id, installment_label) do nothing;
      get diagnostics v_rows = row_count;
      v_n := v_rows;
    end if;
    return v_n;
  end if;

  v_step := case s.recurrence when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 else 12 end;
  for k in 0 .. (12 / v_step) - 1 loop
    v_start := (v_ay_start + make_interval(months => k * v_step))::date;
    v_end := (v_start + make_interval(months => v_step) - interval '1 day')::date;
    continue when v_end < a.effective_from;                                   -- over before the student joined
    exit when v_start > p_until;                                               -- not started yet
    exit when a.effective_until is not null and v_start > a.effective_until;   -- after the assignment ended
    v_due := greatest(make_date(extract(year from v_start)::int, extract(month from v_start)::int, s.due_day),
                      a.effective_from);
    v_label := case s.recurrence
      when 'monthly' then to_char(v_start, 'FMMonth YYYY')
      when 'quarterly' then 'Q' || (k + 1) || ' ' || s.academic_year
      when 'half_yearly' then 'H' || (k + 1) || ' ' || s.academic_year
      else s.academic_year end;
    insert into fee_installments (student_fee_assignment_id, institute_id, student_id, installment_label, due_date,
                                  base_amount, discount_amount)
    values (a.id, a.institute_id, a.student_id, v_label, v_due, v_base, v_disc)
    on conflict (student_fee_assignment_id, installment_label) do nothing;
    get diagnostics v_rows = row_count;
    v_n := v_n + v_rows;
  end loop;
  return v_n;
end $$;

-- every active assignment of one institute, up to today (the cron of session 5 calls this per institute)
create or replace function public.fee_generate_institute_installments(p_institute_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r record;
begin
  for r in select id from fee_assignments where institute_id = p_institute_id and is_active loop
    v_n := v_n + public.fee_generate_installments(r.id, public.fee_today());
  end loop;
  return v_n;
end $$;

-- client: the fee dashboard calls this on open until the cron exists (idempotent, admin only)
create or replace function public.fee_generate_for_institute(p_institute_id uuid) returns int
language plpgsql security definer set search_path = public as $$
begin
  perform public.a4_fee_require_admin(p_institute_id);
  return public.fee_generate_institute_installments(p_institute_id);
end $$;

-- one-time late fee on overdue unpaid installments (internal; the cron of session 5 calls it daily).
-- Idempotent: only rows with late_fee_applied = 0 are touched.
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

-- ════════════════════════════════════════════════════════════════════
-- Fee structures + discounts (admin)
-- ════════════════════════════════════════════════════════════════════
-- p_id null = create. Changing the amount / due day / late fee changes only installments created later.
-- Type, recurrence and academic year are locked once an installment exists.
create or replace function public.fee_save_structure(
  p_institute_id uuid, p_id uuid, p_name text, p_fee_type text, p_recurrence text, p_amount numeric,
  p_academic_year text, p_due_day int, p_late_fee_amount numeric, p_late_fee_after_days int, p_department_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_inst uuid; v_id uuid; v_old fee_structures; v_existing int;
begin
  if p_id is null then
    v_inst := p_institute_id;
  else
    select * into v_old from fee_structures where id = p_id;
    if v_old.id is null then raise exception 'Fee not found' using errcode = 'P0002'; end if;
    v_inst := v_old.institute_id;
  end if;
  perform public.a4_fee_require_admin(v_inst);

  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Fee name must be 1–80 characters' using errcode = '22023';
  end if;
  if p_fee_type not in ('recurring', 'one_time') then
    raise exception 'Fee type must be recurring or one_time' using errcode = '22023';
  end if;
  if p_fee_type = 'recurring' and coalesce(p_recurrence, '') not in ('monthly', 'quarterly', 'half_yearly', 'yearly') then
    raise exception 'Choose monthly, quarterly, half-yearly or yearly' using errcode = '22023';
  end if;
  perform public.a4_fee_check_amount(p_amount, 'Fee amount');
  perform public.a4_fee_check_amount(coalesce(p_late_fee_amount, 0), 'Late fee', true);
  if not public.fee_valid_academic_year(coalesce(p_academic_year, '')) then
    raise exception 'Academic year must look like 2026-27' using errcode = '22023';
  end if;
  if coalesce(p_due_day, 10) not between 1 and 28 then
    raise exception 'Due day must be between 1 and 28' using errcode = '22023';
  end if;
  if coalesce(p_late_fee_after_days, 0) not between 0 and 365 then
    raise exception 'Grace period must be 0–365 days' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_department_ids, '{}'::uuid[])) x(dept)
             where not exists (select 1 from departments d where d.id = x.dept and d.institute_id = v_inst)) then
    raise exception 'A selected class is not in this institute' using errcode = '22023';
  end if;

  begin
    if p_id is null then
      insert into fee_structures (institute_id, name, fee_type, recurrence, amount, academic_year, due_day,
                                  late_fee_amount, late_fee_after_days, created_by)
      values (v_inst, btrim(p_name), p_fee_type, case when p_fee_type = 'recurring' then p_recurrence end, p_amount,
              p_academic_year, coalesce(p_due_day, 10), coalesce(p_late_fee_amount, 0), coalesce(p_late_fee_after_days, 0),
              auth.uid())
      returning id into v_id;
    else
      v_id := p_id;
      if (v_old.fee_type, v_old.recurrence, v_old.academic_year)
           is distinct from (p_fee_type, case when p_fee_type = 'recurring' then p_recurrence end, p_academic_year)
         and exists (select 1 from fee_installments i join fee_assignments a on a.id = i.student_fee_assignment_id
                     where a.fee_structure_id = p_id) then
        raise exception 'Type, repeat and academic year can''t change after installments exist — create a new fee instead'
          using errcode = '22023';
      end if;
      update fee_structures set name = btrim(p_name), fee_type = p_fee_type,
        recurrence = case when p_fee_type = 'recurring' then p_recurrence end, amount = p_amount,
        academic_year = p_academic_year, due_day = coalesce(p_due_day, 10),
        late_fee_amount = coalesce(p_late_fee_amount, 0), late_fee_after_days = coalesce(p_late_fee_after_days, 0),
        updated_at = now()
      where id = p_id;
    end if;
  exception when unique_violation then
    raise exception 'A fee named "%" already exists for %', btrim(p_name), p_academic_year using errcode = '23505';
  end;

  delete from fee_structure_classes where fee_structure_id = v_id
    and department_id <> all (coalesce(p_department_ids, '{}'::uuid[]));
  insert into fee_structure_classes (fee_structure_id, department_id)
  select v_id, x.dept from unnest(coalesce(p_department_ids, '{}'::uuid[])) x(dept)
  on conflict (fee_structure_id, department_id) do nothing;

  select count(*) into v_existing from fee_installments i join fee_assignments a on a.id = i.student_fee_assignment_id
  where a.fee_structure_id = v_id;
  return jsonb_build_object('id', v_id, 'existing_installments', v_existing);
end $$;

-- for the "this changes future months only — X existing installments won't change" dialog
create or replace function public.fee_structure_impact(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_inst uuid;
begin
  select institute_id into v_inst from fee_structures where id = p_id;
  if v_inst is null then raise exception 'Fee not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(v_inst);
  return jsonb_build_object(
    'existing_installments', (select count(*) from fee_installments i join fee_assignments a on a.id = i.student_fee_assignment_id
                              where a.fee_structure_id = p_id),
    'active_students', (select count(*) from fee_assignments where fee_structure_id = p_id and is_active));
end $$;

create or replace function public.fee_set_structure_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_inst uuid;
begin
  select institute_id into v_inst from fee_structures where id = p_id;
  if v_inst is null then raise exception 'Fee not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(v_inst);
  update fee_structures set is_active = coalesce(p_active, false), updated_at = now() where id = p_id;
end $$;

create or replace function public.fee_save_discount(
  p_institute_id uuid, p_id uuid, p_name text, p_discount_type text, p_value numeric, p_structure_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_inst uuid; v_id uuid;
begin
  if p_id is null then v_inst := p_institute_id;
  else
    select institute_id into v_inst from fee_discounts where id = p_id;
    if v_inst is null then raise exception 'Discount not found' using errcode = 'P0002'; end if;
  end if;
  perform public.a4_fee_require_admin(v_inst);
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Discount name must be 1–80 characters' using errcode = '22023';
  end if;
  if p_discount_type not in ('percentage', 'fixed_amount') then
    raise exception 'Discount type must be percentage or fixed_amount' using errcode = '22023';
  end if;
  perform public.a4_fee_check_amount(p_value, 'Discount');
  if p_discount_type = 'percentage' and p_value > 100 then
    raise exception 'A percentage discount can be at most 100%%' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_structure_ids, '{}'::uuid[])) x(sid)
             where not exists (select 1 from fee_structures s where s.id = x.sid and s.institute_id = v_inst)) then
    raise exception 'A selected fee is not in this institute' using errcode = '22023';
  end if;

  if p_id is null then
    insert into fee_discounts (institute_id, name, discount_type, value)
    values (v_inst, btrim(p_name), p_discount_type, p_value) returning id into v_id;
  else
    v_id := p_id;
    update fee_discounts set name = btrim(p_name), discount_type = p_discount_type, value = p_value, updated_at = now()
    where id = p_id;
  end if;
  delete from fee_discount_structures where discount_id = v_id
    and fee_structure_id <> all (coalesce(p_structure_ids, '{}'::uuid[]));
  insert into fee_discount_structures (discount_id, fee_structure_id)
  select v_id, x.sid from unnest(coalesce(p_structure_ids, '{}'::uuid[])) x(sid)
  on conflict (discount_id, fee_structure_id) do nothing;
  return v_id;
end $$;

create or replace function public.fee_set_discount_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_inst uuid;
begin
  select institute_id into v_inst from fee_discounts where id = p_id;
  if v_inst is null then raise exception 'Discount not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(v_inst);
  update fee_discounts set is_active = coalesce(p_active, false), updated_at = now() where id = p_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Assigning fees to students (admin)
-- ════════════════════════════════════════════════════════════════════
-- Internal: checks the discount fits this fee and amount; raises a friendly error otherwise.
create or replace function public.a4_fee_check_discount(p_structure fee_structures, p_discount_id uuid, p_custom_amount numeric)
returns void language plpgsql stable security definer set search_path = public as $$
declare d fee_discounts;
begin
  if p_discount_id is null then return; end if;
  select * into d from fee_discounts where id = p_discount_id;
  if d.id is null or d.institute_id <> p_structure.institute_id or not d.is_active then
    raise exception 'Discount not found in this institute' using errcode = '22023';
  end if;
  if not exists (select 1 from fee_discount_structures x where x.discount_id = d.id and x.fee_structure_id = p_structure.id) then
    raise exception 'Discount "%" doesn''t apply to "%"', d.name, p_structure.name using errcode = '22023';
  end if;
  if d.discount_type = 'fixed_amount' and d.value > coalesce(p_custom_amount, p_structure.amount) then
    raise exception 'Discount ₹% is more than the fee ₹%', d.value, coalesce(p_custom_amount, p_structure.amount)
      using errcode = '22023';
  end if;
end $$;

-- Assigns one fee to many students and creates their installments up to today. Rejects the whole call if
-- any student already has this fee active (the class flow previews first and sends only new students).
create or replace function public.fee_assign_students(
  p_structure_id uuid, p_student_ids uuid[], p_effective_from date default null,
  p_discount_id uuid default null, p_custom_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s fee_structures; v_from date; v_ids uuid[]; v_bad int; v_dupes text; v_created int := 0; r record;
begin
  select * into s from fee_structures where id = p_structure_id;
  if s.id is null then raise exception 'Fee not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(s.institute_id);
  if not s.is_active then raise exception 'This fee is switched off' using errcode = '22023'; end if;

  select array_agg(distinct x) into v_ids from unnest(coalesce(p_student_ids, '{}'::uuid[])) x where x is not null;
  if v_ids is null then raise exception 'Choose at least one student' using errcode = '22023'; end if;
  if cardinality(v_ids) > 500 then raise exception 'At most 500 students at a time' using errcode = '22023'; end if;
  select count(*) into v_bad from unnest(v_ids) x(sid)
  where not exists (select 1 from students st where st.id = x.sid and st.institute_id = s.institute_id
                      and coalesce(st.is_active, true));
  if v_bad > 0 then
    raise exception '% student(s) are not active students of this institute', v_bad using errcode = '22023';
  end if;
  if p_custom_amount is not null then perform public.a4_fee_check_amount(p_custom_amount, 'Custom amount'); end if;
  perform public.a4_fee_check_discount(s, p_discount_id, p_custom_amount);

  v_from := coalesce(p_effective_from, greatest(public.fee_today(), fee_academic_year_start(s.academic_year)));
  if v_from > (fee_academic_year_start(s.academic_year) + interval '1 year' - interval '1 day')::date then
    raise exception 'The start date is after academic year %', s.academic_year using errcode = '22023';
  end if;

  select string_agg(st.name, ', ' order by st.name) into v_dupes
  from (select st.name from fee_assignments fa join students st on st.id = fa.student_id
        where fa.fee_structure_id = s.id and fa.is_active and fa.student_id = any (v_ids)
        order by st.name limit 5) st;
  if v_dupes is not null then
    raise exception '"%" is already assigned to: %', s.name, v_dupes using errcode = '23505';
  end if;

  begin
    for r in
      insert into fee_assignments (institute_id, student_id, fee_structure_id, discount_id, custom_amount, effective_from, created_by)
      select s.institute_id, x, s.id, p_discount_id, p_custom_amount, v_from, auth.uid() from unnest(v_ids) x
      returning id
    loop
      v_created := v_created + public.fee_generate_installments(r.id, public.fee_today());
    end loop;
  exception when unique_violation then
    raise exception '"%" was just assigned to one of these students by someone else — refresh and try again', s.name
      using errcode = '23505';
  end;

  insert into fee_structure_classes (fee_structure_id, department_id)
  select distinct s.id, st.department_id from students st
  where st.id = any (v_ids) and st.department_id is not null
  on conflict (fee_structure_id, department_id) do nothing;

  return jsonb_build_object('assigned', cardinality(v_ids), 'installments_created', v_created, 'effective_from', v_from);
end $$;

-- Who a class-wide assignment would touch: active students of the class, split into new / already assigned.
create or replace function public.fee_assign_class_preview(p_structure_id uuid, p_department_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s fee_structures;
begin
  select * into s from fee_structures where id = p_structure_id;
  if s.id is null then raise exception 'Fee not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(s.institute_id);
  if not exists (select 1 from departments d where d.id = p_department_id and d.institute_id = s.institute_id) then
    raise exception 'Class not found in this institute' using errcode = '22023';
  end if;
  return (
    with st as (
      select st.id, st.name, st.roll_no,
             exists (select 1 from fee_assignments fa where fa.student_id = st.id and fa.fee_structure_id = s.id and fa.is_active) as has_fee
      from students st
      where st.department_id = p_department_id and st.institute_id = s.institute_id and coalesce(st.is_active, true))
    select jsonb_build_object(
      'to_assign', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'roll_no', roll_no) order by name) filter (where not has_fee), '[]'),
      'already_assigned', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'roll_no', roll_no) order by name) filter (where has_fee), '[]'),
      'to_assign_count', count(*) filter (where not has_fee),
      'already_count', count(*) filter (where has_fee))
    from st);
end $$;

create or replace function public.fee_assign_class(
  p_structure_id uuid, p_department_id uuid, p_effective_from date default null, p_discount_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_preview jsonb; v_ids uuid[];
begin
  v_preview := public.fee_assign_class_preview(p_structure_id, p_department_id);
  select array_agg((e->>'id')::uuid) into v_ids from jsonb_array_elements(v_preview->'to_assign') e;
  insert into fee_structure_classes (fee_structure_id, department_id) values (p_structure_id, p_department_id)
  on conflict (fee_structure_id, department_id) do nothing;
  if v_ids is null then
    return jsonb_build_object('assigned', 0, 'installments_created', 0, 'already_count', v_preview->'already_count');
  end if;
  return public.fee_assign_students(p_structure_id, v_ids, p_effective_from, p_discount_id, null)
         || jsonb_build_object('already_count', v_preview->'already_count');
end $$;

-- Sets discount / custom amount / end date. Only installments created after this use the new values.
create or replace function public.fee_update_assignment(
  p_id uuid, p_discount_id uuid, p_custom_amount numeric, p_effective_until date)
returns void language plpgsql security definer set search_path = public as $$
declare a fee_assignments; s fee_structures;
begin
  select * into a from fee_assignments where id = p_id;
  if a.id is null then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(a.institute_id);
  select * into s from fee_structures where id = a.fee_structure_id;
  if p_custom_amount is not null then perform public.a4_fee_check_amount(p_custom_amount, 'Custom amount'); end if;
  perform public.a4_fee_check_discount(s, p_discount_id, p_custom_amount);
  if p_effective_until is not null and p_effective_until < a.effective_from then
    raise exception 'The end date is before the start date' using errcode = '22023';
  end if;
  update fee_assignments set discount_id = p_discount_id, custom_amount = p_custom_amount,
    effective_until = p_effective_until where id = p_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Payments
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_payment_json(p_payment_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'receipt_number', p.receipt_number, 'student_id', p.student_id, 'student_name', st.name,
    'total_amount', p.total_amount, 'payment_date', p.payment_date, 'payment_mode', p.payment_mode,
    'reference_number', p.reference_number, 'remarks', p.remarks, 'received_by', p.received_by,
    'academic_year', p.academic_year, 'is_reversed', p.is_reversed, 'created_at', p.created_at,
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object('fee_installment_id', a.fee_installment_id, 'fee_name', v.fee_name,
                                          'installment_label', v.installment_label, 'amount', a.amount,
                                          'outstanding', v.outstanding) order by v.due_date, v.fee_name)
      from fee_payment_allocations a join fee_installment_status v on v.id = a.fee_installment_id
      where a.payment_id = p.id), '[]'::jsonb))
  from fee_payments p join students st on st.id = p.student_id
  where p.id = p_payment_id $$;

-- Records one offline payment split across installments of ONE student. Admin / owner, or staff who can see
-- the student. Everything is checked under row locks, so two people recording at once can't over-allocate.
-- p_idempotency_key: the same key within 24 h returns the first payment (with "duplicate": true).
create or replace function public.fee_record_payment(
  p_student_id uuid, p_total_amount numeric, p_payment_date date, p_payment_mode text,
  p_reference_number text, p_remarks text, p_allocations jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  st students; v_existing fee_payments; v_ids uuid[] := '{}'; v_amounts numeric[] := '{}';
  v_el jsonb; v_iid uuid; v_amt numeric; v_sum numeric := 0; i int;
  v_inst fee_installments; v_pending numeric; v_label text; v_locked int;
  v_ay text; v_no int; v_prefix text; v_receipt text; v_payment uuid; v_key text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into st from students where id = p_student_id;
  if st.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if not (public.a4_is_inst_admin(st.institute_id) or public.a4_can_view_student(st.id)) then
    raise exception 'You can record payments only for your own students' using errcode = '42501';
  end if;

  v_key := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  if v_key is not null then
    if char_length(v_key) not between 8 and 100 then
      raise exception 'Idempotency key must be 8–100 characters' using errcode = '22023';
    end if;
    select * into v_existing from fee_payments where institute_id = st.institute_id and idempotency_key = v_key;
    if v_existing.id is not null then
      if v_existing.student_id <> st.id or v_existing.created_at < now() - interval '24 hours' then
        raise exception 'This request key was already used for another payment' using errcode = '22023';
      end if;
      return public.fee_payment_json(v_existing.id) || jsonb_build_object('duplicate', true);
    end if;
  end if;

  perform public.a4_fee_check_amount(p_total_amount, 'Payment amount');
  if p_payment_mode is null or p_payment_mode not in ('cash', 'upi', 'cheque', 'bank_transfer', 'other') then
    raise exception 'Payment mode must be cash, upi, cheque, bank_transfer or other' using errcode = '22023';
  end if;
  if p_payment_date is null then raise exception 'Payment date is required' using errcode = '22023'; end if;
  if p_payment_date > public.fee_today() then
    raise exception 'Payment date can''t be in the future' using errcode = '22023';
  end if;
  if p_payment_date < date '2000-01-01' then raise exception 'Payment date is too old' using errcode = '22023'; end if;
  if char_length(coalesce(p_reference_number, '')) > 80 then
    raise exception 'Reference number is too long (80 max)' using errcode = '22023';
  end if;
  if char_length(coalesce(p_remarks, '')) > 500 then raise exception 'Remarks are too long (500 max)' using errcode = '22023'; end if;

  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' or jsonb_array_length(p_allocations) = 0 then
    raise exception 'Choose at least one installment' using errcode = '22023';
  end if;
  if jsonb_array_length(p_allocations) > 60 then raise exception 'Too many installments in one payment' using errcode = '22023'; end if;
  for v_el in select value from jsonb_array_elements(p_allocations) loop
    begin
      v_iid := (v_el->>'fee_installment_id')::uuid;
      v_amt := (v_el->>'amount')::numeric;
    exception when others then
      raise exception 'Each installment needs fee_installment_id and amount' using errcode = '22023';
    end;
    if v_iid is null then raise exception 'Each installment needs fee_installment_id and amount' using errcode = '22023'; end if;
    perform public.a4_fee_check_amount(v_amt, 'Each installment amount');
    if v_iid = any (v_ids) then raise exception 'The same installment is listed twice' using errcode = '22023'; end if;
    v_ids := v_ids || v_iid;
    v_amounts := v_amounts || v_amt;
    v_sum := v_sum + v_amt;
  end loop;
  if v_sum <> p_total_amount then
    raise exception 'Installments add up to ₹% but the payment is ₹%', v_sum, p_total_amount using errcode = '22023';
  end if;

  -- lock in a fixed order (no deadlock between two payments touching the same installments)
  select count(*) into v_locked
  from (select 1 from fee_installments where id = any (v_ids) order by id for update) locked;
  if v_locked <> cardinality(v_ids) then raise exception 'Installment not found' using errcode = 'P0002'; end if;
  for i in 1 .. cardinality(v_ids) loop
    select * into v_inst from fee_installments where id = v_ids[i];
    if v_inst.student_id <> st.id or v_inst.institute_id <> st.institute_id then
      raise exception 'An installment belongs to another student' using errcode = '22023';
    end if;
    v_pending := v_inst.net_amount - v_inst.waived_amount - public.a4_fee_installment_paid(v_inst.id);
    if v_amounts[i] > v_pending then
      select s.name || ' — ' || v_inst.installment_label into v_label
      from fee_assignments a join fee_structures s on s.id = a.fee_structure_id where a.id = v_inst.student_fee_assignment_id;
      raise exception '%: only ₹% is pending, ₹% can''t be recorded', v_label, greatest(v_pending, 0), v_amounts[i]
        using errcode = '22023';
    end if;
  end loop;

  v_ay := public.fee_academic_year_of(p_payment_date);
  select upper(left(regexp_replace(coalesce(name, ''), '[^A-Za-z]', '', 'g'), 3)) into v_prefix
  from institutes where id = st.institute_id;
  if char_length(coalesce(v_prefix, '')) < 2 then v_prefix := 'RCT'; end if;

  begin
    insert into fee_receipt_counters (institute_id, academic_year, last_no) values (st.institute_id, v_ay, 1)
    on conflict (institute_id, academic_year) do update set last_no = fee_receipt_counters.last_no + 1
    returning last_no into v_no;
    v_receipt := v_prefix || '-' || left(v_ay, 4) || '-' || lpad(v_no::text, 6, '0');

    insert into fee_payments (institute_id, student_id, total_amount, payment_date, payment_mode, reference_number,
                              remarks, received_by, receipt_number, academic_year, idempotency_key)
    values (st.institute_id, st.id, p_total_amount, p_payment_date, p_payment_mode,
            nullif(btrim(coalesce(p_reference_number, '')), ''), nullif(btrim(coalesce(p_remarks, '')), ''),
            auth.uid(), v_receipt, v_ay, v_key)
    returning id into v_payment;
  exception when unique_violation then
    -- the same key sent twice at the same moment: the other call won — hand back its payment
    if v_key is not null then
      select * into v_existing from fee_payments where institute_id = st.institute_id and idempotency_key = v_key;
      if v_existing.id is not null and v_existing.student_id = st.id then
        return public.fee_payment_json(v_existing.id) || jsonb_build_object('duplicate', true);
      end if;
    end if;
    raise;
  end;

  insert into fee_payment_allocations (payment_id, fee_installment_id, amount)
  select v_payment, v_ids[g.n], v_amounts[g.n] from generate_subscripts(v_ids, 1) g(n);

  return public.fee_payment_json(v_payment) || jsonb_build_object('duplicate', false);
end $$;

-- Reverses a payment (admin / owner). The payment and its allocations stay; balances recompute because
-- reversed payments don't count. The "reversed" WhatsApp note to the parent comes in session 4.
create or replace function public.fee_reverse_payment(p_payment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p fee_payments;
begin
  select * into p from fee_payments where id = p_payment_id for update;
  if p.id is null then raise exception 'Payment not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(p.institute_id);
  if p.is_reversed then raise exception 'Receipt % is already reversed', p.receipt_number using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'Write why this payment is reversed (3–500 characters)' using errcode = '22023';
  end if;
  insert into fee_payment_reversals (payment_id, reason, reversed_by) values (p.id, btrim(p_reason), auth.uid());
  update fee_payments set is_reversed = true where id = p.id;
  return public.fee_payment_json(p.id);
end $$;

-- Waives part or all of what is still pending on one installment (admin / owner). Logged in fee_waivers.
create or replace function public.fee_waive_installment(p_installment_id uuid, p_amount numeric, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_inst fee_installments; v_pending numeric;
begin
  select * into v_inst from fee_installments where id = p_installment_id for update;
  if v_inst.id is null then raise exception 'Installment not found' using errcode = 'P0002'; end if;
  perform public.a4_fee_require_admin(v_inst.institute_id);
  perform public.a4_fee_check_amount(p_amount, 'Waiver amount');
  if char_length(coalesce(p_reason, '')) > 500 then raise exception 'Reason is too long (500 max)' using errcode = '22023'; end if;
  v_pending := v_inst.net_amount - v_inst.waived_amount - public.a4_fee_installment_paid(v_inst.id);
  if p_amount > v_pending then
    raise exception 'Only ₹% is pending on %, ₹% can''t be waived', greatest(v_pending, 0), v_inst.installment_label, p_amount
      using errcode = '22023';
  end if;
  update fee_installments set waived_amount = waived_amount + p_amount where id = v_inst.id;
  insert into fee_waivers (fee_installment_id, institute_id, student_id, amount, reason, waived_by)
  values (v_inst.id, v_inst.institute_id, v_inst.student_id, p_amount, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid());
  return (select to_jsonb(v) from fee_installment_status v where v.id = v_inst.id);
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Grants: internal helpers closed to clients; client RPCs for signed-in users only
-- ════════════════════════════════════════════════════════════════════
revoke execute on function public.a4_fee_is_member(uuid) from public, anon;
grant execute on function public.a4_fee_is_member(uuid) to authenticated;  -- used inside RLS policies
revoke execute on function public.a4_fee_require_admin(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_installment_paid(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_check_discount(public.fee_structures, uuid, numeric) from public, anon, authenticated;
revoke execute on function public.fee_generate_installments(uuid, date) from public, anon, authenticated;
revoke execute on function public.fee_generate_institute_installments(uuid) from public, anon, authenticated;
revoke execute on function public.fee_apply_late_fees() from public, anon, authenticated;
revoke execute on function public.fee_payment_json(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_payments_immutable() from public, anon, authenticated;
revoke execute on function public.a4_fee_append_only() from public, anon, authenticated;
revoke execute on function public.a4_fee_installments_guard() from public, anon, authenticated;
revoke execute on function public.a4_fee_check_payment_balanced() from public, anon, authenticated;
revoke execute on function public.a4_fee_check_installment_cap() from public, anon, authenticated;

revoke execute on function public.fee_generate_for_institute(uuid) from public, anon;
revoke execute on function public.fee_save_structure(uuid, uuid, text, text, text, numeric, text, int, numeric, int, uuid[]) from public, anon;
revoke execute on function public.fee_structure_impact(uuid) from public, anon;
revoke execute on function public.fee_set_structure_active(uuid, boolean) from public, anon;
revoke execute on function public.fee_save_discount(uuid, uuid, text, text, numeric, uuid[]) from public, anon;
revoke execute on function public.fee_set_discount_active(uuid, boolean) from public, anon;
revoke execute on function public.fee_assign_students(uuid, uuid[], date, uuid, numeric) from public, anon;
revoke execute on function public.fee_assign_class_preview(uuid, uuid) from public, anon;
revoke execute on function public.fee_assign_class(uuid, uuid, date, uuid) from public, anon;
revoke execute on function public.fee_update_assignment(uuid, uuid, numeric, date) from public, anon;
revoke execute on function public.fee_record_payment(uuid, numeric, date, text, text, text, jsonb, text) from public, anon;
revoke execute on function public.fee_reverse_payment(uuid, text) from public, anon;
revoke execute on function public.fee_waive_installment(uuid, numeric, text) from public, anon;

grant execute on function public.fee_generate_for_institute(uuid) to authenticated;
grant execute on function public.fee_save_structure(uuid, uuid, text, text, text, numeric, text, int, numeric, int, uuid[]) to authenticated;
grant execute on function public.fee_structure_impact(uuid) to authenticated;
grant execute on function public.fee_set_structure_active(uuid, boolean) to authenticated;
grant execute on function public.fee_save_discount(uuid, uuid, text, text, numeric, uuid[]) to authenticated;
grant execute on function public.fee_set_discount_active(uuid, boolean) to authenticated;
grant execute on function public.fee_assign_students(uuid, uuid[], date, uuid, numeric) to authenticated;
grant execute on function public.fee_assign_class_preview(uuid, uuid) to authenticated;
grant execute on function public.fee_assign_class(uuid, uuid, date, uuid) to authenticated;
grant execute on function public.fee_update_assignment(uuid, uuid, numeric, date) to authenticated;
grant execute on function public.fee_record_payment(uuid, numeric, date, text, text, text, jsonb, text) to authenticated;
grant execute on function public.fee_reverse_payment(uuid, text) to authenticated;
grant execute on function public.fee_waive_installment(uuid, numeric, text) to authenticated;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (run after the migration; every value should be true)
-- ════════════════════════════════════════════════════════════════════
-- select
--   (select bool_and(relrowsecurity) from pg_class where relname like 'fee\_%' and relkind = 'r')          as rls_on_all_fee_tables,
--   (select count(*) = 12 from pg_class where relname like 'fee\_%' and relkind = 'r'
--      and relnamespace = 'public'::regnamespace)                                                          as twelve_tables,
--   not has_table_privilege('anon', 'public.fee_payments', 'select')                                       as anon_no_read,
--   not has_table_privilege('authenticated', 'public.fee_payments', 'insert')                              as no_direct_insert,
--   not has_table_privilege('authenticated', 'public.fee_receipt_counters', 'select')                      as counters_closed,
--   not has_function_privilege('anon', 'public.fee_record_payment(uuid,numeric,date,text,text,text,jsonb,text)', 'execute') as anon_no_rpc,
--   has_function_privilege('authenticated', 'public.fee_record_payment(uuid,numeric,date,text,text,text,jsonb,text)', 'execute') as staff_rpc,
--   not has_function_privilege('authenticated', 'public.fee_apply_late_fees()', 'execute')                 as late_fee_job_internal,
--   not has_function_privilege('authenticated', 'public.fee_generate_installments(uuid,date)', 'execute')  as generator_internal;

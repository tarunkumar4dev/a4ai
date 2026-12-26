-- 73_demo_bookings.sql — demo requests from /contact ("Book a demo"). Human runs it. Safe to re-run.
-- Rollback: 73_demo_bookings_rollback.sql
--
-- Written only by the Edge Function book-demo (service role); visitors have no access to the table at all.
-- One demo per time slot (unique index), so two visitors can't take the same time.
--   Free a slot again:   update demo_bookings set status = 'cancelled' where id = '…';
--   Block a time:        insert into demo_bookings (name, slot_at) values ('Blocked', '2027-01-04 16:00+05:30');
--   Mail didn't go out:  select * from demo_bookings where mail_sent_at is null and email is not null order by created_at desc;

begin;

create table if not exists public.demo_bookings (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  slot_at           timestamptz,                      -- null = "contact me first", no fixed time
  status            text not null default 'booked' check (status in ('booked', 'done', 'cancelled')),
  name              text not null,
  email             text,
  phone             text,
  organization      text,
  organization_type text,
  student_count     integer,
  topics            text[] not null default '{}',
  message           text,
  ip                text,
  user_agent        text,
  mail_sent_at      timestamptz,
  mail_error        text,
  confirm_sent_at   timestamptz,                      -- the visitor's own confirmation mail
  confirm_error     text
);
alter table public.demo_bookings add column if not exists confirm_sent_at timestamptz;  -- if an earlier version of this file was run
alter table public.demo_bookings add column if not exists confirm_error text;
create unique index if not exists demo_bookings_one_per_slot on public.demo_bookings (slot_at)
  where slot_at is not null and status <> 'cancelled';
create index if not exists demo_bookings_email on public.demo_bookings (email, created_at);
create index if not exists demo_bookings_ip on public.demo_bookings (ip, created_at);

alter table public.demo_bookings enable row level security;   -- no policies: Supabase dashboard + the function only
revoke all on public.demo_bookings from public, anon, authenticated;
grant select, insert, update on public.demo_bookings to service_role;

commit;

-- ════════ VERIFY (run after; every column must be true) ════════
-- select (select relrowsecurity from pg_class where oid = 'public.demo_bookings'::regclass)      as rls_on,
--        not has_table_privilege('anon', 'public.demo_bookings', 'select,insert,update,delete')          as anon_closed,
--        not has_table_privilege('authenticated', 'public.demo_bookings', 'select,insert,update,delete') as users_closed,
--        has_table_privilege('service_role', 'public.demo_bookings', 'insert')                   as function_can_write,
--        exists (select 1 from pg_indexes where indexname = 'demo_bookings_one_per_slot')        as one_per_slot;

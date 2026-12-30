-- Rollback of 73_demo_bookings.sql. DELETES every demo booking: export the table first if you need the leads.
drop table if exists public.demo_bookings;

-- 62_fee_notifications.sql — Fee Management S4: WhatsApp reminders / receipts through one outbox, receipt data +
-- links, the three cron jobs with a run log, and the owner's health panel. Needs 60 + 61.
-- Written 22 Dec 2026. Local test: supabase/tests/62_fee_notifications_test.py (pgserver, never live).
--
-- WHAT IS CHANGED OUTSIDE NEW OBJECTS (all additive; 60's money tables and RPCs are untouched):
--   fee_reminders (60): + message_id, + payment_id; triggered_by may also be 'receipt'.
--   fee_payments (60): + two AFTER triggers that only INSERT outbox rows (receipt at commit, note on reversal).
--     Both swallow their own errors — a notification can never block or undo a payment / reversal.
--
-- HOW MESSAGES LEAVE
--   Every WhatsApp message is one fee_messages row (the outbox). RPCs only write rows ('queued'); nothing is sent
--   inside a transaction. The edge function send-fee-whatsapp claims rows (fee_message_claim, SKIP LOCKED), sends
--   through the Meta Cloud API with approved templates (same provider + secrets as send-whatsapp-otp), and reports
--   back (fee_message_finish). It is woken by pg_net right after commit (a4_fee_dispatch_kick, no-op without
--   pg_net / vault secrets) and by pg_cron every minute; the app also calls it after a send. Retries: 2, after
--   1 min and 5 min, then 'failed' (visible in fee_health). 'delivered' needs Meta's status webhook to call
--   fee_message_status — until the backend webhook does that, rows stop at 'sent'.
-- LIMITS (server-side)
--   fee_reminders.dedup_key = {installment}:{YYYY-MM-DD IST}:{triggered_by} — the same installment is never reminded
--   twice a day by the same trigger. One reminder message per parent phone per day per institute (all their
--   children and dues in ONE message). At most 200 reminder messages per institute per day. Receipts, reversal
--   notes and the weekly summary don't count against these.
-- CRON (pg_cron, scheduled only if the extension is enabled — like 18): IST times
--   00:30 fee_cron_generate_installments · 08:00 fee_cron_apply_late_fees · Mon 09:00 fee_cron_weekly_owner_summary
--   every minute fee_cron_dispatch (stuck sends back to the queue + wake the sender). Each of the three logs a
--   fee_job_runs row; all are idempotent (60's unique installment label, late_fee_applied = 0 guard, weekly dedup key).
--
-- HOW TO RUN: whole file in the SQL editor, VERIFY block at the end, notify pgrst, 'reload schema';
--   Then (owner): vault secrets fee_whatsapp_url (the edge function URL) + fee_whatsapp_secret (= FEE_DISPATCH_SECRET
--   of the function), and the edge function's WhatsApp template secrets (see supabase/functions/send-fee-whatsapp).
-- Rollback: 62_fee_notifications_rollback.sql (drops the outbox, run log and links; reminders logged so far keep
--   their rows but lose message_id / payment_id).

begin;

-- ════════════════════════════════════════════════════════════════════
-- Tables
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.fee_job_runs (
  id            bigint generated always as identity primary key,
  job_name      text not null,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'running' check (status in ('running', 'success', 'failed', 'partial')),
  rows_affected int not null default 0,
  error_text    text,
  details       jsonb
);
create index if not exists fee_job_runs_job_started on public.fee_job_runs (job_name, started_at desc);

create table if not exists public.fee_messages (
  id                  uuid primary key default gen_random_uuid(),
  institute_id        uuid not null references public.institutes(id) on delete cascade,
  kind                text not null check (kind in ('reminder', 'receipt', 'reversal', 'weekly_summary')),
  to_phone            text not null check (to_phone ~ '^[0-9]{11,15}$'),
  student_id          uuid references public.students(id) on delete set null,
  payment_id          uuid references public.fee_payments(id) on delete restrict,
  payload             jsonb not null,           -- {template, params[], text}
  status              text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'failed', 'cancelled')),
  attempts            int not null default 0,
  next_attempt_at     timestamptz not null default now(),
  last_error          text,
  provider_message_id text unique,
  dedup_key           text not null unique,
  created_by          uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index if not exists fee_messages_due on public.fee_messages (next_attempt_at) where status = 'queued';
create index if not exists fee_messages_institute_day on public.fee_messages (institute_id, kind, created_at);
create index if not exists fee_messages_phone_day on public.fee_messages (to_phone, created_at) where kind = 'reminder';
create index if not exists fee_messages_payment on public.fee_messages (payment_id) where payment_id is not null;

alter table public.fee_reminders add column if not exists message_id uuid references public.fee_messages(id) on delete set null;
alter table public.fee_reminders add column if not exists payment_id uuid references public.fee_payments(id) on delete restrict;
alter table public.fee_reminders drop constraint if exists fee_reminders_triggered_by_check;
alter table public.fee_reminders add constraint fee_reminders_triggered_by_check
  check (triggered_by in ('auto', 'manual', 'agent_command', 'receipt'));
create index if not exists fee_reminders_message on public.fee_reminders (message_id);

-- opaque link a parent can open without signing in (the receipt in the WhatsApp message)
create table if not exists public.fee_receipt_links (
  -- 122 random bits, no pgcrypto (same as 52's parent_pdf_links)
  token      text primary key default translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/=', '-_'),
  payment_id uuid not null references public.fee_payments(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create index if not exists fee_receipt_links_payment on public.fee_receipt_links (payment_id);

alter table public.fee_job_runs enable row level security;
alter table public.fee_messages enable row level security;
alter table public.fee_receipt_links enable row level security;
revoke all on public.fee_job_runs, public.fee_messages, public.fee_receipt_links from public, anon, authenticated;
grant select on public.fee_messages to authenticated;
drop policy if exists fee_messages_select on public.fee_messages;
create policy fee_messages_select on public.fee_messages for select to authenticated
  using (public.a4_is_inst_admin(institute_id));
-- fee_job_runs / fee_receipt_links: no policy = no client access (fee_health / fee_receipt_* read them)

-- ════════════════════════════════════════════════════════════════════
-- Small helpers (internal)
-- ════════════════════════════════════════════════════════════════════
-- Indian numbers like the app's waPhone: 10 digits → 91 prefix; 0 + 10 digits → 91; 11–15 digits kept; else null
create or replace function public.a4_fee_norm_phone(p_raw text) returns text
language sql immutable set search_path = public as $$
  select case
    when d ~ '^[0-9]{10}$' then '91' || d
    when d ~ '^0[0-9]{10}$' then '91' || substr(d, 2)
    when d ~ '^[0-9]{11,15}$' then d
  end
  from (select regexp_replace(coalesce(p_raw, ''), '\D', '', 'g') as d) x $$;

-- "₹1,50,000" / "₹1,500.50" (Indian grouping, like formatINR in the app)
create or replace function public.a4_fee_inr(p_amount numeric) returns text
language plpgsql immutable set search_path = public as $$
declare a numeric := abs(round(coalesce(p_amount, 0), 2)); v_int text; v_dec text; v_head text;
begin
  v_int := trunc(a)::bigint::text;
  v_dec := lpad(round((a - trunc(a)) * 100)::int::text, 2, '0');
  if length(v_int) > 3 then
    v_head := regexp_replace(left(v_int, length(v_int) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g');
    v_int := v_head || ',' || right(v_int, 3);
  end if;
  return case when p_amount < 0 then '-' else '' end || '₹' || v_int || case when v_dec = '00' then '' else '.' || v_dec end;
end $$;

-- WhatsApp template parameters may not contain new lines / tabs / 4+ spaces
create or replace function public.a4_fee_wa_param(p_text text) returns text
language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(p_text, ''), '[\r\n\t]+', ' ', 'g'), ' {2,}', ' ', 'g')), 900) $$;

create or replace function public.a4_fee_day_start(p_day date) returns timestamptz
language sql stable set search_path = public as $$ select (p_day::timestamp at time zone 'Asia/Kolkata') $$;

-- wake the sender (pg_net + vault, like a4_checker_kick). A no-op without them: the minute cron or the app picks
-- the rows up. pg_net sends only after this transaction commits.
create or replace function public.a4_fee_dispatch_kick() returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') or to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;
  execute $q$select (select decrypted_secret from vault.decrypted_secrets where name = 'fee_whatsapp_url'),
                    (select decrypted_secret from vault.decrypted_secrets where name = 'fee_whatsapp_secret')$q$
    into v_url, v_secret;
  if v_url is null or v_secret is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 2000)'
    using v_url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'X-Job-Secret', v_secret);
exception when others then
  raise warning 'a4_fee_dispatch_kick: %', sqlerrm;   -- never break the caller
end $$;

create or replace function public.a4_fee_job_begin(p_job text) returns bigint
language sql volatile security definer set search_path = public as $$
  insert into fee_job_runs (job_name) values (p_job) returning id $$;

create or replace function public.a4_fee_job_end(p_run bigint, p_status text, p_rows int, p_error text, p_details jsonb default null)
returns void language sql volatile security definer set search_path = public as $$
  update fee_job_runs set finished_at = clock_timestamp(), status = p_status, rows_affected = coalesce(p_rows, 0),
         error_text = left(p_error, 2000), details = p_details where id = p_run $$;

-- ════════════════════════════════════════════════════════════════════
-- Reminders
-- ════════════════════════════════════════════════════════════════════
-- Open (outstanding > 0) installments of the given students or installment ids, with everything a reminder needs.
-- Internal; callers check who may see them.
create or replace function public.a4_fee_reminder_rows(p_student_ids uuid[], p_installment_ids uuid[], p_overdue_only boolean)
returns table (installment_id uuid, institute_id uuid, student_id uuid, student_name text, parent_name text, parent_phone text,
               phone text, fee_name text, installment_label text, due_date date, outstanding numeric, is_overdue boolean, days_past_due int)
language sql stable security definer set search_path = public as $$
  with i as (
    select i.*, s.name as fee_name, s.late_fee_after_days
    from fee_installments i
    join fee_assignments fa on fa.id = i.student_fee_assignment_id
    join fee_structures s on s.id = fa.fee_structure_id
    where (p_installment_ids is not null and i.id = any (p_installment_ids))
       or (p_installment_ids is null and i.student_id = any (coalesce(p_student_ids, '{}'::uuid[])))),
  paid as (
    select a.fee_installment_id, sum(a.amount) as paid
    from fee_payment_allocations a join fee_payments p on p.id = a.payment_id
    where a.fee_installment_id in (select id from i) and not p.is_reversed group by a.fee_installment_id)
  select i.id, i.institute_id, i.student_id, st.name, st.parent_name, st.parent_phone, public.a4_fee_norm_phone(st.parent_phone),
         i.fee_name, i.installment_label, i.due_date,
         greatest(i.net_amount - i.waived_amount - coalesce(pd.paid, 0), 0),
         i.net_amount - i.waived_amount - coalesce(pd.paid, 0) > 0 and public.fee_today() > i.due_date + i.late_fee_after_days,
         greatest(public.fee_today() - i.due_date, 0)
  from i join students st on st.id = i.student_id left join paid pd on pd.fee_installment_id = i.id
  where i.net_amount - i.waived_amount - coalesce(pd.paid, 0) > 0
    and (not coalesce(p_overdue_only, false)
         or (public.fee_today() > i.due_date + i.late_fee_after_days)) $$;

-- the institute of a reminder request + the caller's right to remind those students (admin, or staff who see them)
create or replace function public.a4_fee_reminder_scope(p_rows jsonb) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_inst uuid; v_n int;
begin
  select count(distinct (r->>'institute_id')), min(r->>'institute_id') into v_n, v_inst
  from jsonb_array_elements(p_rows) r;
  if v_n = 0 then return null; end if;
  if v_n > 1 then raise exception 'Send reminders for one institute at a time' using errcode = '22023'; end if;
  if not public.a4_is_inst_admin(v_inst) and exists (
      select 1 from jsonb_array_elements(p_rows) r where not public.a4_can_view_student((r->>'student_id')::uuid)) then
    raise exception 'You can send reminders only for your own students' using errcode = '42501';
  end if;
  return v_inst;
end $$;

-- What a send would do, per parent phone: who gets one message, who already got today's, who has no phone, and
-- how many messages the institute has left today. Nothing is written.
create or replace function public.fee_reminder_preview(
  p_student_ids uuid[] default null, p_installment_ids uuid[] default null, p_overdue_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_rows jsonb; v_inst uuid; v_today date := public.fee_today(); v_used int; v_cap int := 200; v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if coalesce(cardinality(p_student_ids), 0) + coalesce(cardinality(p_installment_ids), 0) = 0 then
    raise exception 'Choose students or installments' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r)), '[]') into v_rows from public.a4_fee_reminder_rows(p_student_ids, p_installment_ids, p_overdue_only) r;
  v_inst := public.a4_fee_reminder_scope(v_rows);
  if v_inst is null then
    return jsonb_build_object('recipients', '[]'::jsonb, 'will_send', 0, 'already_today', 0, 'no_phone', 0,
                              'total_pending', 0, 'installment_ids', '[]'::jsonb, 'daily_limit', v_cap, 'sent_today', 0);
  end if;
  select count(*) into v_used from fee_messages
  where institute_id = v_inst and kind = 'reminder' and created_at >= public.a4_fee_day_start(v_today);

  with r as (select * from jsonb_to_recordset(v_rows) as x(installment_id uuid, student_id uuid, student_name text, parent_name text,
                    phone text, fee_name text, installment_label text, due_date date, outstanding numeric, is_overdue boolean, days_past_due int)),
  g as (
    select coalesce(r.phone, 'none:' || r.student_id::text) as key, r.phone,
           max(r.parent_name) as parent_name,
           array_agg(distinct r.student_name order by r.student_name) as students,
           jsonb_agg(jsonb_build_object('installment_id', r.installment_id, 'student_id', r.student_id, 'student_name', r.student_name,
                                        'fee_name', r.fee_name, 'label', r.installment_label, 'due_date', r.due_date,
                                        'outstanding', r.outstanding, 'days_overdue', case when r.is_overdue then r.days_past_due else 0 end)
                     order by r.due_date, r.student_name) as items,
           sum(r.outstanding) as total, max(case when r.is_overdue then r.days_past_due else 0 end) as days,
           array_agg(r.installment_id) as ids,
           (r.phone is not null and exists (select 1 from fee_messages m where m.institute_id = v_inst and m.kind = 'reminder'
              and m.to_phone = r.phone and m.created_at >= public.a4_fee_day_start(v_today))) as done_today
    from r group by 1, 2),
  ranked as (
    select g.*, case when g.phone is null then 'no_parent_phone' when g.done_today then 'already_reminded_today'
                     when (row_number() over (partition by (g.phone is not null and not g.done_today) order by g.days desc, g.total desc)) + v_used > v_cap
                       then 'institute_daily_limit' else 'will_send' end as status
    from g)
  select jsonb_build_object(
    'recipients', coalesce(jsonb_agg(jsonb_build_object('phone', right(ranked.phone, 10), 'parent_name', ranked.parent_name,
                   'students', to_jsonb(ranked.students), 'items', ranked.items, 'total', ranked.total::numeric(12,2),
                   'days_overdue', ranked.days, 'status', ranked.status) order by ranked.days desc, ranked.total desc), '[]'),
    'will_send', count(*) filter (where status = 'will_send'),
    'already_today', count(*) filter (where status = 'already_reminded_today'),
    'no_phone', count(*) filter (where status = 'no_parent_phone'),
    'over_limit', count(*) filter (where status = 'institute_daily_limit'),
    'total_pending', coalesce(sum(total) filter (where status = 'will_send'), 0)::numeric(12,2),
    'installment_ids', coalesce((select jsonb_agg(x) from ranked r2, unnest(r2.ids) x where r2.status = 'will_send'), '[]'),
    'daily_limit', v_cap, 'sent_today', v_used)
  into v_out from ranked;
  return v_out;
end $$;

-- Queues reminders: one fee_reminders row per installment (dedup per installment / day / trigger) and ONE message per
-- parent phone. Skips — never fails the whole call for — parents already reminded today, students without a phone,
-- paid installments and anything over the institute's daily limit. Returns {queued, skipped, skipped_reasons}.
create or replace function public.fee_reminder_send(p_installment_ids uuid[], p_triggered_by text default 'manual')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_rows jsonb; v_inst uuid; v_iname text; v_today date := public.fee_today(); v_used int; v_cap int := 200;
  v_queued int := 0; v_skipped jsonb := '[]'; v_ids uuid[]; g record; it record; v_msg uuid; v_text text; v_lines text;
  v_short text; v_n int; v_ins int; v_msgs uuid[] := '{}';
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_triggered_by not in ('manual', 'agent_command') then
    raise exception 'triggered_by must be manual or agent_command' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(coalesce(p_installment_ids, '{}'::uuid[])) x where x is not null;
  if v_ids is null then raise exception 'Choose at least one installment' using errcode = '22023'; end if;
  if cardinality(v_ids) > 2000 then raise exception 'Too many installments in one send' using errcode = '22023'; end if;
  if (select count(*) from fee_installments where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Installment not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(to_jsonb(r)), '[]') into v_rows from public.a4_fee_reminder_rows(null, v_ids, false) r;
  -- installments already paid off are reported, not sent
  select v_skipped || coalesce(jsonb_agg(jsonb_build_object('installment_id', i.id, 'student_id', i.student_id,
           'student_name', st.name, 'reason', 'nothing_pending')), '[]')
  into v_skipped
  from fee_installments i join students st on st.id = i.student_id
  where i.id = any (v_ids) and not exists (select 1 from jsonb_array_elements(v_rows) r where (r->>'installment_id')::uuid = i.id);
  if exists (select 1 from fee_installments i where i.id = any (v_ids)
             and not public.a4_is_inst_admin(i.institute_id) and not public.a4_can_view_student(i.student_id)) then
    raise exception 'You can send reminders only for your own students' using errcode = '42501';
  end if;
  v_inst := public.a4_fee_reminder_scope(v_rows);
  if v_inst is null then
    return jsonb_build_object('queued', 0, 'skipped', jsonb_array_length(v_skipped), 'skipped_reasons', v_skipped, 'message_ids', '[]'::jsonb);
  end if;
  select name into v_iname from institutes where id = v_inst;
  -- one sender at a time per institute: the daily count below can't race
  perform pg_advisory_xact_lock(hashtextextended('fee_reminders:' || v_inst::text, 0));
  select count(*) into v_used from fee_messages
  where institute_id = v_inst and kind = 'reminder' and created_at >= public.a4_fee_day_start(v_today);

  for g in
    select r.phone, max(r.parent_name) as parent_name, max(r.days_past_due) filter (where r.is_overdue) as days,
           sum(r.outstanding) as total, jsonb_agg(r order by r.due_date, r.student_name) as items,
           min(r.student_id::text)::uuid as first_student, count(distinct r.student_id) as kids
    from jsonb_to_recordset(v_rows) as r(installment_id uuid, student_id uuid, student_name text, parent_name text, phone text,
                                         fee_name text, installment_label text, due_date date, outstanding numeric,
                                         is_overdue boolean, days_past_due int)
    group by r.phone
    order by max(r.days_past_due) desc nulls last, sum(r.outstanding) desc
  loop
    if g.phone is null then
      select v_skipped || jsonb_agg(distinct jsonb_build_object('student_id', x->>'student_id', 'student_name', x->>'student_name', 'reason', 'no_parent_phone'))
      into v_skipped from jsonb_array_elements(g.items) x;
      continue;
    end if;
    if exists (select 1 from fee_messages m where m.institute_id = v_inst and m.kind = 'reminder' and m.to_phone = g.phone
               and m.created_at >= public.a4_fee_day_start(v_today)) then
      select v_skipped || jsonb_agg(distinct jsonb_build_object('student_id', x->>'student_id', 'student_name', x->>'student_name', 'reason', 'parent_already_reminded_today'))
      into v_skipped from jsonb_array_elements(g.items) x;
      continue;
    end if;
    if v_used >= v_cap then
      select v_skipped || jsonb_agg(distinct jsonb_build_object('student_id', x->>'student_id', 'student_name', x->>'student_name', 'reason', 'institute_daily_limit'))
      into v_skipped from jsonb_array_elements(g.items) x;
      continue;
    end if;

    select string_agg((x->>'student_name') || ' — ' || (x->>'fee_name') || ' ' || (x->>'installment_label') || ': '
                      || public.a4_fee_inr((x->>'outstanding')::numeric)
                      || case when (x->>'is_overdue')::boolean then ' (' || (x->>'days_past_due') || ' din overdue)' else '' end, E'\n'),
           string_agg((x->>'student_name') || ' ' || (x->>'installment_label') || ' ' || public.a4_fee_inr((x->>'outstanding')::numeric), '; ')
    into v_lines, v_short from jsonb_array_elements(g.items) x;
    v_text := 'Namaste' || coalesce(' ' || nullif(btrim(g.parent_name), ''), '') || ', fees ki payment pending hai:' || E'\n'
              || v_lines || E'\n' || 'Total: ' || public.a4_fee_inr(g.total)
              || case when g.days is not null then '. Kripya jald se jald payment karein.' else '. Kripya payment karein.' end
              || ' — ' || coalesce(v_iname, '');

    insert into fee_messages (institute_id, kind, to_phone, student_id, payload, dedup_key, created_by)
    values (v_inst, 'reminder', g.phone, g.first_student,
            jsonb_build_object('template', 'reminder', 'text', left(v_text, 1900),
                               'params', jsonb_build_array(public.a4_fee_wa_param(coalesce(nullif(btrim(g.parent_name), ''), 'Parent')),
                                                           public.a4_fee_wa_param(v_short), public.a4_fee_inr(g.total),
                                                           public.a4_fee_wa_param(v_iname))),
            'reminder:' || v_inst || ':' || g.phone || ':' || v_today, auth.uid())
    on conflict (dedup_key) do nothing
    returning id into v_msg;
    if v_msg is null then   -- a parallel send got there first
      select v_skipped || jsonb_agg(distinct jsonb_build_object('student_id', x->>'student_id', 'student_name', x->>'student_name', 'reason', 'parent_already_reminded_today'))
      into v_skipped from jsonb_array_elements(g.items) x;
      continue;
    end if;

    v_ins := 0;
    for it in select * from jsonb_to_recordset(g.items) as x(installment_id uuid, student_id uuid, student_name text) loop
      insert into fee_reminders (fee_installment_id, institute_id, student_id, message_content, delivery_status, triggered_by,
                                 dedup_key, created_by, message_id)
      values (it.installment_id, v_inst, it.student_id, left(v_text, 2000), 'queued', p_triggered_by,
              it.installment_id || ':' || v_today || ':' || p_triggered_by, auth.uid(), v_msg)
      on conflict (dedup_key) do nothing;
      get diagnostics v_n = row_count;
      if v_n = 0 then
        v_skipped := v_skipped || jsonb_build_object('installment_id', it.installment_id, 'student_id', it.student_id,
                                                      'student_name', it.student_name, 'reason', 'already_reminded_today');
      end if;
      v_ins := v_ins + v_n;
    end loop;
    if v_ins = 0 then
      delete from fee_messages where id = v_msg;   -- every line was a repeat: send nothing
      continue;
    end if;
    v_used := v_used + 1;
    v_queued := v_queued + 1;
    v_msgs := v_msgs || v_msg;
  end loop;

  if v_queued > 0 then perform public.a4_fee_dispatch_kick(); end if;
  return jsonb_build_object('queued', v_queued, 'skipped', jsonb_array_length(v_skipped), 'skipped_reasons', v_skipped,
                            'message_ids', to_jsonb(v_msgs));
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Receipts
-- ════════════════════════════════════════════════════════════════════
-- everything printed on a receipt (pure read; never creates or changes anything)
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

create or replace function public.a4_fee_require_payment_reader(p_payment_id uuid) returns fee_payments
language plpgsql stable security definer set search_path = public as $$
declare p fee_payments;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into p from fee_payments where id = p_payment_id;
  if p.id is null then raise exception 'Payment not found' using errcode = 'P0002'; end if;
  if not (public.a4_is_inst_admin(p.institute_id) or public.a4_can_view_student(p.student_id)) then
    raise exception 'You can see receipts only for your own students' using errcode = '42501';
  end if;
  return p;
end $$;

create or replace function public.fee_receipt_data(p_payment_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.a4_fee_require_payment_reader(p_payment_id);
  return public.a4_fee_receipt_json(p_payment_id);
end $$;

-- internal: a valid link for this payment (reuses one with > 30 days left)
create or replace function public.a4_fee_receipt_token(p_payment_id uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
declare v text;
begin
  select token into v from fee_receipt_links where payment_id = p_payment_id and expires_at > now() + interval '30 days'
  order by expires_at desc limit 1;
  if v is null then insert into fee_receipt_links (payment_id) values (p_payment_id) returning token into v; end if;
  return v;
end $$;

create or replace function public.fee_receipt_link(p_payment_id uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.a4_fee_require_payment_reader(p_payment_id);
  return public.a4_fee_receipt_token(p_payment_id);
end $$;

-- the parent's link (no sign-in): the receipt without internal ids, only while the link is valid
create or replace function public.fee_receipt_by_token(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_payment uuid;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{16,64}$' then raise exception 'Receipt link not valid' using errcode = '22023'; end if;
  select payment_id into v_payment from fee_receipt_links where token = p_token and expires_at > now();
  if v_payment is null then raise exception 'This receipt link has expired or is not valid' using errcode = 'P0002'; end if;
  return public.a4_fee_receipt_json(v_payment) - 'payment_id';
end $$;

-- internal: one receipt message per payment (+ a fee_reminders row per paid installment, triggered_by 'receipt')
create or replace function public.a4_fee_queue_receipt(p_payment_id uuid) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare p fee_payments; st students; v_phone text; v_msg uuid; v_token text; v_iname text; v_text text;
begin
  select * into p from fee_payments where id = p_payment_id;
  if p.id is null or p.is_reversed then return null; end if;
  select * into st from students where id = p.student_id;
  v_phone := public.a4_fee_norm_phone(st.parent_phone);
  if v_phone is null then return null; end if;
  select name into v_iname from institutes where id = p.institute_id;
  v_token := public.a4_fee_receipt_token(p.id);
  v_text := 'Namaste' || coalesce(' ' || nullif(btrim(st.parent_name), ''), '') || ', ' || st.name || ' ki fees ki payment '
            || public.a4_fee_inr(p.total_amount) || ' mil gayi hai. Receipt ' || p.receipt_number || ' (' || to_char(p.payment_date, 'DD Mon YYYY')
            || '). — ' || coalesce(v_iname, '');
  insert into fee_messages (institute_id, kind, to_phone, student_id, payment_id, payload, dedup_key, created_by)
  values (p.institute_id, 'receipt', v_phone, st.id, p.id,
          jsonb_build_object('template', 'receipt', 'text', v_text, 'receipt_token', v_token,
                             'params', jsonb_build_array(public.a4_fee_wa_param(coalesce(nullif(btrim(st.parent_name), ''), 'Parent')),
                                                         public.a4_fee_wa_param(st.name), public.a4_fee_inr(p.total_amount),
                                                         p.receipt_number, to_char(p.payment_date, 'DD Mon YYYY'),
                                                         public.a4_fee_wa_param(v_iname))),
          'receipt:' || p.id, p.received_by)
  on conflict (dedup_key) do nothing
  returning id into v_msg;
  if v_msg is null then return null; end if;
  insert into fee_reminders (fee_installment_id, institute_id, student_id, message_content, delivery_status, triggered_by,
                             dedup_key, created_by, message_id, payment_id)
  select a.fee_installment_id, p.institute_id, p.student_id, left(v_text, 2000), 'queued', 'receipt',
         a.fee_installment_id || ':' || public.fee_today() || ':receipt:' || p.id, p.received_by, v_msg, p.id
  from fee_payment_allocations a where a.payment_id = p.id
  on conflict (dedup_key) do nothing;
  perform public.a4_fee_dispatch_kick();
  return v_msg;
end $$;

-- at COMMIT of a new payment (allocations exist by then). Never blocks the payment.
create or replace function public.a4_fee_payment_receipt_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.a4_fee_queue_receipt(new.id);
  exception when others then
    raise warning 'fee receipt not queued for %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists fee_payments_queue_receipt on public.fee_payments;
create constraint trigger fee_payments_queue_receipt after insert on public.fee_payments
  deferrable initially deferred for each row execute function public.a4_fee_payment_receipt_trg();

-- a payment reversed: an unsent receipt is cancelled; a sent one is followed by a "reversed" note. Never blocks.
create or replace function public.a4_fee_payment_reversed_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare st students; v_phone text; v_reason text; v_iname text; v_text text; v_sent boolean;
begin
  if not (new.is_reversed and not old.is_reversed) then return null; end if;
  begin
    update fee_messages set status = 'cancelled', last_error = 'payment reversed before sending', updated_at = now()
    where payment_id = new.id and kind = 'receipt' and status = 'queued';
    select exists (select 1 from fee_messages where payment_id = new.id and kind = 'receipt' and status in ('sending', 'sent', 'delivered'))
    into v_sent;
    if v_sent then
      select * into st from students where id = new.student_id;
      v_phone := public.a4_fee_norm_phone(st.parent_phone);
      select reason into v_reason from fee_payment_reversals where payment_id = new.id;
      select name into v_iname from institutes where id = new.institute_id;
      v_text := 'Namaste' || coalesce(' ' || nullif(btrim(st.parent_name), ''), '') || ', receipt ' || new.receipt_number || ' ('
                || public.a4_fee_inr(new.total_amount) || ', ' || st.name || ') reverse kar di gayi hai: ' || coalesce(v_reason, '')
                || '. Ye receipt ab maanya nahi hai. — ' || coalesce(v_iname, '');
      if v_phone is not null then
        insert into fee_messages (institute_id, kind, to_phone, student_id, payment_id, payload, dedup_key)
        values (new.institute_id, 'reversal', v_phone, st.id, new.id,
                jsonb_build_object('template', 'reversal', 'text', v_text,
                                   'params', jsonb_build_array(public.a4_fee_wa_param(coalesce(nullif(btrim(st.parent_name), ''), 'Parent')),
                                                               new.receipt_number, public.a4_fee_inr(new.total_amount),
                                                               public.a4_fee_wa_param(coalesce(v_reason, '-')), public.a4_fee_wa_param(v_iname))),
                'reversal:' || new.id)
        on conflict (dedup_key) do nothing;
        perform public.a4_fee_dispatch_kick();
      end if;
    end if;
  exception when others then
    raise warning 'fee reversal note not queued for %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists fee_payments_reversed_note on public.fee_payments;
create trigger fee_payments_reversed_note after update of is_reversed on public.fee_payments
  for each row execute function public.a4_fee_payment_reversed_trg();

-- ════════════════════════════════════════════════════════════════════
-- Sender interface (service_role only: the edge function)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_message_claim(p_limit int default 20)
returns table (id uuid, kind text, to_phone text, payload jsonb, attempts int, institute_id uuid)
language sql volatile security definer set search_path = public as $$
  update fee_messages m set status = 'sending', attempts = m.attempts + 1, updated_at = now()
  where m.id in (select f.id from fee_messages f where f.status = 'queued' and f.next_attempt_at <= now()
                 order by f.next_attempt_at limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked)
  returning m.id, m.kind, m.to_phone, m.payload, m.attempts, m.institute_id $$;

-- result of one send. Retryable failures go back to the queue after 1 min (1st try) / 5 min (2nd try); the 3rd
-- failure, or any non-retryable one, is final.
create or replace function public.fee_message_finish(p_id uuid, p_ok boolean, p_provider_message_id text default null,
                                                     p_error text default null, p_retryable boolean default true)
returns text language plpgsql volatile security definer set search_path = public as $$
declare m fee_messages; v_status text;
begin
  select * into m from fee_messages where id = p_id for update;
  if m.id is null or m.status <> 'sending' then return coalesce(m.status, 'missing'); end if;
  if p_ok then
    update fee_messages set status = 'sent', sent_at = now(), provider_message_id = nullif(p_provider_message_id, ''),
           last_error = null, updated_at = now() where id = p_id;
    return 'sent';
  end if;
  v_status := case when coalesce(p_retryable, true) and m.attempts < 3 then 'queued' else 'failed' end;
  update fee_messages set status = v_status, last_error = left(p_error, 1000), updated_at = now(),
         next_attempt_at = case when v_status = 'queued' then now() + case when m.attempts <= 1 then interval '1 minute' else interval '5 minutes' end
                                else next_attempt_at end
  where id = p_id;
  return v_status;
end $$;

-- Meta's status webhook (backend) → delivered / failed. 'read' counts as delivered. Unknown ids are ignored.
create or replace function public.fee_message_status(p_provider_message_id text, p_status text, p_error text default null)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if p_status in ('delivered', 'read') then
    update fee_messages set status = 'delivered', updated_at = now()
    where provider_message_id = p_provider_message_id and status in ('sent', 'sending');
  elsif p_status = 'failed' then
    update fee_messages set status = 'failed', last_error = left(coalesce(p_error, 'failed after sending'), 1000), updated_at = now()
    where provider_message_id = p_provider_message_id and status in ('sent', 'sending');
  end if;
end $$;

-- keep the per-installment log (fee_reminders) in step with its message
create or replace function public.a4_fee_message_sync_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update fee_reminders set
    delivery_status = case new.status when 'sent' then 'sent' when 'delivered' then 'delivered'
                                      when 'failed' then 'failed' when 'cancelled' then 'failed' else 'queued' end,
    sent_at = coalesce(new.sent_at, sent_at)
  where message_id = new.id;
  return null;
end $$;
drop trigger if exists fee_messages_sync on public.fee_messages;
create trigger fee_messages_sync after update of status, sent_at on public.fee_messages
  for each row execute function public.a4_fee_message_sync_trg();

-- ════════════════════════════════════════════════════════════════════
-- Cron jobs (internal; pg_cron runs them as the owner)
-- ════════════════════════════════════════════════════════════════════
create or replace function public.fee_cron_generate_installments() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_run bigint := public.a4_fee_job_begin('fee_cron_generate_installments'); r record; v_rows int := 0; v_ok int := 0;
        v_fail int := 0; v_err text;
begin
  for r in select distinct institute_id from fee_assignments where is_active loop
    begin
      v_rows := v_rows + public.fee_generate_institute_installments(r.institute_id);
      v_ok := v_ok + 1;
    exception when others then
      v_fail := v_fail + 1;
      v_err := left(coalesce(v_err || '; ', '') || r.institute_id || ': ' || sqlerrm, 2000);
    end;
  end loop;
  perform public.a4_fee_job_end(v_run, case when v_fail = 0 then 'success' when v_ok = 0 then 'failed' else 'partial' end,
                                v_rows, v_err, jsonb_build_object('institutes_ok', v_ok, 'institutes_failed', v_fail));
  return jsonb_build_object('installments_created', v_rows, 'institutes_ok', v_ok, 'institutes_failed', v_fail);
end $$;

-- the one-time late fee (60's fee_apply_late_fees: late_fee_applied = 0 guard, never touches base / discount)
create or replace function public.fee_cron_apply_late_fees() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_run bigint := public.a4_fee_job_begin('fee_cron_apply_late_fees'); v_n int;
begin
  begin
    v_n := public.fee_apply_late_fees();
  exception when others then
    perform public.a4_fee_job_end(v_run, 'failed', 0, sqlerrm);
    return jsonb_build_object('error', sqlerrm);
  end;
  perform public.a4_fee_job_end(v_run, 'success', v_n, null);
  return jsonb_build_object('late_fees_applied', v_n);
end $$;

-- Monday: one WhatsApp to each owner with fees running (owner's phone from their sign-in account)
create or replace function public.fee_cron_weekly_owner_summary() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_run bigint := public.a4_fee_job_begin('fee_cron_weekly_owner_summary'); v_week text := to_char(public.fee_today(), 'IYYY-"W"IW');
        r record; s record; v_phone text; v_queued int := 0; v_nophone int := 0; v_fail int := 0; v_err text; v_text text; v_n int;
begin
  for r in select i.id, i.name, i.owner_id from institutes i
           where exists (select 1 from fee_assignments fa where fa.institute_id = i.id and fa.is_active) loop
    begin
      select coalesce(nullif(u.phone, ''), u.raw_user_meta_data->>'phone') into v_phone from auth.users u where u.id = r.owner_id;
      v_phone := public.a4_fee_norm_phone(v_phone);
      if v_phone is null then v_nophone := v_nophone + 1; continue; end if;
      select count(distinct x.student_id) filter (where x.outstanding > 0) as pending,
             coalesce(sum(x.outstanding), 0) as outstanding,
             count(distinct x.student_id) filter (where x.is_overdue and x.days_past_due > 30) as late30
      into s from public.a4_fee_rows(r.id) x;
      v_text := 'Aapke institute mein ' || s.pending || ' students ki fees pending hai. Total outstanding: ' || public.a4_fee_inr(s.outstanding)
                || '. ' || s.late30 || ' students 30+ din se overdue hain. a4ai Agent se ''defaulters dikhao'' bolke details dekhein.';
      insert into fee_messages (institute_id, kind, to_phone, payload, dedup_key)
      values (r.id, 'weekly_summary', v_phone,
              jsonb_build_object('template', 'weekly_summary', 'text', v_text,
                                 'params', jsonb_build_array(s.pending::text, public.a4_fee_inr(s.outstanding), s.late30::text, public.a4_fee_wa_param(r.name))),
              'weekly_summary:' || r.id || ':' || v_week)
      on conflict (dedup_key) do nothing;
      get diagnostics v_n = row_count;
      v_queued := v_queued + v_n;
    exception when others then
      v_fail := v_fail + 1;
      v_err := left(coalesce(v_err || '; ', '') || r.id || ': ' || sqlerrm, 2000);
    end;
  end loop;
  if v_queued > 0 then perform public.a4_fee_dispatch_kick(); end if;
  perform public.a4_fee_job_end(v_run, case when v_fail = 0 then 'success' when v_queued = 0 then 'failed' else 'partial' end,
                                v_queued, v_err, jsonb_build_object('week', v_week, 'owners_without_phone', v_nophone));
  return jsonb_build_object('queued', v_queued, 'owners_without_phone', v_nophone, 'failed', v_fail, 'week', v_week);
end $$;

-- every minute: sends stuck > 10 min go back to the queue (or fail after 3 tries), then wake the sender
create or replace function public.fee_cron_dispatch() returns int
language plpgsql volatile security definer set search_path = public as $$
declare v_n int;
begin
  update fee_messages set status = case when attempts >= 3 then 'failed' else 'queued' end,
         last_error = coalesce(last_error, 'send timed out'), next_attempt_at = now(), updated_at = now()
  where status = 'sending' and updated_at < now() - interval '10 minutes';
  select count(*) into v_n from fee_messages where status = 'queued' and next_attempt_at <= now();
  if v_n > 0 then perform public.a4_fee_dispatch_kick(); end if;
  return v_n;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- App: cheap generation on open, and the owner's health panel
-- ════════════════════════════════════════════════════════════════════
-- The Fees screen's safety net: once today's 00:30 run succeeded this is one indexed lookup; otherwise it runs
-- 60's generation for this institute (idempotent).
create or replace function public.fee_ensure_installments(p_institute_id uuid) returns int
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.a4_fee_require_admin(p_institute_id);
  if exists (select 1 from fee_job_runs where job_name = 'fee_cron_generate_installments' and status = 'success'
             and started_at >= public.a4_fee_day_start(public.fee_today())) then
    return 0;
  end if;
  return public.fee_generate_institute_installments(p_institute_id);
end $$;

create or replace function public.fee_health(p_institute_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_inst uuid := public.a4_fee_admin_institute(p_institute_id); v_out jsonb;
begin
  with jobs(job_name, stale_after) as (values ('fee_cron_generate_installments', interval '36 hours'),
                                              ('fee_cron_apply_late_fees', interval '36 hours'),
                                              ('fee_cron_weekly_owner_summary', interval '8 days')),
  j as (
    select jobs.job_name,
           (select max(started_at) from fee_job_runs r where r.job_name = jobs.job_name and r.status = 'success') as last_success_at,
           (select to_jsonb(r) - 'details' from fee_job_runs r where r.job_name = jobs.job_name order by started_at desc limit 1) as last_run,
           jobs.stale_after
    from jobs)
  select jsonb_build_object(
    'institute_id', v_inst,
    'jobs', (select jsonb_agg(jsonb_build_object('job_name', j.job_name, 'last_success_at', j.last_success_at,
                    'last_status', j.last_run->>'status', 'last_run_at', j.last_run->>'started_at', 'last_error', j.last_run->>'error_text',
                    'stale', j.last_success_at is null or j.last_success_at < now() - j.stale_after) order by j.job_name) from j),
    'sent_7d', (select count(*) from fee_messages m where m.institute_id = v_inst and m.status in ('sent', 'delivered')
                and m.created_at > now() - interval '7 days'),
    'failed_7d', (select count(*) from fee_messages m where m.institute_id = v_inst and m.status = 'failed'
                  and m.created_at > now() - interval '7 days'),
    'queued_now', (select count(*) from fee_messages m where m.institute_id = v_inst and m.status in ('queued', 'sending')),
    'failed', coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
        select jsonb_build_object('id', m.id, 'kind', m.kind, 'student_id', m.student_id, 'student_name', st.name,
                                  'parent_name', st.parent_name, 'phone', right(m.to_phone, 10), 'error', m.last_error,
                                  'created_at', m.created_at, 'text', m.payload->>'text') as x
        from fee_messages m left join students st on st.id = m.student_id
        where m.institute_id = v_inst and m.status = 'failed' and m.created_at > now() - interval '7 days'
        order by m.created_at desc limit 50) f), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- Grants
-- ════════════════════════════════════════════════════════════════════
revoke execute on function public.a4_fee_norm_phone(text) from public, anon, authenticated;
revoke execute on function public.a4_fee_inr(numeric) from public, anon, authenticated;
revoke execute on function public.a4_fee_wa_param(text) from public, anon, authenticated;
revoke execute on function public.a4_fee_day_start(date) from public, anon, authenticated;
revoke execute on function public.a4_fee_dispatch_kick() from public, anon, authenticated;
revoke execute on function public.a4_fee_job_begin(text) from public, anon, authenticated;
revoke execute on function public.a4_fee_job_end(bigint, text, int, text, jsonb) from public, anon, authenticated;
revoke execute on function public.a4_fee_reminder_rows(uuid[], uuid[], boolean) from public, anon, authenticated;
revoke execute on function public.a4_fee_reminder_scope(jsonb) from public, anon, authenticated;
revoke execute on function public.a4_fee_receipt_json(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_require_payment_reader(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_receipt_token(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_queue_receipt(uuid) from public, anon, authenticated;
revoke execute on function public.a4_fee_payment_receipt_trg() from public, anon, authenticated;
revoke execute on function public.a4_fee_payment_reversed_trg() from public, anon, authenticated;
revoke execute on function public.a4_fee_message_sync_trg() from public, anon, authenticated;
revoke execute on function public.fee_cron_generate_installments() from public, anon, authenticated;
revoke execute on function public.fee_cron_apply_late_fees() from public, anon, authenticated;
revoke execute on function public.fee_cron_weekly_owner_summary() from public, anon, authenticated;
revoke execute on function public.fee_cron_dispatch() from public, anon, authenticated;

revoke execute on function public.fee_message_claim(int) from public, anon, authenticated;
revoke execute on function public.fee_message_finish(uuid, boolean, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.fee_message_status(text, text, text) from public, anon, authenticated;
grant execute on function public.fee_message_claim(int) to service_role;
grant execute on function public.fee_message_finish(uuid, boolean, text, text, boolean) to service_role;
grant execute on function public.fee_message_status(text, text, text) to service_role;

revoke execute on function public.fee_reminder_preview(uuid[], uuid[], boolean) from public, anon;
revoke execute on function public.fee_reminder_send(uuid[], text) from public, anon;
revoke execute on function public.fee_receipt_data(uuid) from public, anon;
revoke execute on function public.fee_receipt_link(uuid) from public, anon;
revoke execute on function public.fee_ensure_installments(uuid) from public, anon;
revoke execute on function public.fee_health(uuid) from public, anon;
grant execute on function public.fee_reminder_preview(uuid[], uuid[], boolean) to authenticated;
grant execute on function public.fee_reminder_send(uuid[], text) to authenticated;
grant execute on function public.fee_receipt_data(uuid) to authenticated;
grant execute on function public.fee_receipt_link(uuid) to authenticated;
grant execute on function public.fee_ensure_installments(uuid) to authenticated;
grant execute on function public.fee_health(uuid) to authenticated;
revoke execute on function public.fee_receipt_by_token(text) from public;
grant execute on function public.fee_receipt_by_token(text) to anon, authenticated;

-- ════════════════════════════════════════════════════════════════════
-- Schedules (only when pg_cron is enabled — like 18). Re-running replaces them (same job names).
-- ════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('a4-fee-generate-installments', '0 19 * * *', 'select public.fee_cron_generate_installments()');  -- 00:30 IST
    perform cron.schedule('a4-fee-late-fees', '30 2 * * *', 'select public.fee_cron_apply_late_fees()');                      -- 08:00 IST
    perform cron.schedule('a4-fee-weekly-summary', '30 3 * * 1', 'select public.fee_cron_weekly_owner_summary()');            -- Mon 09:00 IST
    perform cron.schedule('a4-fee-dispatch', '* * * * *', 'select public.fee_cron_dispatch()');
  else
    raise notice '62_fee_notifications: pg_cron is NOT enabled → fee jobs are not scheduled. Enable pg_cron, then re-run this file.';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice '62_fee_notifications: pg_net is NOT enabled → messages wait for the minute cron / the app. Enable pg_net and add vault secrets fee_whatsapp_url + fee_whatsapp_secret.';
  end if;
end $$;

commit;

-- ════════════════════════════════════════════════════════════════════
-- VERIFY (every value should be true; the last two need pg_cron / pg_net)
-- ════════════════════════════════════════════════════════════════════
-- select 'rls on outbox / runs / links', bool_and(relrowsecurity) from pg_class where oid in ('public.fee_messages'::regclass, 'public.fee_job_runs'::regclass, 'public.fee_receipt_links'::regclass)
-- union all select 'anon reads only receipt by token', has_function_privilege('anon', 'public.fee_receipt_by_token(text)', 'execute')
--   and not has_function_privilege('anon', 'public.fee_reminder_send(uuid[],text)', 'execute')
-- union all select 'sender RPCs service only', not has_function_privilege('authenticated', 'public.fee_message_claim(int)', 'execute')
--   and has_function_privilege('service_role', 'public.fee_message_claim(int)', 'execute')
-- union all select 'cron jobs internal', not has_function_privilege('authenticated', 'public.fee_cron_apply_late_fees()', 'execute')
-- union all select 'receipt trigger present', exists (select 1 from pg_trigger where tgname = 'fee_payments_queue_receipt')
-- union all select 'jobs scheduled (needs pg_cron)', (select count(*) = 4 from cron.job where jobname like 'a4-fee-%')
-- union all select 'pg_net enabled', exists (select 1 from pg_extension where extname = 'pg_net');

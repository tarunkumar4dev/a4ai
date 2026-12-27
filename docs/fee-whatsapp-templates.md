# Fee WhatsApp templates + god-level edge-case checklist

The fee WhatsApp messages are sent by the `send-fee-whatsapp` edge function through the Meta Cloud API, from the
`fee_messages` outbox (migration 62). The function maps `fee_messages.payload.params[]` **positionally** onto the
template's body variables. So the template's variable **count and order must match the code exactly**, or Meta
rejects every send with error 132000 ("parameter count mismatch") and the message goes to `failed` — silent in
production unless you watch Fees → Settings → System health.

## 1. The four templates (submit all four in Meta → WhatsApp Manager)

All **Utility** category, language **Hindi (`hi`)**. The amount parameters already contain the `₹` sign
(`a4_fee_inr()` returns e.g. `₹5,000`), so **do not type `₹` before those variables in the template body** — that
would print `₹₹5,000`.

### a4ai_fee_reminder  — 4 body variables, no button

```
Namaste {{1}}, fees pending hai: {{2}}. Total {{3}}. — {{4}}
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | parent name | Suresh Kumar |
| {{2}} | dues (one line; one message per parent lists all their children) | Aman December ₹1,000; Priya December ₹900 |
| {{3}} | total (has ₹) | ₹1,900 |
| {{4}} | institute | Education Beast |

### a4ai_fee_receipt  — 6 body variables + one URL button

```
Namaste {{1}}, {{2}} ki fees ki payment {{3}} mil gayi hai. Dhanyavaad.
Receipt: {{4}}
Date: {{5}}
— {{6}}
```

Button: type **URL**, URL type **Dynamic**, base `https://www.a4ai.in/fee-receipt/{{1}}`, button text `Receipt dekhein`.
(The code appends the receipt token as the button's dynamic suffix.)

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | parent name | Suresh Kumar |
| {{2}} | student name | Rahul Sharma |
| {{3}} | amount (has ₹) | ₹5,000 |
| {{4}} | receipt number | EDU-2026-000042 |
| {{5}} | payment date | 23 Dec 2026 |
| {{6}} | institute | Education Beast |
| button {{1}} | receipt token | k7Qa9f... |

### a4ai_fee_reversal  — 5 body variables, no button

```
Namaste {{1}}, receipt {{2}} ({{3}}) reverse kar di gayi hai: {{4}}. Ye receipt ab maanya nahi hai. — {{5}}
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | parent name | Suresh Kumar |
| {{2}} | receipt number | EDU-2026-000042 |
| {{3}} | amount (has ₹) | ₹5,000 |
| {{4}} | reason | Cheque bounced |
| {{5}} | institute | Education Beast |

### a4ai_fee_weekly_summary  — 4 body variables, no button

```
Aapke institute mein {{1}} students ki fees pending hai. Total outstanding: {{2}}. {{3}} students 30+ din se overdue hain. — {{4}}
```

| Var | Meaning | Sample |
|---|---|---|
| {{1}} | pending student count | 12 |
| {{2}} | outstanding (has ₹) | ₹48,000 |
| {{3}} | 30+ days overdue count | 4 |
| {{4}} | institute | Education Beast |

### Edge-function secrets (Supabase → Edge Functions → send-fee-whatsapp)

```
FEE_WA_TEMPLATE_REMINDER        = a4ai_fee_reminder
FEE_WA_TEMPLATE_RECEIPT         = a4ai_fee_receipt
FEE_WA_TEMPLATE_REVERSAL        = a4ai_fee_reversal
FEE_WA_TEMPLATE_WEEKLY_SUMMARY  = a4ai_fee_weekly_summary
FEE_WA_LANG                     = hi            (exactly the template's language code)
FEE_DISPATCH_SECRET             = <same value as the Vault secret fee_whatsapp_secret>
WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_GRAPH_VERSION   (shared with send-whatsapp-otp)
```

Until a template is approved AND its env var is set, that message kind fails as "not configured" — visible in the
health panel, and staff fall back to the manual WhatsApp button. Reminder + receipt first; reversal and weekly can
follow.

---

## 2. God-level edge-case checklist

Status: ✅ solved in code (migration / file named) · ⚠️ needs a human action (submit / set / live-test) · 🔒 security.

### A. WhatsApp / notifications
- [x] ✅ Template param **count/order** matches the code exactly (this doc) — mismatch = every send fails (132000).
- [x] ✅ Amount params already carry `₹`; templates don't prepend it (no double `₹`).
- [x] ✅ One message per parent per day, siblings combined (62 `fee_reminder_send`, dedup_key `reminder:inst:phone:day`).
- [x] ✅ ≤ 200 reminder messages / institute / day (62, advisory lock so the count can't race).
- [x] ✅ Receipt queued at payment **commit**, never inside the money transaction (62 deferred constraint trigger; swallows its own errors — a notification can never block or undo a payment).
- [x] ✅ Reversal of a sent receipt → "reversed" note; of an unsent one → cancelled (62).
- [x] ✅ Send failure retries twice (1 min, 5 min) then `failed`; config errors (bad template) are final, not retried (logic.ts `isRetryable`).
- [x] ✅ Two senders never grab the same row (62 `fee_message_claim`, `for update skip locked`).
- [x] ✅ Phone normalised to `91XXXXXXXXXX`; no phone → skipped, reported, manual button stays (62, StudentLedger/ReminderModal).
- [x] ✅ Template param strings stripped of newlines/tabs (62 `a4_fee_wa_param`) so Meta accepts them.
- [x] ✅ `delivered` status recorded from Meta's webhook (RAG-BACKEND whatsapp.py → `fee_message_status`).
- [ ] ⚠️ **Submit the 4 templates** above and set the env vars. Nothing goes out until then.
- [ ] ⚠️ Set Vault `fee_whatsapp_url` + `fee_whatsapp_secret` and deploy `send-fee-whatsapp` (else messages wait for the 1-min cron instead of going instantly).

### B. Financial correctness
- [x] ✅ Money is `numeric(12,2)`; RPCs reject NULL, ≤ 0 (where not allowed) and > 2 decimals — never rounds silently (60 `a4_fee_check_amount`).
- [x] ✅ A payment's allocations must equal its total, and no installment can take more than net − waived — checked in the RPC under row locks AND again by deferred constraint triggers at commit (60).
- [x] ✅ Payments are immutable: no UPDATE/DELETE, not even from the SQL editor; only reversal (60 trigger `a4_fee_payments_immutable`).
- [x] ✅ Allocations / reversals / waivers are append-only (60 triggers).
- [x] ✅ Reversed payments drop out of every total, in every report (60 view + 61 `a4_fee_rows` filter `not is_reversed`).
- [x] ✅ A fee-amount change never alters existing installments; amounts are snapshotted at creation (60).
- [x] ✅ Late fee applied once only (`late_fee_applied = 0` guard), never touches base/discount (60/62), and now stamps `late_fee_applied_at` (65).
- [x] ✅ Waiver can't exceed pending and can't be taken back (60).
- [x] ✅ Receipt numbers gap-free, per institute per academic year (60 counter, bumped under the upsert row lock).
- [x] ✅ `fee_reconcile()` — six independent checks that every dashboard total equals the ledger rows (64); shown in the health panel.

### C. Concurrency / idempotency
- [x] ✅ Two people recording a payment on the same installment can't over-allocate (60 `for update` + commit check; test: two live connections).
- [x] ✅ A double tap / API retry returns the first payment, no duplicate (60 idempotency key, 24 h).
- [x] ✅ A replayed agent confirmation writes once (63 `fee_agent_action_execute`, single-use; payment key `agent:<id>`).
- [x] ✅ Receipt counter can't gap or collide under concurrent inserts (60).
- [ ] ⚠️ Two staff recording the *same real-world cash* with *different* idempotency keys both succeed if each is ≤ pending — inherent to offline recording; correct it by reversing one. (Workflow, not a code bug.)

### D. Security / data isolation 🔒
- [x] 🔒 Clients read fee tables only (RLS); every write is a SECURITY DEFINER RPC (60/61/62/63).
- [x] 🔒 No cross-institute read/write, including by passing `p_institute_id` — the server verifies the caller is admin of that institute (61 `a4_fee_admin_institute` / `a4_fee_reader_scope`).
- [x] 🔒 Teachers see only students they can see; class dues also require they teach the class (61).
- [x] 🔒 anon has no table, view or non-receipt RPC access (60/62 revokes).
- [x] 🔒 The agent is not privileged: every fee call runs as the signed-in user's JWT through PostgREST; no service-role path (63, agent/fees/rpc.py).
- [x] 🔒 Agent write runs only on an explicit approval, once, as the same user (63).
- [x] 🔒 Parent receipt link = 122-bit opaque token, 180-day expiry, no internal ids leaked (62 `fee_receipt_by_token`). Entropy, not rate-limiting, is the defence — not brute-forceable.
- [x] 🔒 The sender RPCs (`fee_message_claim/finish/status`) are service_role only (62).
- [x] 🔒 Receipt shows the institute's **public** contact, kept separate from the owner's personal number (65).
- [ ] ⚠️ **Live hand-checks before the pilot widens** (can't be done from code): teacher of institute A can't read B via any RPC incl. `p_institute_id`; UPDATE/DELETE on `fee_payments` fails in the SQL editor; two parallel payments can't over-allocate; a reversed payment leaves every total.

### E. Automation (cron)
- [x] ✅ Installments generated daily 00:30 IST; idempotent via the unique installment label (62).
- [x] ✅ Late fees daily 08:00 IST; idempotent (62/65).
- [x] ✅ Weekly owner summary Mon 09:00 IST; dedup per ISO week (62).
- [x] ✅ Every job logs a `fee_job_runs` row; the health panel flags a daily job with no success in 36 h (62).
- [x] ✅ The Fees screen still generates on open as a cheap safety net (62 `fee_ensure_installments` — a no-op after a good cron run).
- [ ] ⚠️ Enable `pg_cron` + `pg_net` on live; without them the jobs don't schedule (62 raises a notice).

### F. Rollout / operational
- [x] ✅ Both Fees tabs gated by `VITE_FEES_INSTITUTES` — pilot one institute (features.ts `feesEnabledFor`).
- [ ] ⚠️ `fee_reconcile()` returns `ok:true` on the empty live system (run once after applying 60–65).
- [ ] ⚠️ Pilot ≥ 1 week with Education Beast; reconcile against the owner's own register before institute #2.
- [ ] ⚠️ Enum/rollback note: 60 uses `text + CHECK` (not a PG enum) for `triggered_by`, so adding `'receipt'` IS reversible — 62's rollback deletes receipt rows then narrows the CHECK back. No PG-enum one-way problem.

### G. Known, accepted (documented, not blocking the pilot)
- Agent service itself is not deployed anywhere yet (its UI runs against a mock).
- A student who clears their browser loses the receipt link (they can ask the institute for a new one).
- The edge function's queue-drain can be triggered by any signed-in user — it only sends already-intended messages a little sooner, no data exposure.

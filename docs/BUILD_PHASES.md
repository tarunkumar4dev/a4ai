# a4ai build phases

This splits the build plan of 24 December 2026 (access control, scale, AI quality) into phases that each ship on their own. Phases 1 to 4 stop money or access from leaking and come first. Phase 4 shares no files with Phases 2 and 3, so a second engineer can start it now. Item codes such as A1 refer to the plan.

## Phase 1: metering and quota (A1), code complete on the `bugs` branch, not live

The plan asked whether the free limit exists on the server at all. It does, for papers and worksheets: the backend checks before it calls Gemini. The check was weak, though. It read the counter, generated the paper, and only then wrote the new count, so parallel requests could all pass on the last credit and a failed write gave a free paper. Three paid routes had no plan check: a test made from a module, a worksheet written during a PDF download, and module processing. Video quizzes had none either, and answer-sheet checking had only a flat daily cap.

The "19 of 2" counter was a display fault. The dashboard took the larger of the server's count and the number of saved papers, and saved papers include question-bank papers, duplicates and imports that never cost a credit. The dashboard now shows only the server's count.

Migration 70 adds the `entitlements` table (plan, feature, monthly limit) and one database function that locks, checks and counts in a single step before any Gemini call. A failed generation gives the credit back, and a resent request is not charged twice. A refusal carries `code`, `feature_key`, `limit`, `used` and `upgrade_to`, and every upgrade card is built from it. Accounts already over their limit keep their papers and are refused on the next request. A daily job compares counted papers and modules with logged Gemini calls.

Papers and worksheets, including the two module routes above, are limited now. Copy checks, module processing and video quizzes are counted but not limited until someone sets a number, because teachers in a paying institute still resolve to the Free plan and would be blocked. Agent messages and previous-year questions are registered but not counted yet. The agent moves to Phase 4, and the question bank to Phase 3, because browsers read it straight from the database.

## Phase 2: who gets in (A2)

The goal is that no teacher reaches a working account without a payment or a demo issued by a4ai. Start with one field on the teacher profile, `account_state`, with the values invited, demo, active, grace, lapsed and revoked. Every gate reads that field and no transition ever deletes data. Password reset must read it too, or a reset brings a revoked account back.

Next comes the institute plan, which Phase 1 is waiting for. The pricing page sells institutes a shared monthly pool, but the database knows only personal plans. A teacher in a paying institute should draw from the institute's pool, and a teacher who leaves should fall back to a personal plan while the papers stay with the institute. Once that works, set the limits for copies and modules. An institute at its seat limit gets an upgrade prompt, not silent overage.

Then close the public teacher signup and leave two ways in: a single-use invite and a payment link. Payment must create the account exactly once, retry when it fails, alert us, and have a written manual recovery. Match on phone number so that a second purchase does not create a second account. A failed renewal gives seven days of full access, then read-only. A refund moves the account to revoked and keeps the data for 90 days.

Students stay free but need a valid institute or batch code to sign up. Demos are issued from an internal screen in under 30 seconds, need a phone OTP, always carry an end date, and export with a watermark or not at all. Extending one requires a logged reason. Features outside a plan stay visible as a greyed card with the real name, the line "Not in your plan yet. You should also try this", the price difference and an upgrade button. The Phase 1 card already does this for refused actions. The plan builder must refuse any plan under ₹199.

This phase is done when a new visitor cannot reach a teacher dashboard without an invite or a payment, and a revoked account cannot get back in through password reset.

## Phase 3: abuse and the Gemini bill (A3)

The plan's note about ten requests per minute per IP is out of date. The backend already counts by user first and has separate limits per route. Those counters live in each server instance's memory, so they are only approximate. The missing piece is money: a daily rupee ceiling per account across all Gemini routes, and one switch in the database that stops all of them without a deploy. Only the background checker has a daily budget today. Move the single-question regenerate and answer-verify caps into the database as well, and log every Gemini call with user, route, tokens and cost. Video quizzes are not logged yet.

The second half is the database wall. The browser talks to Supabase directly, so row-level security is the only protection. Audit all four operations on every table, and write one test per table in which a teacher of institute A tries to read and write institute B. That suite is the deliverable. Move plan changes, member roles and student deletion behind the backend, and put previous-year questions behind a counted function.

For logins, check that the existing captcha is enforced by Supabase and not just drawn on the page. Add a lockout after repeated failures and a cap on simultaneous sessions per seat. Confirm that the September key rotation really happened, and scan the full git history of both repositories for secrets.

## Phase 4: agent memory (B1)

The agent loses its conversations on every deploy because it writes to a local SQLite file. The Postgres version is already written. Apply `agent/sql/agent_store_supabase.sql`, set `AGENT_STORE=postgres` and `AGENT_STORE_URL`, and confirm that the read-only role still cannot write business data. It is done when a conversation survives a redeploy. Count agent messages against the plan in the same change. The project log says the agent service is not deployed yet, so confirm that first.

## Phase 5: known bugs (A5)

Two of the six are finished. The counter was fixed in Phase 1. Contest submit works again: the live backend accepted the `X-Attempt-Id` header when checked on 24 December, so `hotfix/cors-attempt-id` needs no further work.

The quickest remaining fix is automatic logout. `useIdleLogout.tsx` signs the user out of every device, and passing `{ scope: "local" }` limits it to the current one. "Class Class 12" comes from places that add "Class" to a value that already has it, including the recent tests row in `TeacherDashboardPage.tsx` and `MyTestsView.tsx`. Default test names need the chapter or the marks in them. The dashboard should keep one floating button.

## Phase 6: checker accuracy and AI cost (B2, B3, B4)

Nothing changes in a prompt until there are at least 50 real handwritten sheets with a teacher's marks. Measure today's accuracy on them and report misread handwriting separately from missed mistakes, because they need different fixes. Then try a cheap first pass for clearly right and clearly blank answers, and send only the doubtful ones to the expensive model. The target is 95% accuracy under ₹2 a sheet.

For previous-year questions, measure the chapter-tagging error on 200 questions first. If it is under 5%, a second model is not worth its cost. The usage log from Phases 1 and 3 gives the cost per feature, which three pricing decisions are waiting for.

## Phase 7: speed and scale (A4)

Build for about 500 people at once. Ten thousand registered users do not need more than that, and Vercel already spreads requests, so there is no load balancer to add. The code already defaults to the transaction-mode database port, 6543. Check that the live settings do not override it, then run a load test and record the numbers. After that, reduce the 12.6-second cold start by loading PDF and Word libraries only where they are used, cache the question bank and chapter lists, and move paper generation to the job queue the checker already uses. Gemini's own rate limit is the real ceiling, so requests above it should wait in a queue instead of failing.

## Decisions needed from the owner

Existing free users: the plan recommends moving about 2,000 accounts to read-only and closing only new signups. Phase 2 cannot start its cutover without this answer.

Public sample: the plan recommends one watermarked sample paper that cannot be saved or downloaded, and nothing else in public.

Plan numbers: how many copy checks, modules and video quizzes each plan includes, and whether Free gives one paper a month (the pricing page) or two (the build plan and the dashboard).

31 December checkpoint: the plan asks for the threshold to be written down before the date passes. That is a business call and no phase depends on it.

# Teacher feature ledger (Part 2, Step 1A)

Every control a teacher had on `origin/main` (f1f4bee) in the dashboard shell and on Home, where it is now and
whether it works. **No row may say "missing".** "Checked" = how it was verified: `e2e` = `tests/e2e/teacher-feature-ledger.spec.ts`
clicks it on a mocked account; `unit` = a vitest; `capture` = seen in the capture run; `code` = traced in code only.

Tabs other than Home are unchanged files that now render inside the new shell (their own buttons, menus, modals,
filters and exports are exactly as on main). Their row-level ledger is added tab by tab when Step 4 converts them.

Totals (shell + Home): **52 on main → all 52 still there**: 49 working, 2 removed by the brief (the invented
notification items and the always-on dot, rows 25–26, the bell and panel stay), 1 kept without an entry point on
purpose (Invite student: it had none on main either, row 51). The invented stat numbers became real ones.
New since main: 6 (Collapse, Home colour picker, Reset to default, three Home tiles).

## Shell (sidebar, top bar, menus, global)

| # | On origin/main | Where it is now | Works | Checked |
|---|---|---|---|---|
| 1 | Logo → Home | Sidebar logo (desktop + phone drawer) | yes | e2e |
| 2 | Sidebar: Dashboard | Sidebar: Dashboard | yes | e2e |
| 3 | Sidebar: My Tests | Sidebar: My Tests | yes | e2e |
| 4 | Sidebar: Attendance | Sidebar: Attendance (renamed "Attendance & Marks" in Step 2) | yes | e2e |
| 5 | Sidebar: Students | Sidebar: Students | yes | e2e |
| 6 | Sidebar: Analytics | Sidebar: Analytics | yes | e2e |
| 7 | Sidebar: Assignments | Sidebar: Assignments | yes | e2e |
| 8 | Sidebar: Fees (pilot institutes) | Sidebar: Fees (same flag) | yes | e2e |
| 9 | Sidebar: Modules | Sidebar: Modules | yes | e2e |
| 10 | Sidebar: Calendar | Sidebar: Calendar | yes | e2e |
| 11 | Sidebar: My Section (proctor, flag off) | same, same flag | n/a (flag off on main too) | code |
| 12 | Sidebar: AI Tools | Sidebar: AI Tools | yes | e2e |
| 13 | Sidebar: a4ai Agent (institute staff) | Sidebar: a4ai Agent | yes | e2e |
| 14 | Phone: hamburger opens the menu | Top bar "Open menu" → drawer | yes | e2e |
| 15 | Phone: close (X) | Drawer "Close menu", Esc, tap outside | yes | e2e |
| 16 | Plan card: plan name, tests used / limit, progress | Sidebar footer plan card | yes | capture |
| 17 | Plan card: "Valid till …" (paid plans) | Sidebar footer plan card | yes | code |
| 18 | Plan card: Upgrade → /pricing ("Coming Soon", disabled, on phones) | Sidebar footer: Upgrade / "Coming soon" | yes | e2e |
| 19 | "Need help?" → Documentation (a4ai.in/docs, new tab) | Sidebar footer: Help and docs | yes | e2e |
| 20 | — | Sidebar: Collapse / Expand (new in the pilot, remembered) | yes | e2e |
| 21 | Search box: tests by title / subject / class | Top bar search (phone: search button → row) | yes | e2e |
| 22 | Search suggestions: 13 shortcuts (Dashboard, My Tests, Attendance, Students, Analytics, Modules, AI Tools, AI Paper Checker, PDF to Contest, Community Quiz, Create Test, Host Contest, Pricing) | Same 13, same targets | yes | e2e (3 sampled) + code |
| 23 | Text size menu (Aa) | Top bar Aa (desktop/tablet), account menu → Text size (all) | yes | e2e |
| 24 | Bell → notifications panel | Bell → panel | yes | e2e |
| 25 | Panel items "Welcome to a4ai!", "Community Quiz is here!" (hard-coded) | Removed (invented); panel says "No notifications yet" | by design (Step 1A.5) | e2e |
| 26 | Red unread dot on the bell (always on) | Removed (it never meant anything) | by design (Step 1A.5) | capture |
| 27 | Profile button (name, "Educator") | Avatar + name (desktop), avatar (phone) | yes | e2e |
| 28 | Profile menu: name + email | Account menu header | yes | e2e |
| 29 | Profile menu: My Profile → /settings | Account menu: My profile | yes | e2e |
| 30 | Profile menu: Language → English / हिंदी | Account menu: Language radio | yes | e2e |
| 31 | Profile menu: Appearance → Dark Mode | Account menu: Dark mode | yes | e2e |
| 32 | Profile menu: Appearance → Color Scheme (9 colours, not saved) | Account menu: Colour ▸ (10: coral default + the 9) and Home hero "Colour"; saved per user | yes — now really works | e2e + unit |
| 33 | Profile menu: Appearance → Text Size (Small / Medium / Large) | Account menu: Text size | yes | e2e |
| 34 | Profile menu: Logout | Account menu: Log out | yes | e2e |
| 35 | Help bubble (StaticSarthi) + chips that open tabs | Bottom-right, same component | yes | capture |
| 36 | Ask a4ai launcher (desktop) + agent sheet | Same, z-45 | yes | e2e (agent.spec) |
| 37 | Floating mic (phones) | Same, restyled, bottom-right on teacher routes; slides away while scrolling down, back on scroll up / stop, never while listening, thinking or speaking | yes | unit + e2e |
| 38 | Shortcuts: Ctrl/⌘+K, Ctrl/⌘+Shift+O, "/" | Unchanged (AskA4aiLauncher) | yes | e2e (agent.spec) |
| 39 | `?tab=` deep links (assignments, modules, agent, analytics, tests, fees) | Unchanged | yes | e2e |

## Home

| # | On origin/main | Where it is now | Works | Checked |
|---|---|---|---|---|
| 40 | Hero button "Create & Check Test Paper" → test generator | Hero: heading "Create a test paper" + button "Start a paper" (same target); greeting is one small line above it | yes | e2e |
| 41 | What's New: AI Paper Checker → `?tab=check` | Tile: Check answer sheets | yes | e2e |
| 42 | What's New: Community Quiz → `/teacher/community-quiz/new` | More tools: Video to quiz | yes | e2e |
| 43 | What's New: Host Contest → `/contests` | More tools: Host a contest | yes | e2e |
| 44 | What's New: Join Institute → `/join-institute` | More tools: Join an institute (+ institute card's own button when not in one) | yes | e2e |
| 45 | What's New: My Tests → tests tab | Recent tests: View all (+ sidebar) | yes | e2e |
| 46 | AI Teaching Tools: AI Paper Checker / Test Generator / Video to Quiz | Tile / hero / More tools (one click each) | yes | e2e |
| 47 | AI Teaching Tools: Worksheet Studio → Assignments › Worksheet | More tools: Worksheet studio | yes | e2e |
| 48 | AI Teaching Tools: Smart Flashcards / PYQ Question Bank | More tools: Flashcards / Question bank | yes | e2e |
| 49 | AI Teaching Tools: Explore All Tools → AI Tools tab | More tools: All tools | yes | e2e |
| 50 | Recent tests: title (→ My Tests), 📄 PDF, 🔑 Key, status chip | Recent tests: title, Paper, Answer key, status badge | yes | e2e |
| 51 | Invite Student modal (no button opened it; submit sent nothing) | `InviteStudentModal.tsx`, still no entry point | kept, not exposed | code — see below |
| 52 | Institute card: batches → Students tab, Show more batches, Join Institute | Same component, restyled | yes | e2e |
| — | Stat tiles (156 students, 92 %, 8 h invented; tests created) | "This month": tests created, tests left on the plan (real) | yes | capture |
| new | — | Home tiles: Attendance & Marks, Your students, Class analytics | yes | e2e |
| new | — | Colour picker on Home (+ Reset to default) | yes | e2e + unit |

## Invite student — why it has no button

On main the modal sat in the page with `showInviteModal` never set to true; its submit only flipped a "Sent!" state
for 2 seconds. It was first opened by an "Invite Student" button in `84e205d` ("new teacher dashboard") and never
had a backend. The repo has no student-invite endpoint: students join through access codes (`/student`) or are added
by the institute. To ship it: a server endpoint that sends the invite — an edge function with a mail provider, or an
RPC that writes an `invites` row a worker emails — passed to `InviteStudentModal` as `sendInvite`, then a button
(Students tab is the natural place). Without `sendInvite` the form says "Sending invites isn't available yet" instead
of faking success.

## Colour picker — syncing across devices (not built)

Saved per user in `localStorage` (`a4ai_teacher_accent:<user id>`). To follow a teacher across devices it needs a
column on the teacher's row (e.g. `profiles.dashboard_accent text check (value in (…10 keys…))`) — a migration — plus
an own-row update policy (profiles is already owner-updatable, but `13_role_hardening` guards some columns, so the
new column must be allowed there), a read in AuthProvider/profile load, and the local value as the fallback while
offline. The pre-paint script would keep reading localStorage, written whenever the server value arrives.

# Teacher screens checklist (Part 2, Step 0)

Built from the routing (`src/App.tsx`), the teacher nav (`src/lib/teacherNav.ts`) and each tab's code — not from
memory. Every row is ticked in the Part 2 report. Status: **done** = on the new design system and checked against
the edge-case matrix; **shell** = renders inside the new shell, content not converted yet; **—** = not started.

Checkpoint (Steps 1 / 1A / 1B): the shell and Home are done; everything else is "shell" (Step 4 converts it).

## /dashboard tabs (`src/pages/TeacherDashboardPage.tsx`)

| # | Screen | Opened by | Code | Status |
|---|---|---|---|---|
| 1 | Shell: sidebar (desktop, collapsible rail), phone drawer, top bar | always | `ui/ds/AppShell.tsx` | done |
| 2 | Top bar search + suggestions (desktop field, phone row) | top bar | `TeacherDashboardPage` `SearchBar` | done |
| 3 | Notifications panel | bell | `TeacherDashboardPage` | done |
| 4 | Account menu (profile, language, dark mode, colour ▸, text size, log out) | avatar | `TeacherDashboardPage` | done |
| 5 | Colour picker popover | Home hero "Colour" | `teacher/AccentPicker.tsx` | done |
| 6 | Text size menu (Aa) | top bar | `FontSizeMenu.tsx` | shell (shadcn menu, now black) |
| 7 | Home | `dashboard` | `teacher/home/TeacherHome.tsx` | done |
| 8 | Invite student modal | — (no entry point, no backend) | `teacher/home/InviteStudentModal.tsx` | done (kept, unreachable) |
| 9 | Help bubble + its chat panel | bottom-right | `chat/StaticSarthi.tsx` | shell (accent + z only) |
| 10 | Ask a4ai launcher, agent sheet, floating mic (phones) | global | `agent/AskA4aiLauncher.tsx`, `voice/FloatingMic.tsx` | done (Step 1.3) |
| 11 | My tests: list, filters, search, ⋯ menu | `tests` | `teacher/MyTestsView.tsx` | shell |
| 12 | My tests: delete dialog (two steps), Checking Link modal, paper preview | ⋯ menu / row | `MyTestsView`, `CheckingLink.tsx`, `preview/PaperPreviewModal.tsx` | shell |
| 13 | Attendance & Marks: day + class picker | `attendance` | `attendance/AttendancePage.tsx`, `TeacherAttendanceView.tsx` | shell |
| 14 | Attendance sheet (P/A/L, search, filter, test marks bar, save) | Open class | `TeacherAttendanceView` | shell |
| 15 | Saved-on-this-device (offline queue) panel, conflict choice | offline save | `TeacherAttendanceView` | shell |
| 16 | Notify parents (attendance) / Send marks to parents / Remove test dialog | sheet buttons | `NotifyParentsModal`, `TestMarksNotifyModal`, alert dialog | shell |
| 17 | Students: institute card + batches | `students` | `institute/InstituteTeacherPanel.tsx` | done (restyled in the pilot) |
| 18 | Students: directory, filters, export CSV, mark attendance link | `students` | `teacher/TeacherStudentsTab.tsx` | shell |
| 19 | Students: add student modal (admin/HOD), edit student modal, student detail | buttons / row | `TeacherStudentsTab`, `TeacherStudentEditModal` | shell |
| 20 | Report card / student profile | Students → Profile | `/institute/students/:id` → `pages/StudentProfilePage.tsx` | shell (own page) |
| 21 | Analytics: Overview · Marks · Attendance · Students | `analytics` | `teacher/TeacherAnalyticsTab.tsx`, `teacher/analytics/*` | shell |
| 22 | Analytics: student drawer, question analysis, export | row / buttons | `analytics/StudentBits.tsx`, `QuestionAnalysis.tsx` | shell |
| 23 | Assignments: list / create / submissions | `assignments` | `teacher/TeacherAssignmentsTab.tsx` | shell |
| 24 | Assignments: copy submissions (link settings, review drawer, publish) | assignment → Copy submissions | `teacher/copySubmissions/*` | shell |
| 25 | Worksheets (sub-tab of Assignments) | Assignments → Worksheet / Home "Worksheet studio" | `teacher/WorksheetGenerator.tsx` | shell |
| 26 | Fees: own classes' dues, ledger, statement PDF | `fees` (VITE_FEES_INSTITUTES) | `teacher/TeacherFeesPanel.tsx`, `institute/fees/StudentLedger.tsx` | shell |
| 27 | Fees: Record payment modal | Fees → Record fee payment | `institute/fees/RecordPaymentModal.tsx` | shell (position checked) |
| 28 | Modules: create + list, inline modal | `modules` | `pages/ModulesPage.tsx` | shell |
| 29 | Calendar: month / week / agenda, create event, event detail | `calendar` | `teacher/TeacherCalendarTab.tsx` | shell |
| 30 | My section (proctor) | `section` — hidden (`PROCTOR_UI_ENABLED` off) | `attendance/ProctorSectionView.tsx` | n/a while the flag is off |
| 31 | AI tools tab | `ai-tools` | `TeacherDashboardPage` | shell |
| 32 | a4ai Agent workspace (history panel / drawer, chat) | `agent` (institute staff) | `agent/AgentWorkspace.tsx` | shell (shadcn, now black) |

## Teacher routes outside /dashboard tabs

| # | Screen | Route | Code | Status |
|---|---|---|---|---|
| 33 | Test generator (AI generator form, generated paper, preview, PDF/DOCX export, contest modal, guest login) | `/dashboard/test-generator` | `TestGeneratorPage.tsx`, `TestGeneratorForm.tsx`, `GeneratedTestView.tsx`, `contest/CreateContestModal.tsx`, `LoginModal.tsx` | — (last in Step 4) |
| 34 | NCERT test builder | `?tab=builder`, `/dashboard/test-builder` | `TestBuilderPage.tsx` | — (last) |
| 35 | Check copies: list, new check, check session, copy viewer, leaderboard, parents dialog, actions menu | `?tab=check` | `checker/*` | — (last) |
| 36 | PDF to contest | `?tab=contest-pdf` | `contest/ImportContestFromPdf.tsx` | — (last) |
| 37 | Video to quiz, my quizzes, quiz leaderboard | `/teacher/community-quiz/new`, `/teacher/community-quizzes`, `…/:id/leaderboard` | `pages/teacher/*` | — |
| 38 | Contests (create, mine, live, leaderboard) | `/contests…` | `ContestLandingPage.tsx` … | — (shared with students) |
| 39 | Flashcards | `/dashboard/flashcards`, `…/deck` | `pages/flashcards/*` | — (shared with students) |
| 40 | Old analytics page (sample data) | `/dashboard/analytics` | `AnalyticsPage.tsx` | — (fake data, Step 3) |
| 41 | Join institute | `/join-institute` | `pages/institute/JoinInstitutePage.tsx` | — |

Not in this task (per the brief): settings (`/settings`), institute, student and pricing pages.

# a4ai — Hierarchy & Access Control (MSIT build)

Ye file repo root me rakho. Claude Code har session me ise padhta hai — yahi "god-level context" hai.
Frontend → Supabase directly (no backend API for institute ops). **Authorization = Supabase RLS + SECURITY DEFINER RPCs. UI filtering is NOT security.**

## Hierarchy

```
Institute (owner / admin)
 └─ Department (ECE)            ← HOD (institute_members.role='hod', department_id)
     └─ Section (ECE-2, year)   ← Proctor / class teacher (proctor_assignments, 1 per section)
         ├─ main batch "ECE-2"  ← normal attendance + subject teachers (teaching_assignments)
         └─ lab batches "ECE-2 A/B/C"  ← lab attendance only
              └─ Students (students.section_id, batch_id = main batch; lab_batch_id = A/B/C — step 5)
```

## Access matrix (target)

| Who | Sees | Can change |
|---|---|---|
| Owner/Admin | whole institute, every dept | everything; assigns HODs, departments; unlimited attendance edits |
| HOD | ONLY own department: its sections, teachers teaching there, students, attendance (read) | create/delete sections, assign proctor + subject teachers, timetable, lab batches |
| Proctor | ONLY own section(s): students, all subjects + their teachers, all attendance of the section | correct marks ≤ 7 days (reason required, logged), mark on behalf of a teacher |
| Subject teacher | ONLY sections/batches they teach (teaching_assignments / timetable_slots) + those students | mark own classes (≤ 2 days), assignments/announcements/events only to own batches |
| Student (access code, no auth) | own profile, own section's + own lab batch's assignments/announcements/events — i.e. only from teachers assigned to them | submit assignments |

A teacher can be several at once (HOD + subject teacher, proctor + subject teacher). Role = union of scopes.

## ID conventions (do not break)
- `teaching_assignments.teacher_id`, `timetable_slots.teacher_id`, `teacher_batches.teacher_id`, `batches.proctor_id` = **auth user_id**
- `proctor_assignments.teacher_id` = **institute_members.id** (FK), UNIQUE(section_id)
- `teacher_batches` is LEGACY — do not use it for access (it's why teachers saw everything). Stop writing to it.
- MSIT institute_id `6563b6a1-6062-4e00-a9fe-3cf7ae77a885`

## Access helpers (supabase/migrations/01_access_helpers.sql)
`a4_is_inst_admin(inst)`, `a4_my_hod_dept_ids()`, `a4_my_proctor_section_ids()`, `a4_my_teaching_batch_ids()`,
`a4_can_view_section(id)`, `a4_can_manage_section(id)`, `a4_can_view_batch(id)`, `a4_can_view_student(id)`,
`get_my_access()` → `{institute_id, primary_role, home_route, hod_department_ids[], proctor_section_ids[], teaching_batch_ids[]}`.
All RLS policies and all dashboards must use these — never re-implement role logic in a component.

Existing attendance RPCs (keep, already scoped server-side): get_my_proctor_sections, get_section_context, get_proctor_section_day/monthly, get_section_edit_log, get_class_roster, save_class_attendance, get_teacher_day_sessions, get_my_teaching_targets, get_my_class_teachers, get_monthly_attendance, assign_proctor, create/delete_timetable_slot, get_member_directory.

## Audit findings (component by component, 29 Sep 2026)
1. **InstituteDashboardPage.fetchData** — any member (teacher/HOD) falls into the member branch and loads the WHOLE institute (batches, students, depts, sections). ← main reason HOD sees everything. Member lookup also has no `status='active'` filter. Must be admin-only; others redirect to their home_route.
2. **AdminDashboardPage (HOD)** — UI scoped to own dept, but loads all institute students/members. Route is `/admin`; move to `/hod`. Needs institute-dashboard look (step 3).
3. **HODAttendanceDashboard** — dept filter defaults to HOD dept but "All" is selectable; queries whole institute.
4. **TeacherStudentsTab** (~L242) — fallback to ALL institute batches when teacher has none (`allInstBatches.length > 0` is always true) → every teacher sees every student.
5. **TeacherAssignmentsTab** — batch list = all institute batches; assignment list = all institute assignments → teacher can post to any batch.
6. **TeacherCalendarTab** — all institute batches/events; `.single()` on members breaks for multi-row.
7. **TeacherAnalyticsTab** — mixes teaching_assignments + teacher_batches; verify it uses only teaching scope.
8. **InstituteTeacherPanel** — "My Batches" from legacy teacher_batches or whole department. Use `get_my_teaching_targets`.
9. **AssignTeacherModal** — writes legacy teacher_batches. Replace with HOD subject-assign flow or delete.
10. **InstituteAttendanceView** — 100% demo data (DEMO_TEACHERS). Delete or replace.
11. **StudentPortalPage** — anon client; assignments/announcements filtered by `batch_id` only. Anyone with anon key can read any batch. Lab-batch posts invisible to students. Needs access-code RPCs.
12. **StudentProfilePage** — reads legacy `attendance` JSONB table → always 0% under v2. Use attendance_records. Must be guarded by `a4_can_view_student`.
13. **PrivateRoute** — only checks session, no role. Add RoleRoute on `get_my_access()`.
14. **AttendancePage / TeacherAttendanceView / ProctorSectionView** — already server-scoped via RPCs. Keep.

## Steps (one per Claude Code session, one git commit each)
- **0. Audit** — run `00_audit_schema.sql`, save output to `supabase/audit_2026-09-29.csv`. Use it before writing any policy.
- **1. Login barrier** — apply 01_access_helpers.sql. `AccessProvider` (context) calls `get_my_access()` once after login; `RoleRoute allow={["admin"]}` etc.; `/institute` admin-only, `/hod` HOD (+admin preview), `/dashboard` teachers; login redirects to `home_route`.
- **2. RLS** — replace SELECT/INSERT/UPDATE/DELETE policies on departments, sections, batches, students, subjects, teaching_assignments, proctor_assignments, timetable_slots, class_sessions, attendance_records, calendar_events, assignments, announcements (staff side) using the helpers. Do NOT break anon student-portal reads until step 5. Write as a migration file; human runs it.
- **3. HOD dashboard UI** — same shell as InstituteDashboardPage (sidebar, stat cards, header, buttons) with tabs: Overview · Sections · Teachers · Students · Attendance · Timetable. Dept-scoped data only.
- **4. Proctor & teacher scoping** — fix findings 3–10.
- **5. Student portal** — `students.lab_batch_id`, `batches.is_lab`; SECURITY DEFINER RPCs keyed by access code (`get_student_feed(code)`, `submit_assignment(code, …)`); then remove anon table policies.
- **6. Clean reset + fresh run** — delete MSIT depts/sections/batches/students/attendance (script generated from audit FKs), re-create ECE → ECE-2 (2025) → upload `ECE-2_2025_students_upload.xlsx`.

## Progress log (update after every step)
- [x] Step 0: `00_audit_schema.sql` run on live DB (29 Sep). Full CSV → save as `supabase/audit_2026-09-29.csv` (306 rows).
- [x] `01_access_helpers.sql` applied on live DB (29 Sep, "Success"). All 9 functions exist.
- [x] Step 1 (first pass, committed): `src/context/AccessProvider.tsx`, `src/components/routing/RoleRoute.tsx`, App.tsx routes wrapped (`/institute` admin, `/hod` admin+hod, `/dashboard` all staff), AccessProvider wrapped in main.tsx, login redirects to `home_route`.
  These were written in chat WITHOUT seeing the repo — import paths (`./AuthContext`, `../lib/supabase`) may be wrong. Verify against real files.
- [x] Step 1 fix (committed): AccessProvider exposes `{ access, loading }`, RoleRoute shows "Loading…", `/admin` → `/hod` redirect. `npm run build` passes.
- [ ] Step 1 test: admin→/institute, HOD→/hod (typing /institute bounces back), teacher→/dashboard, F5 keeps session.
- [x] Step 2 written: `02_rls_policies.sql` + `02_rls_rollback.sql`. Pre-flight: only 3 test teachers on legacy teacher_batches (Aakash, Nitin, proctor@msit) — accepted.
- [x] Step 2 code cross-check (29 Sep). B1 (INSERT…RETURNING fails SELECT policy for new section) → FIXED in 02 with column-based OR on dept/sec/batch SELECT.
- [x] Step 2 applied on live DB + tested. HOD test pass (29 Sep): teacher@msit.a4ai.in promoted to hod ECE for testing; sees only ECE (7 batches, 45 students).
- Known after Step 2 (accepted, fix later):
  - ~~B2~~ (fixed in Step 5 code — portal uses supabasePortalClient): StudentPortalPage uses the shared persisted client → if staff is logged in in the same browser, portal requests carry staff JWT and anon policies don't apply. Test portal in incognito. Fix in Step 5 (separate non-persisted client or access-code RPCs).
  - B3: teachers only on legacy teacher_batches see empty dashboards until HOD assigns them via teaching_assignments.
  - HOD still sees ALL institute `institute_members` and `subjects` (AdminDashboardPage.tsx:275-277) — needs policies in a separate migration (02b), after checking every component that reads institute_members.
  - ~~UI still shows actions RLS now blocks: teacher "Add student" (TeacherStudentsTab:405), teacher "All batches" calendar event (TeacherCalendarTab:245). Access-code insert at TeacherStudentsTab:422 ignores errors.~~ Fixed in Step 4.
  - JoinInstitutePage fallback (:143-186) is broken (upsert ignores errors, shows "Joined!"). Main path is join_institute_by_code RPC.
  - ~~HODDashboardPage.tsx is dead code; /hod renders AdminDashboardPage.~~ Fixed in Step 3.
  - Unverified: whether join_institute_by_code / create_timetable_slot / assign_proctor / get_member_directory check the caller's role (definitions not in repo).
  - BulkStudentUpload: ALWAYS pick dept + section in the dropdown, else department_id/section_id go null and only admin sees those students.
- [x] Step 3 (29 Sep): `/hod` = `src/pages/hod/HODDashboardPage.tsx` (AdminDashboardPage deleted). Shell/classes shared via `src/pages/institute/dashboardTheme.tsx` (customStyles + Icons, moved verbatim from InstituteDashboardPage). Tabs Overview · Sections · Teachers · Students · Attendance · Timetable. Dept from `useAccess()` (HOD: hod_department_ids; admin preview: dept picker, no "All"); every query filters by department. New section = main batch + optional labs A/B/C (institute_id, department_id, section_id always set). Section delete only if 0 students + 0 class_sessions (batch delete cascades). Subject assign → teaching_assignments only, per batch (main/lab). Timetable via create/delete_timetable_slot with explicit batch. `HODAttendanceDashboard` got `lockDeptId` (no dept dropdown, no institute-wide fallback, sessions filtered by the dept's batches). `npm run build` passes.
- [x] Step 3 test (30 Sep, browser): HOD login → /hod shows only ECE; section create → 4 batches with institute_id/department_id/section_id set; subject assign on main batch only; section delete — all pass.
- Known after Step 3:
  - `get_proctor_section_day` / `get_proctor_section_monthly` definitions not in repo — may reject a non-proctor HOD. UI hides Overview "Today" strip + Attendance section cards on error (console.warn). Verify/fix HOD access in a 03 migration.
  - Cross-dept teacher search in HOD TeacherPicker reads `institute_members` directly (active, teacher/hod, max 10, only id/user_id/name/email) — `// TODO 02b` in code; replace with a scoped RPC once institute_members RLS lands.
  - HOD page still calls `get_member_directory(institute)` to fill missing names (only used for its own scoped member list) — include in the 02b review.
  - Pre-existing tsc errors (Vite build unaffected): App.tsx `<Toaster position>`, InstituteDashboardPage overview search `activeTab !== "students"` narrowing.
- [x] Step 4 (30 Sep): `src/hooks/useMyScope.ts` = the only source of teacher-side scope (useAccess: teaching_batch_ids + all batches of proctor_section_ids; admin = all institute batches; `canManageStudents`/`manageableBatches` = admin/HOD only). Never teacher_batches. Findings fixed:
  4 TeacherStudentsTab — no fallbacks; empty state "Aapko abhi koi batch assign nahi hua — HOD se contact karein"; Add student only admin/HOD, into manageableBatches, payload sets department_id + section_id; access-code insert error → toast.warning.
  5 TeacherAssignmentsTab — batch dropdown + assignment list = scope batches only (legacy teachers lose sight of old posts outside scope — accepted).
  6 TeacherCalendarTab — scoped batches/events/deadlines (+ institute-wide events); "All Batches (Public)" admin-only; no institute_members `.single()`.
  7 TeacherAnalyticsTab — scope from hook; teacher_batches + batches.proctor_id queries removed.
  8 InstituteTeacherPanel — My Batches from hook; own member row read multi-row safe; email auto-link update removed.
  9 AssignTeacherModal deleted (it wrote to non-existent `batch_teachers`). Admin "📚 Batches" modal/teacher card now read + write `teaching_assignments` (assign = batch + subject; remove = delete TA rows). No `.insert/.update/.upsert` on teacher_batches left in src (only the legacy cleanup delete in removeTeacher).
  10 InstituteAttendanceView deleted (was lazy-imported, never rendered).
  12 StudentProfilePage — `a4_can_view_student` RPC first ("Access nahi hai" on false/error); attendance from attendance_records + class_sessions.session_date (% = present / all marked, leave in total); route wrapped in RoleRoute (all staff).
  Realtime callbacks in Assignments/Calendar call the latest loadData via ref (else they reload with an empty scope). `npm run build` passes. No 03 migration needed.
- [x] Step 4 test (30 Sep, browser): proctor.ece (only CSE-1 DSA), nitin.test (empty state), proctor@msit (ECE-1 + lab A) — pass.
- Known after Step 4:
  - TeacherStudentsTab attendance % still reads legacy `attendance` JSONB table (shows 0% under v2) — switch to attendance_records like StudentProfilePage.
  - HODAttendanceDashboard still READS teacher_batches (display mapping only, not scope). Remove when convenient.
  - `src/hooks/useInstituteTeacher.ts` is unused and reads non-existent `batch_teachers` — delete later.
  - "My Section" (get_my_proctor_sections) also shows a legacy section via batches.proctor_id — re-check after the Step 6 reset.
- [x] Step 5 code (30 Sep): `05_student_portal.sql` (batches.is_lab + backfill " A/B/C", students.lab_batch_id; private `a4_student_id_from_code` with explicit REVOKE; RPCs `get_student_by_code` (volatile, updates last_used_at), `get_student_feed` (own batch + lab batch; announcements/events also institute-wide), `submit_assignment` (own batch/lab only, file path must be `<inst>/<assignment>/<student>_…`, graded = locked); grant to anon+authenticated). `05b_drop_anon_policies.sql` drops anon_read/anon_submit/anon_verify_code ("Public read institutes" kept, commented). Frontend: `src/lib/supabasePortalClient.ts` (persistSession/autoRefresh off, own storageKey) → StudentPortalPage uses only the 3 RPCs + storage upload (no `.from()` on tables; chat is localStorage-only since `batch_messages` doesn't exist); feed polls every 60 s + on focus; StudentCalendar has no DB access (events via props). HOD new section/lab batch sets is_lab. BulkStudentUpload: `lab_batch` column → lab_batch_id (same section; "ECE-2 A" or "A"), section/department fall back to the matched batch, exact batch-name match first (was able to pick "ECE-2 A" for "ECE-2"). Teacher side: labs in scope for proctors / teachers assigned to a lab; no teacher UI posts announcements. Anon-read grep: only StudentPortalPage + StudentCalendar read tables without login (JoinInstitutePage is PrivateRoute; debug-dashboard.tsx not routed). `npm run build` passes.
- [x] Step 5 DB (30 Sep): 05 applied (reviewed version — submit_assignment also requires the file URL to start with this project's storage host + text answer max 20000; repo file synced), RPC tests pass (code 15DEB3), 05b applied, anon count test = 0/0/0.
- Known after Step 5:
  - anon can read institutes.join_code → anyone can join MSIT as teacher → then sees institute_members (02b leak). Replace with get_institute_public() RPC (name/logo only). ("Public read institutes" kept, commented, in 05b.)
  - Storage bucket "submissions": check the anon upload policy — path-restricted (`<inst>/<assignment>/<student>_…`) or whole bucket open? submit_assignment only accepts own-path URLs, but uploads themselves are governed by storage policies.
  - Access codes are 6 digits → anon can brute-force get_student_by_code. Needs longer codes or throttling (edge function).
  - `announcements.batch_id` is NOT NULL, so institute-wide announcements can't exist yet (feed already handles batch_id null).
  - ~~BulkStudentUpload auto-maps a "phone" column to parent_phone~~ Fixed in Step 6 prep (exact-match pass first; phone → students.phone via 06a).
  - Pre-existing tsc error: StudentCalendar `color2` style prop.
- [x] Step 6 prep (30 Sep, files only): `06a_students_phone.sql` (students.phone + gender — TeacherStudentsTab "Add student" already sent both, so that insert was failing). BulkStudentUpload header mapping = exact pass first, then includes pass; one header → one field; new `phone` field; ECE-2 xlsx maps phone→phone, parent_phone→parent_phone, section→batch, year→class_level, lab_batch→lab_batch. `06_reset_msit.sql` (guard on unhandled FKs → backup schema a4_backup_20260930 → delete 17 tables child-first → members' dept/section NULL → verify counts) + `06_restore_msit.sql` (parents first, on conflict do nothing, re-link members).
- [x] Step 6 run (30 Sep): reset done (guard found legacy tables attendance_sessions / batch_teachers / attendance_legacy → added to 06 reset/restore), fresh ECE → ECE-2 (2025, labs A/B/C) → upload: 43 students with institute/department/section/batch/lab_batch set; HOD /hod shows 43; admin RLS count 43. Verified 4 Oct: ECE-2 main 43; lab A 15 / B 14 / C 14 (matches the xlsx).
- [x] Fix (30 Sep): /institute Students tab + batch cards showed 0 — `InstituteDashboardPage` students query embedded `batches(name)`, which became ambiguous once 05 added students.lab_batch_id (2nd FK to batches) → PostgREST PGRST201, error ignored (`if (d.data)`). Now `batches!batch_id(name)` + error toast.
- Known after Step 6 prep:
  - Any new `students → batches` embed must name the FK (`batches!batch_id(...)` / `batches!lab_batch_id(...)`). Unused `src/hooks/useInstituteTeacher.ts` still has the ambiguous `batches(name)` embed (another reason to delete it).
  - Backup schema a4_backup_20260930 contains students' PII — `drop schema a4_backup_20260930 cascade;` 7 days after the fresh run is verified.
- [x] Backup schema a4_backup_20260930 dropped (7 Oct, by human).
- [x] Step 7 code (7 Oct): `07_security_hardening.sql` written from a READ-ONLY dump of live function/policy definitions (`supabase db query --linked`). Fixes: get_monthly_attendance / get_proctor_section_status / get_hod_department_overview had NO permission check (anon-callable, leaked student names + attendance) → a4_can_view_batch / a4_can_manage_dept; generate_student_access_codes admin/HOD only + 8-char crypto-random codes; assign_proctor checks section ∈ dept ∈ institute (HOD could take another dept's section); create_timetable_slot takes institute from the batch (cross-institute write); join_institute_by_code case-insensitive + dept teacher_code + sign-in check; create_institute sign-in check; get_member_directory scoped; anon revoked on legacy write fns (migrate_legacy_attendance, mark/edit_attendance, join_institute…). Policies: dropped "Public read institutes" + anyone_creates_institute; institute_members SELECT = own + admin + a4_my_visible_member_ids(); subjects SELECT scoped, hod_insert checks dept's institute. Storage: no listing of submissions/assignments; submissions upload only to a valid `<inst>/<assignment>/<student>_<ts>.pdf` (a4_valid_submission_path), PDF ≤ 10 MB; assignments upload only own institute/uid folder; institute-assets writes admin-only; question-images deletes removed. New RPC search_institute_teachers (HOD picker). Frontend: portal upload upsert:false, JoinInstitutePage RPC-only + full reload after join, HOD picker uses the RPC, removed unused exec_sql debugQuery. `exec_sql` does not exist in DB. `npm run build` passes.
- [ ] Step 7 run: deploy frontend FIRST → run 07 → verify block at end of file → test: portal PDF submit, HOD assign proctor + timetable + cross-dept teacher search, admin logo upload, teacher join with code, teacher monthly attendance.
- Known after Step 7:
  - BatchManagementPanel calls `get_institute_members_info`, which doesn't exist (falls back silently).
  - handle_new_user links a student row to any new auth user with the same email (count = 1). Fine while email signups require confirmation; re-check if confirmation is ever disabled.
  - WhatsApp OTP: code + secrets ready; blocked on Meta ("WABA has no permission to create message template" even after payment method). Send SMS hook must stay OFF. Rotate the WhatsApp token + hook secret (both were pasted in chat) once it works.

- [x] Step 7 run (10 Oct): 07 applied on live DB (search_institute_teachers etc. exist, "Public read institutes" gone).
- [x] Demo reset (10 Oct): `09_msit_video_reset.sql` run — 0 students, ECE → ECE-2 + A/B/C kept, 14 old members `inactive`,
  4 demo accounts active: admin.demo / hod.ece / proctor.ece2 / teacher.ece2 @msit.a4ai.in (HOD + proctor assigned in the UI).
  Backup schema a4_backup_20261010 (student PII) → drop after the demo is verified.
- [x] Smart Assignment Checker v2 (10 Oct, Yash's v1 continued; backend `app/services/smart_assignment_service.py`):
  rubric of MARKING POINTS (paper + key, one call) → per-point verdicts with evidence → server computes marks (0.5 grid).
  JWT on all endpoints, pipeline in threadpool, Gemini files deleted, temperature 0 + seed, borderline/low-confidence → "Review".
  Eval: `python scripts/eval_smart_checker.py` (backend). Needs REAL handwritten sheets with teacher marks for a true accuracy number.
- [x] Phase 4 code (10 Oct): portal submissions. Teacher attaches a PRIVATE answer key (bucket `answer-keys`, row in
  `assignment_ai_keys` — never in `assignments`, which students can read) → Submissions → "✨ AI check" (rubric once, then
  1 request per submission, 3 parallel — serverless-safe) → review per point → "Approve & send" writes grade/feedback →
  student portal shows them (get_student_feed unchanged). Shared UI: `src/components/checker/AiGradeBreakdown.tsx`.
- [ ] Run `10_smart_assignment_checks.sql` then `11_assignment_ai_check.sql` (11 turns submissions.grade int → numeric).
- Known after Phase 4:
  - `assignments` and `submissions` storage buckets are PUBLIC — anyone with a file URL can read question papers / student
    submissions. Make `submissions` private + signed URLs (portal + teacher view) in a later step.
  - A logged-in student (a4_my_student_ids) can read their own submission row incl. `ai_*` before the teacher approves.
  - Old test checker (`test_checker_router`) also runs the Gemini pipeline on the event loop — same threadpool fix needed.

- [x] Check Copies P1 code (11 Oct): ONE checker = Test Generator page → tab "✅ Check Copies" (`?tab=check&test=<id>`).
  Old pages TestChecker.tsx + SmartAssignmentChecker.tsx deleted; /dashboard/test-checker + /dashboard/assignment-checker redirect there.
  Flow: New check (paper from Test History = rubric built from saved answers WITHOUT AI, or photos of paper + optional key)
  → class roster (batch) or quick-add → per student multi-page camera (compressed in browser, `src/lib/imageCompress.ts`)
  → "Done & next" queues the AI check (3 parallel, 1 request per copy) → review → approve. Test History rows: "Check copies".
  DB: `12_copy_checker.sql` (check_sessions, check_sheets, private bucket answer-sheets). Backend: `app/routers/copy_checker_router.py`.
- [ ] Run 10 → 11 → 12 (12 needs 10). Local backend `.env`: SUPABASE_SERVICE_KEY == anon key (backend warns) → private-bucket
  downloads and history inserts fail until the real service_role key is set (check Vercel env too).
- Next (P2): per-student PDF report + class summary, WhatsApp share (Web Share API / wa.me to parent_phone), results in portal.

- [x] Step 8 code (11 Oct): role hardening, from READ-ONLY live checks (`supabase db query --linked`). Findings: no RLS
  policy reads user_metadata (5 functions read only `full_name`); `handle_new_user` copied metadata role → profiles.role;
  every user could UPDATE own profiles.role (table-level grant); only `notes` policies trusted profiles.role and
  notes DELETE had no owner check; 10 + 11 were NOT applied on live. `13_role_hardening.sql`: handle_new_user
  role = valid metadata role, NULL if metadata has none (Google/phone), 'teacher' for junk ('admin');
  `a4_sync_profile_role` (auth.users AFTER UPDATE of metadata) copies a later choice (AuthCallback updateUser,
  RoleSelectionPage) into a NULL profile role once — without it 13 + the AuthCallback change made every Google
  signup a 'teacher' profile; trigger `a4_guard_profile_role` (app JWT may set role once NULL →
  student/teacher/institute, never change it; service_role/SQL editor pass); notes insert/delete owner-only (no
  UPDATE policy = denied); `submissions` bucket private + `a4_submissions_staff_read` (a4_can_read_submission_object).
  Frontend: RoleAuthGate lost its "admin" bypass (UX only, self-chosen role); `/admin/pyq` (localStorage mock, no DB)
  → RoleRoute admin; AuthCallback inserts role only on a new profile row, then updates name/email without role;
  teacher "View PDF" → signed URL (`src/lib/submissionFiles.ts`); portal shows "Submitted ✓" (no session to sign);
  HODAttendanceDashboard no longer reads teacher_batches; useInstituteTeacher.ts deleted. platform_admins skipped
  (nothing reads it yet). Generator backend (prod rag-backend-kappa-three.vercel.app): no-token POST → 401;
  `check_usage` RPC = monthly plan quota per JWT user + in-memory IP limit 20/min. `npm run build` passes.
- [ ] Step 8 run: 10 → 11 → 12_copy_checker → 13_role_hardening → VERIFY 1 + VERIFY 2 at end of 13 → deploy frontend → test teacher View PDF,
  portal submit, Google login of an existing user (profile name refresh, no error), Google signup from /signup as
  student → profiles.role = 'student'.
- Known after Step 8:
  - 10 profiles have metadata role ≠ profiles.role (7× meta teacher / profile student, 1× institute/student,
    1× student/teacher, 1× institute/teacher) — left as is; profiles.role only gates notes now.
  - DashboardPage (fills a NULL profile role) is not routed — dead code. 63 auth users have no profile row.
  - Students can't re-open their own submitted PDF in the portal. Needs a backend endpoint (access code → signed URL).
  - `assignments` bucket still public (question papers; TeacherAssignmentsTab stores getPublicUrl) — separate commit.
  - `notes` bucket public + "Public Access for notes" SELECT; notes row delete doesn't remove the file.
  - Generator quota: check before / record after → parallel requests can exceed the monthly limit; IP limiter is
    per serverless instance; every new free account gets a fresh quota.
  - `/dashboard/test-generator` (incl. Check Copies tab since 59d10ac) is public by design — backend enforces JWT.
  - HODAttendanceDashboard fallback C still maps teachers to dept batches with fake room/time when nothing is assigned.

- [x] Careers (11 Oct): /careers = 2 roles only (Android Developer, Backend Engineer) + apply form. `14_job_applications.sql`:
  `job_applications` (RLS on, no policies → read only in Supabase dashboard), private `resumes` bucket (anon insert-only,
  `<uuid>/resume.pdf`, PDF ≤ 5 MB), `submit_job_application` RPC (validates, resume must exist, 1 per email+job per 24 h).
  Job ids hard-coded in CareersPage + the RPC — change both when roles change.
- [ ] Run 14 + VERIFY block, then submit one test application on /careers.

- [x] Lite mode (12 Oct): app also ships as a Play Store WebView wrapper → `src/styles/lite.css` (imported in main.tsx)
  kills CSS animations/transitions/backdrop blur (spinners excepted) + `MotionConfig reducedMotion="always"` in App.tsx.
  Chatbot = `src/components/chat/StaticSarthi.tsx` (fixed answers, no AI/network; Groq/OpenRouter browser calls removed).
  HODDashboardPage lazy → main bundle 1049 KB → 462 KB. Don't add new animations; new UI must look right without them.

- [x] Help bot AI back (12 Oct): StaticSarthi answers chips / 2+-keyword matches locally; other questions → backend
  POST /api/v1/chat with JWT. `15_ai_chat_quota.sql`: ai_chat_usage + a4_is_paid_user + consume_ai_chat_quota (free 10/day,
  paid unlimited, same message again counts against the 10). RAG-BACKEND chat.py: default limit 10, sends message hash.
- [ ] Run 15 + VERIFY, deploy backend (OPENROUTER_API_KEY must be set on Vercel), then frontend.

- Backend URLs (12 Oct): every FastAPI /api/v1 call builds its URL with `src/lib/apiBase.ts` (getBackendApiBase / backendUrl).
  Works whether VITE_BACKEND_URL / VITE_API_URL end in nothing, /api or /api/v1. Live VITE_BACKEND_URL had no /api → checker
  calls were 404. Don't build backend URLs from env vars directly. (Modules/worksheet still use VITE_API_URL root + /modules.)

- [x] NCERT builder quality — G0–G4.4 (22 Oct, branch `fix/ncert-builder-quality` in both repos; the old
  `feat/ncert-quality` + migration 18 are superseded, leave 18 unapplied). Audit report + baselines:
  RAG-BACKEND `test-generator-backend/docs/ncert-audit-class10-maths.md` (Class 10 Maths 10,793 rows → ~2.6k distinct;
  Symbol-font glyphs, flattened math, figure_ref cut to one digit, chapter ILIKE bug). One normalize()/content_hash
  (v2) per repo, shared fixtures `src/lib/ncert/ncert_normalize_fixtures.json` = backend `scripts/fixtures/…`.
  G4.1 backend: exact chapter match, ORDER BY …, id, stats fallback pages through all rows. G4.2: backup
  `a4_backup_20261022.ncert_questions_backup_20261022` APPLIED on live (91,906 rows, md5 equal; RESTORE line in
  `19_ncert_backup_20261022.sql`). G4.3: `19_ncert_quality_status.sql` (+ rollback) tested on a copy, NOT applied.
  G4.4: `scripts/ncert_quality_pass.py` dry run on copy `a4_backup_20261022.ncert_q_c10m_copy`: 1,657 visible.
- [x] G4.5 (22 Oct): migration 19 (+ generated `quality_rank`) APPLIED on live; quality pass APPLIED to Class 10 Maths
  only — counts = dry run (clean 470, fixed 93, needs_review 1,094, duplicate 9,136; 1,657 visible). Every other class:
  quality_status NULL = visible, unchanged. Log: RAG-BACKEND `docs/audit/g45-apply-class10-maths.md`.
- [x] G4.6 backend + G4.7 frontend committed on `fix/ncert-builder-quality` (both repos, pushed; NOT merged/deployed —
  prod deploys from `main` via the Vercel GitHub integration). Verified with the new backend run locally on prod data:
  3 NULL-class combos identical (rows, ids, stats); Class 10 Maths Circles 93 = stats, "Example 1" 62 → 2.
- [ ] Deploy: merge RAG-BACKEND PR first, then a4ai PR. Browser max-age=300 → ≤ 5 min stale; open builder tabs keep
  their in-memory lists until reload. CDN cache is per deployment (new deployment = cold cache).
- [ ] After deploy: anon INSERT policy lockdown on ncert_questions (separate branch). Rule 6 (granularity) undecided.
- Known: never write a new table into `public` for backups/copies (anon gets REST grants) — use an `a4_backup_*`
  schema. The Supabase Management API (`db query --linked -f`) rejects bodies > ~4 MB (413): split SQL per statement.
  `ncert_questions_insert_service` lets anon INSERT into ncert_questions — lockdown is a separate commit.
  Drop `a4_backup_20261022` (copy tables + full backup) after G5.
- [x] Upload flow DB (22 Oct, branch feat/student-upload): `18_upload_flow.sql` — assignment = upload link (link_token,
  window, attempts, mimes/size/pages, late/count policy, auto_publish); submissions = one row per attempt (attempt_no,
  idempotency_key, files jsonb, status enum incl. waiting_key/waiting_quota); attempt → check_sheets (source_bucket
  'submissions') + check_jobs (queue, claim/finish/sweep); results on check_sheets (per_question, needs_review_reasons,
  published); audit = smart_assignment_checks (publish/unpublish/override). Student RPCs (access code, never student_id):
  get_assignment_link, verify_access_code, create_submission, my_submissions; teacher: publish_results,
  unpublish_results, override_marks. Access-code limit in Postgres (access_code_attempts, WRONG codes only:
  20/10 min/IP or 10/10 min/code → 15 min lock; correct codes never limited). Bucket submissions: 10 MB,
  jpeg/png/webp/heic/pdf (link max_mb ≤ 10); unattached uploads > 24 h → hourly pg_cron → 'retention' job,
  worker deletes via Storage API (backend can't read HEIC yet — keep it off links). Storage path
  `<inst>/<asg>/<student>/<uuid>.<ext>`. Contract: `docs/upload-flow-api.md`. Local tests (pgserver, no Docker):
  `supabase/tests/upload_flow/run_local.py` → 102 SQL checks + 3 parallel, all pass. NOT run on staging/live.
- [ ] Upload flow run: owner enables pg_net + pg_cron, vault secrets checker_job_run_url / checker_job_secret →
  18 on staging → VERIFY → IP header check (§5 of the API doc) → live. Backend G2/G3 worker per API doc §4.
- Known after 18:
  - Backend `_checks_today` must also exclude publish/auto_publish/unpublish audit rows.
  - Old `submit_assignment` refuses assignments that already have upload-link attempts; portal UI must switch.

- [x] Upload flow UI (23 Oct, branch feat/student-upload; built ON TOP of de1668a — another session's portal commit):
  F1 student: /s/:token = src/pages/AssignmentLinkPage.tsx + src/components/student/UploadAttempts.tsx (also used in the
  /student portal) + src/lib/uploadFlow.ts (RPCs, preparePage) + src/lib/uploadLink/* (files: HEIC fallback / pdf.js page
  count / quality hint / rotate; session: per-link code + resume draft; blobStore: IndexedDB; storageUpload: XHR progress;
  status: badges). Portal: only `upload_link_enabled` assignments use the new flow, the rest keep submit_assignment.
  F2 teacher: assignment detail → tab "📸 Copy Submissions" (src/components/teacher/copySubmissions/*): link settings + WhatsApp
  share, per-student table, review drawer (pages, override_marks, history, red-pen), publish/unpublish, retry_checks,
  regrade banner → POST /internal/regrade. src/lib/whatsapp.ts shared (TeacherStudentsTab uses it).
  F3: `npm test` (vitest, 40 unit) + `npm run e2e` (Playwright, 7 tests, Supabase mocked in tests/e2e/mockSupabase.ts, runs
  against a production build in dist-e2e; build alone ~3 min on OneDrive). Lint 0 errors (62 warnings = baseline).
- [ ] Run `19_upload_link_portal.sql` on production (after 18) + its VERIFY block. Without 19: the teacher's "Submit link
  banao" save fails (no upload_link_enabled column), Retry + history fail, portal never shows the new flow.
- Known after the upload-flow UI:
  - Students can't see a red-pen copy: anon can't sign Storage URLs (answer-sheets is teacher-owned). Needs a backend
    endpoint or a signed-URL RPC via the worker — not built. Students see marks + per-question comments only.
  - Per-student result share = the link page (code needed) on WhatsApp; an expiring no-code result link (share_links) is not built.
  - Red-pen preview in the review drawer works only for the assignment's creator (answer-sheets RLS = owner folder).
  - Teacher UI is not covered by e2e (needs a mocked staff session); its RPCs are covered by the DB harness.

- [x] Checking Link from a test (23 Oct): "📸 Checking Link" next to "Share as Contest" (GeneratedTestView), in the NCERT
  Test Builder export deck (desktop + mobile; one Test History row per paper now — re-exports reuse it), and in Test
  History ⋯. Modal: class (useMyScope batches), deadline IST (default today + 2 days 11:59 PM), attempts 2, late accept+flag,
  auto publish off, Advanced (MB / pages / formats) → src/lib/uploadLink/testLink.ts reuses the test + class assignment
  (assignments.test_id, migration 20) or creates it; paper + key PDFs via testPdfExporter.exportTestPdfBlob; key upload +
  question-paper upload shared with the Assignments form (src/lib/assignments.ts). "✓" when the test already has a link.
  "Submissions dekho" → /dashboard?tab=assignments&assignment=<id>&view=copies. 53 unit tests, DB harness 113 checks.
- [ ] Run `20_assignment_test_link.sql` on production (after 19) + VERIFY. Without it the Checking Link can't save
  (no assignments.test_id column) and the ✓ state never shows.
- Known after the Checking Link:
  - The worker builds the rubric from the uploaded paper + key PDFs (AI), not from the saved questions; a key with only
    MCQ letters relies on the paper PDF for the questions.
  - Not covered by e2e (teacher session). Logic is unit-tested (testLink.test.ts).

- [x] Upload-link polish (23 Oct): A English copy everywhere (server texts shown from codes, src/lib/uploadLink/messages.ts);
  B black primary buttons (BLACK_BTN, styles.ts — app --primary is purple); C access-code fix (migration 21: O→0,
  I/L→1, spaces/dashes dropped; live codes are 6 chars, the RPC makes 8); D /s/:token = own entry s.html (56 KB gz JS),
  fetch-based RPCs, worker compression, 3 parallel uploads, windowed teacher table > 50 rows, progressive review drawer.
  Lighthouse mobile median 93 (LCP 2.3 s, TBT 220 ms). docs/upload-flow-api.md §7.
- [ ] Run `21_access_code_normalize.sql` on production, then `notify pgrst, 'reload schema';` + its VERIFY block.
- [ ] Deploy: vercel.json now rewrites /s/:token → /s.html (must ship with the build that contains s.html).
- [x] Fix (23 Oct): production still had the pre-18 `submissions_status_check` (old values only) → every
  create_submission ('uploaded') failed with 23514. Dropped by hand on prod; `22_drop_legacy_submission_status_check.sql`
  records it. Harness baseline now carries it + live's `assignments_status_check` (active/archived/draft), so a missing 22
  fails the tests. Live audit (read-only) of submissions / check_sheets / check_jobs / check_sessions / assignments /
  smart_assignment_checks: no other legacy check blocks 18-21 values. Found with it: the teacher "Link active" switch
  wrote status 'closed' (rejected by assignments_status_check) → now 'archived'. Student link: HTTP 4xx/5xx from an RPC
  → "Something went wrong. Try again or contact your teacher." + console `HTTP <status> code <pg code>`; "No reply"
  only when nothing came back.
- [ ] Run `22_drop_legacy_submission_status_check.sql` on staging (prod already done by hand), + its VERIFY.
- [x] Open link (23 Oct): `23_open_link.sql` — assignments.link_identity_mode access_code | open; guest rows
  (submissions.student_id null + guest_name/roll/class + submitter_key → private open_submitters); RPCs open_start
  (server-made key + upload folder, needed before the first upload), open_create_submission, open_my_submissions,
  delete_guest_submissions (teacher); IP limit 60 submits / link / hour (+ 100 starts); guest Storage folder
  `<inst>/<asg>/guest/<key>/`. Student page: name form, "write your name + roll on every page" line (both modes),
  receipt XXXX-XXXX, key in localStorage `a4ai_open_<token>`. Teacher: "Who can submit", Guest tag + ID, Delete.
  API doc §8. DB harness 173 PASS.
- [ ] Run `23_open_link.sql` on production (after 19-22) + VERIFY + `notify pgrst, 'reload schema';`.
  Backend worker must ship first/with it: job_worker._validate builds the folder from student_id (guest copies would
  all be rejected as missing files) and other_students_with compares student_id (no duplicate flags for guests).
- Known after the open link:
  - 60 submits / IP / link / hour: a class on one school Wi-Fi IP shares the 60 (raised from 10 for the 23 Oct launch).
  - A guest who clears the browser loses access to their uploads / result (no code to get back in).
  - Deleting a guest row doesn't block that device; it can submit again.
- Known after the polish:
  - index.html (main app) still loads Razorpay checkout.js synchronously (render-blocking on every page) though
    PaymentPage loads it on demand; Google Fonts CSS is render-blocking. Not changed (outside the upload link).

- [x] Landing redesign (26 Oct, uncommitted, on top of an earlier uncommitted redesign of Navbar/Hero/LandingPage/Footer):
  hero right side = `src/components/landing/FeatureShowcase.tsx` (tabs + prev/next, wraps, no autoplay/animation, only the
  current slide's image in the DOM). Slides in `featureSlides.ts`; screenshots auto-detected from `src/assets/features/<id>-<w>.webp`,
  built by `python scripts/build-feature-images.py` from `design/source-images/*` (crop, blur PII, WebP). Guide:
  `docs/landing-screenshots.md`. Contests/leaderboard slides hidden until screenshots exist. Slide 1 = coded Test Generator
  preview (em-sized, `.a4-tg-preview` in index.css). Fonts: Plus Jakarta Sans self-hosted (`public/fonts`, the earlier
  redesign had dropped the Google Fonts link that dashboards/pricing rely on; Halenoir woff2 is 0 bytes → font-halenoir
  maps to Jakarta). index.html: Razorpay checkout.js removed (PaymentPage loads it on demand), gtag.js injected after `load`.
  vercel.json: `/assets/*` immutable, `/fonts/*` 7 days. Navbar desktop links from `lg` (was overlapping at 768).
  Fixes: `/select-role` crashed (missing useEffect import); Modules: AI values rendered via `asText` (objects crashed the
  dashboard), tab wrapped in an error boundary, `/dashboard/modules` → `/dashboard?tab=modules`.
- [x] Landing round 2 (26 Oct): showcase autoplay 2 s (+ swipe, pause button; stops on hover/keyboard focus/off screen/
  hidden tab; starts paused for reduced-motion / Save-Data), Toddle-style gradient panels (themes in featureSlides.ts,
  incl. lime green + light orange). Landing pricing preview removed → "Our partners" logo wall
  (`src/components/landing/Partners.tsx`, logos via `scripts/build-partner-logos.py`).
- [x] Marketing pages (26 Oct, branch feat/landing-showcase, uncommitted): About / Features / Resources / Login on the
  shared shell `src/components/site/PageShell.tsx` (landing Navbar + Footer). Fabricated stats/testimonials/case studies
  removed; Features lists only capabilities found in code. "a4ai Hub" → "Resources" (display only). Team = Tarun Kumar
  Pathak / Yash Dubey / Aakash Singh / Nitin Kumar / Durgesh / Aman Singh (mentor); portraits via `scripts/build-team-photos.py`, initials when
  missing (Nitin, Durgesh, Aman have no photo). Login + Signup: white, labelled inputs, shared `src/components/auth/AuthCharacters.tsx`, aria-live error (login), eye tracking without
  React re-renders, "no" shake only on Supabase `invalid_credentials`. Audit `NOTES.md`, results `REDESIGN_REPORT.md`.
- [x] Polish (27 Oct, branch feat/site-polish): /pricing on PageShell (landing Navbar + Footer, no Google Fonts import,
  content and payment flow unchanged); About team = small circular avatars (Tarun, Yash, Aakash, Nitin, Durgesh + mentor
  pill); navbar search lists Dashboard once. Note: PR #10 merged only 5717c61 — d7a2898 (About/Features/Resources/
  Login/Signup) was cherry-picked onto this branch.
- [x] Round 3 (26 Oct, feat/site-polish): team photos for Nitin/Durgesh/Aman; login/signup characters on solid sky
  blue, plain-language CAPTCHA/security toasts; hero swipe on the whole panel; Contact compact (no free-domain offer);
  Terms + Cookie Policy rewritten (`src/pages/legal/LegalLayout.tsx`). Teacher dashboard: tabs lazy-loaded
  (main chunk 345 KB → 92 KB; JS on first load 1405 KB → ~520 KB), no framer-motion / Google Fonts / scroll-reveal
  observer / animate-* classes, What's New buttons no longer truncate. Student dashboard rebuilt: only real student
  routes, no sample stats, bottom nav on phones (old sidebar links /dashboard/messages|leaderboard|subscription were 404).
- [x] Teacher dashboard production audit (27 Oct, branch perf/teacher-dashboard): `docs/TEACHER_DASHBOARD_PRODUCTION_AUDIT.md`.
  Coins loaded once (were 3×), institute card queries parallel + no logo HEAD, idle prefetch only on `/`, logo uploads
  cacheControl 1 day. Measured: data requests 19 → 13–15, JS files 68 → 21, JS 267 → 210 KB gzip.
  Live read-only audit found public writes: anon INSERT on ncert_questions, any signed-in user INSERT/UPDATE/DELETE on
  ncert_chunks → `27_public_write_lockdown.sql` (+ rollback, local test 44/44 PASS).
- [ ] Run `27_public_write_lockdown.sql` on live + VERIFY, then build a test paper (questions must load).
- Known after the teacher dashboard audit: users can UPDATE own profiles.coins and INSERT own coin_transactions; coins
  redeem (client-side) for ₹100–250 vouchers → needs a server-side coin ledger before any voucher is fulfilled.
  a4ai.in → www is a 307 (make it 308 in Vercel). Storage logo was served `private, no-cache`.
- [x] Teacher dashboard Stage 3 + 3b (28 Oct, perf/teacher-dashboard, uncommitted): Test Generator. Reports
  `docs/TEACHER_DASHBOARD_PARITY_STAGE3.md` (§K = 3b). Draft = `src/lib/testGenDraft.ts` (per user, fields validated,
  30 days, cleared on SIGNED_OUT in AuthProvider); form mounts after auth with the draft as first values (restoring
  after mount wiped every row's chapter). TestRowEditor renders one layout (was both, display:none) + named controls.
  Export checked locally (`scripts/stage3-export-check.py` → backend render functions): Teacher DOCX (answers +
  explanations) is EMPTY of answers on modern/teal/navy/dark_green/orange — backend `export_service.py:5166`, not fixed.
  Next stage: Attendance.
- [x] Teacher dashboard Stage 4 (28 Oct, uncommitted): Attendance tab (`TeacherAttendanceView.tsx`), report
  `docs/TEACHER_DASHBOARD_PARITY_STAGE4.md`. A never-saved class said "Saved" with Save disabled; a failed load of saved
  marks showed everyone Present (a save would overwrite absences) — both fixed, plus load-error / no-institute states,
  compact layout, sonner + ui/alert-dialog. Help bubble hidden on the sheet via `body:has(.att-sheet) .a4-help`
  (index.css). Window Esc handlers must skip `e.defaultPrevented` (Radix dialogs use Esc first, else they reopen).
  Component inventory: `docs/TEACHER_DASHBOARD_COMPONENT_INVENTORY.md`. Next: Test History.
- [x] Stage 4 verification gate (28 Oct): `docs/TEACHER_DASHBOARD_PARITY_STAGE4_VERIFICATION.md` = PARTIALLY VERIFIED
  (mock browser + read-only live function defs; no test account). Live `get_monthly_attendance` returns 0.00 when
  total_held = 0 → show % only when total_held > 0. Dashboard `<header>` is sticky below 1024 px; the sheet header
  sticks under it (`useStickyOffset`). Server: teacher edit window 2 days, proctor 7, HOD/admin none, IST.
- [x] Institute dashboard P1 (30 Oct, branch perf/institute-dashboard off perf/teacher-dashboard, uncommitted; the
  Test Generator auth-header hotfix is in `git stash` "hotfix: test-generator auth headers …" — not in this branch).
  /institute: BulkStudentUpload / BatchManagementPanel / HODAttendanceDashboard lazy (`src/components/LazySection.tsx`
  = Suspense + error boundary + skeleton; preload on nav hover/focus) → first visit JS 337.9 → 181.6 KB gz, xlsx only
  on bulk upload / attendance tab. Data = TanStack Query per resource (`src/pages/institute/instituteQueries.ts`, keys
  `["institute", instId, resource]`); a mutation invalidates only `INVALIDATES[mutation]` — add new mutations there.
  No full-page spinner after mutations; queries keyed by user.id (auth-js fires SIGNED_IN on every tab focus → the old
  `useEffect([user])` reloaded everything). Student total/unassigned = server head counts; list read in 1000-row pages.
  Legacy `fetchAttendance` (old `attendance` table, never rendered) removed. AccessProvider: 3 tries (1 s / 3 s), re-check
  on focus (≤ 1 per 30 s) / online / TOKEN_REFRESHED, same data → same object; RoleRoute shows Retry on error (was /login).
  App.tsx clears the query cache on SIGNED_OUT. Tests: AccessProvider.test.ts + instituteQueries.test.ts (157 unit) +
  tests/e2e/institute-dashboard.spec.ts (mocked admin session; 14 e2e total).
- [x] Student portal redesign (30 Oct, same branch, uncommitted, separate files from P1): /student now uses the
  /student/dashboard look (white 240px sidebar, black active item, TOOLS gradient tiles, bottom nav on phones, no
  animation, no framer-motion / Google Fonts). Logic unchanged (get_student_by_code, get_student_feed, 60 s poll,
  submit_assignment, UploadAttempts with light UPLOAD_TOKENS). Removed: dark mode, the unreachable localStorage chat,
  the fake "LIVE" badge and the deadline % rings. Login links to /student/dashboard; Home links back. Route JS 65.9 →
  31.5 KB gz. Not translated (dashboard has a हिंदी toggle, portal doesn't yet). Not covered by e2e.
- Known after institute P1: /hod still loads xlsx up front (HODAttendanceDashboard + HODDashboardPage import it
  statically) — dynamic `import("xlsx")` in the export handlers would fix both. Students list still loads every row
  (P2: server pagination + KPI RPC). AuthProvider runs `ensureProfileExists` (teacher_profiles query) on every SIGNED_IN,
  i.e. every tab focus.
- [x] Login role fix (1 Nov, perf/institute-dashboard, uncommitted): a self-signed-up student landed on the teacher
  dashboard at the next login — get_my_access returns home_route '/dashboard' for everyone without an institute and
  RoleRoute treated primary_role 'none' as teacher. `src/lib/homeRoute.ts` resolveHomeRoute(access, signupRole) is
  now the ONLY landing rule (LoginPage ×2, AuthCallback, ResetPasswordPage, RoleRoute; contests avatar link):
  staff → home_route; none + student → /student/dashboard; none + institute → /institute; else /dashboard.
  Tests `src/lib/homeRoute.test.ts`.
- [x] Contest tables lockdown code (1 Nov): read-only live check found RLS DISABLED on contests / contest_questions /
  contest_attempts with full anon + authenticated grants (anyone could read every correct_answer and rewrite scores).
  `28_contest_tables_lockdown.sql` (+ rollback): RLS on, writes revoked (backend = service role, unaffected), dropped
  "Read questions of active contests", "Students manage own attempts" (ALL) → contest_attempts_own_select.
  Kept "Anyone can read active contests" for ContestLivePage's gate. `supabase/tests/28_29_contests_test.py`.
- [ ] Run 28 on live + VERIFY, then one contest end to end as a student (start → submit → leaderboard).
- [x] Contests page (1 Nov, uncommitted): /contests rebuilt LeetCode-style on real data (old page = hard-coded sample
  contests/stats + the non-existent mega_contests table). `29_contest_feed.sql`: contest_registrations (PK contest+
  student), get_my_contests (owned + registered + attempted; keyset ≤ 50, counts, subject facets, banner contest,
  schedule dates, server_now), get_contest_card(code|link), register_for_contest (idempotent). Internal
  a4_contest_rows / a4_contest_items / a4_contest_code are revoked from clients (a4_contest_rows takes a user id).
  Frontend: `src/lib/contestLifecycle.ts` = the only MyState × Phase → action rules; `src/lib/serverClock.ts` = one
  shared, server-corrected countdown clock; `src/lib/contestFeed.ts` = RPCs, 12 s timeout, error kinds, TanStack
  keys ["contests", uid, …], BroadcastChannel for other tabs; components in `src/components/contests/`.
  Tests: 99 SQL checks (28 + 29, incl. two-connection register), 50 unit, 9 e2e (`tests/e2e/contests.spec.ts`).
  Report + 10k analysis + measured bench: `docs/CONTESTS_PAGE_ARCHITECTURE.md`, `supabase/tests/29_contest_feed_bench.py`.
- [ ] Run 29 on live (after 28) + VERIFY. Before that the page says "Your contest list is almost ready" and a code
  opens /contest/:code directly.
- [x] Contests visual redesign (1 Nov, uncommitted): LeetCode layout — `src/components/contests/`: ContestNav (top bar,
  account dropdown), ContestBanners (crimson featured / gold practice-create; JoinCodeCard = blue), ContestCard (cards
  in Live now / Starting soon / Completed sections; ContestRow removed), ContestCalendar (clickable contest days, next
  scheduled), ContestSidebar (LatestResults = real FastAPI leaderboard, lazy on screen; coins; fair play),
  subjectStyle (subject tile colours/icons). CoinContext got `balance` (real profiles.coins or null) — `coins` still
  falls back to 100, never show that as a balance. `/contests/join` (old hard-coded page) → `/contests?join=1`.
  Why phase 1 looked unchanged + screenshots list: `docs/CONTESTS_PAGE_ARCHITECTURE.md` §6b.
- [x] Student experience redesign (1 Nov, uncommitted; same look as /contests): shared layer `src/components/student/`
  (ui.ts tokens/buttons, StudentNav = Dashboard · Contests · Practice · Rewards (teachers: My contests), Parts.tsx =
  StudentLayout / useStudentShell / PageHeader / SectionHeader / StatTile / EmptyState / ErrorState / DifficultyBadge /
  SideCard, Banner.tsx = HeroBanner + corner geometry, subjectStyle.tsx). ContestNav removed (contests uses StudentNav).
  - /student/dashboard rewritten: greeting + school (profiles), stats only from real data ("—" when unknown), continue
    (in-progress contest / last practice set), deterministic daily plan, upcoming contests (same feed cache + ContestCard),
    subject performance (contest % and practice marks kept apart), recent activity, sidebar. EN/हिंदी headings kept.
    ScratchCard "100 FREE coins" removed (it credited nothing). Data: `src/lib/studentData.ts`.
  - /practice + /practice/session = NCERT bank via the existing public cached backend endpoints
    (/test-generator/ncert-question-stats, /ncert-questions) — `src/lib/practiceApi.ts`. Only ~18 % of rows have an
    answer key: answers shown only where present, otherwise "check with your book"; MCQ check only when the key maps
    to an option. Marks ("I got it" / "Review later") are device-local per user (`src/lib/practiceProgress.ts`,
    always labelled "on this device"). No coins for practice. Old routes (/practice/zone, /practice/pyq-session,
    /daily-practice[/session], /dashboard/practice, /practice/chemistry) redirect to /practice; old files kept, unrouted.
  - /rewards (/coinshop, /dashboard/coinshop redirect): real balance (CoinContext `balance` / `earned`, null-aware),
    paged coin history, milestones from contest results (display-only), honest "no rewards to redeem yet". The old
    CoinShop (hard-coded brand vouchers, browser-side redeem, "+25 / +100 bonus" buttons) is unrouted.
  - MathText escapes the source when KaTeX fails. Help bot practice answer corrected.
  - Tests: 23 new unit (practiceApi / practiceProgress / studentData), `tests/e2e/student.spec.ts` (17, incl. 10 widths).
- [x] Flashcards + Notes redesign (2 Nov, uncommitted; same student UI, nav now Dashboard · Contests · Practice ·
  Flashcards · Notes · Rewards, full nav from lg):
  - /dashboard/flashcards (FlashcardsHome) + /dashboard/flashcards/deck?class&subject&chapter&card[&only=learning]
    (FlashcardDeckPage); old /:subject/:chapter and /class/:c/subject/:s URLs redirect (FlashcardRedirects).
    Data `src/lib/flashcardData.ts` (1,107 usable cards; 11 Class 11 Physics cards have no answer). Raw card ids
    repeat across classes (604 unique of 1,118) — keys are now class|subject|chapter|id. Progress (known /
    learning) per user on this device `src/lib/flashcardProgress.ts`; the old global "flashcardMastered" is imported
    once. Fake "4.9★ / 10k+ learners / community notes" removed. Old FlashcardDashboard/Chapter/Subject unrouted.
  - /notes rewritten: written notes per user on this device (`src/lib/studentNotes.ts`, card notes from flashcards
    included, old "flashcardNotes" imported once), search / pin / tags / subject / confirm-before-delete, read-only
    "Class library" of the files already in the public notes bucket. The old shared upload is gone (it wrote into
    one PUBLIC folder per class + subject, and live has no storage insert policy, so it failed anyway).
  - Rewards store: voucher catalogue from CoinContext as glossy brand cards (`src/components/student/RewardStore.tsx`)
    with real progress; REDEEM_OPEN = false until a server issues codes; PUBG / Free Fire not shown (banned in India).
  - Practice falls back to reading ncert_questions directly when the backend fails (local dev's VITE_BACKEND_URL is
    127.0.0.1:8000 and usually not running → "Count unavailable"). Same visibility filter + subject spellings.
  - Shared: `src/lib/deviceStore.ts`, `src/components/student/ClassPicker.tsx`. Tests: 250 unit, 39 e2e (student + contests).
- [x] `30_practice_coins_lockdown.sql` (+ rollback) written, NOT applied: a4_guard_profile_coins trigger (app JWT can't
  change profiles.coins / total_coins_earned; self-inserted profiles start at 0), coin_transactions insert closed,
  practice_* tables RLS on + writes revoked. `31_practice_progress.sql` written, NOT applied: ncert_practice_marks +
  record_practice_mark / clear_practice_mark / get_my_practice_summary (not used by the app yet).
  Local test `supabase/tests/30_31_student_test.py` 56/56.
- [ ] Deploy the frontend FIRST (production still serves the old practice pages that write practice_*), then run 30 +
  VERIFY. 31 only when the app is switched to server-side progress.
- Known after the student redesign:
  - Plain /contests/leaderboard (bina ?c) is still the old hard-coded LeaderboardPage. Teacher dashboard still links
    /practice/zone (redirects). Hindi toggle covers dashboard headings only.
  - Practice difficulty filter needs a backend `difficulty` param (not built; badges only). Subject list per class is a
    static catalogue from the 1 Nov audit (counts are live); Class 8 has no questions.
  - Local dev: another worktree (`Downloads/worktrees/fe-parent-notify-perf`) was serving :8080 — check which folder a
    dev server runs from before judging the UI.
- Known after the contests page:
  - Backend leaderboard (`_board`) reads every attempt + answers with no range → PostgREST's row limit (default 1,000)
    silently truncates big contests; 10k attempts = 2.2 s / 27 MB read locally. Proposal in the doc §4 (backend repo).
  - "Anyone can read active contests" lets anyone list active contests + short codes; switch ContestLivePage's gate
    to get_contest_card, then drop it. MegaContestLivePage / AdminAddQuestions still use the missing mega_contests.
  - e2e build on OneDrive can exceed playwright's 10 min webServer timeout: build dist-e2e first, then serve it.
- Known after the landing redesign: landing LCP ≈ 5 s on throttled mobile (1.6 Mbps/150 ms/4× CPU) — SPA renders nothing
  until main JS runs; prerendering `/` is the next big win. `Attendance2.jpeg` (real names + enrolment nos.) and
  `Magical_FREE_AI_Tools.jpeg` are not used.

- [x] Student routing + portal (2 Nov): a student account always lands on /student/dashboard (`src/lib/homeRoute.ts`,
  used by login, AuthCallback, reset password, RoleRoute, Navbar); typing /dashboard bounces back. /student = portal for
  students of a school / college / institute (access code); no code → sign in or create a student account. Login links
  to the portal. Migrations 28, 29, 30, 31 written, NOT applied. Nothing deployed.
- [x] Login WhatsApp OTP UI (30 Oct, branch WA_integration, uncommitted): LoginPage = 3 equal method buttons
  (Google / WhatsApp / Email, no tab strip), one send button (the big one), OTP = `src/components/auth/OtpBoxes.tsx`
  (6 real inputs: tap-to-edit, paste/autofill, Backspace/arrows), "Resend OTP in 0:10" → "Didn't receive the OTP?
  Resend · N left today". Limit 5 OTPs / number / rolling 24 h, 20 s gap (`OTP_MAX_PER_DAY` / `OTP_RESEND_AFTER_SEC`
  in rateLimiter.ts; browser only — the real limit is `27_otp_limit_5_per_day.sql`). Mobile no longer flips Email back
  to WhatsApp when the keyboard opens (resize listener removed).
  SignupPage: the duplicate "Already have an account? Sign in" under the heading removed (the one under the
  Sign Up button stays, same as the login page).
  "N of 5 left today" is read from the DB, not the browser: 27 also adds `a4_otp_phone_hash` (private; the SAME
  hash as the Edge Function — sha256(`<OTP_HASH_PEPPER>:91XXXXXXXXXX`), pepper from Vault secret `otp_hash_pepper`,
  built-in sha256() so no pgcrypto) + anon-callable `a4_otp_quota(phone)` → {used,left,max,next_in_sec,reset_in_sec}.
  Frontend `src/lib/otpQuota.ts` (never throws; falls back to the browser count when the RPC is missing).
  Local SQL test of 08+27 on pgserver: hash == the Edge Function's, normalisation, 24 h window, grants — all pass.
- [ ] Run `27_otp_limit_5_per_day.sql` + both VERIFY blocks. Set Supabase Auth `sms_max_frequency` to 20s (if longer,
  an early Resend shows its countdown instead). If the Edge Function has OTP_HASH_PEPPER set, add the same value as
  Vault secret `otp_hash_pepper` — otherwise the page shows "5 left" while the server (correctly) still blocks.
- Known after the login OTP fix:
  - SignupPage + LoginModal still use the old OtpHelp box and their own 60 s timers, and don't show "N left today"
    (their sends still count against the same 5 — the server enforces it).
  - `a4_otp_quota` is anon-callable (no session exists at login): anyone can ask how many OTPs a given number has
    requested in 24 h. It returns counts only — no name, no "account exists". Accepted; revisit if abused.

- [x] Connection banner (1 Nov, uncommitted): `src/components/NetworkBanner.tsx` (App.tsx + linkMain.tsx) — top pill,
  red offline / yellow slow / green for 2.5 s on recovery; slow can be dismissed. Detection `src/lib/networkStatus.ts` +
  `src/hooks/useNetworkStatus.ts`: online/offline events + Network Information API (Chromium/WebView; 2g or rtt ≥ 1200 ms);
  HEAD `/ICON.ico` probe only on a change and while offline (5 s) / slow (20 s), never in a hidden tab. Its slide is the
  one transition allowed past lite.css (`.a4-net-banner` in index.css). Safari/Firefox: slow only shows via the probe
  after a change event, and "Wi-Fi without internet" isn't detected (no polling while healthy).

- [x] a4ai Agent UI (6 Nov, branch claude/youthful-archimedes-tw0p0s): `/dashboard?tab=agent` workspace + "Ask a4ai" sheet share
  one store (`src/lib/agent/store.ts`), history per user in localStorage (cleared on sign-out). Notes, mount-point diffs,
  colour exceptions, known gaps: `docs/AGENT_UI_NOTES.md`. e2e `tests/e2e/agent.spec.ts` (agent + Supabase mocked).
  Known: admin/HOD get bounced from /dashboard by the dashboard's home_route rule → they use the sheet.
- [x] a4ai Agent UI v2 (9 Nov, same branch, PR #21): server-owned chat history (ChatGPT-style panel / drawer / in-sheet
  drawer, pin / rename / delete + undo, windowed + infinite scroll), Google-style suggestions combobox, Copy / Regenerate /
  👍👎+note / Edit-and-resend / Stop (cancel endpoint), ScopeCard + SectionComparison, Ctrl/⌘+K · Ctrl/⌘+Shift+O · "/".
  All types in `src/lib/agent/types.ts`; `AGENT_API_V2.md` wasn't published, so the UI runs against the typed mock
  (`VITE_AGENT_MOCK=1`, `src/lib/agent/mock.ts`). Assumed shapes + what's blocked on the backend: `docs/AGENT_UI.md`.
  e2e: `npx playwright test -c playwright.agent-mock.config.ts` (12, incl. a WCAG contrast audit). Agent surfaces sit on
  `bg-card` because the app's `--muted-foreground` on `--background` is only 4.44:1.
- [x] Offline attendance (2 Nov, uncommitted): teacher sheet keeps a save on the device when it can't reach the server and
  syncs on its own. `src/lib/offline/secureQueue.ts` (IndexedDB `a4ai-offline`; AES-GCM, non-extractable key per user, id +
  user authenticated, no plain-text fallback, 7-day expiry, 100 per user, wiped on SIGNED_OUT) + `attendanceQueue.ts`
  (`decideSync`: server == mine → nothing to send; server == base → send; else conflict, teacher chooses; network / 5xx / 401
  retry, other errors = rejected with the server's reason; sent only by the user who queued it) + `OfflineSyncManager`
  (App.tsx) + panel in TeacherAttendanceView. Replay = same RPC + current JWT, so scope and edit window are re-checked.
  `chunkReload` now reloads only if the site answers (offline it sent the app to the browser's error page);
  `RouteErrorBoundary` shows the offline message and reloads on reconnect. Check: `node scripts/offline-attendance-check.mjs`
  (real browser, Supabase stubbed, 54 checks). Live `save_class_attendance` is last-write-wins with no version check.
- Known after offline attendance:
  - Not run against a real account yet: try it on a test class with dummy students (airplane mode mid-class, then a proctor edit).
  - No service worker and no stored roster: the sheet must already be open before the net drops; the app can't start offline.
  - Conflict check is in the browser, so a change between its read and the send isn't caught (attendance_edit_log has it).
    A strict fix = `p_expected` compare inside save_class_attendance (migration).
  - marked_at = sync time, not when the teacher marked. A teacher's save older than 2 days at sync time is refused.
  - ProctorSectionView saves (reason required) are online-only. Sign-out deletes unsynced saves, with a warning.
  - `docs/offline-mode-idea.png` is the wider idea (drafts, notes, service worker); only attendance is built.

- [x] Multi-batch students + bulk upload fix (20 Nov, branch feat/student-batches, uncommitted). Live read-only check:
  no junction table; Education Beast = 0 students, depts "6th/7th/8th/10th class", "XI - Commerce", "XII - Commerce",
  1 section (science, 10th), 1 batch "ECONOMICS BATCH 11th" with department_id + section_id NULL. Old bug: the file's
  class column never chose a department (only the dropdown / a matched batch did) → dept NULL → "All" only.
  `33_student_batches.sql` (+ rollback): student_batches (PK student+batch, FKs cascade), guard trigger (same
  institute, assigned_by/at server-set), sync trigger students.batch_id/lab_batch_id → student_batches (kept as main/lab;
  attendance still reads them), backfill, RLS (select = own/visible batch/stu_select scope; writes admin only),
  agent_ro_read mirrored (agent_ro has no table grant on students either), additive stu_select_batch_member +
  a4_can_view_student extra-batch rule, RPCs bulk_add_students (invoker, admin, ≤ 500, per-row sub-transaction,
  advisory lock + 2500/min/institute) and set_student_batches (invoker, admin, one transaction, re-fills main/lab).
  Local test `supabase/tests/33_student_batches_test.py` 63/63. Frontend: `src/lib/studentUpload/` (normalize = alias
  matching built from the real dept/section/batch lists; resolveRows = preview + reasons + failed-rows CSV;
  batchAssign = tri-state plan), BulkStudentUpload rewritten (preview green/yellow/red, report, CSV), students tab:
  select + "Assign batches" + per-row batches button, chips from student_batches (fallback batch_id/lab_batch_id).
- [x] 33 applied on live (20 Nov) + VERIFY: 0 unmirrored, 95 rows, 6 policies, anon none, triggers on, RLS on.
  "ECONOMICS BATCH 11th" department = XI - Commerce.
- [ ] Merge PR → deploy, then upload a test file as admin (Education Beast) + assign one student to 2 batches.
- Known after 33: a student in an EXTRA batch is not on that batch's attendance roster (get_class_roster reads
  batch_id/lab_batch_id). Teacher-side lists (useMyScope / TeacherStudentsTab) still filter on batch_id. Moving
  batch_id A → B drops an explicit extra membership of A. HOD can't bulk-upload / assign (admin only by request).
- [x] Roll no per class (24 Dec, branch fix/roll-no-per-class, NOT applied): live had a hand-made index (in no migration)
  `students_unique_roll_active` = unique (institute_id, roll_no) → a new class's roll 1, 2, 3 clashed with another class's and
  bulk_add_students said "Duplicate: this student already exists" (Brain Train, 23 Dec: 11 new students refused, none existed).
  `66_roll_no_per_class.sql` (+ rollback): unique (institute_id, coalesce(section_id, department_id, zero-uuid),
  lower(btrim(roll_no))) for active students; old index dropped; bulk_add_students names the clash ("Roll no 5 is already
  used by Asha in Class 12 (Commerce)"); stops before changing anything if a class already repeats a roll (live: 0).
  Upload preview flags the same roll twice for one class in the file. Test `supabase/tests/66_roll_no_per_class_test.py`.
- [ ] Run 66 + VERIFY + `notify pgrst, 'reload schema';`, then re-upload the "Download to fix (CSV)" rows.

- [x] HOD off + simple teacher attendance (20 Nov, branch feat/hod-off-simple-attendance, uncommitted).
  Root cause (live, read-only): teacher Tarun has teaching_assignments Science/Science; Science batch has 0 students
  by students.batch_id but 12 in student_batches → get_class_roster / save_class_attendance / class-list counts
  (all read students.batch_id only) showed 0. Also found: a non-member user still has 2 teaching_assignments on
  Education Beast's Mathematics batch, and a4_my_teaching_batch_ids didn't check membership → RLS let them see students.
  `34_roster_from_student_batches.sql` (+ rollback = live bodies verbatim): a4_batch_student_ids (internal) used by
  get_class_roster, save_class_attendance, get_my_teaching_targets, get_teacher_day_sessions, get_monthly_attendance;
  a4_my_teaching_batch_ids now requires an active membership (or owner). Edit windows / audit trigger / policies
  untouched. Local test `supabase/tests/34_roster_test.py` 25/25 (reproduces the bug first).
  Frontend: `src/config/features.ts` HOD_ENABLED = false (+ PROCTOR_UI_ENABLED follows it, effectiveHomeRoute):
  /hod → /dashboard, Departments HOD card + Assign HOD modal, teacher HOD badge, "Class teacher" button + modal,
  Batch settings proctor picker, teacher "My Section" tab + attendance banner + "Class teacher:" labels, HOD texts.
  Teacher students tab / teacher panel / batch settings counts from student_batches (`src/lib/teacherRoster.ts`).
  Admin Teachers → 📚 Batches → one-click "Assign" (subject picked by `src/lib/teachingAssign.ts`, or created with
  the batch's name; admin-only RLS). Tests: features.test.ts (flag off/on), teacherRoster, teachingAssign.
- [x] 34 applied on live (20 Nov; all 5 RPCs use a4_batch_student_ids; as Rahul get_class_roster → Accounts Rahul Sir 21).
  Live frontend still showed "0 students": the attendance SHEET reads `students` directly with `.eq("batch_id")`, not the
  RPC → now `student_batches!inner(batch_id)` (TeacherAttendanceView), same for Assignments student counts and the
  Analytics student list. Rule: never list a batch's students by students.batch_id — go through student_batches.
- [ ] Deploy; test teacher Rahul → Accounts Rahul Sir shows 21, save; Tarun → Science 12; admin one-click Assign.
- Known after 34: proctor / section RPCs (get_proctor_section_*, get_section_context, get_my_proctor_sections) still
  count students.batch_id only (UI hidden while the flag is off). MSIT's HOD (hod.ece) now lands on /dashboard.
  HOD / proctor DB powers are unchanged (RLS as before).

- [x] Institute students / batches bugs (21 Nov, branch `Bugs`, uncommitted; frontend only, no migration):
  /institute view lives in the URL (`src/pages/institute/instituteUrlState.ts`: `?tab=&dept=&section=&q=`; tab = push,
  filters / search = replace) + `<main>` scroll restored on Back → profile Back lands on the same list (profile Back
  falls back to `/institute?tab=students` without in-app history). `src/hooks/useBackToClose.ts`: phone / browser Back
  closes the open modal / mobile menu (history entry per modal, state `a4modals` stack; UI close pops it). Institute
  toasts = `src/pages/institute/instituteToast.ts` (bottom-center translucent `.a4-snack`, 2nd transition allowed past
  lite.css). Students tab: sticky toolbar (search, filters, Select all, Assign batches), card click = select, profile
  only via "Profile", ✎ Edit = `StudentEditModal` (details + batches, one Save). Batch card → `BatchStudentsModal`
  (view / remove / add members). Subject colours `src/lib/subjectColors.ts` (fixed per subject, matched on live names
  ACC/BS/BST/ECO/MATHS/SCI/SST/ENG/ALL). Shared batch picker `BatchChecklist`, save helpers `studentEditing.ts`.
  Tests: subjectColors / instituteUrlState unit, 5 new e2e in institute-dashboard.spec.ts.
- Known after the students / batches fixes: selection is lost when the page unmounts (profile open); a Suspense
  fallback hides the dashboard with display:none before a lazy page mounts — scroll handlers must ignore that (clientHeight 0).

- [x] Class → Subject → Batch → Teacher (22 Nov, branch feat/class-subject-batch, PR open, NOT applied): the default model for every
  institute (no paying clients). Class = `departments`, subject belongs to a class, `batches.subject_id` (migration 39), a teacher is
  assigned to a BATCH only and `teaching_assignments.subject_id` is filled by trigger (migration 40: same-institute checks on
  ta_insert/hod_insert/ta_update, orphan cleanup when a member is removed/inactive). UI: Classes tree screen + simple Teachers tab
  (`src/pages/institute/classes/`), old assign paths removed (Teachers tab, BatchManagementPanel, HOD modal). `CLASS_SUBJECT_BATCH_ENABLED` = true.
  Apply = ONE file `supabase/apply/class_subject_batch_apply.sql` (backup schema a4_backup_20261122, 39, backfill, VERIFY, 40, commented restore),
  generated by `scripts/class_subject_batch_backfill.py apply`; proven locally by `supabase/tests/class_subject_batch_apply_test.py`.
  Migration numbers: 39/40 are these; the checker's AI_UNREADABLE migration is 41+ (35-38 = wip/maths-analytics). Design: docs/design/class_subject_batch.md.
- [ ] Run the apply file in the Supabase SQL editor (see its header), then merge + deploy.

- [x] Teacher Analytics = real data only (24 Nov, branch feat/DB_fixes, uncommitted; frontend only, no migration).
  Old tab filled every gap with sample data (fake names, "+3.4% vs last term", 76 % avg, 85 % weekdays, fake defaulters
  when there were none), counted generated papers as tests with invented scores, ignored Supabase errors, counted every
  attempt, cut reads at 1000 rows. Now: maths `src/lib/teacherAnalytics.ts` (unit-tested), reads
  `src/lib/teacherAnalyticsData.ts` (paged by 1000 = live max rows, every error shown). Attendance = get_monthly_attendance
  rule (conducted only, present + late attended, leave in total). Marks = submissions.grade (out of check_sheets.max_marks,
  else assignments.max_marks; one attempt per student by count_policy, like my_submissions; guests by submitter_key) +
  approved Check Copies sheets with submission_id NULL (no-class sessions only under "All my classes"). Cross-checked on
  live with SQL (attendance + marks numbers identical). `/dashboard?tab=analytics` deep link now opens the tab.
  Institute "Enrollment by Batch" counts student_batches members (was students.batch_id). e2e `tests/e2e/teacher-analytics.spec.ts`.
- Known after Teacher Analytics: `/dashboard/analytics` (AnalyticsPage) is still the old Excel page with sample data and no DB;
  the agent registry key `analytics.page` ("detailed analytics", "full report") opens it. Fix = change/remove that key in
  RAG-BACKEND agent/routes/registry.json, `npm run agent:routes`, then redirect the route to `/dashboard?tab=analytics`.
  Not verified with a real teacher login (no test account) — check one teacher with marked attendance + a checked copy.
- [x] Teacher Analytics v2 look (24 Nov, feat/DB_fixes after 3ae1a373, uncommitted; frontend only, no migration). The plain
  real-data tab looked empty → rebuilt colourful, still DB-only: Overview · Marks · Attendance · Students
  (`src/components/teacher/analytics/`: kit.tsx = components, theme.ts = colours/helpers, model.ts `buildModel` = the ONLY
  place numbers are derived, one file per view). Reads now cover TWO periods (`rangeStartDate(range, today, 2)`) and
  buildModel splits them → "vs previous N days" from real older rows (none for all time; delta = shown rounded values).
  New maths in teacherAnalytics.ts: absence streaks (leave / late / present end a run), attendance bands, per batch,
  perfect attendance, per-student trend/delta (improving / slipping ±5 pts), `trackAssignments` (submitted / late /
  stages from 18's statuses / not submitted), `summarizeQuestions` (check_sheets.per_question marks + concepts from
  ai_result.graded_questions — loaded only for the picked assessment, ~20 KB a copy), `combineStudents` risk, pearson,
  `buildInsights`. WhatsApp-the-parent buttons use students.parent_phone (61 of 292 live students have one). Student
  drawer is portaled into `.dashboard-root` at z-[250] (dashboard header z-150, sidebar z-200). Tests: +27 unit
  (teacherAnalytics.insights.test.ts, analytics/model.test.ts), 8 e2e. Screens checked at 1366 / 390, light + dark, empty.
- Known after v2: question-wise data isn't refetched by Refresh (re-open the tab); Students list renders 50 rows at a
  time; still not checked with a real teacher login.

- [x] Check Copies on the server queue (6 Dec, branch testchecker/ui, uncommitted; backend worktree
  /home/deepin/RAG branch testchecker/ui off origin/main 5ee80dc, uncommitted). Before: the browser waited 1-3 min
  for the marking scheme and checked copies itself (3 parallel) → closing the tab stopped everything. Now both are
  check_jobs rows run by the same worker as assignment-link copies. `46_check_copies_background.sql` (+ rollback, NOT
  applied): request_check_rubric(session, force) → job `srubric:<session>`; enqueue_check_sheets(ids ≤ 200) → job
  `copy:<sheet>` each; a copy waits for its scheme without using retries; scheme failure fails its copies (KEY_MISSING),
  Retry on the scheme reopens them; trigger check_jobs_direct_sync shows sweep-failed jobs on the copy / session.
  Backend: job_worker `_session_rubric_job` (test source = saved answers, no AI) / `_direct_copy` (one call, ≤ 30 pages,
  files only from `<teacher>/<session>/sheets/<sheet>/`), job_store `COPY_JOB_SQL` (daily limit counts direct copies),
  chain kick when a run is out of time. 12 integration tests (`tests/integration/test_check_copies_pg.py`).
  Frontend: copyCheckerApi requestRubric / enqueueChecks (fall back to the old blocking calls on PGRST202, i.e. without
  46) + sessionJobs; NewCheckSession no longer waits for the scheme; CheckSessionView has no browser queue / beforeunload
  — polls session + checking copies + check_jobs every 5 s (60 s when only daily-limit copies are left), copies can be
  sent before the scheme is ready, "Checks tomorrow" for blocked_quota, Done with nobody left → add-student form
  (individual teachers), "checking" without a server job for 6 min → failed + Retry. e2e `tests/e2e/check-copies.spec.ts` (5).
- [ ] Deploy order: run 46 + VERIFY on live → merge/deploy backend testchecker/ui (RAG) → deploy frontend.
  (Frontend first also works — it falls back to the old in-browser checking until 46 exists.)
- [x] Check Copies actions (6 Dec, same branch, uncommitted, no migration — owner RLS of 12 already allows these):
  `ActionsMenu.tsx` (⋯ menu) + `useEditDialog.tsx` (form in AlertDialog). List of checks: ⋯ Rename / Delete (Delete hidden
  for assignment-link checks). Open check: ✎ next to the title, ⋯ Rename / Retry N failed / Export (phones) / Delete,
  "Retry N failed" button (side column / phone dock; not while the scheme itself failed). Student row + leaderboard row:
  ⋯ Edit name & roll no / Check this copy / Check again (confirm: replaces marks, one more AI check) / Retry /
  Mark as not approved (status checked, final_marks + approved_at null) / Remove. Open copy: tap the name to edit,
  buttons Edit name / Check again / Mark as not approved / Remove student. deleteCheckSession deletes the row first
  (sheets + jobs cascade), then the photos (removeFiles in chunks of 500). e2e check-copies.spec.ts now 10.
- [x] Check Copies: final marks + grace (6 Dec, same branch, uncommitted). "Mark as not approved", Approve / Approve all,
  ✎ per question (overrideMarks) and the Final-marks box are GONE: the AI's marks can't be edited. `47_check_copies_final_grace.sql`
  (+ rollback, NOT applied): check_sheets.grace_marks (0-100, half steps); trigger check_sheets_final on direct copies
  (submission_id null): checked + ai_result → approved at once, final_marks = AI marks (ai_result.teacher_total ?? ai_marks)
  + grace, grace that takes the total above max_marks = error 22023 for the app (a re-check lowers it instead); backfill
  checked → approved. Assignment-link copies untouched. 46 edited: enqueue_check_sheets also accepts approved copies
  (Check again). Frontend: checkerExport isChecked / graceOf / baseTotal / sheetTotal / marksText ("27+2*", shown on the
  leaderboard, the copy, the marked PDF, toasts; Excel has Marks + Grace Marks + Total columns); ⋯ Give / Change grace
  marks (setGraceMarks → server returns final_marks), ⋯ Download checked copy (only checked copies with page images);
  leaderboard + Add student come before the marking scheme (phones: scheme card order-6; failed / building scheme
  under the list). copyCheckerApi.removeSheetOutputs also deletes a copy's norm/ + rendered/ files on Remove / Delete.
  Backend worktree tests updated for 47 (+2 grace tests). e2e check-copies.spec.ts 13, vitest 702.
- [ ] Run 46 → 47 (+ both VERIFY blocks) on live before/with the backend deploy. Without 47: grace can't be saved
  (friendly error), copies stay 'checked' in the DB, so Teacher / Institute Analytics (approved + final_marks) miss them.
- Known after the server queue: a direct copy is graded in one AI call (no chunking like assignment copies); the
  daily-limit message comes from the worker (job.error); FloatingMic overlaps the bottom dock on phones (pre-existing).
- [x] Grace total everywhere (24 Dec, branch fix/grace-total-everywhere, both repos): ONE total rule =
  `src/components/checker/copyTotal.ts` (approved final_marks − grace, else teacher_total ?? AI total; + grace lowered so the
  total never passes the max; = the 47/55 trigger). Parent-facing (marked copy, advanced report, leaderboard picture, WhatsApp)
  prints only "21/40"; teacher screens show "21" + "19 + 2 grace = 21". marksText/publishedMarksText/baseTotal/sheetTotal are
  gone — never add a total anywhere else. Shared cases `copyTotal.cases.json` = RAG `tests/fixtures/copy_total_cases.json`
  (`marked_copy.copy_total`). Parent PDF cache key → "parent-v2" (v1 files of 14–16 Dec printed "+2*").
- [x] Check Copies: big PDF auto-compress (6 Dec, same branch, uncommitted; frontend only — no migration, no backend change).
  A PDF over 15 MB (answer-sheets bucket limit) is rebuilt in the browser before upload: `src/lib/pdfCompress.ts` (pdf.js draws
  each page at 150 dpi, long edge ≤ 2000 px = the backend's preprocess.py; JPEG q .8, stepped down per page to fit a 14 MB
  budget; jsPDF keeps page sizes + order). `prepareUpload` in copyCheckerApi (copy: max 30 pages, paper/key: max 60);
  NewCheckSession prepares the files BEFORE it creates the check. A typed PDF loses its text layer (pages become images).
  Not on the backend on purpose: Vercel takes ≤ 4.5 MB request bodies and the original would still have to be uploaded.
  Tests: pdfCompress.test.ts (13), e2e "a PDF over 15 MB is compressed…" (23.3 MB → 0.7 MB; RAG normalize_sources reads it).
  Known: the student upload link (/s/:token, 10 MB limit) still refuses big PDFs instead of compressing them.

- [x] Attendance & Marks (8 Dec, branch feat/attendance-marks, uncommitted). Teacher tab "Attendance" → "Attendance & Marks":
  on the sheet tick "Test on this day", test name (default "<weekday> test"), "Out of", a marks box next to P/A/L
  (Enter = next student). One Save: attendance first (unchanged path, offline queue), then `save_class_test`. Blank +
  Absent/Leave = absent for the test; blank + Present = nothing entered. Marks are NOT kept offline (attendance queued →
  "marks need a connection", they stay on screen). Unticking a saved test asks, deleted on Save. A failed marks load
  blocks the sheet (same rule as attendance); missing tables (before 49) hide the tick. Data: `src/lib/classTests.ts`.
  `49_class_test_marks.sql` (+ rollback, NOT applied): class_tests (one per batch + subject + date, max_marks ≤ 1000),
  class_test_marks (marks 0..max or absent), class_test_edit_log; RLS select = a4_can_view_batch, no client writes;
  save_class_test / delete_class_test (writer = save_class_attendance's role block via internal a4_class_writer_kind;
  NO edit window — copies are checked days later; every change logged), get_student_test_marks (a4_can_view_student).
  Report card (StudentProfilePage, teacher + institute): "Test Marks" card (per subject scored/possible, every test,
  absent) + chip + printed report card section; printed HTML now escapes every field. Analytics (teacher + institute):
  class tests = 3rd marks source (kind "test", absent ≠ 0, not in question-wise), "N class tests", Excel "Class tests".
  Tests: `supabase/tests/49_class_test_marks_test.py` 48/48, vitest 734, e2e `tests/e2e/attendance-marks.spec.ts` 7.
- [x] 49 (class test marks) applied on live (8 Dec; written as 48, renumbered 49 because main's
  48_checker_advanced.sql took 48 — same SQL) + VERIFY: rls_on true, 2 policies, anon read / direct insert / direct update / anon save /
  helper execute all false, teacher save true. (Human runs `notify pgrst, 'reload schema';` after it.)
- [ ] Merge PR → deploy frontend. Test: teacher marks a test on the sheet, admin opens that student's report card.
- Known after Attendance & Marks: student portal doesn't show test marks yet; "Notify Parents" sends attendance only;
  a never-saved attendance day older than the teacher's 2-day window can't get marks either (attendance save fails
  first). `tests/e2e/institute-dashboard.spec.ts` has 4 stale tests (look for "Departments"/"Batches" nav, gone since
  CLASS_SUBJECT_BATCH_ENABLED) — fail on main too.

- [x] Marks for students, parents, institute (9 Dec, branch feat/student-marks, uncommitted; needs 49).
  `50_student_test_marks.sql` (+ rollback, NOT applied): internal a4_student_test_marks_json (own results + class
  avg / highest / count, class numbers only when ≥ 5 students have marks — fewer would reveal classmates' marks);
  get_portal_test_marks(code) = a4_code_gate (wrong-code limits, same as verify_access_code), anon + authenticated;
  get_my_test_marks() for a signed-in student (students.user_id). Local test `supabase/tests/50_student_test_marks_test.py`
  17/17 (a4_code_gate is a stand-in there; the real gate is covered by supabase/tests/upload_flow).
  /student portal: "Marks" view + "Latest test marks" on Home (`src/components/student/TestMarksView.tsx`; phone bar
  = 6 short labels); missing function → "Marks aren't available yet". /student/dashboard: "School test marks" only when
  the account is linked and has results. WhatsApp to parents: `src/components/attendance/TestMarksNotifyModal.tsx`
  (saved marks only; sheet button "Send marks to parents" after a save, hidden while edits are unsaved; institute
  register "Send to parents"); report card "Share with parent" (attendance % + subject-wise + latest 5 tests).
  Institute: nav + heading "Attendance & Marks", `src/components/institute/ClassTestsPanel.tsx` (lazy) = tests by class
  + period, open one → every student's marks, %, rank (ties share), Excel, WhatsApp; data `src/lib/classTestRegister.ts`.
  Tests: vitest 743, e2e attendance-marks 14 + student dashboard 2 + institute-dashboard 8 (4 stale ones unchanged).
- [x] 50 applied on live (9 Dec) + VERIFY: portal_anon true, dashboard_auth true, dashboard_anon false, helper_open false,
  wrong_code_refused true (so a4_code_gate exists on live).
- [ ] Merge PR → deploy frontend. Test: student code → Marks tab; teacher "Send marks to parents"; institute register.
- Known after student marks: `tests/e2e/student.spec.ts` "school portal is for access codes…" expects `/signup` but the
  portal links `/signup?role=student` (stale on main too). Marks message is English only (attendance one too).

- [x] English grammar book in the Test Builder (11 Dec, branch `ingestion` in RAG, uncommitted). "A New Method
  English Grammar" (Class IX–X ONLY, Assam; scanned, Hindi-medium) → RAG `scripts/grammar_extract.py` (Gemini reads
  page images, PYQ ingestion keys only) → reviewed JSON `data/grammar/new_method_english_grammar/ch_NN.json` →
  `scripts/grammar_load.py --apply` (DATABASE_URL, one transaction, `--rehearse` = rollback run). One row per exercise
  item, subject `English`, chapter `Grammar: <topic>`, source ncert, language NULL, stored once per class 9 and 10
  (default `--classes 9,10`), pair_id `grammar-<sha1>` (re-run updates in place, never deletes). APPLIED on live:
  19 chapters (Ch 14 p214–233 + Ch 16 p260–269 from their `.partial.json`, typos fixed IN the partial files) →
  2,048 questions per class in 9 and 10. 12 Dec: the rest (Ch 14 p230–241, Ch 16 p270–281, Ch 20–23) read page by
  page by Claude (no API key; sources + builder in `data/grammar/new_method_english_grammar/manual/`) → ALL 23
  chapters live, 3,343 questions per class in 9 and 10, all with answers. Same day: a Gemini check of the 186 pages
  with no exercise found no missed exercise but 5 skipped word lists (verb forms, group verbs, synonyms, antonyms) →
  +387 → 3,730 per class in 9 and 10.
  Copies first loaded for 11 + 12 (mistake) are HIDDEN: quality_status 'junk',
  quality_flags.grammar_book_classes "9,10" (4,096 rows). No frontend change (Class 9/10 already list English).
  'duplicate' needs duplicate_of (table check) — hide with 'junk'. Runbook: RAG `docs/grammar-ingestion.md`.

- [x] Fee Management Phase 1 — S1 (22 Dec, branch feat/fee-management, NOT applied): `60_fee_management.sql` (+ rollback).
  Decided with the user: fees attach to a CLASS (departments); WhatsApp = wa.me links for now (no automated sender exists,
  Meta templates blocked); no REST API — RPCs; no accountant role (doesn't exist). 12 fee_* tables (structures + classes,
  discounts + links, assignments, installments, payments, allocations, reversals, waivers, receipt_counters, reminders),
  view fee_installment_status (security_invoker; payment_status paid/partially_paid/unpaid/waived + due_status
  upcoming/due/overdue, derived, never stored). Clients: SELECT only (admin: institute; staff: a4_can_view_student).
  RPCs: fee_save_structure / fee_structure_impact / fee_set_structure_active, fee_save_discount / fee_set_discount_active,
  fee_assign_students / fee_assign_class_preview / fee_assign_class / fee_update_assignment, fee_record_payment
  (admin or staff who see the student; FOR UPDATE locks; idempotency key 24 h; receipt `<3 letters of institute>-<AY start>-000001`
  per institute + academic year), fee_reverse_payment, fee_waive_installment (admin; logged in fee_waivers),
  fee_generate_for_institute. Internal: fee_generate_installments, fee_apply_late_fees (one-time, idempotent).
  Installments are created when their period STARTS (amounts snapshotted then) → a fee change affects only months not
  started; until the S5 cron the dashboard must call fee_generate_for_institute on open. AY "2026-27" = 1 Apr–31 Mar.
  Payments / allocations / reversals / waivers are immutable by trigger (SQL editor too); allocations = total and
  installment cap are also deferred constraint triggers (SECURITY DEFINER — at commit they run as the caller).
  Local test `supabase/tests/60_fee_management_test.py` 99/99 (incl. two connections paying the same installment).
- [ ] Run 60 on live + VERIFY + `notify pgrst, 'reload schema';` (after review). Migration numbers: main has 57/58,
  the product folder's uncommitted work has 57–59 → 60 is free only if nobody else takes it.
- [x] Fee S2 (22 Dec, same branch, NOT applied): `61_fee_reports.sql` (+ rollback), read-only RPCs on 60:
  fee_dues_by_class(class) · fee_dues_summary(inst?, academic_year?) · fee_defaulters(min_days=1, inst?) ·
  fee_collection_summary(month, year, inst?) · fee_student_ledger(student) · fee_recent_payments(limit=20, inst?).
  All built on internal a4_fee_rows(inst) (paid = non-reversed allocations, overdue = past due + grace, like 60's view).
  p_institute_id only picks which institute (caller must be its admin); omitted = the caller's only admin institute
  (error if several). Teachers: only students they can see; dues_by_class also needs them to teach in the class.
  dues / defaulters / ledger = every academic year; summary = one year (default current). defaulters = oldest overdue
  installment ≥ min days. Test `supabase/tests/61_fee_reports_test.py` 76/76. Run 61 after 60.
- [x] Fee S3 (22 Dec, same branch): /institute → "Fees" tab (owner / admin; hidden for HOD) =
  `src/components/institute/fees/` (FeesTab shell + Overview · Dues · Defaulters · Reports · Settings, StudentLedger in
  place, RecordPaymentModal, ReminderModal, FeeStructureModal, DiscountModal, AssignClassModal, PromptModal, parts.tsx).
  Data `src/lib/fees/feesApi.ts` (keys ["institute", id, "fees", …]; feesInvalidate after every money change), pure
  helpers `src/lib/fees/format.ts` (formatINR Indian grouping, money as whole paise, planAllocations = the server's
  checks, IST dates, CSV with formula guard, Hinglish WhatsApp texts). URL: tab=fees&fv=<view>&fclass=&fstudent=
  (FEE_PARAMS dropped when another tab opens). fee_generate_for_institute once per session (staleTime Infinity).
  Record payment: one idempotency key per open dialog; its outstanding query never refetches in the background.
  Reminders / receipts = wa.me (nothing logged in fee_reminders yet). Fee Modal: portaled into .dashboard-root at
  z-[250] (the section's .anim-entrance keeps a transform → "fixed" would be relative to it); useBackToClose gets
  open=true only after mount (true on the first render closed the dialog at once); buttons close through history
  (useHistoryClose). checker's useConfirm / useEditDialog are NOT usable here (checker.css isn't loaded on /institute).
  Tests: format.test.ts + URL test (vitest), `tests/e2e/fees.spec.ts` 4 (full flow on a mocked Supabase, no access,
  fees not on the server, phone full-screen dialog + no sideways scroll). Not tried against a real DB (60/61 not applied).
- Known after S3: teachers have no record-payment UI yet (RPC allows it). No "Download statement". The 4 stale
  institute-dashboard e2e tests and 6 vitest failures (MathText, practiceApi.source, dashboardLanguage on
  regenerateQuestion.ts, leaderboardRanks) fail on main too.
- [x] Fee S4 (22 Dec, same branch, NOT applied): `62_fee_notifications.sql` (+ rollback) + edge function
  `supabase/functions/send-fee-whatsapp` (Meta Cloud API — same provider / secrets as send-whatsapp-otp; attendance
  notices are wa.me only, there was no automated parent sender to reuse). Outbox `fee_messages` (1 row = 1 WhatsApp;
  dedup_key unique; queued → sending → sent/delivered/failed/cancelled; 2 retries after 1 min / 5 min). fee_reminders
  (60) + message_id + payment_id, triggered_by also 'receipt'. fee_reminder_preview / fee_reminder_send: one message
  per parent phone per day (siblings in ONE message), dedup {installment}:{IST day}:{trigger}, ≤ 200 reminder
  messages / institute / day, skips reported (never fails the call). Receipts: deferred constraint trigger on
  fee_payments queues one per payment at COMMIT (never blocks the payment); reversal cancels an unsent receipt or
  queues a "reversed" note. fee_receipt_data / fee_receipt_link / fee_receipt_by_token (anon, 180-day token) +
  /fee-receipt/:token page + jsPDF receipt (`src/lib/fees/feePdf.ts`, "Rs." — no ₹ glyph in PDF fonts; reversed =
  watermark + red banner). Cron (pg_cron, only if enabled — like 18): fee_cron_generate_installments 00:30 IST,
  fee_cron_apply_late_fees 08:00, fee_cron_weekly_owner_summary Mon 09:00 (owner phone = auth.users.phone),
  fee_cron_dispatch every minute; runs logged in fee_job_runs. fee_ensure_installments (Fees screen safety net: no-op
  after today's good run) · fee_health → Settings "System health" panel. Wake-up: pg_net kick after commit (vault
  fee_whatsapp_url + fee_whatsapp_secret), minute cron, app → functions.invoke. Tests: 62 test ALL PASS, deno
  logic_test 4, vitest feePdf, e2e fees 5.
- [ ] Before WhatsApp works: approved Meta utility templates (blocked on Meta, see Step 7 note) named in
  FEE_WA_TEMPLATE_REMINDER / _RECEIPT / _REVERSAL / _WEEKLY_SUMMARY; FEE_DISPATCH_SECRET; deploy the function; vault
  secrets; pg_cron + pg_net. Until then every message fails "not configured" (visible in health) → "WhatsApp manually".
- Known after S4: institutes has no contact / address column → receipts show name only. 'delivered' needs the
  backend Meta webhook to call fee_message_status (backend branch).
- [x] Fee S5 (22 Dec, NOT applied / NOT deployed): `63_fee_agent.sql` (+ rollback) + RAG-BACKEND branch
  feat/fee-management (`agent/fees/`, commits dde433e S4 webhook + e915d5d S5). The agent is NOT privileged: every
  fee call = PostgREST with the signed-in user's JWT (new env SUPABASE_ANON_KEY on the agent; never service role).
  63 = lookups (fee_find_students / fee_find_classes / fee_payments_on_date / fee_unpaid_for_period /
  fee_discount_students / fee_find_payment) + fee_agent_actions (pending plan, 15 min, creator only) with
  fee_agent_action_create / _execute (runs 60/62's RPC once as the same user, replay = stored result, payment
  idempotency key agent:<id>) / _cancel. Agent: 10 read intents (number first, ≤ 5 rows) + 5 write intents that
  only ask ONE question or create a pending action; /agent/approve with "fee:<id>" executes it (live mode too).
  Rules: several name matches → ask with class; never infer amount / default mode; reference asked once;
  amount > pending → reject; odd / low-confidence amount → read back; oldest-first allocation; reverse by receipt
  number only; bulk reminders preview (already-today / no phone / limit). ApprovalCard labels for fee_* actions.
  Tests: 63 test ALL PASS; backend `AGENT_DB=embedded pytest tests/agent/test_fees.py` 15 (real Postgres via
  tests/agent/fee_fixture = copies of 33/34/60–63 — re-copy when they change); webhook statuses test 2.
- Known after S5: the agent service itself is still not deployed anywhere. Frontend Cancel on a fee card is local
  (the action just expires in 15 min). Step labels for fee tools use the default text.
- [x] Fee S6 (22 Dec, NOT applied): teacher dashboard "Fees" tab (`src/components/teacher/TeacherFeesPanel.tsx`: record
  payment = same dialog / paise checks / idempotency key; own classes' dues via fee_find_classes; read-only ledger —
  StudentLedger canManage=false hides reminders, manual WhatsApp, reverse, waive). Fee screens outside /institute
  get the theme's component classes scoped under `.a4-fees` (FEES_SCOPED_CSS — never the institute page rules /
  Google Fonts); Modal portals carry the class. Statement PDF (`downloadStatementPdf`, `statementRows`: running
  balance in paise, reversed payments listed but not counted, last balance = outstanding). `64_fee_reconcile.sql`
  fee_reconcile() — 6 checks from the base tables (allocations = payments, each payment balanced, installment paid
  = allocations / view / report helper, no over-allocation, summary = Σ classes per year, monthly report = Σ
  payments) → Settings health panel. Flag: `feesEnabledFor(id)` = VITE_FEES_INSTITUTES (ids or "*"; unset = off)
  gates the institute + teacher Fees tabs (e2e build sets "*"). Tests: 64 ALL PASS (empty / real / tampered),
  vitest feePdf statement + parts, e2e fees 6 (incl. teacher).
- Migration numbers: 60–64 are free on origin and in every worktree. The product folder's UNCOMMITTED 57/58/59
  (student engine / avatars / practice) collide with main's 57/58 (advice_stale / usage_events) — renumber them
  before merging; they don't touch anything the fee migrations use (58 only adds profiles columns).
- [x] Fee hardening (23 Dec): `65_fee_hardening.sql` (+ rollback, NOT applied) — additive on top of 60-64 (which are
  on live): installments.late_fee_applied_at (fee_apply_late_fees stamps it; still idempotent), institutes.contact_phone
  / contact_email on the receipt (public contact, separate from the owner's number). Receipt type/PDF/parent page show
  the contact. Test `supabase/tests/65_fee_hardening_test.py` ALL PASS. `docs/fee-whatsapp-templates.md` = the 4 Meta
  templates aligned EXACTLY to the live param arrays + full god-level edge-case checklist.
- [ ] CRITICAL before any WhatsApp goes out: the templates another draft used (6-var reminder, "payment ₹{{3}}")
  do NOT match the code — wrong var count = Meta 132000 (every send fails), and amount params already contain ₹
  (would print ₹₹). Submit the 4 templates from docs/fee-whatsapp-templates.md instead; set FEE_WA_TEMPLATE_* +
  FEE_WA_LANG=hi. Run 65 after 64.
- [ ] FEE ROLLOUT (human, in order): 1 snapshot live. 2 check 60–64 against live (tables / columns: institutes.logo_url,
  profiles.full_name, auth.users.phone, institute_members.user_name, students.parent_phone/department_id, a4_* helpers
  of 01/33/34). 3 run 60 → VERIFY → reload; 61; 62 (pg_cron / pg_net notices); 63; 64; reload after each.
  4 `select fee_reconcile();` on the empty system must be ok. 5 frontend env VITE_FEES_INSTITUTES=<pilot id>
  (Education Beast) → deploy. 6 by hand: teacher of inst A can't read B via any RPC incl. p_institute_id; UPDATE /
  DELETE on fee_payments fails in the SQL editor; two parallel payments can't over-allocate; a reversed payment
  leaves every total. 7 pilot ≥ 1 week, reconcile against the owner's register before institute #2.
  WhatsApp: templates + secrets + deploy send-fee-whatsapp + vault secrets. Agent: deploy RAG feat/fee-management
  with SUPABASE_ANON_KEY (the agent service is still undeployed overall).
  (jsPDF) + reminders (wa.me, fee_reminders dedup) → S5 cron (pg_cron on live unconfirmed; late fee + installments +
  weekly summary) → S6 agent commands in RAG-BACKEND (agent not deployed; write tools disabled in live mode).
- Known after S1: agent_ro has no fee read access yet (S6). Students with any payment can't be deleted (FK restrict —
  deactivate instead). Teacher scope = a4_can_view_student (main batch, extra batches, proctor section, HOD dept).

- [x] Pricing page: custom plan (23 Dec, branch bugs, uncommitted; frontend only, no migration). /pricing keeps the
  Teachers / Institutes / Colleges plans (same prices, features, links) + 4th tab "Custom plan" (`?plan=custom&for=teacher|
  institute&papers=&paper=&sheets=&check=&agent=&features=a.b`, so refresh / Back / a shared link keep the plan). All rates +
  the sum = `src/lib/pricing/customPlan.ts` (whole paise; customer prices only, never cost / margin). UI
  `src/components/pricing/` (CustomPlanBuilder, PlanSummary, parts, tones, pricing.css = flat `gl-*` pill buttons — the
  owner rejected glossy ones — sliders, switches). "Get this plan" → /contact with the plan in the message (router state); PDF estimate `estimatePdf.ts`.
  Tests: customPlan.test.ts (10), `tests/e2e/pricing.spec.ts` (10).
- Known after the custom plan: nothing bills or enforces it (sold by the team). Its rates are far below the ready plans
  (10 papers = ₹20 vs Starter ₹199) — owner to decide. 30 free agent questions are counted per month. JSX with an explicit
  type argument (`<X<T> …>`) breaks the dev server (lovable-tagger) though the build passes.

- [x] Dashboard redesign P0–P2 + Part 2 checkpoint + B1/B2 (24–25 Dec, branch feat/dashboard-redesign, pushed 25 Dec
  for review, not merged; frontend only, no migration).
  Audit + scores + rollout plan + decisions: `docs/design-audit/README.md` (screenshots before/ after/ compare/,
  rerun `CAPTURE_SET=after npx playwright test -c playwright.capture.config.ts`). Tokens `src/styles/tokens.css`
  (landing values, rem; dark only under `.dashboard-root.dark`) wired into Tailwind (ink / canvas / surface / line /
  cta / coral / status, text-ds-*, rounded-ds-*, shadow-ds-*); `cn()` taught the ds-* classes. Components
  `src/components/ui/ds/` (AppShell/Sidebar/TopBar, Button, Card, StatTile, ActionTile, DataTable, Tabs, Modal,
  Menu, Field, Badge, EmptyState, Skeleton) next to shadcn. Part 2: shadcn HSL theme = the tokens (no purple), accent palettes
  (coral + 9, colour picker saved per user on the device), floating mic restyled, Home greeting + daily quote. Docs
  `docs/design-system.md`. Landing moved onto tokens (pixel diff 0). Pilot: teacher shell + Home
  (`src/components/teacher/home/TeacherHome.tsx`); other teacher tabs keep their old content inside the new shell.
- Known after the redesign pilot: e2e on Node 24 needs `NODE_OPTIONS=--experimental-transform-types` (parameter
  properties in two specs; `--no-experimental-strip-types` hangs). The e2e run rewrites committed screenshots
  (classes-shots, ui-audit-shots) — `git checkout` them after. New Tailwind token colours take no opacity modifier.
- [x] Build plan Phase 1 — metering (24 Dec, branch bugs in both repos, uncommitted; phases: `docs/BUILD_PHASES.md`).
  `70_entitlements_metering.sql` (+ rollback, NOT applied; 32 is superseded, never run it): entitlement_features +
  entitlements (plan → feature → monthly limit; -1 unlimited, 0 locked, NULL / no row = counted, not limited),
  usage_reservations, a4_reserve_usage (lock + check + count before the AI call) / consume / release,
  whatsapp_paper_reserve / release, a4_usage_reconcile (daily, vs ai_events), a4_usage_backfill (dry run by default).
  plans.test_limit ↔ entitlements 'test_generated' kept equal by triggers. New paid feature = a row in
  entitlement_features + reserve()/meter() in RAG `app/core/quota.py`, never an if on the plan.
  Backend (worktree /home/Nitin/RAG-bugs): reserve() = papers / worksheets / module tests / worksheet-on-download
  (closed when the check fails); meter() = copies, modules, video quizzes (works on when the meter is missing or down).
  Copy worker: one unit per job (`sheet:<job id>`), given back when the copy ends unchecked. 403 detail = {code,
  feature_key, feature, limit, used, upgrade_to, resets_at …}. Frontend: `src/lib/quota.ts` (parse, texts, meter) +
  `src/components/LimitCard.tsx`; ApiError.detail is always a string, ApiError.limit = the refusal. "19 of 2" = the
  dashboard took max(server count, saved papers) → now only get_user_plan_status. Modules tab sent no login token
  (every request 401) → fixed. Tests: SQL 65, backend 10 integration + 16 unit, vitest quota 7, e2e plan-limits 4.
- [ ] Phase 1 run: 70 on live + VERIFY + `notify pgrst, 'reload schema';` → `select * from a4_usage_backfill();`
  (dry run) → backend → frontend. Any order works (old backend + 70, new backend without 70).
- Known after Phase 1: teachers of a paying institute resolve to Free (plans are per user) → don't limit copies / modules
  before institute-pooled plans (Phase 2). Agent messages + PYQ are registered, not counted. Video quizzes don't write
  ai_events. The live DB was not checked (CLI not logged in). Free = 1 paper on the pricing page.

- [x] Teacher list + new login (26 Dec, branch test/WA, uncommitted; backend worktree /home/Nitin/RAG-teacher-gate, branch
  feat/teacher-access-gate, uncommitted). /login = Teacher / Student cards; /login?as=teacher|student = the form (student form unchanged).
  Teachers and institute owners can only sign in, and only with an email / WhatsApp number in `teacher_access_list`. /signup = students only;
  /select-role page deleted. `72_teacher_access_list.sql` (+ rollback, NOT applied): a list row is claimed by the first account that
  PROVES the address (Google with that email, WhatsApp OTP, emailed link) — live has email auto-confirm ON, so an email on an account
  proves nothing. get_my_access() has a last column `staff_access` (teacher | institute | none | verify | other_login; column missing = 72 not
  applied = old behaviour). create_institute / join_institute_by_code / profiles.role check the list too. First fill = owners, active
  members, paying users. account_type 'institute' = may create an institute.
  One role rule = `effectiveRole` / `resolveHomeRoute` (src/lib/homeRoute.ts); every sign-in ends in `components/auth/FinishLogin.tsx`.
  Backend `require_teacher` (app/core/auth.py) on test generator, modules, checker, contest / quiz creation: 403 when not on the list, a pass is
  cached 60 s. New teacher tool = Depends(require_teacher). Tests: `supabase/tests/72_teacher_access_list_test.py`,
  `tests/e2e/login.spec.ts` (17), backend `tests/unit/test_teacher_gate.py`.
- [ ] Run 72: PREVIEW query at its top (who would lose access) → add the a4ai team + teachers to keep → 72 + VERIFY +
  `notify pgrst, 'reload schema';` → deploy backend + frontend (any order) → test Google, WhatsApp and email link with real accounts.
- Known after the teacher list:
  - A teacher joining by institute code must be on the list first (no admin UI for the list yet, SQL only).
  - NCERT question-bank endpoints stay public (student practice uses them); the JS bundle is downloadable by anyone.
  - handle_new_user still links a student row to any new account with the same email while email auto-confirm is ON.
  - Creating a contest without a login is now 401 (it used to make an ownerless contest).

- [x] Book a demo (26 Dec, branch test/WA). /contact = "Build your own 30-minute demo" (`src/pages/ContactPage.tsx`,
  `src/components/demo/`): topics → day + time → details, a demo pass fills in beside it. Edge Function `book-demo` (GET taken times, POST
  booking) saves to `demo_bookings` (`73_demo_bookings.sql` + rollback, applied on live 26 Dec) and sends 2 mails from the team's own Gmail (SMTP 465,
  nodemailer; Supabase blocks 25 / 587): one to the team, one confirmation to the visitor. Results: mail_* / confirm_* columns. One demo per
  slot (unique index), 3 per email / 6 per IP a day; after 100 requests a day visitors get no confirmation (Gmail stops at ~500 mails a day).
  The visitor's mail never repeats typed text except a plain first name (else the form could send spam from our mailbox). Opening hours, topics, agenda and calendar links = ONE file used by page and server:
  `supabase/functions/book-demo/rules.ts` (Mon to Sat, 10 AM to 6:30 PM IST, 2 h notice, 14 days) → redeploy function AND frontend after a change.
  submit-contact is no longer called by the app. Teacher login: "Only teachers added by a4ai can sign in." + Book Demo; "Email me a sign-in link"
  shows only after a failed try. Landing THEMES moved to `src/components/landing/themes.ts`.
  Tests: `src/lib/demo.test.ts`, `supabase/tests/73_demo_bookings_test.py`, `tests/e2e/book-demo.spec.ts`.
- [x] Secret GMAIL_APP_PASSWORD set + book-demo deployed on live (26 Dec; GET answers 200).
- [ ] Deploy the frontend → one real test booking from another email address (no real mail has been sent yet).
- Known: changing the Google password deletes the App Password → mails stop (bookings are still saved, mail_error says why). The joining link
  is sent by hand: the team mail has a one-tap "Add to Google Calendar and invite them".

- [x] Holiday / Cancelled class + Indian holidays (31 Dec, branch feat/holiday-cancelled-calendar, uncommitted).
  `76_class_holiday_cancelled.sql` (+ rollback, NOT applied): class_sessions status 'holiday' + status_note / voided_marks;
  `set_class_status` (holiday | cancelled | held = Undo; same writer rule + edit window as attendance). Marks move OUT of
  attendance_records into voided_marks, so every report drops the class from the total. Test
  `supabase/tests/76_class_holiday_cancelled_test.py` ALL PASS. Sheet control `ClassStatusControl` (hidden until 76),
  offline replay asks before reviving such a class. Calendar tab shows `src/data/indianHolidays.json`
  (yearly: `node scripts/update-holidays.mjs`, Google's public feed), information only; event times now saved with zone.
- [ ] Run 76 + `notify pgrst, 'reload schema';` + VERIFY at the end of the file.
- [x] Class numbers on teacher Home (31 Dec, branch feat/home-class-numbers, uncommitted; frontend only, no migration).
  `components/teacher/home/ClassNumbers.tsx` + `hooks/useClassNumbers.ts`: attendance / class average / passing rate, all
  classes, last 30 days, from the Analytics tab's own loaders + `buildModel` (`ANALYTICS_DEFAULTS`). Colours:
  `lib/performanceBand.ts` (< 60 red, 60 to < 80 amber, ≥ 80 green). Re-read on every Home open, window focus and each
  minute while visible; hidden without an institute / batch. e2e in teacher-analytics.spec.ts.
- Known: teacher-feature-ledger.spec.ts is stale (still expects the "Dashboard" nav label, `home-accent-picker` and
  "Worksheet studio"); reportLanguage.test.ts fails for markedCopyExport.ts. Neither comes from this change.

## Test matrix (after every step)
5 logins: admin · HOD ECE · proctor ECE-2 · subject teacher (ECE-2 only) · subject teacher of another dept · + 1 student access code.
Each must see only its row of the access matrix. Also try direct Supabase queries from browser console (`supabase.from('students').select('*')`) — RLS must return only scoped rows.

## Rules for Claude
- Plan first, show the diff, then edit. Never run destructive SQL on the live DB — write migration files, the human runs them.
- Hinglish replies, direct and honest.
- Branch from a freshly fetched origin/main (`git fetch origin` then branch off `origin/main`), never from local main or another feature branch.
- Touch only the files the task needs. No drive-by edits, no reformatting, no removing things that were not asked for.
- List every visible change in the PR description: sections, text, buttons, links, routes, animations, colours (added, changed, removed). The commit message must say what was removed.
- Public pages (/, /features, /pricing, /about, /contact, /login) are covered by `npm run test:site` (tests/site). If you change them on purpose, update the test and delete the affected screenshot baselines so CI remakes them; list that in the PR.

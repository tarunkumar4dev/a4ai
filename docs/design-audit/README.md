# Dashboard design audit (24 Dec 2026)

Branch `feat/dashboard-redesign` (off `origin/main` f1f4bee). Read-only audit of every logged-in surface against the
public site (landing, pricing, navbar, footer). Screenshots: `docs/design-audit/before/` (desktop 1440×900, mobile
390×844, Supabase mocked with fixed sample rows). Rerun: `CAPTURE_SET=before npx playwright test -c playwright.capture.config.ts`
(script: `tests/capture/capture-ui.spec.ts`).

## 1. Summary

The public site has one clear look: white pages on a light-grey `#F7F8FA` alternate, black `#111111` buttons, one coral
accent `#F95D6A` used sparingly, 16 px-radius cards with a hairline `#E5E7EB` border and no shadow, Plus Jakarta Sans
headlines, lucide icons at stroke 2. The logged-in product looks like four different companies. The teacher dashboard
mixes neumorphic inset pills, 40–48 px card radii, 48 px padding, 5xl numbers, an orange gradient institute card, a
purple floating mic and nine user-pickable accent colours, and its home shows invented numbers (156 students,
92 % engagement, 8 h saved). The institute dashboard has its own orange (`#FF7043`, not the landing coral), its own
buttons, fields and modals, and loads Plus Jakarta Sans a second time from Google Fonts. Student pages are the closest
to the landing page (top navigation, sentence case, flat cards) but give every page its own banner colour (crimson,
green, blue, navy, gold). shadcn/ui is installed, but its primary colour is purple (`265 80% 52%`), a colour the
landing page never uses, so every shadcn button in the app is purple. There are five different corals/oranges, four
button systems and three modal implementations. The distance is mostly in the shell (sidebar, header, cards, buttons),
not in the data screens, which is why a shared shell + tokens gives the biggest visible change for the least risk.

## 2. The landing page design language (actual values in use)

Sources: `src/components/Navbar.tsx`, `src/pages/LandingPage.tsx`, `src/components/LandingHero.tsx`,
`src/components/Footer.tsx`, `src/components/landing/FeatureShowcase.tsx` + `featureSlides.ts`,
`src/components/site/PageShell.tsx`, `src/pages/product/PricingPage.tsx` + `src/components/pricing/pricing.css`.

| Area | Value | Where |
|---|---|---|
| Page background | `#FFFFFF`; alternate sections `#F7F8FA` | LandingPage sections, Navbar hover |
| Surface | `#FFFFFF` cards on either background | every card |
| Text | primary `#1B1B1B`, secondary `#5D6570`, tertiary `#9CA3AF` (icons/placeholder only), `#374151` / `#4B5563` in the showcase | all sections |
| Border | `#E5E7EB` (= Tailwind gray-200), inner divider `#F1F3F5`, frame toolbar `#EEF0F2` | cards, navbar, FAQ |
| Primary action | `#111111`, hover `#222222`, white text | Navbar "Get Started", every CTA |
| Accent (coral) | `#F95D6A` (active nav text + 2 px underline, hero word, step numbers, ring on black buttons), deep `#D93F4D` (eyebrow text, secondary-button text), peach `#FFF1EC` (eyebrow/tint bg) | Navbar, Hero, eyebrows |
| Tints | mint `#E8F6F1`/`#047857`, lavender `#F0EDFF`/`#6019C5`, butter `#FFF7E0`/`#B45309` | capability strip, tool cards |
| Success | `#047857` (check icons) | capability chips, card lists |
| Warning / danger | none on the landing page | — |
| Showcase panels | soft two-stop gradients per slide (coral, orange, green, lavender, aqua, magenta, butter, pink) | FeatureShowcase (Toddle-style) |
| Font | Plus Jakarta Sans 400–800 (self-hosted) for the hero H1, showcase titles, step numbers, PageShell headings; body text on the landing falls back to Tailwind `font-sans` (system stack: SF / Segoe UI / Roboto). Pricing uses Plus Jakarta Sans for everything. Devanagari: `Noto Sans Devanagari a4ai` (self-hosted, lazy by unicode-range) + metric-matched local fallback | index.css, tailwind.config.ts |
| Size scale | 12, 13, 14, 15, 16, 18, 20, 24, 30, 36, 48 px; hero `clamp(36px…60px)` | |
| Weights | 400 body, 500 nav/labels, 600 eyebrows/buttons, 700 headings and big CTAs, 900 step numbers | |
| Line height | body 1.625 (`leading-relaxed`), headings 1.25 (`leading-tight`), hero 1.08 | |
| Letter spacing | headings `-0.025em`/`-0.02em`; eyebrows uppercase `0.14em` (PageShell), footer headings uppercase `tracking-wide` | |
| Spacing | 4 px scale used on an 8 px rhythm: container `px-4/6/8` (16/24/32), card `p-6`/`sm:p-8` (24/32), grid gaps 16/24/32, section `py-16/20/24` (64/80/96), heading block `mb-12/16` | |
| Radius | 8 px (navbar buttons, `rounded-lg`), 12 px (CTAs, inputs, icon chips, FAQ items, `rounded-xl`), 16 px (cards, `rounded-2xl`), 18/28 px (showcase frame/panel), full (chips, eyebrows) | |
| Shadow | effectively none on cards (`shadow-xs` is used 75× in src but does not exist in Tailwind 3, so it renders nothing); `shadow-sm` on the open search; `shadow-lg` on dropdowns; showcase frame `0 10px 30px rgba(17,17,17,.08)` | |
| Primary button | `bg-#111111 text-white rounded-xl` 44–50 px tall (marketing) / `rounded-lg h-9` (navbar), 14–15 px semibold-bold, hover `#222222`, focus 2 px ring + 2 px offset | |
| Secondary button | (a) white, `border-2 #F95D6A`, text `#D93F4D`, hover peach; (b) neutral: white, `border #E5E7EB`, text `#1B1B1B`, hover `#F7F8FA` | Hero "View Pricing"; ProblemSolution, mobile menu |
| Ghost / link | text `#1B1B1B`, hover coral, optional arrow | "Sign in", card footers |
| Card | `rounded-2xl border #E5E7EB bg-white p-6 sm:p-8`, icon chip 40–44 px `rounded-xl` tint, title 16–18 px bold, body 14 px `#5D6570` relaxed, footer `border-t #F1F3F5` + link | |
| Navbar | fixed, 64 px, white, `border-b gray-200`; logo 40 px icon + "a4ai" 20 px bold tight; links 15 px medium `#1B1B1B`, hover coral, active coral + 2 px coral underline; 36 px bordered icon buttons; black CTA | |
| Icons | lucide-react, default stroke 2, 14/16/20 px | |
| Motion | none in practice: `src/styles/lite.css` zeroes every transition/animation (Play Store WebView); the showcase autoplays slides; hover changes colour only | |
| Copy tone | section headings sentence case with a period ("Spend time teaching, not typing question papers."); card titles, eyebrows and buttons in Title Case ("Set Your Parameters", "Try the Generator", "Get Started"); English only; mostly plain, a little hype ("Try for FREE") | |

Accessibility notes on the source itself: coral `#F95D6A` on white is 3.09:1 and `#D93F4D` on peach is 3.99:1, so the
active nav link and every eyebrow badge fail WCAG AA for small text. The tokens keep coral for decoration and use ink
text where text must be read.

Patterns the landing page uses and the dashboard may therefore use: black solid buttons, peach/mint/lavender/butter
tint chips behind an icon, soft two-stop gradient panels (showcase only), coral 2 px active indicator, Title Case
buttons. Patterns the dashboard uses that the landing page never does (flagged): purple, indigo and blue buttons;
neumorphic inset shadows; glass blur; 32–48 px radii; gradient text/gradient buttons; per-tile random badge colours;
emoji as icons; glow animations.

## 3. Surface inventory and scores

Scores 1 (poor) – 5 (good): **B** brand consistency · **H** visual hierarchy · **D** density · **C** component
consistency · **M** mobile · **P** clarity of purpose. Line counts are page-specific styles (CSS files and `<style>`
blocks) or, for Tailwind pages, the page file. Screenshots: `before/<name>-desktop.png`, `before/<name>-mobile.png`.

| Surface (route) | Who | Shell / nav | Styling | Lines | B | H | D | C | M | P | Evidence |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [Teacher home](before/teacher-home-desktop.png) `/dashboard` | teacher (+HOD/admin who teach) | `TeacherDashboardPage` own sidebar + header | Tailwind + 175-line `<style>` (customStyles) + inline SVG icons | 1945 | 2 | 2 | 2 | 2 | 2 | 2 | Inset pills, 40 px radii, orange institute gradient, invented stats; "Create & Check Test Paper" mixes two jobs; attendance not on home; on a phone ~200 px of header before any content |
| [My tests](before/teacher-my-tests-desktop.png) `?tab=tests` | teacher | same | Tailwind (`MyTestsView`) | 1030 | 3 | 3 | 3 | 3 | 3 | 3 | Header still says "Welcome, Priya" on every tab, so the page has no title |
| [Attendance & Marks](before/teacher-attendance-desktop.png) (sidebar) | teacher | same | Tailwind + sonner + `ui/alert-dialog` | 1079 | 3 | 4 | 4 | 3 | 3 | 4 | Compact sheet (Stage 4); sidebar label "Attendance" while the tab and help bot say "Attendance & Marks" |
| [Students](before/teacher-students-desktop.png) (sidebar) | teacher | same | Tailwind, inline styles | 1833 | 2 | 3 | 3 | 2 | 3 | 3 | Orange gradient institute stripe (`InstituteTeacherPanel.tsx:231`), own buttons |
| [Analytics](before/teacher-analytics-desktop.png) `?tab=analytics` | teacher | same | Tailwind + `analytics/kit.tsx` (own StatCard/Panel) | 2152 | 2 | 3 | 3 | 2 | 3 | 4 | Multi-colour gradient header, rainbow chips; real data |
| [Assignments](before/teacher-assignments-desktop.png) `?tab=assignments` | teacher | same | Tailwind | 1052 | 2 | 3 | 3 | 2 | 3 | 3 | Indigo-600 sub-tabs with emoji labels (`TeacherDashboardPage.tsx:675-691`) |
| [Fees](before/teacher-fees-desktop.png) `?tab=fees` | teacher (pilot institutes) | same | `fees/parts.tsx` + scoped CSS | ~2200 | 3 | 4 | 4 | 3 | 3 | 4 | Orange `#FF7043` buttons/tints from the institute theme |
| [Modules](before/teacher-modules-desktop.png) `?tab=modules` | teacher | same | Tailwind | 774 | 2 | 3 | 3 | 2 | 3 | 3 | Coral gradient header icon, own buttons |
| [Calendar](before/teacher-calendar-desktop.png) (sidebar) | teacher | same | Tailwind | 1315 | 3 | 3 | 3 | 3 | 3 | 4 | Fine on its own; repeats the greeting header |
| [AI Tools](before/teacher-ai-tools-desktop.png) (sidebar) | teacher | same | Tailwind | in page | 1 | 2 | 2 | 2 | 3 | 3 | "Magical AI Teaching Tools", "AI TEACHING SUPERPOWERS", six badge colours, blue taglines; duplicates the home grid |
| [a4ai Agent](before/teacher-agent-desktop.png) `?tab=agent` | staff with an institute | same | shadcn tokens | 2944 | 3 | 4 | 4 | 4 | 3 | 4 | Built on shadcn, but shadcn primary is purple |
| [Test generator](before/test-generator-desktop.png) `/dashboard/test-generator` | teacher (public) | own top bar + mode tabs | `checker.css` (1069 lines) + Tailwind | 1069 | 3 | 4 | 4 | 3 | 3 | 4 | Its own button/card system |
| [Check copies](before/check-copies-desktop.png) `?tab=check` | teacher | same | `checker.css` | (shared) | 4 | 4 | 4 | 3 | 4 | 4 | Closest to landing (black buttons, white cards) |
| [Analytics page (old)](before/analytics-page-legacy-desktop.png) `/dashboard/analytics` | any signed-in | none | Tailwind + framer-motion | 2053 | 1 | 2 | 2 | 1 | 2 | 1 | Sample data with `Math.random()` live mode (`AnalyticsPage.tsx:1043`) |
| [Community quiz](before/community-quiz-new-desktop.png) `/teacher/community-quiz/new` | teacher | none | `<style>` + Inter from Google Fonts (`CommunityQuizCreatePage.tsx:19`) | 919 | 3 | 3 | 3 | 2 | 3 | 4 | Third font family in the product |
| [Contests](before/contests-desktop.png) `/contests` | teacher, student | `StudentNav` top bar | `student/ui.ts` tokens | 360 | 3 | 4 | 4 | 4 | 4 | 4 | Crimson/blue/gold banners |
| [Settings](before/settings-desktop.png) `/settings` | any signed-in | none | `<style>` + own GlossyButton | 697 | 2 | 3 | 2 | 2 | 3 | 4 | Grey gradient page, glass cards, blob animation classes |
| [Join institute](before/join-institute-desktop.png) `/join-institute` | teacher | none | `<style>` | 240 | 3 | 4 | 3 | 2 | 4 | 5 | Plain, but its own field/button styles |
| [Institute overview](before/institute-overview-desktop.png) `/institute` | owner / admin | `InstituteDashboardPage` own sidebar + 5-slot phone dock | Tailwind + 200-line `dashboardTheme.tsx` + Google Fonts | 2308 | 2 | 3 | 3 | 2 | 4 | 3 | `#FF7043` orange banner, rainbow stat icons, `btn-orange` hover lift + glow |
| [Classes](before/institute-classes-desktop.png) `?tab=classes` | owner / admin | same | `classesTheme.tsx` | 113 | 3 | 4 | 4 | 3 | 4 | 4 | Tidy tree, its own pill colours |
| [Teachers](before/institute-teachers-desktop.png) `?tab=teachers` | owner / admin | same | Tailwind | in page | 3 | 3 | 3 | 3 | 4 | 4 | |
| [Students](before/institute-students-desktop.png) `?tab=students` | owner / admin | same | Tailwind | in page | 3 | 4 | 4 | 3 | 4 | 4 | Sticky toolbar works well |
| [Attendance & Marks](before/institute-attendance-desktop.png) `?tab=attendance` | owner / admin | same | Tailwind (`HODAttendanceDashboard` + `ClassTestsPanel`) | 2522 | 2 | 3 | 3 | 2 | 3 | 3 | Orange buttons, many small chips |
| [Fees](before/institute-fees-desktop.png) `?tab=fees` | owner / admin | same | `fees/parts.tsx` | ~2200 | 3 | 4 | 4 | 3 | 4 | 4 | Modals portal into `.dashboard-root` (must stay) |
| [Analytics](before/institute-analytics-desktop.png) `?tab=analytics` | owner / admin | same | Tailwind + analytics kit | in page | 2 | 3 | 3 | 2 | 3 | 4 | Same gradient header as teacher analytics |
| [Student profile](before/student-profile-desktop.png) `/institute/students/:id` | staff | none | Tailwind + `<style>` + framer-motion | 534 | 2 | 3 | 3 | 2 | 3 | 3 | Mock shows its access-denied state |
| HOD `/hod` | HOD | `HODDashboardPage` (same theme as institute) | `dashboardTheme.tsx` | 1537 | – | – | – | – | – | – | Switched off (`HOD_ENABLED = false`, redirects to `/dashboard`); not captured |
| [Student dashboard](before/student-dashboard-desktop.png) `/student/dashboard` | student account | `StudentLayout` + `StudentNav` | `student/ui.ts` + `Parts.tsx` | 605 | 4 | 3 | 3 | 4 | 4 | 4 | Landing-like top nav; crimson `#A92532` banner and underline instead of coral |
| [Practice](before/student-practice-desktop.png) `/practice` | student | same | same | 675 | 4 | 4 | 4 | 4 | 4 | 4 | Green banner |
| [Flashcards](before/student-flashcards-desktop.png) `/dashboard/flashcards` | student | same | same | 179 | 4 | 4 | 4 | 4 | 4 | 4 | Blue banner |
| [Notes](before/student-notes-desktop.png) `/notes` | student | same | same | 343 | 4 | 4 | 4 | 4 | 4 | 4 | Navy banner |
| [Rewards](before/student-rewards-desktop.png) `/rewards` | student | same | same | 271 | 4 | 4 | 4 | 4 | 4 | 4 | Gold banner |
| [Student portal](before/student-portal-desktop.png) `/student` | student (access code) | own | Tailwind | 1154 | 3 | 4 | 4 | 3 | 4 | 5 | Pink gradient card |
| [Upload link](before/upload-link-desktop.png) `/s/:token` | student / guest | own entry `s.html` | `uploadLink/ui.tsx` | 338 | 4 | 4 | 4 | 4 | 4 | 4 | Black buttons, plain copy |
| [Fee receipt](before/fee-receipt-desktop.png) `/fee-receipt/:token` | parent (no account) | own | Tailwind | 69 | 4 | 4 | 4 | 3 | 4 | 4 | Mock shows the "could not be shown" state |

Comparison: [landing](before/landing-desktop.png) ([full page](before/landing-desktop-full.png)), [pricing](before/pricing-desktop.png).

## 4. "AI-generated" tells

**Invented or misleading content**
- Teacher home stat tiles are hard-coded: "156 Active Students +12%", "92% Engagement +3.2%", "8h Time Saved" (`src/pages/TeacherDashboardPage.tsx:1341-1344`). Only "Tests Created" is real, and it is capped at 50 by the query (`:783`).
- Bell has a permanent unread dot and two hard-coded notifications (`TeacherDashboardPage.tsx:1021`, `:1033-1054`).
- "Invite Student" modal fakes a send and is never opened (`TeacherDashboardPage.tsx:832-836`, `:1888-1942`).
- Old analytics page fills charts with sample data and `Math.random()` (`src/pages/AnalyticsPage.tsx:1030-1043`).

**Hype copy and Title Case**
- "AI SUPERPOWERS", "AI TEACHING SUPERPOWERS", "Magical AI Teaching Tools", "Magical Answer Sheet Grader", "Magically check…" (`TeacherDashboardPage.tsx:1377`, `:1711`, `:1714`, `:1279`, `:1400`).
- "Create Test Papers in Minutes.", "What's New", "Recent Tests", "Explore All Tools", "View All" (`:1253`, `:1272`, `:1507`, `:1391`, `:1513`).
- "Here's what's happening in your classes." under the greeting on every tab, though no tab shows what is happening (`:1003`, `:1232`).

**Colour**
- shadcn `--primary` is purple `265 80% 52%` (`src/index.css:63`) → every default-variant shadcn `<Button>` (~110 of 165 uses) is purple.
- Nine user-pickable accent colours (orange, maroon, magenta, teal, gold, green, purple, crimson, black), not saved anywhere (`TeacherDashboardPage.tsx:267-277`, `:1171-1185`).
- Per-tile random badge colours: blue, rose, emerald, purple, indigo, amber (`TeacherDashboardPage.tsx:1403-1452`, `:1732-1808`); blue taglines and blue hover (`:1842`, `:1489-1493`, `:1866-1868`).
- Five corals/oranges: landing `#F95D6A`, pricing `#f75961` (`pricing.css:18`), institute `#FF7043` (`dashboardTheme.tsx:22`), teacher theme `#FF6B35` (`TeacherDashboardPage.tsx:268`), help bot `#E8643A` (`StaticSarthi.tsx:129`).
- Purple jewel gradient + glow on the floating mic shown on every staff page (`src/components/voice/FloatingMic.tsx:4`, `:318`, `src/index.css:204-210`).
- Orange gradient institute card (`src/components/institute/InstituteTeacherPanel.tsx:231`) and banner (`InstituteDashboardPage` overview).
- Indigo-600 sub-tabs (`TeacherDashboardPage.tsx:677`, `:687`).
- Unused legacy palettes in Tailwind: `zolvio` purple, blue "button-glow" shadows, purple→magenta `gradient-accent` (`tailwind.config.ts:111-116`, `:199-200`, `:229`); `src/styles/tokens.css` (blue/indigo brand gradient) is not imported anywhere.

**Shape, depth, blur**
- Neumorphic inset pills on icons, inputs, buttons (`TeacherDashboardPage.tsx:160-171`, 22 uses on that page).
- Radii 20–48 px on cards and buttons (`rounded-[32px] sm:rounded-[40px]`, `rounded-[48px]`) vs 16 px on the landing (`:1243`, `:1371`, `:1503`).
- Oversized stat cards: `p-8`, `text-5xl font-black`, hover lift (`:1350-1355`).
- Gradient overlay, gradient avatar, gradient black button with inset shadows and hover lift (`:1244`, `:1070`, `:78-87`).
- Glass blur: header `backdrop-blur-xl` (`:964`), institute `glass-overlay` `blur(48px)` (`dashboardTheme.tsx:63-68`) — both zeroed by `lite.css`, so they only add cost.
- `btn-orange` hover translate + coloured shadow glow (`dashboardTheme.tsx:34-40`).

**Icons and emoji**
- Emoji as icons: "📚 Documentation", "📋 Assignments", "📝 Worksheet Generator", "📄 PDF", "🔑 Key", "✨" (`TeacherDashboardPage.tsx:619`, `:681`, `:691`, `:1591`, `:1622`, `:1377`); 31 emoji in `TeacherAssignmentsTab.tsx`.
- 31 hand-drawn inline SVG icons at stroke 2.5 (`TeacherDashboardPage.tsx:217-249`) while the landing uses lucide at stroke 2.
- An icon in a tinted square on every row and tile of the home (What's New, tools grid, recent tests, stats).

**Type**
- Three font families loaded in the product: Plus Jakarta Sans (self-hosted, plus a second copy from Google Fonts in `dashboardTheme.tsx:9`, `CommunityQuizPlayPage.tsx:22`, `Resource.tsx:50`), Inter (`CommunityQuizCreatePage.tsx:19`, `CommunityQuizLeaderboardPage.tsx:12`, `MyCommunityQuizzesPage.tsx:13`), DM Sans (`ApiPage.tsx:196`).
- `font-black` (900) used for ordinary headings and badges throughout the dashboards; the landing uses 700.
- 2,294 hard-coded font sizes (`text-[13px]`, `fontSize: …`) across src.

## 5. Component and style inventory

**CSS approach:** mixed. Tailwind 3 + shadcn/ui (50 Radix wrappers in `src/components/ui/`) + inline `style={{}}` +
per-page `<style>` strings (TeacherDashboard, Institute/HOD theme, Settings, JoinInstitute, StudentProfile, community
quiz pages) + plain CSS files (`checker.css` 1069 lines, `pricing.css`, `index.css`, `lite.css`) + styled-components
(`CreateContestPage.tsx`, `JoinContestPage.tsx`) + framer-motion on a few pages (switched off by `MotionConfig`).

| Component | Implementations (file → used by) | How they differ |
|---|---|---|
| Button | shadcn `ui/button.tsx` (165 uses, purple default); `GlossyButton` ×3 (`TeacherDashboardPage.tsx:303`, `SettingsPage.tsx:141`, `Quiz.tsx:183`, `practice/session/index.tsx:21`); `SidebarButton` (`TeacherDashboardPage.tsx:280`); `.btn-orange`/`.btn-ghost` (`dashboardTheme.tsx`); `.gl-btn` (`pricing.css`); `BTN_PRIMARY`/`BTN_SECONDARY` (`site/PageShell.tsx`); `BTN.*` (`student/ui.ts`, navy `#14243A`); `BLACK_BTN` (`uploadLink/styles.ts`); `checker.css` buttons; styled `SubmitButton` (`CreateContestPage.tsx:101`) | Purple vs black vs navy vs orange primaries; heights 36–60 px; radii 8–28 px; some lift on hover |
| Card / panel | `.glass-panel` (teacher, `index.css`), `ui/card.tsx` (6 files), `analytics/kit.tsx Panel`, `StudentPortalPage Card`, `JoinContestPage Card` (styled), institute `bg-white rounded-2xl card-shadow` | Radii 16–48 px, three different shadows |
| Stat tile | home stat tiles (inline), `analytics/kit.tsx StatCard`, `fees/parts.tsx StatCard`, `student/Parts.tsx StatTile`, `agent/StatCard.tsx`, `ContestLivePage StatTile`, `AnalyticsPage MetricCard`, `DashboardPage KpiCard`, `PYQAdminPage StatCard`, `contest/results Stat` | Number size 20–48 px; icon circle colour per tile in most |
| Table | `ui/table.tsx` (1 file), fees tables (plain `<table>`), institute lists (cards), `MyTestsView` rows | No shared sticky header or empty state |
| Tabs | `ui/tabs.tsx` (1 file), `ContestLandingPage Tabs`, assignments sub-tabs (indigo), `FeesTab` pills, `TabBar.tsx`, analytics mode buttons | Underline vs pill vs filled indigo |
| Modal | `ui/dialog.tsx` (3 files) + `ui/alert-dialog`, `fees/parts.tsx Modal` (portal into `.dashboard-root`), `HODDashboardPage Modal`, institute modals (own markup), invite modal (inline), `checker/useConfirm` + `useEditDialog` | Some trap focus, some don't; Back button closes only the institute ones (`useBackToClose`) |
| Input / select | `ui/input.tsx` (9 files), `.field` / `.field-soft` (institute), `FancyInput`/`FancySelect`, `inset-pill` inputs (teacher), checker fields | Grey vs white fill, 12–32 px radii |
| Badge / chip | `ui/badge.tsx` (6), `fees/parts Badge`, `BulkStudentUpload Chip`, `uploadLink/ui Chip`, `CareersPage Chip`, `ApiPage Chip`, `ClassesTab Pill`, inline status pills on the home | Different status colours per file |
| Empty state | `student/Parts EmptyState`, `fees/parts EmptyState`, `StudentPortalPage Empty`, inline "No tests yet — create your first one!" | |
| Page header | `student/Parts PageHeader`, `site/PageShell SectionHeading`, styled `PageHeader` (`CreateContestPage.tsx:19`), every dashboard inline | |
| Sidebar | teacher (inline in page), institute/HOD (inline), `DashboardSidebar.tsx` (only the unrouted `DashboardPage`), shadcn `ui/sidebar.tsx` (unused) | Three looks, three active states (peach fill / orange left bar + gradient / none) |
| Top bar | teacher header (inline), `StudentNav`, landing `Navbar`, test generator bar, institute phone header | |
| Toast | sonner (default), `ui/toaster` (radix toast, also mounted), institute `.a4-snack` sonner skin | Two toast systems mounted at once |

**Hard-coded values in `src/`:** 4,444 hex colours, 768 `rgb()/rgba()`, 2,294 hard-coded font sizes, 390 gradients,
356 emoji (583 files). Top 20 by colours (hex + rgb):

| # | File | Colours | Font sizes |
|---|---|---|---|
| 1 | `components/checker/checker.css` | 312 | – |
| 2 | `pages/StudentPortalPage.tsx` | 186 | 83 |
| 3 | `pages/practice/PracticeSession.tsx` | 171 | 69 |
| 4 | `components/teacher/TeacherAssignmentsTab.tsx` | 155 | 55 |
| 5 | `pages/StudentProfilePage.tsx` | 129 | 48 |
| 6 | `pages/practice/PracticeHome.tsx` | 122 | 48 |
| 7 | `pages/LandingPage.tsx` | 120 | – |
| 8 | `pages/teacher/CommunityQuizCreatePage.tsx` | 119 | 93 |
| 9 | `pages/TeacherDashboardPage.tsx` | 118 | – |
| 10 | `pages/institute/InstituteDashboardPage.tsx` | 112 | 147 |
| 11 | `components/student/DashboardLeaderboard.tsx` | 111 | 45 |
| 12 | `pages/LeaderboardPage.tsx` | 94 | 39 |
| 13 | `pages/JoinContestPage.tsx` | 93 | – |
| 14 | `pages/payment/PaymentPage.tsx` | 91 | – |
| 15 | `pages/institute/classes/classesTheme.tsx` | 78 | – |
| 16 | `pages/CommunityQuizPlayPage.tsx` | 77 | 68 |
| 17 | `pages/Notes.tsx` | 77 | 31 |
| 18 | `pages/flashcards/FlashcardDeckPage.tsx` | 75 | 36 |
| 19 | `pages/StudentDashboardPage.tsx` | 74 | 34 |
| 20 | `lib/subjectColors.ts` | 68 | – |

Most font sizes: `InstituteDashboardPage.tsx` 147, `HODDashboardPage.tsx` 106, `CommunityQuizCreatePage.tsx` 93,
`StudentPortalPage.tsx` 83, `PracticeSession.tsx` 69, `CommunityQuizPlayPage.tsx` 68.

## 6. Product findings and IA proposal

**What a teacher opens the dashboard to do** (from the features that exist and the sidebar order): 1) create a test
paper, 2) check answer sheets, 3) mark attendance and enter test marks, 4) see how a class is doing, and, less often,
5) ask the agent or start a contest/quiz.

**What the home shows today:** one hero whose button "Create & Check Test Paper" goes only to the generator; a
"What's New" column (paper checker, community quiz, contest, join institute, my tests); the institute card; four stat
tiles of which three are invented; a six-tile "AI Teaching Tools" grid that repeats the AI Tools tab; three recent
tests at the bottom. Attendance and analytics are not on the home at all; recent work is the last thing on the page.
Every other tab keeps the same "Welcome, Priya / Here's what's happening…" header, so no tab has its own title.

**IA proposal (decision, not implemented beyond the pilot):**
1. Sidebar groups: *Teach* — Home, My tests, Attendance & Marks, Assignments, Calendar · *Students* — Students,
   Analytics, Fees · *Tools* — AI tools (rename "More tools"), Modules, a4ai Agent. Sentence case labels.
2. Rename "Attendance" → "Attendance & Marks" in the sidebar (the tab, help bot and institute nav already use it).
3. Fold the "AI Tools" tab into the home's "More tools" list and remove the duplicate grid (one place per tool).
4. Every tab gets its own title in the top bar; the greeting lives only on Home.
5. Remove the fake stats, fake notifications and the dead invite modal; show only numbers the product has.

## 7. Prioritized fix list

| # | Change | Visible impact | Risk |
|---|---|---|---|
| 1 | Shared tokens (`src/styles/tokens.css`) wired into Tailwind | Foundation for everything below | None (additive) |
| 2 | Teacher shell (sidebar, top bar with per-tab title, mobile drawer) on the tokens | Every teacher tab looks like the landing page at once | Low: data and routes untouched; keeps `.dashboard-root`, `.glass-panel`, nav button names |
| 3 | Teacher home rebuilt around the top 4 tasks, real numbers only | The first screen after login | Low (one tab) |
| 4 | Map shadcn HSL tokens to the landing values (purple → black primary, focus ring ink) | All shadcn buttons, agent UI | Medium (agent contrast audit must be rerun) |
| 5 | Institute theme: `#FF7043` → coral tokens, drop Google Fonts `@import`, `btn-orange` → DS Button | Owner dashboard | Medium (2308-line page, Fees modals portal into it) |
| 6 | Floating mic purple → ink/coral; help bubble accent → token | Every staff page | Low |
| 7 | Remove legacy palettes (`zolvio`, glow shadows, `gradient-accent`), delete dead `DashboardSidebar.tsx`/`DashboardPage.tsx` | None visible; less drift | Low |
| 8 | Student banners: one accent per product area from the token tints | Student pages | Low |

## 8. Pilot: teacher dashboard shell + home (Phase 2)

What changed (presentation only — same queries, same routes, same actions, same `?tab=` deep links):

- **Shell** (`src/components/ui/ds/AppShell.tsx`, used by `src/pages/TeacherDashboardPage.tsx`): 240 px white sidebar
  with the landing logo treatment, lucide icons, peach + coral-bar active item, collapsible to a 72 px rail
  (remembered); a compact plan card and "Help and docs" at the bottom. 64 px top bar like the landing navbar: the
  current section's name + the institute name, search, text size, notifications, account menu (Radix menus: arrow
  keys, Esc, focus return). The top bar sits outside `<main>`, so it never scrolls away and needs no blur. Phones: a
  drawer (Radix dialog — focus trapped, Esc closes) instead of the old off-canvas aside; search opens as a row
  under the bar. `.dashboard-root` is the AppShell root, with no transform on it or its parents.
- **Every tab** now has its own title in the top bar; the "Welcome, Priya / Here's what's happening…" header is on
  Home only (it was repeated on all 11 tabs).
- **Home** (`src/components/teacher/home/TeacherHome.tsx`): the four tasks first — *Create a test paper* (primary),
  *Check answer sheets*, *Attendance & Marks*, *Class analytics* — then recent tests with Paper / Answer key
  downloads, the teacher's classes, "This month" (tests created, tests left on the plan) and "More tools" (video to
  quiz, PDF to contest, contest, worksheet studio, flashcards, question bank, join an institute, all tools).
- Removed from Home: the invented stat tiles, the permanent unread dot, the duplicate "AI Teaching Tools" grid
  (every tool is in "More tools" or the AI Tools tab), the dead invite modal, the 9-colour scheme picker (was not
  saved), emoji buttons. Kept: dark mode, text size, language (English / हिंदी), notifications content.
- `InstituteTeacherPanel` (Home + Students tab): orange gradient header and emoji → tokens; `data-testid`s,
  keyboard activation and data unchanged.

Before / after (desktop 1440 × 900, mobile 390 × 844):

| | Desktop | Mobile |
|---|---|---|
| Teacher home, before → after | [compare/teacher-home-desktop.png](compare/teacher-home-desktop.png) | [compare/teacher-home-mobile.png](compare/teacher-home-mobile.png) |
| Full page | [compare/teacher-home-desktop-full.png](compare/teacher-home-desktop-full.png) | [after/teacher-home-mobile-full.png](after/teacher-home-mobile-full.png) |
| Landing page next to the new home | [compare/landing-vs-teacher-home-desktop.png](compare/landing-vs-teacher-home-desktop.png) | [compare/landing-vs-teacher-home-mobile.png](compare/landing-vs-teacher-home-mobile.png) |
| Other tabs in the new shell (content not redesigned yet) | [attendance](compare/teacher-attendance-desktop.png) · [fees](compare/teacher-fees-desktop.png) · [my tests](compare/teacher-my-tests-desktop.png) | `after/teacher-*-mobile.png` |
| Checks | [institute Fees modal](after/check-institute-fees-modal-desktop.png) · [teacher Fees modal](after/check-teacher-fees-modal-desktop.png) · [keyboard focus](after/check-teacher-focus-desktop.png) · [dark mode](after/check-teacher-dark-desktop.png) | [institute Fees modal](after/check-institute-fees-modal-mobile.png) · [phone menu](after/check-teacher-menu-mobile.png) · [dark mode](after/check-teacher-dark-mobile.png) |

All other surfaces were recaptured in `after/` to show nothing else moved (only the teacher shell, Home and
`InstituteTeacherPanel` differ).

## 9. Rollout plan for the remaining surfaces (Phase 3 — not done)

One small PR per row, each revertible on its own. Order = biggest visible change for the least risk first. Size:
S < ½ day, M ≈ 1 day, L = 2–3 days (split into the listed PRs).

| # | Surface | What | Size | DS components it needs | Risk / check |
|---|---|---|---|---|---|
| 1 | Global floating layers (every staff page) | Floating mic: purple jewel + glow → ink with coral ring; "Ask a4ai" pill → `Button`; help bubble accent from tokens | S | Button | Voice e2e (`agent-v2` mock config) |
| 2 | Teacher tabs in the new shell, one PR each: My tests · Attendance & Marks · Students · Analytics · Assignments (+ worksheet sub-tabs → `Tabs`, emoji out) · Calendar · Modules · Fees panel | Drop each tab's own big header for `PageHeader`; buttons/cards/badges → DS; `TeacherAttendanceView` comment about the old sticky header | 8 × S–M | PageHeader, Card, Button, Badge, Tabs, DataTable, EmptyState, Field | Each tab's e2e (attendance-marks, test-history-delete, teacher-analytics, fees) |
| 3 | IA decision from §6 (if approved) | Sidebar groups + sentence-case labels; "AI Tools" tab folded into Home's "More tools" | S | Sidebar (group headings) | `myTestsAndPreview.test.ts` asserts the nav labels — update with the decision |
| 4 | shadcn theme | Map shadcn HSL variables to the tokens: primary purple → `#111111`, ring → ink, muted text ≥ 4.5:1. Changes all 165 shadcn buttons at once | S code / M check | — | Agent contrast audit (`playwright.agent-mock.config.ts`), screenshot pass over the 33 files using `ui/button` |
| 5 | Institute dashboard (split): shell → `AppShell` · overview · classes/teachers/students · attendance & marks · fees · analytics | `#FF7043` → coral tokens, Google Fonts `@import` out, `btn-orange`/`field`/own modals → DS; keep the 5-slot phone dock as a `Sidebar` mobile variant | L (6 PRs) | AppShell, StatTile, DataTable, Modal, Field, Badge, Tabs | Fees modals keep portalling into `.dashboard-root`; institute + fees e2e; HOD shares the theme (flag off) |
| 6 | Test generator + Check copies | `checker.css` (1069 lines, 312 colours) onto tokens; top bar → `TopBar` | L (2–3 PRs) | TopBar, Button, Card, Field, Modal, Tabs | check-copies + answer-key-import e2e |
| 7 | Student pages | Banner colours (crimson/green/blue/navy/gold) → token tints; `StudentNav` active mark crimson → coral; `student/ui.ts` values → `var()` | M | Card, StatTile, Button, Badge, EmptyState | student + contests e2e |
| 8 | Settings · Join institute · Student profile · Community quiz pages · Contest pages | Own `<style>` blocks, gradient page, Inter from Google Fonts → DS | M | PageHeader, Card, Field, Button | |
| 9 | Pricing page | `#f75961` → coral token, `pricing.css` on tokens (pixel-diff like the landing move) | S | — | pricing e2e + pixel diff |
| 10 | Clean-up | Delete the sample-data `/dashboard/analytics` page (agent registry key `analytics.page` first), dead `DashboardSidebar.tsx`/`DashboardPage.tsx`, `zolvio`/glow/gradient palettes in Tailwind, the second toast system | S | — | build + agent route contract |

## 10. Verification (24 Dec 2026, this machine: Windows, Node 24.22, 4 cores)

Baseline = untouched `origin/main` (f1f4bee) in a separate worktree, same machine, same commands.

| Check | main | this branch |
|---|---|---|
| `npm run build` | passes | passes |
| Type errors (`tsc -p tsconfig.app.json --noEmit`) | 55 | 53 — no new ones; 2 were in the old home code that is gone |
| Vitest | 1250 passed, 5 failed | 1287 passed (+37 design-system tests), the same 5 failed |
| Playwright e2e (`npm run e2e`, 170 tests) | 137 passed, 20 failed, 4 skipped, 9 did not run | 140 passed, 17 failed, 4 skipped, 9 did not run — see the e2e note below |
| Lighthouse accessibility, teacher home (desktop / mobile) | 90 / 90 (button-name, color-contrast) | 100 / 100 (no failed audits) |
| Fees modal position (institute + teacher) | — | dialog layer = the full viewport at 1440 × 900 and 390 × 844 ([shots](after/check-institute-fees-modal-desktop.png)) |
| Other surfaces, pixel diff before → after | — | 0 px on 45 of 50 shots; landing mobile = hero carousel autoplay timing (0 px with reduced motion), student dashboard = "Good morning/afternoon", test generator / contests = ≤ 1/255 anti-aliasing |
| Teacher dashboard chunk (same build mode) | 130.5 KB (24.3 KB gzip) | 107.0 KB (23.4 KB gzip) |

Notes:
- e2e, failure by failure: **6 attendance-marks tests that fail on main pass here** (they open the tab with a button
  named "Attendance & Marks" on `/dashboard`, which the new Home has). Failing on both, same error on both:
  agent × 4, institute-dashboard × 4 (stale "Departments" nav), test-history-delete × 4 (stale "Test History"
  heading), student "school portal…" × 1, ui-audit-shots × 1 (needs the agent-mock build; its 9 serial siblings
  don't run). Failing only in the full branch run: check-copies "several pages upload…" (a timing assert, 1331 ms vs
  < 1300) and "parents: large class pages…" (timeout) — both pass when rerun alone; student "streak calendar…" —
  fails on main too when rerun alone (same strict-mode error; it passed in the earlier main run, so it depends on
  the time of day). Fees e2e: 6 / 6 on both.
- e2e on Node 24 needs `NODE_OPTIONS=--experimental-transform-types`: Node's own type stripping rejects the
  parameter properties in `attendance-marks.spec.ts` / `test-history-delete.spec.ts` and nothing runs
  (`--no-experimental-strip-types` made Playwright hang). Both runs above used it.
- Lighthouse ran against the e2e build with Supabase mocked by Playwright routes in the same Chromium
  (`--disable-storage-reset`), so the numbers compare the same page with the same data.
- Keyboard (scripted walk, 45 Tab stops on the home): skip link, logo, 11 nav items, Upgrade, Help, Collapse,
  search, text size, notifications, account menu, the four task tiles, View all, each recent test + Paper / Answer
  key, both batch cards, the More tools rows, All tools. 44 show their own opaque 2 px ring; the search field shows
  it on its wrapper (`focus-within`). ([shot](after/check-teacher-focus-desktop.png)). The global "Ask a4ai"
  launcher (mounted in `App.tsx`, outside this page) still comes before the skip link — rollout step 1.
  Menu keyboard behaviour (Enter/Space, arrows, Esc, focus return) is Radix's; not tested separately here.

## 11. Decisions made in this task (overrule any of them)

1. The design system lives in `src/components/ui/ds/` next to shadcn instead of restyling shadcn's `Button` (165 uses):
   restyling it would have changed every screen at once. shadcn's purple theme is untouched (rollout step 4).
2. One app font: Plus Jakarta Sans for all dashboard text (landing body text uses the system font; its headlines and
   the pricing page use Jakarta).
3. Coral is decoration only. Active nav = peach background + ink text + 3 px coral bar (the landing's coral text on
   white is 3.1:1). Focus ring = ink `#111111` everywhere (the landing mixes coral and ink rings).
4. Two colours the landing page doesn't have: danger `#B91C1C` (it has no error state) and muted text `#6B7280`
   (its `#9CA3AF` fails AA).
5. Removed from Home: invented stat tiles → real numbers (tests this month, tests left on the plan); permanent unread
   dot (notification items kept); dead invite modal; the 9-colour scheme picker (it was never saved); the "AI
   Teaching Tools" grid (every tool is in "More tools" or the AI Tools tab).
6. Phone navigation = drawer, not a bottom bar: 11 destinations, and the help bubble + voice mic already sit in the
   bottom-right thumb zone.
7. Top bar title is plain text, not a heading, so tabs that keep their own "Fees" / "My Tests" heading don't get two
   (the Fees e2e asserts a single "Fees" heading).
8. Sidebar labels unchanged ("My Tests", "AI Tools", "Attendance"): naming is part of the IA decision and
   `myTestsAndPreview.test.ts` asserts them. The Home tile uses the tab's real name, "Attendance & Marks".
9. `InstituteTeacherPanel` restyled although it also appears on the Students tab (it is on Home).
10. The landing page itself moved onto the tokens (pixel-identical) so both sides read one source.
11. Help bubble header colour → `#111111` (was the per-session theme orange).
12. Copy: sentence case on Home; "📄 PDF / 🔑 Key" → "Paper / Answer key"; notifications reworded without
    exclamation marks; "Logout" → "Log out".

## 12. Part 2 — checkpoint: Steps 0, 1, 1A, 1B on the shell and Home (24 Dec 2026)

Overrides §11 where they disagree: **(5)** the colour picker and the invite modal are back (no feature is removed);
**(3)** coral is no longer decoration only — the accent tokens (`docs/design-system.md` → "Accent and colour picker")
put it in the Home hero, the active nav item, group tints and the key figure, and the picker swaps all of them.

- **Step 0.** `origin/main` hasn't moved (f1f4bee) → no merge. Dry-run merge with `feat/student-engine-settings-practice`
  (6 commits ahead of main, local = origin): conflicts in `Navbar.tsx` and `TeacherDashboardPage.tsx` come from this
  branch (that branch adds `useUserProfile` + `UserAvatar` to both; the teacher page change is ~10 lines in the old
  profile menu, which no longer exists here — re-apply it to the new account menu when merging). The other 4 conflicts
  (`checker/CheckSessionView.tsx`, `checker/__tests__/reportLanguage.test.ts`, `checker/advancedReportExport.ts`,
  `checker/markedCopyExport.ts`) are between that branch and main already. Checklist of teacher screens:
  [teacher-checklist.md](teacher-checklist.md). Baseline numbers: §13.
- **Step 1.** shadcn's theme variables now equal the tokens in light and dark (`src/index.css`; `ds.test.ts` checks
  each pair): every shadcn button/ring that was purple is black. Capture of all 36 surfaces vs the pilot: institute
  and student-profile screens differ only by the Ask a4ai pill (purple → black) and the phone mic; the agent,
  My tests, analytics and old analytics screens lose their purple; student, pricing, landing: unchanged (landing
  phone = carousel timing). Floating mic: purple jewel, halo, glow and ripples removed; ink circle with an accent ring;
  listening / thinking / speaking / voice unavailable / mic blocked each have their own icon **and** a text label
  (`FloatingMic.states.test.ts`); docked bottom-right on teacher routes (was centred over page buttons), lifted above
  the generator/checker bottom bars, z-45 so it sits under every modal, menu and drawer; 56 px. Launcher pill and
  help bubble: z-45 (they were above shadcn dialogs). Unused purple keyframes deleted.
- **Step 1A.** Ledger: [feature-ledger.md](feature-ledger.md) — 52 controls on main, all still there; the picker
  (10 colours, saved per user, before first paint, reset, on Home and in the account menu, keyboard radio group)
  really works now; invite modal kept without a button (it never had a backend — what it needs is in the ledger);
  every old Home tool is one click away; the bell + panel stay, the invented items and dot go.
- **Step 1B.** Accent tokens + 10 palettes × light/dark (contrast-tested), group tints (Teach = accent, Students
  blue, Tools amber) on sidebar icons, Home tiles, page headers and empty states; Home hero = the pricing page's coral
  panel (mirrored so ink text sits on its light end); the key figure in the accent; the help bubble in `--accent-solid`.

Screenshots: [landing · pricing · Home](compare/part2-landing-pricing-home-desktop.png),
[Home on phones](compare/part2-home-phone.png), [three picker colours](compare/part2-home-three-colours.png),
[dark mode](compare/part2-home-dark.png), [picker](compare/part2-picker.png).

## 13. Part 2 numbers: Step 0 baseline (pilot, 04bd007) vs this checkpoint

| Check | Baseline | Checkpoint |
|---|---|---|
| `npm run build` | passes | passes |
| Type errors | 53 | 53 (none new) |
| Vitest | 1287 passed, 5 failed | 1336 passed (+49: palettes, shadcn = tokens, picker storage, mic states), the same 5 failed |
| e2e (pilot run: 170 tests) | 140 passed, 17 failed | 178 tests (+8 feature-ledger): 145 passed, 20 failed in the full run. Same failures as main, except check-copies "several pages upload" (timing flake, passes alone) and student "streak calendar" (fails on main too when run alone). The 4 ledger tests that failed in the full run were faults in the new spec (fixed); the ledger spec now passes 8/8 on its own. |
| Teacher dashboard sent, Home (gzip, production build, same mocked page) | JS 333.0 KB · CSS 50.1 KB | JS 335.8 KB (+0.9 %) · CSS 51.5 KB (+2.7 %, the 10 accent palettes) |
| Teacher dashboard sent, every tab opened | JS 811.1 KB · CSS 58.1 KB | JS 814.0 KB (+0.4 %) · CSS 59.4 KB (+2.3 %) |

Measured with a Playwright script that loads `/dashboard` on a mocked account, then opens every sidebar tab, and adds
up the `/assets/*.js|css` the browser fetched (gzip -9). e2e on Node 24 runs with
`NODE_OPTIONS=--experimental-transform-types`.

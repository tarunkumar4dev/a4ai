// Teacher dashboard home (/dashboard, tab "dashboard"). One coral hero (greeting + the main action: create a test
// paper, colour picker), then the other frequent tasks as tiles tinted by group (Teach = accent, Students = blue),
// recent work, the teacher's classes, this month's numbers and every tool of the old Home grid ("More tools").
// Same data and actions as before (docs/design-audit/README.md §6, feature-ledger.md); only real numbers.
import { lazy, Suspense } from "react";
import type { Meter } from "@/lib/quota";
import {
  CalendarCheck, Check, ChevronRight, Download, FilePlus2, FileText, KeyRound, LayoutGrid, Layers, LineChart,
  ScanLine, Search, Trophy, UserPlus, Users, Video, type LucideIcon,
} from "lucide-react";
import {
  ActionTile, Badge, Button, Card, CardHeader, EmptyState, Skeleton, StatTile,
} from "@/components/ui/ds";

const InstituteTeacherPanel = lazy(() => import("@/components/institute/InstituteTeacherPanel"));
// its own chunk: it brings the analytics reads and maths with it
const ClassNumbers = lazy(() => import("./ClassNumbers"));

export interface HomeTest {
  id: string;
  exam_title: string;
  class_grade: string;
  subject: string;
  status: string;
  total_questions: number;
  total_marks: number;
  created_at: string;
}

export interface PlanUsage {
  planName: string;
  /** the server's meter (get_user_plan_status); null while it loads; limit -1 = no monthly limit */
  meter: Meter | null;
  /** true once get_user_plan_status confirms the user is on the free/unpaid plan */
  isFree?: boolean;
}

export interface TeacherHomeProps {
  /** "Good morning, Priya" (src/lib/greeting.ts) — one small line, the main action is the large text */
  greeting: string;
  /** today's teacher quote (src/lib/dailyQuotes.ts) */
  quote: string;
  tests: HomeTest[];
  testsLoading: boolean;
  /** tests created this calendar month */
  monthCount: number;
  /** all-time usage counts shown inline next to the greeting; null = unknown / loading ("—") */
  usageCounts?: { papersCreated: number | null; papersChecked: number | null };
  plan: PlanUsage;
  isAssignment: (t: HomeTest) => boolean;
  /** "<id>_paper" / "<id>_key" while that download runs */
  downloadingId: string | null;
  onDownload: (t: HomeTest, answerKey: boolean) => void;
  onOpenTab: (tab: string) => void;
  onNavigate: (path: string) => void;
  onOpenWorksheet: () => void;
  userId?: string;
  userEmail?: string;
  onSelectBatch: (batchId: string) => void;
  /** "en" | "hi" for translatable strings */
  lang?: "en" | "hi";
}

const formatDate = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

const statusLabel = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : "");

const HI_HOME: Record<string, string> = {
  "Create a test paper": "टेस्ट पेपर बनाएँ",
  "Pick chapters and marks. The paper comes with its answer key.": "चैप्टर और मार्क्स चुनें। पेपर के साथ उत्तर कुंजी आती है।",
  "Start a paper": "पेपर बनाएँ",
  "Check answer sheets": "कॉपियाँ जाँचें",
  "Photograph copies, get marks question by question.": "कॉपी की फोटो लें, हर प्रश्न के मार्क्स पाएँ।",
  "Attendance & Marks": "उपस्थिति और मार्क्स",
  "Mark today's attendance and test marks.": "आज की उपस्थिति और टेस्ट के मार्क्स लगाएँ।",
  "Your students": "आपके छात्र",
  "Your batches, students and their details.": "आपके बैच, छात्र और उनकी जानकारी।",
  "Class performance": "कक्षा प्रदर्शन",
  "Attendance and marks for each of your classes.": "आपकी हर कक्षा की उपस्थिति और मार्क्स।",
  "Recent tests": "हाल के टेस्ट",
  "Your latest papers and assignments": "आपके नवीनतम पेपर और असाइनमेंट",
  "No tests yet.": "अभी कोई टेस्ट नहीं।",
  "Your papers appear here after you create them.": "पेपर बनाने के बाद यहाँ दिखेंगे।",
  "Create a test paper ": "टेस्ट पेपर बनाएँ",
  "This month": "इस महीने",
  "Tests created": "बनाए गए टेस्ट",
  "More tools": "और टूल्स",
  "All tools": "सभी टूल्स",
  "Video to quiz": "वीडियो से क्विज़",
  "Host a contest": "कॉन्टेस्ट होस्ट करें",
  "Junior Zone": "जूनियर ज़ोन",
  "Flashcards": "फ्लैशकार्ड",
  "Question bank": "प्रश्न बैंक",
  "Join an institute": "संस्थान से जुड़ें",
  "Papers Created": "पेपर बनाए",
  "Papers Checked": "कॉपियाँ जाँची",
  "No limit": "कोई सीमा नहीं",
  "Free trial access —": "फ्री ट्रायल —",
  "upgrade": "अपग्रेड करें",
  "to avoid service interruption.": "सेवा बाधित न हो।",
  "Paper": "पेपर",
  "Answer key": "उत्तर कुंजी",
  "Untitled test": "बिना नाम का टेस्ट",
  "Untitled assignment": "बिना नाम का असाइनमेंट",
  "View all": "सभी देखें",
};

export default function TeacherHome(p: TeacherHomeProps) {
  const hi = p.lang === "hi";
  const t = (en: string) => (hi && HI_HOME[en]) || en;
  const recent = p.tests.slice(0, 3);
  const m = p.plan.meter;
  const left = !m ? null : m.limit < 0 ? t("No limit") : Math.max(0, m.limit - m.used);

  const tools: { label: string; icon: LucideIcon; onClick: () => void }[] = [
    { label: t("Video to quiz"), icon: Video, onClick: () => p.onNavigate("/teacher/community-quiz/new") },
    { label: t("Host a contest"), icon: Trophy, onClick: () => p.onNavigate("/contests") },
    { label: t("Junior Zone"), icon: LayoutGrid, onClick: p.onOpenWorksheet },
    { label: t("Flashcards"), icon: Layers, onClick: () => p.onNavigate("/dashboard/flashcards") },
    { label: t("Question bank"), icon: Search, onClick: () => p.onNavigate("/practice") },
    { label: t("Join an institute"), icon: UserPlus, onClick: () => p.onNavigate("/join-institute") },
  ];

  return (
    <div className="space-y-4">
      {/* Hero: the one strong accent area of the screen (the pricing page's coral panel, mirrored so the text sits on
          its light end: ink on coral ≥ 4.5:1; other picker colours pick their own text colour, tokens.css) */}
      <section aria-labelledby="home-hello" className="rounded-ds-lg bg-brand-hero p-5 text-brand-on-hero sm:p-8">
        <div className="sm:block sm:min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="min-w-0 truncate text-ds-md font-semibold" data-testid="home-greeting">{p.greeting}</p>
            <ul
              aria-label="Lifetime usage"
              data-testid="home-usage-chips"
              className="flex flex-wrap items-center gap-1.5"
            >
              <li
                className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ds-full border border-cta bg-surface px-2.5 text-ds-xs font-medium text-ink shadow-ds-sm"
                title="Total test papers created (all time)"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-brand-strong" strokeWidth={2} aria-hidden="true" />
                <span className="font-bold tabular-nums" data-testid="usage-papers-created">{p.usageCounts?.papersCreated ?? "—"}</span>
                <span className="text-ink-secondary">{t("Papers Created")}</span>
              </li>
              <li
                className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ds-full bg-surface px-2.5 text-ds-xs font-medium text-ink shadow-ds-sm"
                title="Total answer copies checked (all time)"
              >
                <Check className="h-3.5 w-3.5 shrink-0 text-status-success" strokeWidth={2.25} aria-hidden="true" />
                <span className="font-bold tabular-nums" data-testid="usage-papers-checked">{p.usageCounts?.papersChecked ?? "—"}</span>
                <span className="text-ink-secondary">{t("Papers Checked")}</span>
              </li>
            </ul>
          </div>
          <h1 id="home-hello" className="mt-1 font-halenoir text-ds-3xl font-bold tracking-ds-tight sm:text-ds-4xl">{t("Create a test paper")}</h1>
          <p className="max-w-xl text-ds-md font-medium sm:mt-2">{t("Pick chapters and marks. The paper comes with its answer key.")}</p>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button onClick={() => p.onNavigate("/dashboard/test-generator")} data-testid="home-create-test">
            <FilePlus2 aria-hidden="true" /> {t("Start a paper")}
          </Button>
        </div>
      </section>

      {/* Today's line for teachers: small, a thin accent mark, same for everyone all day (changes at midnight IST) */}
      <div data-testid="home-quote">
        <div className="mx-auto mb-1 h-px w-12 bg-brand" aria-hidden="true" />
        <p className="border-l-2 border-brand pl-3 text-ds-sm italic text-ink-secondary">
          <span className="sr-only">Today's thought: </span>{p.quote}
        </p>
      </div>

      <Suspense fallback={null}>
        <ClassNumbers userId={p.userId} lang={p.lang} onOpen={() => p.onOpenTab("analytics")} />
      </Suspense>

      <section aria-label="Start a task">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="flex flex-col">
            <ActionTile
              icon={ScanLine}
              title={t("Check answer sheets")}
              description={t("Photograph copies, get marks question by question.")}
              onClick={() => p.onNavigate("/dashboard/test-generator?tab=check")}
              testId="home-check-copies"
              className="flex-1"
            />
            {p.plan.isFree && (
              <p className="mt-1.5 px-1 text-ds-xs leading-snug text-status-warning" data-testid="check-copies-free-note">
                Free trial access —{" "}
                <button
                  type="button"
                  onClick={() => p.onNavigate("/pricing")}
                  className="font-semibold underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  upgrade
                </button>{" "}
                to avoid service interruption.
              </p>
            )}
          </div>
          <ActionTile
            icon={CalendarCheck}
            title={t("Attendance & Marks")}
            description={t("Mark today's attendance and test marks.")}
            onClick={() => p.onOpenTab("attendance")}
            testId="home-attendance"
          />
          <ActionTile
            tone="students"
            icon={Users}
            title={t("Your students")}
            description={t("Your batches, students and their details.")}
            onClick={() => p.onOpenTab("students")}
            testId="home-students"
          />
          <ActionTile
            tone="students"
            icon={LineChart}
            title={t("Class performance")}
            description={t("Attendance and marks for each of your classes.")}
            onClick={() => p.onOpenTab("analytics")}
            testId="home-analytics"
          />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Card as="section" aria-labelledby="home-recent">
            <CardHeader
              id="home-recent"
              title={t("Recent tests")}
              description={t("Your latest papers and assignments")}
              action={
                <Button variant="ghost" size="sm" onClick={() => p.onOpenTab("tests")}>
                  {t("View all")} <ChevronRight aria-hidden="true" />
                </Button>
              }
            />
            {p.testsLoading ? (
              <div role="status" className="mt-4 space-y-2">
                <span className="sr-only">Loading your tests…</span>
                {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}
              </div>
            ) : recent.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={t("No tests yet.")}
                description={t("Your papers appear here after you create them.")}
                action={<Button size="sm" onClick={() => p.onNavigate("/dashboard/test-generator")}>{t("Create a test paper ")}</Button>}
              />
            ) : (
              <ul className="mt-2 divide-y divide-line-subtle">
                {recent.map((t) => {
                  const assignment = p.isAssignment(t);
                  const title = t.exam_title || (assignment ? "Untitled assignment" : "Untitled test");
                  const size = t.total_questions > 0
                    ? assignment ? `${t.total_questions} questions` : `${t.total_questions} questions · ${t.total_marks} marks`
                    : null;
                  return (
                    <li key={t.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <button
                        type="button"
                        onClick={() => p.onOpenTab("tests")}
                        className="min-w-0 flex-1 rounded-ds-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-ds-base font-semibold text-ink">{title}</span>
                          {assignment && <Badge tone="info">Assignment</Badge>}
                        </span>
                        <span className="mt-0.5 block text-ds-sm text-ink-secondary sm:truncate">
                          Class {t.class_grade} · {t.subject} · {formatDate(t.created_at)}
                          {size ? ` · ${size}` : ""}
                        </span>
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Badge tone={t.status === "saved" ? "success" : "neutral"}>{statusLabel(t.status)}</Badge>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={p.downloadingId === `${t.id}_paper`}
                          onClick={() => p.onDownload(t, false)}
                          title="Download question paper PDF"
                        >
                          {p.downloadingId !== `${t.id}_paper` && <Download aria-hidden="true" />}
                          Paper
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={p.downloadingId === `${t.id}_key`}
                          onClick={() => p.onDownload(t, true)}
                          title="Download answer key PDF"
                        >
                          {p.downloadingId !== `${t.id}_key` && <KeyRound aria-hidden="true" />}
                          Answer key
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Suspense fallback={<Card><Skeleton className="h-20" /></Card>}>
            <InstituteTeacherPanel userId={p.userId} userEmail={p.userEmail} onSelectBatch={p.onSelectBatch} />
          </Suspense>
        </div>

        <div className="space-y-6">
          <Card as="section" aria-labelledby="home-month">
            <CardHeader id="home-month" title={t("This month")} />
            <div className="mt-4 grid grid-cols-2 gap-4">
              <StatTile emphasis label={t("Tests created")} value={p.testsLoading ? null : p.monthCount} />
              <StatTile
                label={`Left on ${p.plan.planName}`}
                value={left}
                hint={!m ? undefined : m.limit < 0 ? `${m.used} used this month` : `${m.used} of ${m.limit} used`}
              />
            </div>
          </Card>

          <Card as="section" aria-labelledby="home-tools" padding="sm">
            <CardHeader id="home-tools" title={t("More tools")} className="px-2 pt-1" />
            <ul className="mt-2">
              {tools.map(({ label, icon: Icon, onClick }) => (
                <li key={label}>
                  <button
                    type="button"
                    onClick={onClick}
                    className="flex h-11 w-full items-center gap-3 rounded-ds-sm px-2 text-left text-ds-base text-ink hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-tools-strong" aria-hidden="true" />
                    <span className="flex-1">{label}</span>
                    <ChevronRight className="h-4 w-4 text-ink-faint" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-1 border-t border-line-subtle px-2 pt-2">
              <Button variant="ghost" size="sm" className="-ml-3" onClick={() => p.onOpenTab("ai-tools")}>
                {t("All tools")} <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

import { useEffect, Suspense, lazy } from "react";
import type { ReactNode } from "react";
import "./styles/globals.css";

import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { supabase } from "@/lib/supabaseClient";
import PrivateRoute from "@/components/PrivateRoute";
import { ThemeProvider } from "@/context/ThemeContext";
import { FontSizeProvider } from "@/context/FontSizeContext";
import { CoinProvider } from "@/context/CoinContext";
import { AuthProvider, useAuth } from "@/providers/AuthProvider";
import { AccessProvider, useAccess } from "@/context/AccessProvider";
import { effectiveRole, resolveHomeRoute } from "@/lib/homeRoute";
import FinishLogin from "@/components/auth/FinishLogin";
import { RoleRoute } from "@/components/routing/RoleRoute";
import { useIdleLogout } from "@/hooks/useIdleLogout";
import { toast } from "sonner";
import { MotionConfig } from "framer-motion";
const HODDashboardPage = lazy(() => import("@/pages/hod/HODDashboardPage")); // pulls xlsx; keep it out of the main bundle
import ProtectedRoute from "@/components/ProtectedRoute";
import NetworkBanner from "@/components/NetworkBanner";
const AskA4aiLauncher = lazy(() => import("@/components/agent/AskA4aiLauncher"));
const OfflineSyncManager = lazy(() => import("@/components/OfflineSyncManager"));
import RouteErrorBoundary from "@/components/routing/RouteErrorBoundary";
import { countItems } from "@/lib/offline/secureQueue";

/* ---------- Vercel Analytics ---------- */
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { HOD_ENABLED } from "@/config/features";

/* ---------- Lazy Marketing Pages ---------- */
const LandingPage = lazy(() => import("./pages/LandingPage"));
// dev only: the agent panel in every state, against the mock (not in production builds — Vite drops the branch)
const AgentPreview = import.meta.env.DEV ? lazy(() => import("./pages/AgentPreview")) : null;
const JoinContestPageAurora = lazy(() => import("@/pages/JoinContestPageAurora"));
const Rules = lazy(() => import("@/pages/Rules"));
const StudentProfilePage = lazy(() => import("./pages/StudentProfilePage"));
const TestBuilderPage = lazy(() => import("./pages/TestBuilderPage"));
const LandingDemo = lazy(() => import("@/components/LandingDemo"));
const FAQ = lazy(() => import("@/components/FAQ"));
const StudentPortalPage = lazy(() => import("./pages/StudentPortalPage"));
const AssignmentLinkPage = lazy(() => import("./pages/AssignmentLinkPage"));
// /s/:token is normally served by s.html (its own light entry); this route is the fallback inside the app
function AssignmentLinkRoute() {
  const { token = "" } = useParams();
  return <AssignmentLinkPage token={token} />;
}

const FeaturesPage = lazy(() => import("./pages/FeaturesPage"));
const MyCommunityQuizzesPage = lazy(() => import("./pages/teacher/MyCommunityQuizzesPage"));
const CommunityQuizPlayPage = lazy(() => import("./pages/CommunityQuizPlayPage"));
const CommunityQuizLeaderboardPage = lazy(() => import("@/pages/teacher/CommunityQuizLeaderboardPage"));
const JoinInstitutePage = lazy(() => import("./pages/institute/JoinInstitutePage"));
const PricingPage = lazy(() => import("./pages/product/PricingPage"));
const ApiPage = lazy(() => import("./pages/product/ApiPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));


/* ---------- Lazy Auth & App Pages ---------- */
const LoginPage = lazy(() => import("./pages/LoginPage"));
const SignupPage = lazy(() => import("./pages/SignupPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const StudentDashboardPage = lazy(() => import("./pages/StudentDashboardPage"));
const TeacherDashboardPage = lazy(() => import("./pages/TeacherDashboardPage"));
const TeacherDashboard = TeacherDashboardPage;
const InstituteDashboardPage = lazy(() => import("./pages/institute/InstituteDashboardPage"));
const TestGeneratorPage = lazy(() => import("./pages/TestGeneratorPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));

/* ---------- TEST CHECKER ---------- */


/* ---------- NEW QUIZ PAGE ---------- */
const QuizPage = lazy(() => import("./pages/Quiz"));
const FeeReceiptPage = lazy(() => import("./pages/FeeReceiptPage"));

/* ---------- Lazy PYQ Practice Pages ---------- */
/* Practice = NCERT question bank (the old PYQ / daily-practice pages ran on mock data or 32 questions) */
const PracticeHome = lazy(() => import("./pages/practice/PracticeHome"));
const PracticeSession = lazy(() => import("./pages/practice/PracticeSession"));
const PYQAdminPage = lazy(() => import("./pages/admin/PYQAdminPage"));
const AnswerKeyAdminPage = lazy(() => import("./pages/admin/AnswerKeyAdminPage"));
const CostDashboardPage = lazy(() => import("./pages/admin/CostDashboardPage"));

/* ---------- Students / Notes / Settings ---------- */
const StudentsPage = lazy(() => import("./pages/StudentsPage"));
const NotesPage = lazy(() => import("./pages/Notes"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

/* ---------- FLASHCARDS ---------- */
const FlashcardsHome = lazy(() => import("./pages/flashcards/FlashcardsHome"));
const FlashcardDeckPage = lazy(() => import("./pages/flashcards/FlashcardDeckPage"));
const LegacySubjectRedirect = lazy(() => import("./pages/flashcards/FlashcardRedirects").then((m) => ({ default: m.LegacySubjectRedirect })));
const LegacyDeckRedirect = lazy(() => import("./pages/flashcards/FlashcardRedirects").then((m) => ({ default: m.LegacyDeckRedirect })));

/* ---------- Contests ---------- */
const ContestLandingPage = lazy(() => import("./pages/ContestLandingPage"));
const CreateContestPage = lazy(() => import("./pages/CreateContestPage"));
const ContestLivePage = lazy(() => import("./pages/ContestLivePage"));
const LeaderboardPage = lazy(() => import("./pages/LeaderboardPage"));
const ContestLeaderboardPage = lazy(() => import("./pages/ContestLeaderboardPage"));

/** ?c=<short_code> / ?id=<contest_id> → a contest's leaderboard; plain /contests/leaderboard stays the old page */
function LeaderboardRoute() {
  const [params] = useSearchParams();
  return params.get("c") || params.get("id") ? <ContestLeaderboardPage /> : <LeaderboardPage />;
}
const ContestPreviewPage = lazy(() => import("./pages/ContestPreview"));

const ContestPage = lazy(() => import("./pages/ContestPage"));
const MyContestsPage = lazy(() => import("./pages/teacher/MyContestsPage"));

/* ---------- Mega Contest Pages ---------- */
const MegaContestLivePage = lazy(() =>
  import("./pages/MegaContestLivePage")
    .then(module => ({ default: module.default }))
    .catch(error => {
      console.error("Failed to load MegaContestLivePage:", error);
      return {
        default: () => (
          <div className="min-h-screen flex items-center justify-center bg-gray-50">
            <div className="text-center p-8 bg-white rounded-xl shadow-lg max-w-md">
              <h2 className="text-xl font-bold text-gray-900 mb-2">Component Loading Error</h2>
              <p className="text-gray-600 mb-6">The contest page could not be loaded.</p>
              <button onClick={() => window.location.href = "/contests"} className="px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors">Back to Contests</button>
            </div>
          </div>
        )
      };
    })
);

const AdminAddQuestions = lazy(() => import("./pages/AdminAddQuestions"));

/* ---------- Coins ---------- */
const RewardsPage = lazy(() => import("./pages/RewardsPage"));

/* ---------- Resources ---------- */
const ResourcesHome = lazy(() => import("./pages/Resources/ResourcesHome"));
const DocsPage = lazy(() => import("./pages/Resources/Documentation"));
const HelpCenterPage = lazy(() => import("./pages/Resources/HelpCenter"));
const BlogPage = lazy(() => import("./pages/Resources/BlogPage"));
const CaseStudiesPage = lazy(() => import("./pages/Resources/CaseStudiesPage"));

/* ---------- Company ---------- */
const CareersPage = lazy(() => import("./pages/company/CareersPage"));
const PrivacyPolicyPage = lazy(() => import("./pages/company/PrivacyPolicyPage"));

/* ---------- Legal ---------- */
const TermsPage = lazy(() => import("./pages/legal/TermsPage"));
const CookiePolicyPage = lazy(() => import("./pages/legal/CookiePolicyPage"));

/* ---------- Payment ---------- */
const PaymentPage = lazy(() => import("./pages/payment/PaymentPage"));

/* ---------- Daily Practice Module ---------- */

/* ---------- Practice page alias ---------- */

/* ---------- Auth Callback (SINGLE file — replaces old pages/auth/callback.tsx) ---------- */
const AuthCallback = lazy(() => import("./pages/AuthCallback"));

/* ============================================ */
/*  A) NEW LAZY IMPORT FOR CommunityQuizCreatePage */
/* ============================================ */
const CommunityQuizCreatePage = lazy(() => import("./pages/teacher/CommunityQuizCreatePage"));

/* ---------- Scroll Helper ---------- */
function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({
      top: 0,
      behavior: pathname === "/" ? "auto" : "smooth"
    });
  }, [pathname]);

  return null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
// Shared device: the next person to sign in must never see the previous user's cached rows
supabase.auth.onAuthStateChange(event => {
  if (event === "SIGNED_OUT") queryClient.clear();
});

/* ---------- Loaders ---------- */
const LoadingScreen = () => (
  <div className="flex flex-col items-center justify-center min-h-screen bg-gradient-to-br from-slate-50 to-blue-50/30">
    <div className="relative">
      <div className="w-16 h-16 border-3 border-indigo-500 border-t-transparent rounded-full animate-spin mb-6"></div>
      <div className="absolute inset-0 w-16 h-16 border-3 border-purple-500/30 border-b-transparent rounded-full animate-spin-reverse"></div>
    </div>
    <h2 className="text-lg font-semibold text-slate-900 mt-4">Loading...</h2>
    <p className="text-slate-500 text-sm mt-1">Please wait a moment</p>
  </div>
);

const NotFound = () => (
  <div className="min-h-[70vh] flex flex-col items-center justify-center px-4">
    <div className="text-center max-w-md">
      <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">Page Not Found</h1>
      <p className="text-slate-600 mb-8">The page you're looking for doesn't exist.</p>
      <div className="flex gap-3 justify-center">
        <a href="/" className="px-6 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-medium rounded-xl">Go Home</a>
      </div>
    </div>
  </div>
);

/* ---------- Auth Gates ---------- */

/** Login / signup: the moment there is a session (just signed in, or already was), FinishLogin takes over */
function AuthGateForAuthPages({ children }: { children: ReactNode }) {
  const { loading, session } = useAuth();
  if (loading) return <LoadingScreen />;
  if (session) return <FinishLogin />;
  return <>{children}</>;
}

/** Role-based gate — checks if user has the right role */
function RoleAuthGate({ children, allowedRoles }: { children: ReactNode; allowedRoles: string[] }) {
  const { loading, session, role } = useAuth();
  const { access, loading: accessLoading } = useAccess();

  if (loading || (session && accessLoading)) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace />;

  const userRole = effectiveRole(access, role);
  const normalizedAllowed = allowedRoles.map((r) => r.toLowerCase().trim());
  if (!normalizedAllowed.includes(userRole)) {
    toast.error(`Access denied. You are registered as a ${userRole}.`);
    return <Navigate to={resolveHomeRoute(access, role)} replace />;
  }

  return <>{children}</>;
}

/** Smart dashboard redirect — sends user to their role-specific dashboard */
function DashboardRedirect() {
  const { loading, session, role } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!session) return <Navigate to="/login" replace />;
  const targetRole = (role || "teacher").toLowerCase().trim();
  return <Navigate to={`/${targetRole}/dashboard`} replace />;
}

/** Any teacher-side role. RoleRoute sends students to their dashboard and visitors to the teacher login. */
const STAFF: Parameters<typeof RoleRoute>[0]["allow"] = ["admin", "hod", "proctor", "teacher"];

/* ---------- Idle Logout ---------- */
function IdleLogoutManager() {
  const { session } = useAuth();
  return session ? <IdleLogoutEnabled /> : null;
}

function IdleLogoutEnabled() {
  useIdleLogout({
    timeoutMs: 2 * 60 * 60 * 1000,
    warnBeforeMs: 60 * 1000,
    onWarn: () => {
      countItems().then((n) => {
        toast.warning(n
          ? `You've been inactive. Auto sign-out in 1 minute, and ${n} attendance save${n === 1 ? "" : "s"} waiting for the internet will be removed.`
          : "You've been inactive. Auto sign-out in 1 minute.");
      });
    },
    onLogout: () => toast.info("Signed out due to inactivity."),
  });
  return null;
}

/* ========================================================= */

const App = () => {
  useEffect(() => {
    // Warm up the login page during idle time, but only for visitors on the landing page
    // (the next page they're likely to open). Dashboards used to download Landing + Login
    // (~26 KB gzip) for nothing; skipped entirely on Data Saver / 2G.
    if (typeof window === "undefined" || !("requestIdleCallback" in window)) return;
    if (window.location.pathname !== "/") return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType || "")) return;
    window.requestIdleCallback(() => {
      import("./pages/LoginPage");
    });
  }, []);

  return (
    // Lite mode: framer-motion skips transform/layout animations everywhere (see src/styles/lite.css)
    <MotionConfig reducedMotion="always" transition={{ duration: 0 }}>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AccessProvider>
          <IdleLogoutManager />
          <ThemeProvider>
          <FontSizeProvider>
          <CoinProvider>
            <TooltipProvider>
              <Toaster />
              <Sonner position="top-right" expand={false} richColors closeButton />
              <NetworkBanner />
              <Suspense fallback={null}>
                <OfflineSyncManager />
              </Suspense>

              <div className="min-h-screen bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100 transition-colors">
                <BrowserRouter>
                  <Suspense fallback={null}>
                    <AskA4aiLauncher />
                  </Suspense>
                  <ScrollToTop />
                  <RouteErrorBoundary>
                  <Suspense fallback={<LoadingScreen />}>
                    <Routes>

                      {/* ============================================ */}
                      {/*  PUBLIC ROUTES (no auth needed)               */}
                      {/* ============================================ */}
                      <Route path="/" element={<LandingPage />} />
                      <Route path="/teacher/community-quizzes" element={
                        <RoleAuthGate allowedRoles={["teacher"]}>
                          <MyCommunityQuizzesPage />
                        </RoleAuthGate>
                      } />
                        

                      {/* ============================================ */}
                      {/*  ROLE-BASED PROTECTED ROUTES                 */}
                      {/* ============================================ */}
                      <Route 
                        path="/institute" 
                        element={
                          <RoleRoute allow={['admin']} allowNewInstituteOwner>
                            <InstituteDashboardPage />
                          </RoleRoute>
                        } 
                      />

                      <Route 
                        path="/hod" 
                        element={
                          HOD_ENABLED ? (
                            <RoleRoute allow={['admin', 'hod']}>
                              <HODDashboardPage />
                            </RoleRoute>
                          ) : <Navigate to="/dashboard" replace /> /* HOD UI off (src/config/features.ts) */
                        } 
                      />

                      <Route 
                        path="/dashboard" 
                        element={
                          <RoleRoute allow={['admin', 'hod', 'proctor', 'teacher']}>
                            <TeacherDashboard />
                          </RoleRoute>
                        } 
                      />

                      <Route path="/admin" element={<Navigate to={HOD_ENABLED ? "/hod" : "/dashboard"} replace />} />
                      <Route path="/hod-dashboard" element={<Navigate to={HOD_ENABLED ? "/hod" : "/dashboard"} replace />} />
                      <Route path="/hod/dashboard" element={<Navigate to={HOD_ENABLED ? "/hod" : "/dashboard"} replace />} /> 
                      <Route path="/q/:slug" element={<CommunityQuizPlayPage />} />
                      <Route path="/institute/students/:studentId" element={<RoleRoute allow={['admin', 'hod', 'proctor', 'teacher']}><StudentProfilePage /></RoleRoute>} />
                      <Route path="/join-institute" element={<RoleRoute allow={STAFF}><JoinInstitutePage /></RoleRoute>} />
                      <Route path="/features" element={<FeaturesPage />} />
                      <Route path="/student" element={<StudentPortalPage />} />
                      <Route path="/s/:token" element={<AssignmentLinkRoute />} />
                      {/* parent's receipt link from WhatsApp (no sign-in; fee_receipt_by_token) */}
                      <Route path="/fee-receipt/:token" element={<FeeReceiptPage />} />
                      <Route path="/pricing" element={<PricingPage />} />
                      <Route path="/api" element={<ApiPage />} />
                      <Route path="/about" element={<AboutPage />} />
                      <Route path="/contact" element={<ContactPage />} />
                      <Route path="/payment" element={<PaymentPage />} />
                      <Route path="/careers" element={<CareersPage />} />
                      <Route path="/privacy" element={<PrivacyPolicyPage />} />
                      <Route path="/dashboard/test-builder" element={<RoleRoute allow={STAFF}><TestBuilderPage /></RoleRoute>} />
                      <Route path="/terms" element={<TermsPage />} />
                      <Route path="/cookies" element={<CookiePolicyPage />} />
                      <Route path="/resources" element={<ResourcesHome />} />
                      <Route path="/docs" element={<DocsPage />} />
                      <Route path="/help" element={<HelpCenterPage />} />
                      <Route path="/blog" element={<BlogPage />} />
                      <Route path="/case-studies" element={<CaseStudiesPage />} />
                      <Route path="/demo" element={<LandingDemo />} />
                      <Route path="/faq" element={<FAQ />} />
                      <Route path="/rules" element={<Rules />} />

                      {/* Public contest join pages */}
                      <Route path="/contests/math-weekly" element={<JoinContestPageAurora />} />
                      <Route path="/contests/sci-lab" element={<JoinContestPageAurora />} />
                      <Route path="/contests/gk-rapid" element={<JoinContestPageAurora />} />

                      {/* ============================================ */}
                      {/*  AUTH ROUTES                                  */}
                      {/* ============================================ */}
                      <Route path="/auth/callback" element={<AuthCallback />} />
                      {/* nobody picks a role any more: the teacher list decides (72_teacher_access_list.sql) */}
                      <Route path="/select-role" element={<Navigate to="/login" replace />} />
                      <Route path="/login" element={<AuthGateForAuthPages><LoginPage /></AuthGateForAuthPages>} />
                      <Route path="/forgot" element={<ForgotPasswordPage />} />
                      {/* not behind AuthGateForAuthPages: the recovery link signs the user in */}
                      <Route path="/reset-password" element={<ResetPasswordPage />} />
                      <Route path="/signup" element={<AuthGateForAuthPages><SignupPage /></AuthGateForAuthPages>} />



                      {/* ============================================ */}
                      {/*  STUDENT ROUTES                              */}
                      {/* ============================================ */}
                      <Route path="/student/dashboard" element={<RoleAuthGate allowedRoles={["student"]}><StudentDashboardPage /></RoleAuthGate>} />

                      {/* ============================================ */}
                      {/*  TEACHER ROUTES                              */}
                      {/* ============================================ */}
                      <Route path="/teacher/dashboard" element={<Navigate to="/dashboard" replace />} />

                      {/* B) NEW TEACHER ROUTE FOR COMMUNITY QUIZ CREATE */}
                      <Route
                        path="/teacher/community-quiz/new"
                        element={<RoleAuthGate allowedRoles={["teacher"]}><CommunityQuizCreatePage /></RoleAuthGate>}
                      />

                      {/* C) NEW TEACHER ROUTE FOR COMMUNITY QUIZ LEADERBOARD */}
                      <Route
                        path="/teacher/community-quiz/:quizId/leaderboard"
                        element={<RoleAuthGate allowedRoles={["teacher"]}><CommunityQuizLeaderboardPage /></RoleAuthGate>}
                      />
                      
                      <Route 
                        path="/teacher/community-quiz/new" 
                        element={<RoleAuthGate allowedRoles={["teacher"]}><CommunityQuizCreatePage /></RoleAuthGate>} 
                      />
                      
                      <Route 
                        path="/teacher/community-quiz/:quizId/leaderboard" 
                        element={<RoleAuthGate allowedRoles={["teacher"]}><CommunityQuizLeaderboardPage /></RoleAuthGate>} 
                      />

                      {/* ============================================ */}
                      {/*  INSTITUTE ROUTES                            */}
                      {/* ============================================ */}
                      <Route path="/institute/dashboard" element={<Navigate to="/institute" replace />} />

                      {/* ============================================ */}
                      {/*  SHARED PROTECTED ROUTES (any logged-in user) */}
                      {/* ============================================ */}
                      <Route path="/dashboard/test-generator" element={<RoleRoute allow={STAFF}><TestGeneratorPage /></RoleRoute>} />
                      
                      {/* ── Old checker pages → one checker: Test Generator → "Check Copies" tab ── */}
                      <Route path="/dashboard/test-checker" element={<Navigate to="/dashboard/test-generator?tab=check" replace />} />
                      <Route path="/dashboard/assignment-checker" element={<Navigate to="/dashboard/test-generator?tab=check" replace />} />

                      <Route path="/dashboard/analytics" element={<RoleRoute allow={STAFF}><AnalyticsPage /></RoleRoute>} />
                      <Route path="/quiz" element={<PrivateRoute><QuizPage /></PrivateRoute>} />

                      {/* Practice & PYQ Routes */}
                      <Route path="/practice" element={<PrivateRoute><PracticeHome /></PrivateRoute>} />
                      <Route path="/practice/session" element={<PrivateRoute><PracticeSession /></PrivateRoute>} />
                      {/* old practice pages (mock data / 32 questions) → the NCERT practice */}
                      <Route path="/practice/zone" element={<Navigate to="/practice" replace />} />
                      <Route path="/practice/pyq-session" element={<Navigate to="/practice" replace />} />
                      <Route path="/admin/pyq" element={<RoleRoute allow={['admin']}><PYQAdminPage /></RoleRoute>} />
                      <Route path="/admin/answer-keys" element={<RoleRoute allow={['admin']}><AnswerKeyAdminPage /></RoleRoute>} />
                      {/* a4ai staff only: app_metadata.platform_admin, the same flag the endpoint checks. An institute
                          admin without it is sent home instead of being shown a page that can only answer 403. */}
                      <Route path="/admin/costs" element={<RoleRoute allow={['admin']} requirePlatformAdmin><CostDashboardPage /></RoleRoute>} />

                      <Route path="/dashboard/practice" element={<Navigate to="/practice" replace />} />
                      <Route path="/practice/chemistry" element={<Navigate to="/practice?class=10&subject=Science" replace />} />
                      <Route path="/daily-practice" element={<Navigate to="/practice" replace />} />
                      <Route path="/daily-practice/session" element={<Navigate to="/practice" replace />} />

                      {/* Flashcards */}
                      <Route path="/dashboard/flashcards" element={<PrivateRoute><FlashcardsHome /></PrivateRoute>} />
                      <Route path="/dashboard/flashcards/deck" element={<PrivateRoute><FlashcardDeckPage /></PrivateRoute>} />
                      {/* old flashcard URLs */}
                      <Route path="/dashboard/flashcards/:subject/:chapter" element={<LegacyDeckRedirect />} />
                      <Route path="/dashboard/flashcards/class/:class/subject/:subject" element={<LegacySubjectRedirect />} />

                      {/* Others */}
                      <Route path="/students" element={<RoleRoute allow={STAFF}><StudentsPage /></RoleRoute>} />
                      <Route path="/notes" element={<PrivateRoute><NotesPage /></PrivateRoute>} />
                      <Route path="/settings" element={<PrivateRoute><SettingsPage /></PrivateRoute>} />

                      <Route path="/agent" element={<Navigate to="/dashboard?tab=agent" replace />} />
                      {/* Contests */}
                      <Route path="/contests" element={<PrivateRoute><ContestLandingPage /></PrivateRoute>} />
                      <Route path="/contests/create" element={<RoleRoute allow={STAFF}><CreateContestPage /></RoleRoute>} />
                      <Route path="/contests/mine" element={<RoleRoute allow={STAFF}><MyContestsPage /></RoleRoute>} />
                      {/* the old join page listed hard-coded sample contests; joining by code lives on /contests now */}
                      <Route path="/contests/join" element={<Navigate to="/contests?join=1" replace />} />
                      <Route path="/contests/live/:contestId" element={<PrivateRoute><ContestLivePage /></PrivateRoute>} />
                      <Route path="/contests/leaderboard" element={<PrivateRoute><LeaderboardRoute /></PrivateRoute>} />
                      <Route path="/leaderboard" element={<PrivateRoute><LeaderboardPage /></PrivateRoute>} />
                      <Route path="/contests/preview/:contestId" element={<RoleRoute allow={STAFF}><ContestPreviewPage /></RoleRoute>} />
                      <Route path="/contest/:shortCode" element={<PrivateRoute><ContestPage /></PrivateRoute>} />
                      <Route path="/mega-contest/:contestId" element={<PrivateRoute><MegaContestLivePage /></PrivateRoute>} />
                      <Route path="/admin/contest/:contestId/questions" element={<RoleRoute allow={STAFF}><AdminAddQuestions /></RoleRoute>} />
                      <Route path="/rewards" element={<PrivateRoute><RewardsPage /></PrivateRoute>} />
                      {/* the old coin shop listed hard-coded vouchers and minted coins in the browser */}
                      <Route path="/coinshop" element={<Navigate to="/rewards" replace />} />

                      {/* ============================================ */}
                      {/*  MODULES ROUTE - NAYA ADD KIYA HAI           */}
                      {/* ============================================ */}
                      {/* Modules lives inside the teacher dashboard (sidebar + layout); the bare page had neither */}
                      <Route path="/dashboard/modules" element={<Navigate to="/dashboard?tab=modules" replace />} />

                      {/* ============================================ */}
                      {/*  REDIRECTS (old paths → new paths)           */}
                      {/* ============================================ */}
                      <Route path="/dashboard/student" element={<Navigate to="/student/dashboard" replace />} />
                      <Route path="/dashboard/teacher" element={<Navigate to="/teacher/dashboard" replace />} />
                      <Route path="/dashboard/institute" element={<Navigate to="/institute/dashboard" replace />} />
                      <Route path="/role-selection" element={<Navigate to="/login" replace />} />
                      <Route path="/dashboard/students" element={<Navigate to="/students" replace />} />
                      <Route path="/dashboard/notes" element={<Navigate to="/notes" replace />} />
                      <Route path="/dashboard/settings" element={<Navigate to="/settings" replace />} />
                      <Route path="/dashboard/contests" element={<Navigate to="/contests" replace />} />
                      <Route path="/dashboard/coinshop" element={<Navigate to="/rewards" replace />} />
                      <Route path="/flashcards" element={<Navigate to="/dashboard/flashcards" replace />} />
                      <Route path="/study/flashcards" element={<Navigate to="/dashboard/flashcards" replace />} />
                      <Route path="/home" element={<Navigate to="/" replace />} />

                      {/* ============================================ */}
                      {/*  CATCH-ALL                                   */}
                      {/* ============================================ */}
                      {AgentPreview ? <Route path="/__agent-preview" element={<AgentPreview />} /> : null}
                      <Route path="*" element={<NotFound />} />
                    </Routes>
                    <Analytics />
                    <SpeedInsights />
                  </Suspense>
                  </RouteErrorBoundary>
                </BrowserRouter>
              </div>
            </TooltipProvider>
          </CoinProvider>
          </FontSizeProvider>
        </ThemeProvider>
        </AccessProvider>
      </AuthProvider>
    </QueryClientProvider>
    </MotionConfig>
  );
};

const styleSheet = document.createElement("style");
styleSheet.textContent = `
  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }
  @keyframes spin-reverse {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(-360deg); }
  }
  @keyframes loading-bar {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(100%); }
  }
  .animate-spin-reverse {
    animation: spin-reverse 1s linear infinite;
  }
  .animate-loading-bar {
    animation: loading-bar 1.5s ease-in-out infinite;
  }
`;
document.head.appendChild(styleSheet);

export default App;
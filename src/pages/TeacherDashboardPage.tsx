// TeacherDashboardPage.tsx — teacher dashboard (/dashboard): design-system shell (AppShell, Sidebar, TopBar) + tabs.
// Home = src/components/teacher/home/TeacherHome.tsx. Tokens: src/styles/tokens.css, docs/design-system.md.
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, lazy, Suspense } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FontSizeMenu } from "@/components/FontSizeMenu";
import { FONT_SIZE_OPTIONS, useFontSize } from "@/context/FontSizeContext";
import { useQueryClient } from "@tanstack/react-query";
import { useSubscription } from "@/hooks/useSubscription";
import { teacherUsageCountsKey, useTeacherUsageCounts } from "@/hooks/useTeacherUsageCounts";
import { meterPercent, meterText, type Meter } from "@/lib/quota";
import { useAuth } from "@/providers/AuthProvider";
import { useAccess } from "@/context/AccessProvider";
import { supabase } from "@/lib/supabaseClient";
import ProctorSectionView, { useProctorCheck } from "@/components/attendance/ProctorSectionView";
import { downloadTestDocument } from "@/utils/testPdfExporter";
import { toast } from "sonner";
import { DELIVERED_TESTS_FILTER } from "@/lib/paperQuality";
import { isAssignmentDocument } from "@/lib/documentContract";
import { effectiveHomeRoute, PROCTOR_UI_ENABLED, feesEnabledFor } from "@/config/features";
import { getTeacherSidebarNavItems } from "@/lib/teacherNav";
import { isPlatformAdmin } from "@/lib/platformAdmin";
import { useSetVoiceAgentObstructed } from "@/lib/voice/surface";
import { applyAccentToDocument, readAccent, saveAccent, type AccentKey } from "@/lib/teacherAccent";
import { AccentPicker } from "@/components/teacher/AccentPicker";
import {
  Bell, CalendarCheck, CalendarDays, Check, ChevronDown, ChevronRight, ExternalLink, FilePlus2, FileText,
  FolderOpen, History, Home, IndianRupee, LayoutGrid, LifeBuoy, LineChart, LogOut, MessagesSquare, Moon, ScanLine, Search,
  Shapes, Star, Trophy, UserRound, Users, Video, X, type LucideIcon,
} from "lucide-react";
import {
  AppContent, AppMain, AppShell, Button, Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup,
  MenuRadioItem, MenuSeparator, MenuTrigger, Popover, PopoverContent,
  PopoverTrigger, Sidebar, TopBar, topBarIconButton, type NavGroup, type ShellNavItem,
} from "@/components/ui/ds";
import TeacherHome from "@/components/teacher/home/TeacherHome";
import { greetingLine, useDayPart } from "@/lib/greeting";
import { TEACHER_QUOTES } from "@/lib/dailyQuotes";
import { useDailyQuote } from "@/hooks/useDailyQuote";
import InviteStudentModal from "@/components/teacher/home/InviteStudentModal";

// Each tab is its own chunk: opening the dashboard downloads only what the
// first screen needs; a tab's code is fetched the first time it is opened.
const AttendancePage = lazy(() => import("@/components/attendance/AttendancePage"));
const InstituteTeacherPanel = lazy(() => import("@/components/institute/InstituteTeacherPanel")); // Students tab (home loads it itself)
const TeacherAssignmentsTab = lazy(() => import("@/components/teacher/TeacherAssignmentsTab"));
const WorksheetGenerator = lazy(() => import("@/components/teacher/WorksheetGenerator"));
const TeacherCalendarTab = lazy(() => import("@/components/teacher/TeacherCalendarTab"));
const TeacherStudentsTab = lazy(() => import("@/components/teacher/TeacherStudentsTab"));
const TeacherAnalyticsTab = lazy(() => import("@/components/teacher/TeacherAnalyticsTab"));
const TeacherFeesPanel = lazy(() => import("@/components/teacher/TeacherFeesPanel"));
const AgentWorkspace = lazy(() => import("@/components/agent/AgentWorkspace"));
const MyTestsView = lazy(() => import("@/components/teacher/MyTestsView"));
const TabFallback = () => (
  <div className="flex justify-center py-16">
    <div className="h-8 w-8 rounded-full border-4 border-slate-200 border-t-slate-500 animate-spin" />
  </div>
);


/* ------------------- STYLES ------------------- */
const customStyles = `
  /* Root look comes from AppShell + tokens (bg-canvas, font-ui, text-ink). The classes below are still used by
     tabs that aren't converted yet (glass-panel, glass-overlay, inset-pill, stat-number, join-code, animate-pop…);
     all values are tokens, so dark mode and the colour picker reach them. */
  .dashboard-root { -webkit-font-smoothing: antialiased; }

  /* Entrance animations end on transform: none — a lasting transform (even translateY(0)) would make this
     element the containing block of any position: fixed child (the Fees-modal bug). lite.css zeroes them anyway. */
  @keyframes fadeInUp {
    from { opacity: 0; transform: translateY(16px); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes scaleIn {
    from { opacity: 0; transform: scale(0.96); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes dropIn {
    from { opacity: 0; transform: translateY(-10px) scale(0.97); }
    to   { opacity: 1; transform: none; }
  }
  .animate-entrance { animation: fadeInUp 0.55s var(--ease-standard) forwards; opacity: 0; }
  .animate-pop      { animation: scaleIn  0.28s var(--ease-standard) forwards; }
  .animate-drop     { animation: dropIn 0.22s var(--ease-standard) forwards; }
  .search-dropdown  { animation: dropIn 0.22s var(--ease-standard) forwards; }

  ::-webkit-scrollbar        { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track  { background: transparent; }
  ::-webkit-scrollbar-thumb  { background: var(--color-border-strong); border-radius: var(--radius-full); }

  /* Cards: the landing card — surface, hairline border, no lift */
  .glass-panel {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-sm);
  }
  .glass-overlay {
    background: var(--color-surface-raised);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-lg);
  }
  /* was a neumorphic inset pill; now a flat chip (audit §4) */
  .inset-pill {
    background: var(--color-bg);
    border: 1px solid var(--color-border);
  }

  @keyframes typingDot {
    0%, 60%, 100% { opacity: 0.4; }
    30%           { opacity: 1; }
  }
  .typing-dot { animation: typingDot 1s infinite; }

  .stat-number {
    font-variant-numeric: tabular-nums;
    letter-spacing: var(--tracking-tight);
  }
  .join-code {
    font-family: var(--font-mono);
    letter-spacing: .2em;
  }

  @media (prefers-reduced-motion: reduce) {
    .typing-dot { animation: none !important; }
  }
`;

/* ------------------- ICONS ------------------- */
const Icons = {
  Search: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>,
  Bell: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>,
  Grid: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect width="7" height="7" x="3" y="3" rx="2" /><rect width="7" height="7" x="14" y="3" rx="2" /><rect width="7" height="7" x="14" y="14" rx="2" /><rect width="7" height="7" x="3" y="14" rx="2" /></svg>,
  Users: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
  FileText: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /></svg>,
  History: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></svg>,
  Chart: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-3 3" /></svg>,
  Brain: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z" /><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z" /></svg>,
  Zap: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>,
  ChevronRight: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>,
  ChevronDown: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>,
  Trophy: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" /></svg>,
  Clock: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>,
  GradCap: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z" /><path d="M6 12v5c3 3 9 3 12 0v-5" /></svg>,
  Mail: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></svg>,
  Check: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  X: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
  Menu: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="4" x2="20" y1="12" y2="12" /><line x1="4" x2="20" y1="6" y2="6" /><line x1="4" x2="20" y1="18" y2="18" /></svg>,
  Moon: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>,
  Sun: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>,
  User: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>,
  LogOut: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" /></svg>,
  Send: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></svg>,
  Globe: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /><path d="M2 12h20" /></svg>,
  Youtube: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z" /><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02" /></svg>,
  Sparkles: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3L8 5 6 7 4 5 6 3Z" /><path d="M18 13L20 15 18 17 16 15 18 13Z" /><path d="M10 7L13 10 13 10 7 10 10 7Z" /><path d="m13 17 2 3 2-3" /><path d="M18 3v4" /><path d="M20 5h-4" /></svg>,
  Star: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>,
  Book: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></svg>,
  Microphone: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v1a7 7 0 0 1-14 0v-1" /><line x1="12" x2="12" y1="19" y2="22" /></svg>,
  FolderOpen: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /><path d="M6 11h12" /></svg>,
  Calendar: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>,
};

/* ------------------- HINDI LABELS (language menu) ------------------- */
const HI_LABELS: Record<string, string> = {
  "Welcome": "स्वागत है",
  "Start a task, or pick up where you left off.": "कोई काम शुरू करें, या जहाँ छोड़ा था वहीं से आगे बढ़ें।",
  "Good morning": "सुप्रभात",
  "Good afternoon": "नमस्ते",
  "Good evening": "शुभ संध्या",
  "Language": "भाषा",
  "Dashboard": "डैशबोर्ड",
  "Calendar": "कैलेंडर",
  "Assignments": "असाइनमेंट",
  "Attendance": "उपस्थिति",
  "Students": "छात्र",
  "Modules": "मॉड्यूल",
  "Test History": "टेस्ट इतिहास",
  "Analytics": "एनालिटिक्स",
  "AI Tools": "AI टूल्स",
  "Home": "होम",
  "My Tests": "मेरे टेस्ट",
  "Fees": "फीस",
  "My Section": "मेरा सेक्शन",
  "a4ai Agent": "a4ai एजेंट",
  "My Dashboard": "मेरा डैशबोर्ड",
  "Performance": "प्रदर्शन",
};

/* ------------------- SEARCH BAR ------------------- */
interface SavedTest {
  id: string;
  exam_title: string;
  board: string;
  class_grade: string;
  subject: string;
  status: string;
  total_questions: number;
  total_marks: number;
  created_at: string;
  document_type?: string | null;
  request_payload?: Record<string, unknown> | null;
}

interface Suggestion {
  type: "test" | "nav" | "tool";
  label: string;
  sub: string;
  Icon: LucideIcon;
  action: () => void;
}

function SearchBar({
  tests,
  onNavChange,
  autoFocus = false,
}: {
  tests: SavedTest[];
  onNavChange: (tab: string) => void;
  autoFocus?: boolean;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (
        dropRef.current &&
        !dropRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      )
        setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const staticSuggestions: Suggestion[] = [
    { type: "nav", label: "Home", sub: "Overview & stats", Icon: Home, action: () => { navigate("/dashboard"); onNavChange("dashboard"); } },
    { type: "nav", label: "My Tests", sub: "All generated, NCERT & checked tests", Icon: History, action: () => onNavChange("tests") },
    { type: "nav", label: "Attendance", sub: "Daily class attendance", Icon: CalendarCheck, action: () => onNavChange("attendance") },
    { type: "nav", label: "Students", sub: "Manage your class", Icon: Users, action: () => onNavChange("students") },
    { type: "nav", label: "Analytics", sub: "Performance graphs", Icon: LineChart, action: () => onNavChange("analytics") },
    { type: "nav", label: "Modules", sub: "Manage your modules", Icon: FolderOpen, action: () => onNavChange("modules") },
    { type: "nav", label: "AI Tools", sub: "Teaching utilities", Icon: Shapes, action: () => onNavChange("ai-tools") },
    { type: "tool", label: "AI Paper Checker", sub: "Grade answer sheets & tests", Icon: ScanLine, action: () => navigate("/dashboard/test-generator?tab=check") },
    { type: "tool", label: "Community Quiz", sub: "From YouTube video", Icon: Video, action: () => navigate("/teacher/community-quiz/new") },
    { type: "tool", label: "Create Test", sub: "Test generator", Icon: FilePlus2, action: () => navigate("/dashboard/test-generator") },
    { type: "tool", label: "Host Contest", sub: "Live competition", Icon: Trophy, action: () => navigate("/contests") },
    { type: "tool", label: "Pricing / Plans", sub: "Buy Premium", Icon: Star, action: () => navigate("/pricing") },
  ];

  const suggestions: Suggestion[] =
    query.trim().length < 1
      ? []
      : [
        ...tests
          .filter(
            (t) =>
              (t.exam_title?.toLowerCase() || "").includes(query.toLowerCase()) ||
              (t.subject?.toLowerCase() || "").includes(query.toLowerCase()) ||
              (t.class_grade?.toLowerCase() || "").includes(query.toLowerCase())
          )
          .slice(0, 3)
          .map<Suggestion>((t) => ({
            type: "test",
            label: t.exam_title || "Untitled Test",
            sub: `Class ${t.class_grade} · ${t.subject} · ${t.board}`,
            Icon: FileText,
            action: () => onNavChange("tests"),
          })),
        ...staticSuggestions.filter(
          (s) =>
            s.label.toLowerCase().includes(query.toLowerCase()) ||
            s.sub.toLowerCase().includes(query.toLowerCase())
        ),
      ].slice(0, 7);

  const handleSelect = (s: Suggestion) => {
    s.action();
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="relative w-full">
      <div className="flex h-9 w-full items-center rounded-ds-sm border border-line bg-surface focus-within:border-line-strong focus-within:ring-2 focus-within:ring-focus [@media(pointer:coarse)]:h-10">
        <Search className="ml-3 h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          aria-label="Search tests and tools"
          placeholder="Search tests, tools…"
          value={query}
          autoFocus={autoFocus}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); setOpen(false); } }}
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-ds-base text-ink outline-none placeholder:text-ink-muted [@media(pointer:coarse)]:text-ds-lg [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => { setQuery(""); setOpen(false); }}
            className="mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-ds-sm text-ink-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <div
          ref={dropRef}
          className="absolute left-0 top-full z-[200] mt-2 w-full rounded-ds-md border border-line bg-surface-raised p-1 shadow-ds-lg sm:w-80"
        >
          {suggestions.map((s, i) => {
            const SuggestionIcon = s.Icon;
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleSelect(s)}
                className="flex w-full items-center gap-3 rounded-ds-sm px-2.5 py-2 text-left hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <SuggestionIcon className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ds-base font-medium text-ink">{s.label}</span>
                  <span className="block truncate text-ds-xs text-ink-muted">{s.sub}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------- PLAN USAGE + SIDEBAR FOOTER ------------------- */
// Used / limit come only from the server's meter (get_user_plan_status), the number the backend enforces (main #101:
// counting `tests` rows showed "19 of 2"). meter = null until it loads: "—", never a guess. limit -1 = no monthly limit.
function usePlanUsage() {
  const { status } = useSubscription();
  // numbers only: a missing / odd reply shows "—", never "undefined/undefined tests used"
  const meter: Meter | null =
    status && Number.isFinite(status.tests_used) && Number.isFinite(status.test_limit)
      ? { used: status.tests_used, limit: status.test_limit }
      : null;
  return {
    planName: status?.plan_name || "Free Plan",
    isFree: !!status && status.plan_slug === "free",
    isPro: status?.plan_slug === "pro",
    showExpiry: status?.plan_slug !== "free" && !!status?.subscription_expires,
    expires: status?.subscription_expires as string | undefined,
    meter,
    text: meterText(meter),
    percent: meterPercent(meter),
  };
}

// Upgrade is not offered on phones / the app ("Coming soon"), as before.
function useIsMobileDevice() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => {
      const isMobileWidth = window.innerWidth < 768;
      const isMobileAgent = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      setIsMobile(isMobileWidth || isMobileAgent);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return isMobile;
}

function SidebarFooter({ collapsed, plan, onUpgrade }: { collapsed: boolean; plan: ReturnType<typeof usePlanUsage>; onUpgrade: () => void }) {
  const isMobile = useIsMobileDevice();
  const help = (
    <a
      href="https://www.a4ai.in/docs"
      target="_blank"
      rel="noreferrer"
      title={collapsed ? "Help and docs" : undefined}
      className={`flex h-9 items-center gap-3 rounded-ds-sm px-3 text-ds-sm font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${collapsed ? "justify-center px-0" : ""}`}
    >
      <LifeBuoy className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
      {collapsed ? <span className="sr-only">Help and docs (opens in a new tab)</span> : <span className="flex-1">Help and docs</span>}
      {!collapsed && <ExternalLink className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />}
    </a>
  );
  if (collapsed) return help;
  return (
    <>
      <div className="rounded-ds-md border border-line bg-canvas p-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate text-ds-sm font-semibold text-ink">{plan.planName}</p>
          {plan.meter && plan.meter.limit >= 0 && (
            <p className="shrink-0 text-ds-xs text-ink-muted tabular-nums">{plan.meter.used}/{plan.meter.limit}</p>
          )}
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-ds-full bg-line"
          role="progressbar"
          aria-label="Tests used"
          aria-valuemin={0}
          aria-valuemax={plan.meter && plan.meter.limit >= 0 ? plan.meter.limit : undefined}
          aria-valuenow={plan.meter && plan.meter.limit >= 0 ? Math.min(plan.meter.used, plan.meter.limit) : undefined}
          aria-valuetext={plan.text ?? "Loading"}
        >
          <div className="h-full rounded-ds-full bg-brand" style={{ width: `${plan.percent}%` }} />
        </div>
        <p className="mt-1.5 text-ds-xs text-ink-muted">{plan.text ?? "\u00a0"}</p>
        {plan.showExpiry && plan.expires && (
          <p className="text-ds-xs text-ink-muted">
            Valid till{" "}
            {new Date(plan.expires).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
          </p>
        )}
        {!plan.isPro && (
          <Button variant="secondary" size="sm" block className="mt-3" disabled={isMobile} onClick={() => { if (!isMobile) onUpgrade(); }}>
            {isMobile ? "Coming soon" : "Upgrade"}
          </Button>
        )}
      </div>
      {help}
    </>
  );
}

/* ------------------- MODULES TAB COMPONENT ------------------- */
const ModulesPageComponent = lazy(() => import("../pages/ModulesPage"));
// A render error inside Modules (e.g. unexpected AI output) must not blank the whole dashboard.
class TabErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.error("[a4ai] dashboard tab crashed:", err);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <p className="font-bold text-slate-900">This section could not be shown.</p>
        <p className="mt-1 text-sm text-slate-500">Reload the page to try again.</p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white"
        >
          Reload
        </button>
      </div>
    );
  }
}

function ModulesTab() {
  return (
    <TabErrorBoundary>
      <Suspense fallback={<div className="flex justify-center py-12"><div className="animate-spin h-8 w-8 border-4 border-blue-500 border-t-transparent rounded-full"></div></div>}>
        <ModulesPageComponent />
      </Suspense>
    </TabErrorBoundary>
  );
}
function AssignmentsWithWorksheet({ initialSubTab = 'assignments' }: { initialSubTab?: 'assignments' | 'worksheet' }) {
  const [subTab, setSubTab] = React.useState<'assignments' | 'worksheet'>(initialSubTab);

  React.useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 rounded-2xl p-1.5 border border-slate-200/80 dark:border-slate-700 w-fit shadow-xs mb-2">
        <button
          onClick={() => setSubTab('assignments')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer ${
            subTab === 'assignments'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span>📋 Assignments</span>
        </button>
        <button
          onClick={() => setSubTab('worksheet')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer ${
            subTab === 'worksheet'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span>🎨 Junior Zone</span>
        </button>
      </div>
      <Suspense fallback={<TabFallback />}>
        {subTab === 'assignments' && <TeacherAssignmentsTab />}
        {subTab === 'worksheet' && <WorksheetGenerator />}
      </Suspense>
    </div>
  );
}

/* ------------------- MAIN PAGE ------------------- */
export default function TeacherDashboardPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const displayName = user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Teacher";

  const { isProctor } = useProctorCheck();

  // A pure HOD / admin (one who doesn't teach any batch) belongs on their own
  // dashboard — /hod or /institute. We keep /dashboard open to admin/hod too so
  // an HOD who is ALSO a subject teacher can still use the teacher tools here,
  // so only redirect when they teach nothing (teaching_batch_ids empty).
  // Login already sends people to home_route; this covers landing on /dashboard
  // directly (e.g. being promoted while already on this page).
  const { access } = useAccess();
  const location = useLocation();
  useEffect(() => {
    if (!access) return;
    // Don't redirect away from /dashboard?tab=agent — the agent workspace is for all staff roles
    const tab = new URLSearchParams(location.search).get("tab");
    if (tab === "agent") return;
    const home = effectiveHomeRoute(access.home_route); // /hod → /dashboard while the HOD UI is off
    if (home !== "/dashboard" && access.teaching_batch_ids.length === 0) {
      navigate(home, { replace: true });
    }
  }, [access, navigate, location.search]);

  const [activeTab, setActiveTab] = useState("dashboard");
  // deep link: /dashboard?tab=assignments&assignment=<id>&view=copies (Checking Link → "Submissions dekho")
  useEffect(() => {
    const tab = new URLSearchParams(location.search).get("tab");
    // "tests" = the agent's "dashboard.tests" key (Test History)
    if (tab === "assignments" || tab === "modules" || tab === "agent" || tab === "analytics" || tab === "tests" || tab === "fees") setActiveTab(tab);
  }, [location.search]);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [accent, setAccentRaw] = useState<AccentKey>(() => readAccent(user?.id));
  const [accentSaved, setAccentSaved] = useState(true);
  const setAccent = (key: AccentKey) => {
    setAccentRaw(key);
    applyAccentToDocument(key);
    setAccentSaved(saveAccent(user?.id, key));
  };
  useLayoutEffect(() => {
    const a = readAccent(user?.id);
    setAccentRaw(a);
    applyAccentToDocument(a);
  }, [user?.id]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useSetVoiceAgentObstructed(mobileMenuOpen);

  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [lang, setLang] = useState<"en" | "hi">(() => {
    try { return localStorage.getItem("a4ai_teacher_lang") === "hi" ? "hi" : "en"; } catch { return "en"; }
  });
  const pickLang = (l: "en" | "hi") => {
    setLang(l);
    try { localStorage.setItem("a4ai_teacher_lang", l); } catch { /* private mode: still works for this visit */ }
  };
  const t = (en: string) => (lang === "hi" && HI_LABELS[en]) || en;
  const { fontSize, setFontSize } = useFontSize();

  const [allTests, setAllTests] = useState<SavedTest[]>([]);
  const [testsLoading, setTestsLoading] = useState(true);
  const [assignmentsSubTab, setAssignmentsSubTab] = useState<'assignments' | 'worksheet'>('assignments');
  const [selectedBatchForStudents, setSelectedBatchForStudents] = useState<string | null>(null);
  const [downloadingRecentId, setDownloadingRecentId] = useState<string | null>(null);

  // Invite student (from origin/main, where nothing opened it). Kept, with no entry point: there is no backend that
  // sends a student invite (see docs/design-audit/feature-ledger.md). Do not add a button until one exists.
  const [showInviteModal, setShowInviteModal] = useState(false);


  // Keyed on the id (the user object changes on every session refresh). Newest 50 only.
  const userId = user?.id;
  const queryClient = useQueryClient();
  const usageCounts = useTeacherUsageCounts(userId);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setTestsLoading(true);
    supabase
      .from("tests")
      .select("id, exam_title, board, class_grade, subject, status, total_questions, total_marks, created_at, request_payload")
      .eq("teacher_id", userId)
      .or(DELIVERED_TESTS_FILTER)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("[a4ai] test history:", error.message);
          toast.error("Couldn't load your tests. Check your connection and refresh.");
        } else if (data) setAllTests(data as SavedTest[]);
        setTestsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const currentMonthTestsCount = useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    return allTests.filter((t) => {
      if (!t.created_at) return true;
      const d = new Date(t.created_at);
      return !isNaN(d.getTime()) && d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    }).length;
  }, [allTests]);

  useEffect(() => {
    const root = window.document.documentElement;
    if (isDarkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [isDarkMode]);

  const getFirstName = () => displayName?.split(" ")[0] || "Educator";
  // Home greeting (B1): by the device's time, first name from the account name only (never the email)
  const dayPartNow = useDayPart();
  const homeGreeting = useMemo(
    () => greetingLine(user?.user_metadata?.full_name, new Date(), { morning: t("Good morning"), afternoon: t("Good afternoon"), evening: t("Good evening") }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dayPartNow, user?.user_metadata?.full_name, lang],
  );
  const teacherQuote = useDailyQuote(TEACHER_QUOTES);

  // Recent tests: download the paper or its answer key (same call as before, now one handler)
  const downloadRecent = async (test: SavedTest, isAnswerKey: boolean) => {
    setDownloadingRecentId(test.id + (isAnswerKey ? "_key" : "_paper"));
    try {
      const rp = (test.request_payload && typeof test.request_payload === "object" ? test.request_payload : {}) as Record<string, any>;
      await downloadTestDocument({
        test: {
          ...test,
          document_type: isAssignmentDocument(test) ? "assignment" : "test",
          institute_name: rp.institute_name || rp.instituteName || undefined,
          teacher_name: rp.teacher_name || rp.teacherName || undefined,
        },
        format: "pdf",
        isAnswerKey,
        teacherId: user?.id,
      });
    } finally {
      setDownloadingRecentId(null);
    }
  };

  const plan = usePlanUsage();

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
      navigate("/login");
    } catch (error) {
      console.error("Error logging out:", error);
    }
  };

  const NAV_ICON_BY_ID: Record<string, LucideIcon> = {
    dashboard: Home,
    tests: History,
    attendance: CalendarCheck,
    students: Users,
    analytics: LineChart,
    assignments: FileText,
    fees: IndianRupee,
    modules: FolderOpen,
    calendar: CalendarDays,
    section: LayoutGrid,
    "ai-tools": Shapes,
    agent: MessagesSquare,
    costs: IndianRupee,
  };

  const finalNavItems = getTeacherSidebarNavItems({
    isProctor,
    proctorUiEnabled: PROCTOR_UI_ENABLED,
    hasAgentAccess: Boolean(access && access.primary_role !== "none"),
    hasFees: !!access && access.primary_role !== "none" && feesEnabledFor(access.institute_id),
    isPlatformAdmin: isPlatformAdmin(user),
  }).map((item) => ({ ...item, label: t(item.label), Icon: NAV_ICON_BY_ID[item.id] || LayoutGrid }));
  // Teach = accent, Students = blue, Tools = amber (sidebar icon, Home tile and page header share the group colour)
  const NAV_GROUP: Record<string, NavGroup> = {
    dashboard: "teach", tests: "teach", attendance: "teach", assignments: "teach", calendar: "teach",
    students: "students", analytics: "students", fees: "students", section: "students",
    modules: "tools", "ai-tools": "tools", agent: "tools", costs: "tools",
  };
  const shellItems: ShellNavItem[] = finalNavItems.map((i) => ({
    id: i.id, label: i.label, icon: i.Icon, badge: (i as { badge?: string }).badge, group: NAV_GROUP[i.id] ?? "teach",
  }));

  // Sidebar: the dashboard item also resets the URL (drops ?tab=…), as before
  const selectTab = (id: string) => {
    // Cost is a page of its own, not a tab: leave activeTab alone so coming back lands where they were.
    if (id === "costs") { navigate("/admin/costs"); return; }
    if (id === "dashboard") navigate("/dashboard");
    setActiveTab(id);
  };
  const navLabel = finalNavItems.find((i) => i.id === activeTab)?.label;
  const sectionTitle = activeTab === "dashboard" ? (access?.institute_name || t("Home")) : (navLabel ?? t("Home"));
  const initials = (displayName || "T").split(/\s+/).map((w: string) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();

  const topActions = (
    <>
      <div className="hidden w-56 md:block lg:w-64">
        <SearchBar tests={allTests} onNavChange={(tab) => { setActiveTab(tab); }} />
      </div>
      <button
        type="button"
        className={`${topBarIconButton} md:hidden`}
        aria-label={mobileSearchOpen ? "Close search" : "Search tests and tools"}
        aria-expanded={mobileSearchOpen}
        onClick={() => setMobileSearchOpen((v) => !v)}
      >
        {mobileSearchOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
      </button>
      <FontSizeMenu iconClassName="h-4 w-4" className={`${topBarIconButton} hidden h-9 w-9 sm:grid`} />

      <Popover>
        <PopoverTrigger className={topBarIconButton} aria-label="Notifications">
          <Bell className="h-4 w-4" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent>
          <p className="px-2 pb-1 pt-1 text-ds-base font-semibold text-ink">Notifications</p>
          {/* The two items that were here were hard-coded (not real notifications); nothing feeds this panel yet. */}
          <div className="flex flex-col items-center px-2 py-6 text-center">
            <span className="mb-2 grid h-10 w-10 place-items-center rounded-ds-full bg-brand-soft text-brand-strong" aria-hidden="true">
              <Bell className="h-4 w-4" />
            </span>
            <p className="text-ds-base font-medium text-ink">No notifications yet</p>
            <p className="mt-0.5 text-ds-sm text-ink-secondary">Updates about your classes will show here.</p>
          </div>
        </PopoverContent>
      </Popover>

      <Menu>
        <MenuTrigger
          className="flex h-9 items-center gap-2 rounded-ds-sm pl-0.5 pr-1 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:pr-2 [@media(pointer:coarse)]:h-10"
        >
          {/* accessible name = the visible name first, then what the button does (WCAG 2.5.3 label in name) */}
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-ds-full bg-cta text-ds-xs font-semibold text-cta-fg" aria-hidden="true">
            {initials}
          </span>
          <span className="hidden max-w-[8rem] truncate text-ds-base font-medium text-ink lg:block">{displayName}</span>
          <span className="sr-only lg:hidden">{displayName}</span>
          <span className="sr-only">, account menu</span>
          <ChevronDown className="hidden h-4 w-4 text-ink-muted lg:block" aria-hidden="true" />
        </MenuTrigger>
        <MenuContent className="w-64">
          <div className="px-2.5 py-2">
            <p className="truncate text-ds-base font-semibold text-ink">{displayName}</p>
            <p className="truncate text-ds-sm text-ink-muted">{user?.email}</p>
          </div>
          <MenuSeparator />
          <MenuItem onSelect={() => navigate("/settings")}>
            <UserRound aria-hidden="true" /> My profile
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>{t("Language")}</MenuLabel>
          <MenuRadioGroup value={lang} onValueChange={(v) => pickLang(v as "en" | "hi")}>
            <MenuRadioItem value="en">English</MenuRadioItem>
            <MenuRadioItem value="hi" lang="hi">हिंदी</MenuRadioItem>
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuLabel>Appearance</MenuLabel>
          <MenuCheckboxItem checked={isDarkMode} onCheckedChange={(v) => setIsDarkMode(!!v)}>
            <Moon aria-hidden="true" /> Dark mode
          </MenuCheckboxItem>
          <MenuLabel>Colour</MenuLabel>
          <div className="px-2 pb-2" onKeyDown={(e) => e.stopPropagation()}>
            <AccentPicker value={accent} onChange={setAccent} layout="compact" saved={accentSaved} />
          </div>
          <MenuLabel>Text size</MenuLabel>
          <MenuRadioGroup value={fontSize} onValueChange={(v) => setFontSize(v as typeof fontSize)}>
            {FONT_SIZE_OPTIONS.map((opt) => (
              <MenuRadioItem key={opt.value} value={opt.value}>{opt.label}</MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuItem danger onSelect={handleLogout}>
            <LogOut aria-hidden="true" /> Log out
          </MenuItem>
        </MenuContent>
      </Menu>
    </>
  );

  return (
    <AppShell dark={isDarkMode} accent={accent}>
      <style dangerouslySetInnerHTML={{ __html: customStyles }} />

      <Sidebar
        label="Teacher dashboard"
        items={shellItems}
        activeId={activeTab}
        onSelect={selectTab}
        mobileOpen={mobileMenuOpen}
        onMobileOpenChange={setMobileMenuOpen}
        onBrandClick={() => selectTab("dashboard")}
        brandLabel={t("My Dashboard")}
        footer={(collapsed) => <SidebarFooter collapsed={collapsed} plan={plan} onUpgrade={() => navigate("/pricing")} />}
      />

      <AppMain
        topbar={
          <TopBar
            title={sectionTitle}
            context={activeTab === "dashboard" ? undefined : (access?.institute_name || undefined)}
            onMenuClick={() => setMobileMenuOpen(true)}
            menuOpen={mobileMenuOpen}
            actions={topActions}
          >
            {mobileSearchOpen && (
              <div className="border-t border-line-subtle px-3 py-2 md:hidden">
                <SearchBar autoFocus tests={allTests} onNavChange={(tab) => { setActiveTab(tab); setMobileSearchOpen(false); }} />
              </div>
            )}
          </TopBar>
        }
      >
        <AppContent>
            <Suspense fallback={<TabFallback />}>
            {/* ===== DASHBOARD (HOME) ===== */}
            {activeTab === "dashboard" && (
              <TeacherHome
                greeting={homeGreeting}
                quote={teacherQuote}
                tests={allTests}
                testsLoading={testsLoading}
                monthCount={currentMonthTestsCount}
                usageCounts={{ papersCreated: usageCounts.papersCreated, papersChecked: usageCounts.papersChecked }}
                plan={{ planName: plan.planName, meter: plan.meter, isFree: plan.isFree }}
                isAssignment={(test) => isAssignmentDocument(test as SavedTest)}
                downloadingId={downloadingRecentId}
                onDownload={(test, key) => downloadRecent(test as SavedTest, key)}
                onOpenTab={(tab) => setActiveTab(tab)}
                onNavigate={(path) => navigate(path)}
                onOpenWorksheet={() => { setAssignmentsSubTab("worksheet"); setActiveTab("assignments"); }}
                userId={user?.id}
                userEmail={user?.email}
                onSelectBatch={(batchId) => { setSelectedBatchForStudents(batchId); setActiveTab("students"); }}
                lang={lang}
              />
            )}

            {/* ===== STUDENTS TAB ===== */}
            {activeTab === "students" && (
              <div className="space-y-6 sm:space-y-8">
                <InstituteTeacherPanel
                  userId={user?.id}
                  userEmail={user?.email}
                  onSelectBatch={(batchId) => setSelectedBatchForStudents(batchId)}
                />
                <TeacherStudentsTab
                  userId={user?.id}
                  userEmail={user?.email}
                  initialBatchId={selectedBatchForStudents}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                />
              </div>
            )}

            {activeTab === "section" && PROCTOR_UI_ENABLED && (
              <div className="space-y-6 sm:space-y-8">
                <ProctorSectionView />
              </div>
            )}

            {activeTab === "calendar" && <TeacherCalendarTab />}
            {activeTab === "modules" && <ModulesTab />}
            {activeTab === "assignments" && <AssignmentsWithWorksheet initialSubTab={assignmentsSubTab} />}

            {/* ===== ATTENDANCE TAB ===== */}
            {activeTab === "attendance" && (
              <div className="space-y-6 sm:space-y-8">
                <AttendancePage />
              </div>
            )}

            {/* ===== MY TESTS TAB ===== */}
            {activeTab === "tests" && (
              <MyTestsView
                user={user}
                onCreateNew={() => navigate("/dashboard/test-generator")}
                onRecordDeleted={(id) => {
                  setAllTests((prev) => prev.filter((t) => t.id !== id));
                  void queryClient.invalidateQueries({ queryKey: teacherUsageCountsKey(userId) });
                }}
                onRecordCreated={(cloned) => {
                  setAllTests((prev) => [cloned as SavedTest, ...prev]);
                  void queryClient.invalidateQueries({ queryKey: teacherUsageCountsKey(userId) });
                }}
              />
            )}

            {activeTab === "agent" && <AgentWorkspace />}

            {activeTab === "fees" && <TeacherFeesPanel />}

            {/* ===== ANALYTICS TAB ===== */}
            {activeTab === "analytics" && (
              <TeacherAnalyticsTab
                user={user}
                onNavigateTab={(tab) => {
                  if (tab === "dashboard") navigate("/dashboard");
                  setActiveTab(tab);
                }}
              />
            )}

            </Suspense>

            {/* ===== AI TOOLS TAB ===== */}
            {activeTab === "ai-tools" && (
              <div className="space-y-6 sm:space-y-8">
                <div className="glass-panel rounded-[28px] sm:rounded-[40px] p-6 sm:p-10 relative overflow-hidden">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
                    <div>
                      <div className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-black bg-[#F95D6A] text-white shadow-xs mb-3">
                        <Icons.Sparkles className="w-3.5 h-3.5" />
                        AI TEACHING SUPERPOWERS
                      </div>
                      <h2 className="text-2xl sm:text-4xl lg:text-5xl font-black text-slate-900 dark:text-white tracking-tight">
                        Magical AI Teaching Tools
                      </h2>
                      <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-400 font-medium mt-2 max-w-2xl">
                        Scan & auto-grade answer sheets, generate board exam test papers, convert YouTube lectures into live quizzes, and create worksheets in seconds.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
                  {[
                    {
                      Icon: Icons.Sparkles,
                      title: "AI Paper Checker",
                      tagline: "Instant answer sheet & test grading",
                      desc: "Magically scan and auto-grade handwritten student answer sheets & test papers with question-by-question scoring and rubric feedback.",
                      action: () => navigate("/dashboard/test-generator?tab=check"),
                      badge: "MAGICAL AI",
                      badgeClass: "bg-[#F95D6A] text-white",
                      btnLabel: "Check Papers",
                      highlights: ["Handwritten copies supported", "Rubric & step-wise scoring", "Instant student analysis"],
                      highlight: true,
                    },
                    {
                      Icon: Icons.Brain,
                      title: "Test Generator",
                      tagline: "CBSE & State Board papers in < 2 mins",
                      desc: "Pick chapters, set marks spread, and generate balanced test papers from 1 Lakh+ NCERT questions with complete answer keys.",
                      action: () => navigate("/dashboard/test-generator"),
                      badge: "1 LAKH+ NCERT",
                      badgeClass: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20",
                      btnLabel: "Create Test",
                      highlights: ["Bloom's taxonomy spread", "Bilingual English / Hindi", "1-click PDF / DOCX export"],
                      highlight: false,
                    },
                    {
                      Icon: Icons.Youtube,
                      title: "Video to Live Quiz",
                      tagline: "Turn YouTube lessons into quizzes",
                      desc: "Paste any educational YouTube URL. AI extracts concepts, generates timed MCQs, and launches a real-time live contest.",
                      action: () => navigate("/teacher/community-quiz/new"),
                      badge: "POPULAR",
                      badgeClass: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20",
                      btnLabel: "Create Quiz",
                      highlights: ["Automatic video transcripts", "Multiplayer live contest", "Instant leaderboards"],
                      highlight: false,
                    },
                    {
                      Icon: Icons.Grid,
                      title: "Junior Zone",
                      tagline: "Class 1–5 worksheets",
                      desc: "Chapter PDF upload karo aur bachchon ke liye printable worksheet + teacher answer key paao — fill-ups, match, circle, trace & more.",
                      action: () => {
                        setAssignmentsSubTab("worksheet");
                        setActiveTab("assignments");
                      },
                      badge: "CLASS 1–5",
                      badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20",
                      btnLabel: "Open Junior Zone",
                      highlights: ["Class 1–5 age-appropriate", "A4 printable", "Student + answer-key PDF"],
                      highlight: false,
                    },
                    {
                      Icon: Icons.Book,
                      title: "Smart Flashcards",
                      tagline: "High-retention study cards",
                      desc: "Convert lengthy textbook chapters and complex formulas into active-recall digital flashcards for high-retention revision.",
                      action: () => navigate("/dashboard/flashcards"),
                      badge: "ACTIVE RECALL",
                      badgeClass: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20",
                      btnLabel: "Explore Cards",
                      highlights: ["Spaced repetition", "Chapter summaries", "Mobile-friendly revision"],
                      highlight: false,
                    },
                    {
                      Icon: Icons.Search,
                      title: "PYQ Question Bank",
                      tagline: "Past 10-year board questions",
                      desc: "Search, filter, and assign verified Previous Year Questions with official marking rubrics and step-by-step solutions.",
                      action: () => navigate("/practice"),
                      badge: "EXAM BANK",
                      badgeClass: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20",
                      btnLabel: "Browse PYQs",
                      highlights: ["CBSE past 10 years", "Chapter-wise breakdown", "Marking scheme included"],
                      highlight: false,
                    },
                  ].map((tool, i) => {
                    const ToolIcon = tool.Icon;
                    return (
                      <div
                        key={i}
                        onClick={tool.action}
                        className={`glass-panel p-6 sm:p-8 rounded-[28px] sm:rounded-[36px] flex flex-col justify-between transition-all duration-300 relative overflow-hidden group cursor-pointer hover:shadow-2xl ${
                          tool.highlight
                            ? "border-amber-400/60 ring-1 ring-amber-400/20 bg-amber-500/[0.03] dark:bg-amber-500/[0.08]"
                            : "hover:border-blue-500/40"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-5">
                            <div
                              className="w-12 h-12 rounded-[18px] inset-pill border-none flex items-center justify-center shrink-0 transition-transform"
                              style={{ color: "var(--theme-start)" }}
                            >
                              <ToolIcon className="w-6 h-6" />
                            </div>
                            {tool.badge && (
                              <span className={`text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full shadow-xs ${tool.badgeClass}`}>
                                {tool.badge}
                              </span>
                            )}
                          </div>

                          <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                            {tool.title}
                          </h3>
                          <p className="text-xs font-bold text-blue-600 dark:text-blue-400 mt-1 mb-3">
                            {tool.tagline}
                          </p>
                          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 font-medium leading-relaxed mb-6">
                            {tool.desc}
                          </p>

                          <div className="space-y-2 mb-6">
                            {tool.highlights.map((h, hIdx) => (
                              <div key={hIdx} className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                                <Icons.Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                <span>{h}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="pt-4 border-t border-slate-100 dark:border-white/5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              tool.action();
                            }}
                            className={`w-full flex items-center justify-center gap-2 px-5 py-3 rounded-[20px] text-xs sm:text-sm font-bold transition-all shadow-sm group-hover:shadow-md cursor-pointer ${
                              tool.highlight
                                ? "bg-[#F95D6A] text-white hover:brightness-110"
                                : "bg-slate-900 dark:bg-white dark:text-slate-900 text-white hover:bg-blue-600 dark:hover:bg-blue-500 dark:hover:text-white"
                            }`}
                          >
                            <span>{tool.btnLabel}</span>
                            <Icons.ChevronRight className="w-4 h-4 transition-transform" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
        </AppContent>
      </AppMain>

      {/* ── 5-Slot Mobile Bottom Navigation Dock (matches institute) ── */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#171D2B]/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800/80 px-2 py-1.5 flex items-center justify-around lg:hidden shadow-[0_-4px_20px_rgba(0,0,0,0.05)]"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <button
          type="button"
          onClick={() => selectTab("dashboard")}
          className={`flex flex-1 flex-col items-center justify-center py-1 transition-colors min-w-0 ${
            activeTab === "dashboard" ? "text-brand-strong font-bold" : "text-slate-400 hover:text-slate-600"
          }`}
        >
          <Home className="h-5 w-5" aria-hidden="true" />
          <span className="text-[10px] mt-1 font-medium truncate">{t("Home")}</span>
        </button>

        <button
          type="button"
          onClick={() => selectTab("students")}
          className={`flex flex-1 flex-col items-center justify-center py-1 transition-colors min-w-0 ${
            activeTab === "students" ? "text-brand-strong font-bold" : "text-slate-400 hover:text-slate-600"
          }`}
        >
          <Users className="h-5 w-5" aria-hidden="true" />
          <span className="text-[10px] mt-1 font-medium truncate">{t("Students")}</span>
        </button>

        {/* Center dock pedestal — the FloatingMic orb sits above this slot */}
        <div
          className="flex flex-1 flex-col items-center justify-end h-12 pointer-events-none"
          aria-hidden="true"
        >
          <span className="text-[10px] font-bold tracking-tight text-[#8B35E8] mt-auto pb-0.5">
            Ask a4ai
          </span>
        </div>

        <button
          type="button"
          onClick={() => selectTab("analytics")}
          className={`flex flex-1 flex-col items-center justify-center py-1 transition-colors min-w-0 ${
            activeTab === "analytics" ? "text-brand-strong font-bold" : "text-slate-400 hover:text-slate-600"
          }`}
        >
          <LineChart className="h-5 w-5" aria-hidden="true" />
          <span className="text-[10px] mt-1 font-medium truncate">{t("Performance")}</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-1 flex-col items-center justify-center py-1 text-slate-400 hover:text-slate-600 transition-colors min-w-0"
        >
          <Shapes className="h-5 w-5" aria-hidden="true" />
          <span className="text-[10px] mt-1 font-medium truncate">More</span>
        </button>
      </nav>

      {/* not reachable from the UI — see showInviteModal above */}
      <InviteStudentModal open={showInviteModal} onOpenChange={setShowInviteModal} />
    </AppShell>
  );
}

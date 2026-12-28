export interface TeacherSidebarNavItem {
  id: string;
  label: string;
  color: string;
}

export function getTeacherSidebarNavItems(opts: {
  isProctor: boolean;
  proctorUiEnabled: boolean;
  hasAgentAccess: boolean;
  /** fee recording + own classes' dues (feesEnabledFor the teacher's institute) */
  hasFees?: boolean;
  /** a4ai's own cost page. Comes from app_metadata, which a teacher cannot write (lib/platformAdmin.ts). */
  isPlatformAdmin?: boolean;
}): TeacherSidebarNavItem[] {
  return [
    { id: "dashboard", label: "Dashboard", color: "text-blue-500" },
    { id: "tests", label: "My Tests", color: "text-rose-500" },
    { id: "attendance", label: "Attendance", color: "text-violet-500" },
    { id: "students", label: "Students", color: "text-orange-500" },
    { id: "analytics", label: "Analytics", color: "text-emerald-500" },
    { id: "assignments", label: "Assignments", color: "text-sky-500" },
    ...(opts.hasFees ? [{ id: "fees", label: "Fees", color: "text-emerald-600" }] : []),
    { id: "modules", label: "Modules", color: "text-purple-500" },
    { id: "calendar", label: "Calendar", color: "text-indigo-500" },
    ...(opts.isProctor && opts.proctorUiEnabled
      ? [{ id: "section", label: "My Section", color: "text-teal-500" }]
      : []),
    { id: "ai-tools", label: "AI Tools", color: "text-amber-500" },
    ...(opts.hasAgentAccess
      ? [{ id: "agent", label: "a4ai Agent", color: "text-violet-500" }]
      : []),
    // Last on purpose: it is not a teaching tool, and it must not push the teacher's own items down.
    ...(opts.isPlatformAdmin
      ? [{ id: "costs", label: "Cost", color: "text-slate-500" }]
      : []),
  ];
}

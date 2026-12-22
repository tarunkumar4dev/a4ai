// Where a signed-in user lands. Institute staff → get_my_access().home_route (the server decides).
// No institute membership (primary_role 'none') → the role they picked at signup (user_metadata.role).
// That role is UX only (the user can change it); RLS / backend JWT checks guard the data.
import type { AccessData } from "@/context/AccessProvider";
import { effectiveHomeRoute } from "@/config/features";
import { supabase } from "@/lib/supabaseClient";
import { takeRedirectAfterLogin } from "@/lib/authHelpers";
import type { NavigateFunction } from "react-router-dom";

type AccessLike = Pick<AccessData, "primary_role" | "home_route"> | null | undefined;

export function resolveHomeRoute(access: AccessLike, signupRole: string | null | undefined): string {
  // /hod → /dashboard while the HOD UI is switched off (src/config/features.ts)
  if (access && access.primary_role !== "none") return effectiveHomeRoute(access.home_route);
  const role = (signupRole || "").toLowerCase().trim();
  if (role === "student") return "/student/dashboard";
  // signed up as an institute but has none yet: /institute lets them create it (RoleRoute allowNewInstituteOwner)
  if (role === "institute") return "/institute";
  return "/dashboard";
}

/**
 * Role the a4ai Agent (launcher, floating mic, agent tab) runs as; null = hidden. Same rule as resolveHomeRoute:
 * a teacher or institute owner without an institute membership ('none') keeps the agent; a student never gets it.
 * null while access is still loading, so a student doesn't see the mic for a moment.
 */
export function agentRole(access: AccessLike, signupRole: string | null | undefined): string | null {
  if (!access) return null;
  if (access.primary_role !== "none") return access.primary_role;
  const role = (signupRole || "").toLowerCase().trim();
  if (role === "student") return null;
  return role === "institute" ? "institute" : "teacher";
}

/** A signed-up student with no institute role: never the teacher dashboard. */
export const isStudentOnly = (access: AccessLike, signupRole: string | null | undefined) =>
  !!access && access.primary_role === "none" && (signupRole || "").toLowerCase().trim() === "student";

/**
 * Single entry point for every post-auth redirect. Checks for a stored "go back" path first,
 * then calls get_my_access + resolveHomeRoute. Every login / signup / callback / gate MUST use this.
 */
export async function redirectToHome(navigate: NavigateFunction, signupRole: string | null | undefined): Promise<void> {
  const back = takeRedirectAfterLogin();
  if (back) { navigate(back, { replace: true }); return; }
  try {
    const { data } = await supabase.rpc("get_my_access");
    navigate(resolveHomeRoute(data?.[0], signupRole), { replace: true });
  } catch {
    navigate(resolveHomeRoute(null, signupRole), { replace: true });
  }
}

// Where a signed-in user lands, and whether they are staff or a student.
// get_my_access().staff_access (72: the a4ai team's teacher list) decides: on the list = teacher / institute, everyone else
// is a student, whatever role their account carries. Before 72 is applied the column is missing (undefined) and the role
// picked at signup (user_metadata.role) is used as before. UX only: RLS, RPCs and the backend guard the data.
import type { AccessData } from "@/context/AccessProvider";
import { effectiveHomeRoute } from "@/config/features";

type AccessLike = Pick<AccessData, "primary_role" | "home_route" | "staff_access"> | null | undefined;

/** On the teacher list? undefined = not known (access not loaded yet, or 72 not applied). */
export function isListedStaff(access: AccessLike): boolean | undefined {
  if (!access?.staff_access) return undefined;
  return access.staff_access === "teacher" || access.staff_access === "institute";
}

/** "student" | "teacher" | "institute" — use this, never user_metadata.role on its own. */
export function effectiveRole(access: AccessLike, signupRole: string | null | undefined): string {
  const listed = isListedStaff(access);
  if (listed === false) return "student";
  if (listed) return access!.staff_access!;
  return (signupRole || "teacher").toLowerCase().trim();
}

export function resolveHomeRoute(access: AccessLike, signupRole: string | null | undefined): string {
  const role = effectiveRole(access, signupRole);
  if (isListedStaff(access) === false) return "/student/dashboard";
  // /hod → /dashboard while the HOD UI is switched off (src/config/features.ts)
  if (access && access.primary_role !== "none") return effectiveHomeRoute(access.home_route);
  if (role === "student") return "/student/dashboard";
  // an institute account that has none yet: /institute lets them create it (RoleRoute allowNewInstituteOwner)
  if (role === "institute") return "/institute";
  return "/dashboard";
}

/** A student: never the teacher dashboard or the teacher tools. */
export const isStudentOnly = (access: AccessLike, signupRole: string | null | undefined) =>
  !!access && (isListedStaff(access) === false || (access.primary_role === "none" && effectiveRole(access, signupRole) === "student"));

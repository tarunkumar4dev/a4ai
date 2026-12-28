// src/lib/platformAdmin.ts — who is an a4ai platform admin (the cost page and its nav item).
//
// The flag lives in Supabase app_metadata, which only the service key can write: a signed-in user cannot grant it to
// themselves by editing their profile or their user_metadata. It is the SAME flag the backend checks before it answers
// GET /api/v1/admin/costs (app/api/v1/endpoints/admin_costs.py), so the page can never show more than the backend agrees
// to send. Reading it in the browser decides what is VISIBLE; the backend still decides what is READABLE.
//
// Known gap, deliberate: the backend also lets `profiles.role = 'admin'` through, and that row is not in the session, so
// such an account would pass the API but see no nav item and be bounced from the route. Nobody holds that today; grant
// platform admin through app_metadata and the two agree.
import type { User } from "@supabase/supabase-js";

type HasAppMetadata = { app_metadata?: User["app_metadata"] | null } | null | undefined;

/** Mirrors the backend's app_metadata test: platform_admin === true, or role === "admin". */
export function isPlatformAdmin(user: HasAppMetadata): boolean {
  const meta = (user?.app_metadata ?? undefined) as Record<string, unknown> | undefined;
  if (!meta) return false;
  return meta.platform_admin === true || meta.role === "admin";
}

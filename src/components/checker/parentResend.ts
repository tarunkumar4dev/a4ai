// "Send again" state of a copy's parent link (migration 70). Kept out of parentCopy.ts so the leaderboard can show it
// without pulling in the PDF builder.
import type { CheckSheet } from "./copyCheckerApi";

/** "Marks changed, send again" when the parent's link to this copy was taken back after a change (migration 70):
 *  the parent's old link no longer opens, so the copy has to be sent again. null when nothing is owed. */
export function resendNote(sheet: Pick<CheckSheet, "parent_link_revoked_at" | "parent_link_revoked_reason">): string | null {
  if (!sheet.parent_link_revoked_at) return null;
  return sheet.parent_link_revoked_reason === "student" ? "Name changed, send again" : "Marks changed, send again";
}

/** Said once, right after the change that took the parent's link back. */
export const RESEND_TOAST = "The link sent to the parent no longer opens. Send this copy again from Send to parents.";

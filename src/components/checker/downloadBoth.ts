// src/components/checker/downloadBoth.ts
// Visibility rule for the "Download both" / "Send both to parents" items in a checked student's ⋯ menu.
// Kept pure (no React) so it can be unit-tested. See CheckSessionView.studentActions for the wiring.

import { DOWNLOAD_BOTH_ENABLED } from "@/config/features";

/** Tooltip on the disabled "Send both to parents" item — no function sends BOTH report + checked copy yet. */
export const SEND_BOTH_TOOLTIP = "Coming soon";

/**
 * Show the two extra items only when:
 *  - the build flag VITE_DOWNLOAD_BOTH is on,
 *  - the whole check is in Advanced mode (report_level === "advanced"; an Upgrade to Advanced flips this, so an
 *    upgraded check gets the items automatically), and
 *  - the student's copy is actually checked (so there is a report and a checked copy to act on).
 * report_level is a property of the session/check, so it is the same for every student in that check.
 */
export function showBothActions(reportLevel: string | null | undefined, done: boolean,
                                enabled: boolean = DOWNLOAD_BOTH_ENABLED): boolean {
  return enabled && reportLevel === "advanced" && done;
}

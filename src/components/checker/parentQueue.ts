// The "Send to all" queue of the parents dialog: which copies are next, which are skipped and why, and what the
// bottom bar says. Pure functions, so they can be tested. The queue only ever OPENS one WhatsApp chat per tap from
// the teacher's own WhatsApp; nothing here sends anything, and the words are "Opened", never "Sent".

export interface QueueRow {
  sheet: { id: string; student_name: string };
  /** why this copy cannot be sent now (no number, name mismatch, stale key, no score …), else null */
  issue: string | null;
  /** the 10-digit parent number to use, if any */
  phone?: string | null;
  /** this chat was already opened for exactly these marks and this number */
  done: boolean;
  /** "Marks changed, send again" / "Name changed, send again": the parent's link was taken back (migration 70) */
  resend: string | null;
  key: string;
}

export interface Skipped { id: string; name: string; reason: string }

/**
 * pending: in list order, every copy that can go now and has not been opened — including copies the parent was already
 * sent once but whose link was taken back after a change ("send again"), even when the old chat counts as opened.
 * A copy that failed this session (`deferred`) moves to the end, so one bad copy never blocks the rest.
 * skipped: the copies that cannot go, with the reason, for the list under the bar.
 */
export function buildQueue<T extends QueueRow>(rows: T[], deferred: ReadonlySet<string> = new Set()): { pending: T[]; skipped: Skipped[] } {
  const owed = (r: T) => !r.done || !!r.resend;
  const ready = rows.filter(r => !r.issue && !!r.phone && owed(r));
  const pending = [...ready.filter(r => !deferred.has(r.sheet.id)), ...ready.filter(r => deferred.has(r.sheet.id))];
  const skipped = rows.filter(r => (r.issue || !r.phone) && owed(r))
    .map(r => ({ id: r.sheet.id, name: r.sheet.student_name, reason: r.issue || "Enter the parent's mobile number." }));
  return { pending, skipped };
}

/** The big button under the list. `started` = a chat was already opened from this bar in this session. */
export function barLabel(pendingCount: number, started: boolean, nextName?: string): string {
  if (pendingCount === 0) return started ? "All chats opened ✓" : "Nothing to send";
  return started && nextName ? `Next: ${nextName} · ${pendingCount} left →` : `Send to all (${pendingCount}) →`;
}

/** A prepared PDF and link is only used while it is this fresh: after that the marks may have changed under it. */
export const PREFETCH_TTL_MS = 5 * 60_000;
export const prefetchFresh = (at: number, now = Date.now()) => now - at < PREFETCH_TTL_MS;

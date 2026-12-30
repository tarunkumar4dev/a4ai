// src/components/checker/queueNotice.ts
// "Check N uploaded" calls enqueue_check_sheets, which silently skips a copy that has no page photos and answers
// {"queued": 0} instead of an error. This turns that count into a sentence for the teacher (null = all went through).

export function notQueuedNotice(asked: number, queued: number): string | null {
  if (asked <= 0 || typeof queued !== "number" || !Number.isFinite(queued) || queued >= asked) return null;
  const skipped = asked - queued;
  const copies = (n: number) => `${n} ${n === 1 ? "copy" : "copies"}`;
  if (queued <= 0) {
    return asked === 1
      ? "Nothing was sent for checking: this copy has no page photos yet. Add its photos first, then check it."
      : `Nothing was sent for checking: these ${copies(asked)} have no page photos yet. Add the photos of each copy first, then check them.`;
  }
  return `${copies(queued)} sent for checking. ${copies(skipped)} ${skipped === 1 ? "was" : "were"} left out because there are no page photos yet.`;
}

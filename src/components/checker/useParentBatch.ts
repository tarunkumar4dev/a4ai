import { useEffect, useRef, useState } from "react";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import { storeParentPdf } from "./parentCopy";

export const BATCH_SIZE = 5;
type Item = { key: string; sheet: CheckSheet };

export function useParentBatch(session: CheckSession, teacherId: string) {
  const [batch, setBatch] = useState<string[] | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [failed, setFailed] = useState(new Set<string>());
  const current = useRef<AbortController | null>(null);

  useEffect(() => () => { current.current?.abort(); current.current = null; }, []);

  function leave() {
    current.current?.abort();
    current.current = null;
    setPreparing(null);
    setBatch(null);
    setFailed(new Set());
  }

  // One large PDF at a time on mobile. A failed file can be retried via the
  // normal WhatsApp button without holding up the rest of the batch.
  async function start(items: Item[]) {
    if (current.current || !items.length || items.length > BATCH_SIZE) return;
    setBatch(items.map(item => item.key));
    setFailed(new Set());
    for (const { key, sheet } of items) {
      const controller = new AbortController();
      current.current = controller;
      setPreparing(key);
      const timer = window.setTimeout(() => controller.abort(), 120_000);
      try {
        await storeParentPdf(session, sheet, teacherId, controller.signal);
      } catch {
        if (current.current === controller) setFailed(previous => new Set(previous).add(key));
      } finally {
        clearTimeout(timer);
      }
      if (current.current !== controller) return;
    }
    current.current = null;
    setPreparing(null);
  }

  return { batch, preparing, failed, start, leave };
}

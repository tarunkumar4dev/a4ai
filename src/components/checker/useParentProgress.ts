import { useEffect, useState } from "react";

export type ParentStatus = "opened" | "sent";

// The input includes the teacher, test, result and normalized recipient. Store
// only an opaque fingerprint and status. Read progress before enabling the chat button.
async function storageKey(key: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return "a4ai:parent-chat:" + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

type Row = { key: string; phone: string | null };

export function useParentProgress(rows: Row[], memory: Map<string, ParentStatus>, fileMode: boolean) {
  const [keys, setKeys] = useState(new Map<string, string>());
  const [progress, setProgress] = useState(() => new Map(memory));
  const [temporary, setTemporary] = useState(false);

  useEffect(() => {
    if (fileMode || temporary) return; // native file sharing has no known destination
    const missing = rows.filter(r => r.phone && !keys.has(r.key));
    if (!missing.length) return;
    let closed = false;
    const load = async () => {
      const entries = await Promise.all(missing.map(async ({ key }) => [key, await storageKey(key)] as const));
      if (closed) return;
      for (const [key, id] of entries) {
        const value = localStorage.getItem(id);
        if (value === "sent" || value === "opened") memory.set(key, value);
      }
      setKeys(new Map([...keys, ...entries]));
      setProgress(new Map(memory));
    };
    load().catch(() => { if (!closed) setTemporary(true); });
    return () => { closed = true; };
  }, [rows, memory, fileMode, keys, temporary]);

  function record(key: string, status: ParentStatus | null) {
    if (status) memory.set(key, status);
    else memory.delete(key);
    setProgress(new Map(memory));
    const id = keys.get(key);
    if (!id || temporary) return;
    try {
      if (status) localStorage.setItem(id, status);
      else localStorage.removeItem(id);
    } catch {
      setTemporary(true);
    }
  }

  const loaded = (key: string) => fileMode || temporary || keys.has(key);
  return { progress, record, temporary, loaded };
}

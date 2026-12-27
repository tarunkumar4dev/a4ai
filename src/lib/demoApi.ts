// Calls to the book-demo Edge Function (supabase/functions/book-demo).
const BASE = ((import.meta.env.VITE_SUPABASE_FUNCTIONS_URL as string) || `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`).replace(/\/$/, "");

export { TEAM_EMAIL, TEAM_PHONE } from "../../supabase/functions/book-demo/rules";

/** Start times already booked. Empty when the check fails: the server still refuses a booked time. */
export async function fetchTaken(): Promise<string[]> {
  try {
    const res = await fetch(`${BASE}/book-demo`, { signal: AbortSignal.timeout(10_000) });
    const data = await res.json();
    return res.ok && Array.isArray(data?.taken) ? data.taken : [];
  } catch { return []; }
}

export type DemoRequest = {
  slot_at: string | null; topics: string[]; name: string; email: string; phone: string; organization: string;
  organization_type: string; student_count: string; message: string; website: string;
};
export type DemoResult = { ok: true; mailed: boolean; confirmed: boolean } | { ok: false; taken: boolean; error: string };

export async function bookDemo(body: DemoRequest): Promise<DemoResult> {
  const failed = "We couldn't save your booking. Check your internet and try again.";
  try {
    const res = await fetch(`${BASE}/book-demo`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok === true) return { ok: true, mailed: data.mailed === true, confirmed: data.confirmed === true };
    return { ok: false, taken: data?.code === "taken", error: (typeof data?.error === "string" && data.error) || failed };
  } catch { return { ok: false, taken: false, error: failed }; }
}

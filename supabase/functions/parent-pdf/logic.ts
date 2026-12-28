// The /p/<token> page asks here for a short-lived URL of a permanent parent link (migration 75). Pure, so it is
// testable without a database: index.ts supplies the lookup and the signer.

export const SIGNED_SECONDS = 60;
export const TOKEN = /^[\w-]{22}$/;
export const PDF_PATH = /^[\w-]+\/[\w-]+\/[\w-]+\/rendered\/parent_[a-f0-9]{64}\.pdf$/;

export type Deps = {
  /** The stored file of a live link that keeps no signed URL of its own, or null. */
  find: (token: string) => Promise<string | null>;
  /** A signed download URL valid for `seconds`, or null when the file is gone. */
  sign: (path: string, seconds: number) => Promise<string | null>;
};

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: HEADERS });

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const body = await req.json().catch(() => null) as { token?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  if (!TOKEN.test(token)) return reply(404, { error: "not_found" });
  try {
    const path = await deps.find(token);
    if (!path || !PDF_PATH.test(path)) return reply(404, { error: "not_found" });
    const url = await deps.sign(path, SIGNED_SECONDS);
    return url ? reply(200, { url }) : reply(404, { error: "not_found" });
  } catch (e) {
    console.error("parent-pdf failed:", e instanceof Error ? e.message : "unknown"); // never log the token
    return reply(503, { error: "unavailable" });
  }
}

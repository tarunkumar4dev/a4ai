// Standalone page without analytics. A WhatsApp link preview never fetches the PDF.
import { portalSupabase } from "@/lib/supabasePortalClient";

const token = location.pathname.match(/^\/p\/([\w-]{22})$/)?.[1];
const button = document.querySelector("button")!;
const message = document.querySelector("p")!;
function gone() {
  message.textContent = "This link is invalid or expired. Ask your teacher for a fresh link.";
  button.hidden = true;
}

function storedUrl(path: string, signature: string) {
  const url = new URL("/storage/v1/object/sign/answer-sheets/" + path, import.meta.env.VITE_SUPABASE_URL);
  url.searchParams.set("token", signature);
  url.searchParams.set("download", "checked-answer-sheet.pdf");
  return url.href;
}

/** null = the link is gone; throws when it could not be checked. */
async function freshUrl(): Promise<string | null> {
  const res = await fetch(new URL("/functions/v1/parent-pdf", import.meta.env.VITE_SUPABASE_URL), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) {
    const body = await res.json().catch(() => null);
    if (body?.error === "not_found") return null; // any other 404 = the function itself is missing
  }
  if (!res.ok) throw new Error("HTTP " + res.status);
  return (await res.json()).url;
}

button.onclick = async () => {
  button.disabled = true;
  message.textContent = "Checking the link…";
  try {
    const { data, error } = await portalSupabase.rpc("resolve_parent_pdf_link", { p_token: token || "" })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    if (!data || !/^[\w-]+\/[\w-]+\/[\w-]+\/rendered\/parent_[a-f0-9]{64}\.pdf$/.test(data.path)) return gone();
    // A link made before migration 75 carries its own signed URL; a newer one gets a short-lived URL per tap.
    const href = data.signature ? storedUrl(data.path, data.signature) : await freshUrl();
    if (!href) return gone();
    message.textContent = "If the download doesn’t start, tap below to retry.";
    location.assign(href);
  } catch {
    message.textContent = "Couldn’t open the PDF. Check your connection and try again.";
  } finally {
    button.disabled = false;
  }
};

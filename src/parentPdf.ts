// Standalone page without analytics. A WhatsApp link preview never fetches the PDF.
import { portalSupabase } from "@/lib/supabasePortalClient";

const token = location.pathname.match(/^\/p\/([\w-]{22})$/)?.[1];
const button = document.querySelector("button")!;
const message = document.querySelector("p")!;
button.onclick = async () => {
  button.disabled = true;
  message.textContent = "Checking the link…";
  try {
    const { data, error } = await portalSupabase.rpc("resolve_parent_pdf_link", { p_token: token || "" })
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    if (!data?.signature || !/^[\w-]+\/[\w-]+\/[\w-]+\/rendered\/parent_[a-f0-9]{64}\.pdf$/.test(data.path)) {
      message.textContent = "This link is invalid or expired. Ask your teacher for a fresh link.";
      button.hidden = true;
      return;
    }
    const url = new URL("/storage/v1/object/sign/answer-sheets/" + data.path, import.meta.env.VITE_SUPABASE_URL);
    url.searchParams.set("token", data.signature);
    url.searchParams.set("download", "checked-answer-sheet.pdf");
    message.textContent = "If the download doesn’t start, tap below to retry.";
    location.assign(url.href);
  } catch {
    message.textContent = "Couldn’t open the PDF. Check your connection and try again.";
  } finally {
    button.disabled = false;
  }
};

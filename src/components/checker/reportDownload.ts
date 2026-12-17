// How a teacher's own download of a report or marked copy reaches their device.
//
// The browser already holds the finished PDF, so it saves it directly. It used to upload it to storage and
// download it again through a signed link, which was most of the wait on a phone connection: 49 of 59 s for
// a heavy 10-page advanced report on simulated 4G.
//
// The old route is still here, unchanged, for the places a direct save does not work: the Android WebView
// app and in-app browsers cannot save a blob: URL. A save that fails that way usually fails SILENTLY —
// the click does nothing and reports nothing — so there are three nets:
//   1. a browser known not to manage it goes straight to the link;
//   2. a direct save that throws falls back to the link;
//   3. the "Download started" message offers "Didn't get it?", which sends the same file by link and
//      remembers that for this device.
//
// Only the teacher's own download comes through here. The parent's PDF link and WhatsApp copy are made in
// parentCopy.ts and are not affected.

import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { isInAppBrowser } from "@/lib/authHelpers";
import { BUCKET } from "./copyCheckerApi";
import { humanError } from "./checkerFetch";

/** Where the link route stores the file: <teacher>/<session>/<sheet>/rendered/<kind>_<time>.pdf */
export type DownloadTarget = { sessionId: string; sheetId: string; kind: "marked" | "report"; fileName: string };

export type Delivery = { via: "link" } | { via: "direct"; byLink: () => Promise<void> };

const PREFER_LINK = "a4ai.pdfByLink";
const PREFER_DAYS = 30;                 // long enough not to nag, short enough to undo a mistaken tap

export function canSaveDirectly(): boolean {
  if (typeof URL.createObjectURL !== "function" || !("download" in document.createElement("a"))) return false;
  const ua = navigator.userAgent || "";
  if (isInAppBrowser()) return false;                                      // WhatsApp, Instagram …, "; wv)"
  if (/Android.*Version\/\d+\.\d+.*Chrome\//.test(ua)) return false;        // older Android WebViews
  if (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua)) return false;    // iOS web views
  return true;
}

function linkPreferred(): boolean {
  try {
    const at = Number(localStorage.getItem(PREFER_LINK));
    return at > 0 && Date.now() - at < PREFER_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/** Hand the file to the browser's own downloader. Throws if the browser refuses outright. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);      // revoking at once can cancel the save
  }
}

/** Store the file next to the copy and open it through an https signed URL with a download filename. */
export async function downloadByLink(blob: Blob, t: DownloadTarget): Promise<void> {
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  if (!uid) throw new Error("Please log in again.");
  const folder = `${uid}/${t.sessionId}/${t.sheetId}/rendered`;
  const path = `${folder}/${t.kind}_${Date.now()}.pdf`;
  const store = supabase.storage.from(BUCKET);
  const { error } = await store.upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(error.message);
  // keep only the newest file of this kind for this copy (the other kind and the parent's copy are left alone)
  const { data: old } = await store.list(folder);
  const mine = new RegExp(`/${t.kind}_\\d+\\.pdf$`);
  const stale = (old || []).map(f => `${folder}/${f.name}`).filter(p => p !== path && mine.test(p));
  if (stale.length) await store.remove(stale);
  const { data: signed, error: signError } = await store.createSignedUrl(path, 600, { download: t.fileName });
  if (signError || !signed?.signedUrl) throw new Error(signError?.message || "Could not create the download link.");
  window.location.assign(signed.signedUrl);
}

export async function deliverPdf(blob: Blob, target: DownloadTarget): Promise<Delivery> {
  if (!linkPreferred() && canSaveDirectly()) {
    try {
      saveBlob(blob, target.fileName);
      return {
        via: "direct",
        byLink: async () => {
          try { localStorage.setItem(PREFER_LINK, String(Date.now())); } catch { /* asked again next time */ }
          await downloadByLink(blob, target);
        },
      };
    } catch {
      // fall through: the link route does not depend on the browser saving a blob
    }
  }
  await downloadByLink(blob, target);
  return { via: "link" };
}

/** "Download started" (or `warning`), with a way out when the file never arrives. */
export function announceDownload(delivery: Delivery, o: { id?: string | number; warning?: string | null } = {}): void {
  const retry = delivery.via === "direct"
    ? {
        label: "Didn't get it?",
        onClick: () => {
          delivery.byLink().catch(e => toast.error(`Download failed: ${humanError(e)}`));
        },
      }
    : undefined;
  const show = o.warning ? toast.warning : toast.success;
  show(o.warning || "Download started", { id: o.id, action: retry, duration: o.warning || retry ? 9000 : undefined });
}

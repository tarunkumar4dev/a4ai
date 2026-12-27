// How a teacher's own download of a report or marked copy reaches their device.
//
// The browser already holds the finished PDF, so it saves it directly. It used to upload it to storage and
// download it again through a signed link, which was most of the wait on a phone connection: 49 of 59 s for
// a heavy 10-page advanced report on simulated 4G.
//
// The signed link is still used where a direct save does not work: the Android WebView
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
import { createGate } from "@/lib/uploadPool";
import { isInAppBrowser } from "@/lib/authHelpers";
import { BUCKET, type CheckSession, type CheckSheet } from "./copyCheckerApi";
import { humanError } from "./checkerFetch";

/** Where the link route stores the file: <teacher>/<session>/<sheet>/rendered/<kind>_<time>.pdf */
export type DownloadTarget = { sessionId: string; sheetId: string; kind: "marked" | "report"; fileName: string };

export type Delivery = { via: "link" } | { via: "direct"; byLink: () => Promise<void> };

/** Owned by one open check for one teacher. No PDFs in persistent storage or shared with parent exports.
 * Serialize large renders so clicks on different students don't allocate several reports' worth of canvases. */
export class TeacherDownloads {
  private last?: { key: string; blob: Blob };
  private expiry?: ReturnType<typeof setTimeout>;
  private pending = new Map<string, Promise<Delivery>>();
  private gate = createGate(1);

  constructor(private readonly teacherId: string | undefined, private readonly sessionId: string) {}

  save(session: CheckSession, sheet: CheckSheet, blind: boolean, target: DownloadTarget,
       build: () => Promise<Blob>, report?: { solutions: unknown; advice: unknown; average: unknown }): Promise<Delivery> {
    // URLs rotate. The same storage path can also acquire new pixels after a recheck.
    // Key on the grading revision and the actual content, including any in-view edits.
    const key = JSON.stringify([
      target, blind, session.title, session.subject, session.class_grade, session.rubric, session.total_marks,
      sheet.student_id, sheet.student_name, sheet.roll_no, sheet.status, sheet.checked_at, sheet.updated_at,
      sheet.pages, sheet.ai_result, sheet.ai_marks, sheet.max_marks, sheet.final_marks, sheet.grace_marks,
      report, report && new Date().toDateString(),
    ]);
    const running = this.pending.get(key);
    if (running) return running;
    const job = this.gate.run(async () => {
      const blob = this.last?.key === key ? this.last.blob : await build();
      // The account may have changed while a report was being generated.
      const { data } = await supabase.auth.getSession();
      if (!this.teacherId || data.session?.user.id !== this.teacherId || session.id !== this.sessionId) {
        throw new Error("Reopen this check and try again.");
      }
      if (this.last?.key !== key) {
        this.last = { key, blob };
        clearTimeout(this.expiry);
        this.expiry = setTimeout(() => { this.last = undefined; }, 120_000);
      }
      return deliverPdf(blob, target);
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }
}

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

// Only an identical in-memory PDF can reuse an upload. Always sign again as the current user.
const uploaded = new WeakMap<Blob, string>();

/** Store the file next to the copy and open it through an https signed URL with a download filename. */
export async function downloadByLink(blob: Blob, t: DownloadTarget): Promise<void> {
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  if (!uid) throw new Error("Please log in again.");
  const folder = `${uid}/${t.sessionId}/${t.sheetId}/rendered`;
  const prefix = `${folder}/${t.kind}_`;
  const store = supabase.storage.from(BUCKET);
  const previous = uploaded.get(blob);
  if (previous?.startsWith(prefix)) {
    const { data } = await store.createSignedUrl(previous, 600, { download: t.fileName });
    if (data?.signedUrl) {
      window.location.assign(data.signedUrl);
      return;
    }
    // Another tab may already have replaced the file.
  }
  const timestamp = Date.now();
  const path = `${prefix}${timestamp}.pdf`;
  const { error } = await store.upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(error.message);
  uploaded.set(blob, path);
  const { data: signed, error: signError } = await store.createSignedUrl(path, 600, { download: t.fileName });
  if (signError || !signed?.signedUrl) throw new Error(signError?.message || "Could not create the download link.");

  // Folder maintenance must never delay or block the download. Leave newer renders, other kinds
  // and parent links alone even if another tab is exporting the same copy.
  void store.list(folder).then(async ({ data }) => {
    const mine = new RegExp(`^${t.kind}_(\\d+)\\.pdf$`);
    const stale = (data ?? []).filter(f => Number(mine.exec(f.name)?.[1]) < timestamp);
    if (stale.length) await store.remove(stale.map(f => `${folder}/${f.name}`));
  }).catch(() => { /* best effort, also pruned when the copy is removed */ });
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

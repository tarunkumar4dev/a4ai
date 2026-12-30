// src/lib/saveFile.ts
// Save a Blob (PDF etc.) as a file on any device: desktop, Android Chrome, iPhone/iPad Safari, in-app browsers.

import { isInAppBrowser } from "@/lib/authHelpers";

export type SaveResult = "downloaded" | "shared" | "opened" | "cancelled";

/**
 * Call it straight from the click handler, with the Blob already in hand: iOS and the Web Share API only
 * allow a save / share sheet during the user's tap.
 */
export async function saveBlob(blob: Blob, filename: string): Promise<SaveResult> {
  const type = blob.type || "application/octet-stream";

  // WhatsApp / Instagram browsers and Android WebView ignore <a download> on blob: URLs; the share sheet
  // ("Save to Files", Drive, WhatsApp) is the one way out there.
  if (isInAppBrowser() && typeof navigator.canShare === "function") {
    const file = new File([blob], filename, { type });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return "shared";
      } catch (e) {
        if ((e as DOMException)?.name === "AbortError") return "cancelled";
        // NotAllowedError (tap expired) etc.: fall through to a normal download
      }
    }
  }

  const url = URL.createObjectURL(blob);
  // Revoking right after click() cancels the download in Safari and Firefox
  setTimeout(() => URL.revokeObjectURL(url), 60_000);

  if ("download" in HTMLAnchorElement.prototype) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return "downloaded";
  }

  // Very old browsers: open the file; the user saves it from the viewer
  window.open(url, "_blank", "noopener");
  return "opened";
}

/** Filesystem-safe name part: letters/digits of any script, everything else → "_".
 *  \p{M} keeps Devanagari matras (ि ी ं …), which are marks, not letters — without it "गिनती" became "ग_नत". */
export function safeFilePart(s: string, max = 60): string {
  return (s || "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, max);
}

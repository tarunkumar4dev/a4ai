// A tab opened before a deploy keeps running the old app, so a fix (in the marked copy, say) never reaches it.
// When the site serves a newer build, ask the teacher to reload. Never reloads by itself: there may be unsaved work.

import { toast } from "sonner";
import { isContestActive } from "./contestGuard";

const EVERY_MS = 5 * 60 * 1000;

/** True when `html` (the site's current index.html) no longer loads the script this tab is running. */
export const isNewBuild = (html: string, runningSrc: string) =>
  /\/assets\/[^"']+\.js/.test(html) && !html.includes(runningSrc);

export function installNewVersionNotice(): void {
  const running = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src");
  if (!running) return;                                  // dev server
  let last = 0;
  const check = async () => {
    if (document.visibilityState !== "visible" || isContestActive() || Date.now() - last < 30_000) return;
    last = Date.now();
    try {
      const res = await fetch("/index.html", { cache: "no-store" });
      if (!res.ok || !isNewBuild(await res.text(), running)) return;
      toast("A new version of a4ai is ready.", {
        id: "a4ai-new-version", duration: Infinity,
        action: { label: "Reload", onClick: () => window.location.reload() },
      });
    } catch {
      /* offline: try again later */
    }
  };
  document.addEventListener("visibilitychange", check);
  window.setInterval(check, EVERY_MS);
}

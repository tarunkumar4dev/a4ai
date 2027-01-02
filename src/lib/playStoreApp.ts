// Is this page running inside the a4ai Play Store app? Only the app gets "lite mode" (no animations or blur);
// the website animates. The wrapper's code is not in this repo, so detection uses what the page can see:
//   1. a user agent that contains "a4aiApp" (add this to the wrapper for a certain answer),
//   2. the referrer android-app://in.a4ai.app (Trusted Web Activity),
//   3. an Android WebView user agent ("; wv)") that is not a known social app's in-app browser.
// A wrapper that removes "; wv" from its user agent and does none of the above is NOT detected.

const APP_REFERRER = "android-app://in.a4ai.app";
const OTHER_APPS = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|LinkedInApp|Snapchat|Twitter|Telegram|Line\/|GSA\//i;
const KEY = "a4ai.playStoreApp";

export function detectPlayStoreApp(userAgent: string, referrer: string): boolean {
  if (/a4aiApp/i.test(userAgent)) return true;
  if (referrer.startsWith(APP_REFERRER)) return true;
  return /Android/i.test(userAgent) && /; wv\)/.test(userAgent) && !OTHER_APPS.test(userAgent);
}

export function isPlayStoreApp(): boolean {
  if (typeof navigator === "undefined" || typeof document === "undefined") return false;
  const now = detectPlayStoreApp(navigator.userAgent || "", document.referrer || "");
  try {
    // The referrer is only there on the first page of a visit; a reload must stay in app mode.
    if (now) sessionStorage.setItem(KEY, "1");
    return now || sessionStorage.getItem(KEY) === "1";
  } catch {
    return now;
  }
}

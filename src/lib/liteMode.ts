// Lite mode = styles/lite.css + Framer Motion switched off, for the Play Store app only (see playStoreApp.ts).
// The stylesheet is injected as it is, so its selectors keep the specificity the rest of the CSS is written for.
import liteCss from "@/styles/lite.css?inline";
import { isPlayStoreApp } from "./playStoreApp";

export function installLiteMode(): void {
  if (!isPlayStoreApp()) return;
  document.documentElement.classList.add("a4-lite");
  const style = document.createElement("style");
  style.id = "a4-lite";
  style.textContent = liteCss;
  document.head.appendChild(style);
}

/** Props for Framer's <MotionConfig>: off in the app; on the website it follows the device's reduced-motion setting. */
export const motionSettings = (inApp: boolean) =>
  inApp ? ({ reducedMotion: "always", transition: { duration: 0 } } as const) : ({ reducedMotion: "user" } as const);

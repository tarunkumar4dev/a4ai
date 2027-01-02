import { afterEach, describe, expect, it } from "vitest";
import { detectPlayStoreApp, isPlayStoreApp } from "./playStoreApp";
import { motionSettings } from "./liteMode";

const chrome = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const webView = "Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36";
const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

afterEach(() => sessionStorage.clear());

describe("Play Store app detection", () => {
  it("is the app in an Android WebView, with the a4aiApp token, or from the app's referrer", () => {
    expect(detectPlayStoreApp(webView, "")).toBe(true);
    expect(detectPlayStoreApp(`${chrome} a4aiApp`, "")).toBe(true);
    expect(detectPlayStoreApp(chrome, "android-app://in.a4ai.app/")).toBe(true);
  });

  it("is not the app on the website, in other apps' browsers or from another app", () => {
    expect(detectPlayStoreApp(desktop, "")).toBe(false);
    expect(detectPlayStoreApp(chrome, "https://www.google.com/")).toBe(false);
    expect(detectPlayStoreApp(`${webView} Instagram 300.0`, "")).toBe(false);
    expect(detectPlayStoreApp(`${webView} [FB_IAB/FB4A;FBAV/440.0]`, "")).toBe(false);
    expect(detectPlayStoreApp(chrome, "android-app://com.google.android.gm/")).toBe(false);
  });

  it("stays in app mode for the rest of the visit", () => {
    sessionStorage.setItem("a4ai.playStoreApp", "1");
    expect(isPlayStoreApp()).toBe(true);
  });

  it("switches Framer Motion off only in the app", () => {
    expect(motionSettings(true).reducedMotion).toBe("always");
    expect(motionSettings(false).reducedMotion).toBe("user");
  });
});

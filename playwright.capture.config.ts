// Design-audit screenshots of every logged-in surface (docs/design-audit/<set>/<surface>-<desktop|mobile>.png).
// Supabase is mocked in the browser (tests/capture/capture-ui.spec.ts) — no live DB, no backend.
//
//   CAPTURE_SET=before npx playwright test -c playwright.capture.config.ts
//   CAPTURE_SET=after  npx playwright test -c playwright.capture.config.ts
//   CAPTURE_REUSE=1 …   reuse the last dist-capture build (skips the ~3 min build)
//   CAPTURE_ONLY=teacher-home,landing …   only these surfaces
import { defineConfig, devices } from "@playwright/test";

const PORT = 4177;
const build = "npx vite build --mode e2e --outDir dist-capture";
const serve = `npx vite preview --mode e2e --outDir dist-capture --port ${PORT} --strictPort --host localhost`;

export default defineConfig({
  testDir: "tests/capture",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices["Desktop Chrome"],
    deviceScaleFactor: 1,
  },
  webServer: {
    command: process.env.CAPTURE_REUSE ? serve : `${build} && ${serve}`,
    url: `http://localhost:${PORT}`,
    timeout: 600_000,
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: "http://mock.supabase.local", VITE_SUPABASE_ANON_KEY: "test-anon-key", VITE_FEES_INSTITUTES: "*" },
  },
});

// Public website tests (npm run test:site): /, /features, /pricing, /about, /contact, /login. Supabase is mocked in
// the browser — no live DB, no real keys, no student data. CI runs them on every pull request (.github/workflows/ci.yml).
import { defineConfig, devices } from "@playwright/test";

const PORT = 4180;

export default defineConfig({
  testDir: "tests/site",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  // "github" turns a failure into an annotation on the pull request
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report-site" }], ...(process.env.CI ? [["github"] as const] : [])],
  // Screenshots are compared only against baselines made on the CI machine (Linux); fonts differ elsewhere.
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}-{platform}{ext}",
  use: { baseURL: `http://localhost:${PORT}`, ...devices["Desktop Chrome"], trace: "retain-on-failure" },
  webServer: {
    command: `npx vite build --mode e2e --outDir dist-e2e-site && npx vite preview --mode e2e --outDir dist-e2e-site --port ${PORT} --strictPort --host localhost`,
    url: `http://localhost:${PORT}`,
    timeout: 600_000,
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: "http://mock.supabase.local", VITE_SUPABASE_ANON_KEY: "test-anon-key" },
  },
});

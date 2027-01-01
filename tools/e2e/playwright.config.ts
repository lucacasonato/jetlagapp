import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const CI = process.env["CI"] !== undefined;
const artifacts = process.env["E2E_ARTIFACTS_DIR"] ?? ".local/e2e-artifacts";

// The suites run against the local stack (05 §17.6), which `pnpm e2e:web`
// starts and stops. They share one api, one inbox and one sim clock, so they
// run one at a time.
export default defineConfig({
  // `pnpm e2e:mixed` sets `E2E_SUITE=mixed`.
  testDir: process.env["E2E_SUITE"] === "mixed" ? "./mixed" : "./web",
  outputDir: `${artifacts}/playwright`,
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: 0,
  reporter: [
    [CI ? "github" : "list"],
    // A skipped `@no-skip` test fails the run in CI.
    ...(CI ? [["./src/no-skip-reporter.ts"] as [string]] : []),
    ["./src/timings-reporter.ts"] as [string],
    ["html", { open: "never", outputFolder: `${artifacts}/playwright-report` }],
  ],
  use: {
    // The stack's certificate comes from the mkcert root, which the browsers
    // that Playwright downloads don't trust.
    ignoreHTTPSErrors: true,
    locale: "en-US",
    timezoneId: "UTC",
    // Kept only for failed tests (05 §17.6).
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // `ignoreHTTPSErrors` does not reach the fetch of a service worker's
        // script, so the stack's certificate would fail its registration.
        launchOptions: { args: ["--ignore-certificate-errors"] },
      },
    },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
});

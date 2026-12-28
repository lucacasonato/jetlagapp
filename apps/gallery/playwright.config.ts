import { defineConfig, devices } from "@playwright/test";

const CI = process.env["CI"] !== undefined;
// `GALLERY_PORT` picks the port of the preview server. Without it the port
// comes from this checkout's path, so that worktrees side by side never test
// each other's builds. The config is evaluated again in every worker, so the
// default must not be random.
const EXPLICIT_PORT = process.env["GALLERY_PORT"];
const PORT = EXPLICIT_PORT !== undefined ? Number(EXPLICIT_PORT) : 6100 +
  [...process.cwd()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) %
    800;
// The test titles are matched with their file name.
const CORE = /@core|interaction\.spec/;
// The map tests run real MapLibre in software GL, which takes seconds of CPU
// per map. Sharding cuts the tests into runs of neighbours, so they would all
// land in one shard of the generic jobs. They have projects of their own
// (`chromium-map`, `webkit-map`), and CI gives them jobs of their own.
const MAP = /map\.interaction\.spec/;
// The overlay tests (DS-10b) are map tests too, and have the same projects
// with a name of their own, so the jobs of the DS-10a tests keep their time.
const OVERLAYS = /map-overlays\.interaction\.spec/;
// The annotation tests (DS-24) as well: drawing on one map, and one phone map.
const ANNOTATIONS = /map-annotations\.interaction\.spec/;
// The map editor tests (DS-11) too: drawing a border on one map, one phone map.
const EDITOR = /map-editor\.interaction\.spec/;

// The suites run against the static Storybook build (`pnpm build`), served
// by e2e/serve.ts, so what is tested is what is deployed.
export default defineConfig({
  testDir: "./e2e",
  snapshotPathTemplate:
    "{testDir}/__screenshots__/{projectName}-{platform}/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: CI,
  // A failure is a failure: a retry of a bad baseline only doubles the time.
  retries: 0,
  // CI runners have two or four cores and the work is mostly browser time.
  ...(CI ? { workers: "100%" } : {}),
  // A missing baseline fails the test instead of writing one. Baselines are
  // only written on request (`pnpm test:vr:update`, or the "Gallery
  // baselines" workflow).
  updateSnapshots: "none",
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      maxDiffPixelRatio: 0.001,
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    colorScheme: "light",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
    deviceScaleFactor: 1,
  },
  projects: [
    // Chromium runs everything: every variant of every story, and axe.
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [MAP, OVERLAYS, ANNOTATIONS, EDITOR],
    },
    {
      name: "chromium-map",
      use: { ...devices["Desktop Chrome"] },
      testMatch: MAP,
    },
    {
      name: "chromium-overlays",
      use: { ...devices["Desktop Chrome"] },
      testMatch: OVERLAYS,
    },
    {
      name: "chromium-annotations",
      use: { ...devices["Desktop Chrome"] },
      testMatch: ANNOTATIONS,
    },
    {
      name: "chromium-editor",
      use: { ...devices["Desktop Chrome"] },
      testMatch: EDITOR,
    },
    // WebKit and Firefox take the interaction tests and only the core
    // variants of each story (tagged @core in visual.spec.ts). Axe runs on
    // the DOM, so once is enough.
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
      grep: CORE,
      testIgnore: [/a11y\.spec/, MAP, OVERLAYS, ANNOTATIONS, EDITOR],
    },
    {
      name: "webkit-map",
      use: { ...devices["Desktop Safari"] },
      testMatch: MAP,
    },
    {
      name: "webkit-overlays",
      use: { ...devices["Desktop Safari"] },
      testMatch: OVERLAYS,
    },
    {
      name: "webkit-annotations",
      use: { ...devices["Desktop Safari"] },
      testMatch: ANNOTATIONS,
    },
    {
      name: "webkit-editor",
      use: { ...devices["Desktop Safari"] },
      testMatch: EDITOR,
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
      grep: CORE,
      testIgnore: /a11y\.spec/,
    },
  ],
  webServer: {
    command: `node e2e/serve.ts storybook-static ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    // Only a server the caller asked for by port is reused.
    reuseExistingServer: !CI && EXPLICIT_PORT !== undefined,
  },
});

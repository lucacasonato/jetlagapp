// SPIKE S2 (throwaway). Runs the test page in a desktop browser with a
// persistent profile (so OPFS survives between runs) and prints the page log.
//
//   node spikes/s2/desktop.mjs [--browser chrome|chromium|webkit]
//     [--query "remove=1&stopAfterChunks=20"] [--base http://localhost:8099]
//     [--profile /tmp/s2/profile] [--timeout 600]
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../../apps/gallery/package.json"));
const pw = require("@playwright/test");

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const browserName = arg("browser", "chrome");
const base = arg("base", "http://localhost:8099");
const query = arg("query", "");
const profile = `${arg("profile", "/tmp/s2/profile")}-${browserName}`;
const timeout = Number(arg("timeout", "600")) * 1000;

const type = browserName === "webkit" ? pw.webkit : pw.chromium;
const ctx = await type.launchPersistentContext(profile, {
  headless: false,
  channel: browserName === "chrome" ? "chrome" : undefined,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  args: browserName === "webkit" ? [] : [
    "--enable-gpu-rasterization",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-background-timer-throttling",
  ].concat(arg("uncapped") ? ["--disable-frame-rate-limit"] : []),
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const done = new Promise((resolveDone) => {
  page.on("console", (m) => {
    const t = m.text();
    if (t.startsWith("[s2]")) console.log(t);
    if (
      t.includes("RESULT") || t.includes("download stopped") ||
      t.includes("error ") || t.includes("download done") &&
        query.includes("bench=0")
    ) resolveDone();
  });
  page.on("pageerror", (e) => {
    console.log("pageerror", e.message);
    resolveDone();
  });
});
await page.goto(`${base}/index.html?${query}`);
await Promise.race([
  done,
  new Promise((r) => setTimeout(r, timeout)),
]);
if (arg("persist-check")) {
  console.log(
    await page.evaluate(async () =>
      JSON.stringify(await navigator.storage.estimate())
    ),
  );
}
await ctx.close();

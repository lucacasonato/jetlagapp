import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Builds the check pages (`placeholder/`) into `dist/`. They are Capacitor's
// webDir only with JETLAG_NATIVE_WEB=check (`scripts/build-web.sh`); the shells
// otherwise embed the web app (CLI-01).
//
// Live-update test builds set these:
//   JETLAG_MANIFEST_URL  manifest endpoint, default the local api
//   JETLAG_CHANNEL       live-update channel, default "internal"
//   JETLAG_VARIANT       label shown on the page and in the log
//   JETLAG_FAIL_BOOT=1   fail the boot self-check, to test rollback
//   JETLAG_PUSH_DEMO=<s> register for push and schedule deadline reminders for
//                        a deadline <s> seconds after launch (NAT-05 checks)
//   JETLAG_MEDIA_CHECK   base URL of a media plan service; runs the capture and
//                        upload check on start (see placeholder/media-check.ts)
//   JETLAG_PACK_CHECK    pack manifest URL of the check server; runs the offline
//                        pack check on start (placeholder/pack-check.ts)
//   JETLAG_NAV_CHECK=1   shows the navigation chrome check: the iOS tab bar,
//                        Android back, native alerts, menus, pickers and the
//                        share sheet (placeholder/nav-check.ts, NAT-03)
//   JETLAG_DIAGNOSTICS_CHECK=1
//                        shows how the last session ended and the count of lost
//                        web view processes (placeholder/diagnostics-check.ts,
//                        NAT-08b)
//   JETLAG_COURIER_CHECK base URL of the check server; runs the deadline courier
//                        check on start (placeholder/courier-check.ts)
//   JETLAG_LOCATION_CHECK base URL of the location check server; starts a location
//                        session on launch (placeholder/location-check.ts, NAT-04b)
export default defineConfig({
  root: fileURLToPath(new URL("./placeholder", import.meta.url)),
  base: "./",
  define: {
    __JETLAG_BOOT__: JSON.stringify({
      manifestUrl: process.env["JETLAG_MANIFEST_URL"] ??
        "https://localhost:8443/v1/app/bundle",
      channel: process.env["JETLAG_CHANNEL"] ?? "internal",
      variant: process.env["JETLAG_VARIANT"] ?? "built-in",
      failBoot: process.env["JETLAG_FAIL_BOOT"] === "1",
      pushDemoSeconds: Number(process.env["JETLAG_PUSH_DEMO"] ?? 0),
      mediaCheck: process.env["JETLAG_MEDIA_CHECK"] ?? null,
      packCheck: process.env["JETLAG_PACK_CHECK"] ?? null,
      courierCheck: process.env["JETLAG_COURIER_CHECK"] ?? null,
      locationCheck: process.env["JETLAG_LOCATION_CHECK"] ?? null,
      navCheck: process.env["JETLAG_NAV_CHECK"] === "1",
      diagnosticsCheck: process.env["JETLAG_DIAGNOSTICS_CHECK"] === "1",
    }),
  },
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
  },
});

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Builds the check pages (`placeholder/`) into `dist/`. They are Capacitor's
// webDir only with JETLAG_NATIVE_WEB=check (`scripts/build-web.sh`); the shells
// otherwise embed the web app (CLI-01).
//
// Live-update test builds set these:
//   JETLAG_MANIFEST_URL  manifest endpoint, default the local api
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
//   JETLAG_FOREGROUND_LOCATION_CHECK=1
//                        reads the page's own position through the shell and
//                        counts calls to the web view's geolocation, which must
//                        be none (placeholder/foreground-location-check.ts)
//   JETLAG_AUTH_CHECK=1  shows buttons that call the sign-in bridge (passkeys, Apple,
//                        Google) and send the answers to the api; a URL instead
//                        of 1 names the api (placeholder/auth-check.ts, NAT-06)
//   JETLAG_COURIER_CHECK base URL of the check server; runs the deadline courier
//                        check on start (placeholder/courier-check.ts)
//   JETLAG_LOCATION_CHECK base URL of the location check server; starts a location
//                        session on launch (placeholder/location-check.ts, NAT-04b)
function authCheckBase(value: string | undefined): string | null {
  if (!value) return null;
  return value === "1" ? "https://localhost:8443" : value.replace(/\/+$/, "");
}

export default defineConfig({
  root: fileURLToPath(new URL("./placeholder", import.meta.url)),
  base: "./",
  define: {
    __JETLAG_BOOT__: JSON.stringify({
      manifestUrl: process.env["JETLAG_MANIFEST_URL"] ??
        "https://localhost:8443/v1/app/bundle",
      variant: process.env["JETLAG_VARIANT"] ?? "built-in",
      failBoot: process.env["JETLAG_FAIL_BOOT"] === "1",
      pushDemoSeconds: Number(process.env["JETLAG_PUSH_DEMO"] ?? 0),
      mediaCheck: process.env["JETLAG_MEDIA_CHECK"] ?? null,
      packCheck: process.env["JETLAG_PACK_CHECK"] ?? null,
      courierCheck: process.env["JETLAG_COURIER_CHECK"] ?? null,
      locationCheck: process.env["JETLAG_LOCATION_CHECK"] ?? null,
      navCheck: process.env["JETLAG_NAV_CHECK"] === "1",
      diagnosticsCheck: process.env["JETLAG_DIAGNOSTICS_CHECK"] === "1",
      foregroundLocationCheck:
        process.env["JETLAG_FOREGROUND_LOCATION_CHECK"] === "1",
      authCheck: authCheckBase(process.env["JETLAG_AUTH_CHECK"]),
    }),
  },
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
  },
});

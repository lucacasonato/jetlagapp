import { existsSync, readFileSync } from "node:fs";
import type { CapacitorConfig } from "@capacitor/cli";

// The one Capacitor config for both shells. Native-side values that cannot
// import this file live in `apps/ios/App/Config/Base.xcconfig` and
// `apps/android/gradle.properties`; `src/config.test.ts` checks they agree.

/**
 * PEM public key that verifies live-update bundles (05 §1.5). In order:
 * `JETLAG_LIVE_UPDATE_PUBLIC_KEY` (release builds, from CI), the dev key from
 * `pnpm native:live-update-key` in `.local/`, and the committed
 * `live-update/public.pem`.
 * The committed key is a placeholder: nobody holds its private half, so a
 * binary built without the other two sources accepts no bundle. The product
 * owner replaces it with the public half of the production signing key
 * (tools/live-update/README.md). The `web-release` workflow signs with that
 * key and refuses to release while it does not match this file.
 */
function livePublicKey(): string {
  const fromEnv = process.env["JETLAG_LIVE_UPDATE_PUBLIC_KEY"];
  if (fromEnv) return fromEnv;
  const dev = new URL("../../.local/live-update/public.pem", import.meta.url);
  const committed = new URL("./live-update/public.pem", import.meta.url);
  return readFileSync(existsSync(dev) ? dev : committed, "utf8");
}

/** The channels the api knows (`BUNDLE_CHANNELS` in `@jetlag/api`). */
const CHANNELS = ["production", "beta", "internal"] as const;

/**
 * The live-update channel this binary follows, from `JETLAG_CHANNEL` at
 * `cap sync` time (the store and TestFlight lanes set it). The web bundle does
 * not know it: a bundle that moves from `beta` to `production` follows each
 * binary's own channel. Defaults to `internal`, which is what local builds use.
 */
export function updateChannel(env: string | undefined): string {
  if (env === undefined || env === "") return "internal";
  if (!(CHANNELS as readonly string[]).includes(env)) {
    throw new Error(
      `JETLAG_CHANNEL must be one of ${CHANNELS.join(", ")}, not "${env}"`,
    );
  }
  return env;
}

/** The plugin takes the key as one line, without the line breaks. */
export const oneLinePem = (pem: string): string =>
  pem.trim().split(/\r?\n/).join("");

const config: CapacitorConfig = {
  appId: "dev.lcas.jetlagapp",
  appName: "Jet Lag",
  // The web app's build (`scripts/build-web.sh`). `JETLAG_NATIVE_WEB=check`
  // embeds the check pages in `placeholder/` instead (`dist/`).
  // Capacitor's bridge logs every plugin call and result to the web view
  // console in debug builds, and so to the device log. The location plugin's
  // fixes would be in it, so the bridge logs nothing, in any build.
  loggingBehavior: "none",
  webDir: process.env["JETLAG_NATIVE_WEB"] === "check"
    ? "dist"
    : "../web/build",
  ios: {
    path: "../ios",
    // The page never scrolls as a whole: each screen scrolls its own body. The
    // web view's scroll view is locked (`ScrollLock` in the shell), and the
    // keyboard's height reaches the page as `--wp-keyboard-inset`.
    scrollEnabled: false,
    contentInset: "never",
  },
  experimental: {
    ios: {
      // `.iOS(.v18)` needs tools version 6.0 (the generated default is 5.9).
      spm: { swiftToolsVersion: "6.0" },
    },
  },
  android: {
    path: "../android",
  },
  plugins: {
    SystemBars: {
      // The Android shell handles insets itself (`shell/WebInsets.kt`): the
      // web view stays edge to edge and never resizes for the keyboard, and
      // the page gets the bars and the keyboard as `--wp-inset-*` and
      // `--wp-keyboard-inset`, as on iOS.
      insetsHandling: "disable",
    },
    LiveUpdate: {
      // Self-hosted: no Capawesome Cloud app id, no automatic updates. The web
      // layer asks our manifest endpoint and calls `downloadBundle` itself.
      autoUpdateStrategy: "none",
      // The channel the web layer asks the manifest for. It reads it back with
      // `getChannel()`, so it is a property of the binary (see `updateChannel`).
      defaultChannel: updateChannel(process.env["JETLAG_CHANNEL"]),
      // Without `ready()` inside this time the plugin resets to the built-in
      // bundle. The web layer deletes old bundles itself instead of using
      // `autoDeleteBundles`, which would remove the last good bundle that a
      // rollback restores.
      readyTimeout: 10000,
      publicKey: oneLinePem(livePublicKey()),
    },
  },
};

export default config;

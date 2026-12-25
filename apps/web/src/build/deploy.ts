// Files that `scripts/finish-build.ts` writes next to the build output: `_headers` for the Railway Website
// (05 §1.8, §10.2) and `config.json`, the runtime settings the page reads at
// boot. The same files are zipped into the live-update bundle, so the api
// address is data and not compiled in.
import { apiOrigin, type CspEnv } from "./csp.ts";

export interface BuildEnv extends CspEnv {
  /** Names this build. Source maps and error reports use it (05 §9.4). */
  JETLAG_BUNDLE_ID?: string | undefined;
  /** `production`, `beta` or `internal`: the live-update channel (05 §1.5). */
  JETLAG_CHANNEL?: string | undefined;
}

/** What `config.json` holds. `src/lib/config.ts` reads it. */
export interface RuntimeConfig {
  /** Origin of the api. Empty: the page's own origin (a dev or preview proxy). */
  apiUrl: string;
  bundleId: string;
  channel: string;
}

export function runtimeConfig(env: BuildEnv): RuntimeConfig {
  return {
    apiUrl: apiOrigin(env) ?? "",
    bundleId: env.JETLAG_BUNDLE_ID || "dev",
    channel: env.JETLAG_CHANNEL || "internal",
  };
}

/**
 * The Website's `_headers`. The page policy lives in a `<meta>` (it has the
 * hashes of the inline bootstrap); a second policy can only narrow it, so the
 * header carries the one directive a meta tag cannot.
 */
export function headersFile(): string {
  const security = [
    "Content-Security-Policy: frame-ancestors 'none'",
    "Strict-Transport-Security: max-age=63072000; includeSubDomains; preload",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(self), geolocation=(self), microphone=(self)",
    "X-Content-Type-Options: nosniff",
  ];
  return [
    "/*",
    ...security.map((line) => `  ${line}`),
    // The page and the settings are revalidated on every load (an ETag per
    // release). Hashed assets never change.
    "  Cache-Control: no-cache",
    "",
    "/_app/immutable/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ].join("\n");
}

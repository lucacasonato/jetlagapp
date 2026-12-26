// Files that `scripts/finish-build.ts` writes next to the build output: `_headers` for the Railway Website
// (05 §1.8, §10.2) and `config.json`, the runtime settings the page reads at
// boot. The same files are zipped into the live-update bundle, so the api
// address is data and not compiled in.
import {
  apiOrigin,
  contentSecurityPolicy,
  type CspEnv,
  parseOrigin,
} from "./csp.ts";
import { headerRule, securityHeaders, serializePolicy } from "./security.ts";

export interface BuildEnv extends CspEnv {
  /** Names this build. Source maps and error reports use it (05 §9.4). */
  JETLAG_BUNDLE_ID?: string | undefined;
  /** `production`, `beta` or `internal`: the live-update channel (05 §1.5). */
  JETLAG_CHANNEL?: string | undefined;
  /**
   * Local and staging only: the origin of the dev OIDC issuer that stands in
   * for Apple and Google (05 §17.4).
   */
  JETLAG_DEV_IDP_URL?: string | undefined;
  /** The Google OAuth client id of the web app. */
  JETLAG_GOOGLE_CLIENT_ID?: string | undefined;
}

/** Where Apple and Google sign-in go on the web. Every part is optional. */
export interface SocialConfig {
  /** The dev issuer's origin. When set, both buttons use it. */
  devIssuerUrl?: string;
  appleClientId?: string;
  googleClientId?: string;
}

/** What `config.json` holds. `src/lib/config.ts` reads it. */
export interface RuntimeConfig {
  /** Origin of the api. Empty: the page's own origin (a dev or preview proxy). */
  apiUrl: string;
  bundleId: string;
  channel: string;
  /** Left out when no sign-in provider is configured. */
  social?: SocialConfig;
}

export function runtimeConfig(env: BuildEnv): RuntimeConfig {
  const social: SocialConfig = {
    ...(env.JETLAG_DEV_IDP_URL
      ? {
        devIssuerUrl: parseOrigin(env.JETLAG_DEV_IDP_URL, "JETLAG_DEV_IDP_URL"),
      }
      : {}),
    ...(env.JETLAG_APPLE_CLIENT_ID
      ? { appleClientId: env.JETLAG_APPLE_CLIENT_ID }
      : {}),
    ...(env.JETLAG_GOOGLE_CLIENT_ID
      ? { googleClientId: env.JETLAG_GOOGLE_CLIENT_ID }
      : {}),
  };
  return {
    apiUrl: apiOrigin(env) ?? "",
    bundleId: env.JETLAG_BUNDLE_ID || "dev",
    channel: env.JETLAG_CHANNEL || "internal",
    ...(Object.keys(social).length > 0 ? { social } : {}),
  };
}

/**
 * The Website's `_headers`: the full page policy (the same directives as the
 * `<meta>` tag that the shells rely on, without hashes because the page has no
 * inline script), `frame-ancestors`, which a meta tag cannot carry, and the
 * rest of the 05 §13 header set.
 */
export function headersFile(env: CspEnv = {}): string {
  const policy = serializePolicy({
    ...contentSecurityPolicy(env),
    "frame-ancestors": ["none"],
  });
  return [
    headerRule("/*", [
      ...securityHeaders(
        policy,
        "camera=(self), geolocation=(self), microphone=(self)",
      ),
      // The page and the settings are revalidated on every load (an ETag per
      // release). Hashed assets never change.
      ["Cache-Control", "no-cache"],
    ]),
    headerRule("/_app/immutable/*", [
      ["Cache-Control", "public, max-age=31536000, immutable"],
    ]),
  ].join("\n");
}

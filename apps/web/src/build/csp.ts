// The Content Security Policy of the web app (05 §1.8, §14 "Web app
// hardening"). SvelteKit adds the hashes of its own inline script and styles
// and writes the policy into a `<meta>` of the fallback page, so it applies on
// the Railway Website and inside the native shells alike. `frame-ancestors`
// does not work in a meta tag, so `headers.ts` sends it as a header.
//
// Nothing here is broader than the app needs:
//   - `connect-src` has the api (and its WebSocket), the bucket endpoints that
//     clients upload to and download from, `jetlag-pack:`, the scheme the
//     shells serve offline map packs on (NAT-07b), and `blob:`, so that the
//     page can read back a picture it has made an address for (the media
//     cache keeps what the sender sent, 03 §9.6). It also has the origin of
//     the hosted basemap the map editor draws before a draft has a build
//     (02 §2.2, `basemapFallbackUrl`): MapLibre fetches its TileJSON and
//     vector tiles, so `img-src` does not need it.
//   - `worker-src` has `blob:` for the geo and rules workers and `jetlag-pack:`
//     for workers the packs serve.
//   - `img-src` has the bucket endpoints for media, plus `blob:` and `data:`.

export interface CspEnv {
  /** Absolute origin of the api. Unset: the api is the page's own origin. */
  JETLAG_PUBLIC_API_URL?: string | undefined;
  /** Comma separated origins of the buckets clients read and write. */
  JETLAG_BUCKET_ORIGINS?: string | undefined;
  /**
   * The Apple Services ID of the web app. Sign in with Apple loads Apple's
   * script, so a build that has one allows that script and Apple's endpoint.
   */
  JETLAG_APPLE_CLIENT_ID?: string | undefined;
  /**
   * The hosted basemap of the map editor before a build (02 §2.2): the
   * TileJSON of an OpenMapTiles provider, or a Protomaps `.pmtiles` archive.
   * Unset: OpenFreeMap (`DEFAULT_BASEMAP_FALLBACK_URL`).
   */
  JETLAG_BASEMAP_FALLBACK_URL?: string | undefined;
}

/**
 * OpenFreeMap's planet: OpenMapTiles vector tiles with no key and no limits
 * (https://openfreemap.org). © OpenStreetMap contributors.
 */
export const DEFAULT_BASEMAP_FALLBACK_URL =
  "https://tiles.openfreemap.org/planet";

/** The editor's fallback basemap, checked: an https URL (or local http). */
export function basemapFallbackUrl(env: CspEnv): string {
  const value = env.JETLAG_BASEMAP_FALLBACK_URL;
  if (value === undefined || value === "") return DEFAULT_BASEMAP_FALLBACK_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`JETLAG_BASEMAP_FALLBACK_URL: "${value}" is not a URL`);
  }
  const local = url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) {
    throw new Error(`JETLAG_BASEMAP_FALLBACK_URL: "${value}" must be https`);
  }
  return url.href;
}

/** Where Apple's sign-in script and endpoint live. */
export const APPLE_SCRIPT_ORIGIN = "https://appleid.cdn-apple.com";
export const APPLE_ID_ORIGIN = "https://appleid.apple.com";

export type Directives = Record<string, string[]>;

/**
 * `https://host[:port]`, or `http://localhost[:port]` or `127.0.0.1` for local
 * builds.
 */
export function parseOrigin(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name}: "${value}" is not a URL`);
  }
  const local = url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) {
    throw new Error(`${name}: "${value}" must be https`);
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new Error(`${name}: "${value}" must be an origin without a path`);
  }
  return url.origin;
}

/** The WebSocket origin that goes with an http(s) origin. */
export function socketOrigin(origin: string): string {
  return origin.replace(/^http/, "ws");
}

export function bucketOrigins(env: CspEnv): string[] {
  return (env.JETLAG_BUCKET_ORIGINS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .map((item) => parseOrigin(item, "JETLAG_BUCKET_ORIGINS"));
}

export function apiOrigin(env: CspEnv): string | undefined {
  const value = env.JETLAG_PUBLIC_API_URL;
  return value === undefined || value === ""
    ? undefined
    : parseOrigin(value, "JETLAG_PUBLIC_API_URL");
}

/** The directives for `kit.csp`. Kit adds the hashes. */
export function contentSecurityPolicy(env: CspEnv): Directives {
  const api = apiOrigin(env);
  const buckets = bucketOrigins(env);
  const withApple = env.JETLAG_APPLE_CLIENT_ID !== undefined &&
    env.JETLAG_APPLE_CLIENT_ID !== "";
  return {
    "default-src": ["self"],
    "script-src": ["self", ...(withApple ? [APPLE_SCRIPT_ORIGIN] : [])],
    "style-src": ["self"],
    // The components set CSS custom properties and sizes through `style`
    // attributes. This allows attributes only: no `<style>` element and no
    // stylesheet other than our own.
    "style-src-attr": ["unsafe-inline"],
    "connect-src": [
      "self",
      ...(api === undefined ? [] : [api, socketOrigin(api)]),
      ...buckets,
      new URL(basemapFallbackUrl(env)).origin,
      ...(withApple ? [APPLE_ID_ORIGIN] : []),
      "jetlag-pack:",
      "blob:",
    ],
    "img-src": ["self", "blob:", "data:", ...buckets],
    // Voice messages and videos play from the bucket.
    "media-src": ["self", "blob:", ...buckets],
    "font-src": ["self"],
    "worker-src": ["self", "blob:", "jetlag-pack:"],
    "manifest-src": ["self"],
    "object-src": ["none"],
    "base-uri": ["self"],
    "form-action": ["self"],
  };
}

// How this client names itself to the api (05 §4.3): the `X-Client` header and
// the install's random id for error reports.
import { BRIDGE_VERSION } from "@jetlag/bridge";

export type Platform = "web" | "ios" | "android";
export type Look = "ios" | "android" | "web";

export interface ClientInfo {
  platform: Platform;
  /** The bundle id (05 §1.5). */
  bundleId: string;
  os: string;
  locale: string;
}

/** `web/2026.12.20-3 (bundle 2026.12.20-3; bridge 1.0; os web; locale en)`. */
export function clientHeader(info: ClientInfo): string {
  // The server accepts a version of at most 40 characters, no spaces or parens.
  const version = info.bundleId.replace(/[\s()]/g, "_").slice(0, 40);
  const bridge = `${BRIDGE_VERSION.major}.${BRIDGE_VERSION.minor}`;
  const os = info.os.replace(/[;()]/g, "_").slice(0, 40);
  return `${info.platform}/${version} (bundle ${version}; bridge ${bridge}; os ${os}; locale ${info.locale})`;
}

/** The short form the WebSocket `hello` carries (at most 64 characters). */
export function socketClient(info: ClientInfo): string {
  const version = info.bundleId.replace(/[\s()]/g, "_").slice(0, 40);
  return `${info.platform}/${version}`;
}

/** `https://api` to `wss://api/v1/ws`. */
export function socketUrl(apiBase: string): string {
  return `${apiBase.replace(/^http/, "ws")}/v1/ws`;
}

const DEVICE_KEY = "jl.installId";

/**
 * A random id that stays on this install, only used by the server to rate-limit
 * error reports. Without storage it lives for the page.
 */
export function installId(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  random: () => string = () => crypto.randomUUID(),
): string {
  try {
    const found = storage?.getItem(DEVICE_KEY);
    if (
      found !== null && found !== undefined &&
      /^[A-Za-z0-9_-]{8,64}$/.test(found)
    ) {
      return found;
    }
    const made = random();
    storage?.setItem(DEVICE_KEY, made);
    return made;
  } catch {
    return random();
  }
}

interface Capacitor {
  isNativePlatform?: () => boolean;
}

/** True inside an iOS or Android shell, where Capacitor has injected itself. */
export function inNativeShell(): boolean {
  const capacitor = (globalThis as { Capacitor?: Capacitor }).Capacitor;
  return capacitor?.isNativePlatform?.() === true;
}

/** The look of a browser by its user agent (03 §1.2). Native shells use hello. */
export function lookOfBrowser(
  userAgent: string,
  maxTouchPoints: number,
): Look {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  // iPadOS Safari presents as a Mac.
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "web";
}

export function storageOrUndefined(
  name: "localStorage" | "sessionStorage",
): Storage | undefined {
  try {
    return globalThis[name];
  } catch {
    // Blocked site data throws on access.
    return undefined;
  }
}

/**
 * On the web the refresh token is an HttpOnly cookie, so a new page has no
 * session until the cookie is traded for one (05 §5.4). A browser with no
 * cookie, or an expired one, stays signed out.
 */

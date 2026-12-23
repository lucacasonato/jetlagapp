// What a request says about the client that sent it (05 §4.3): the `X-Client`
// header, such as
// `ios/2026.12.3 (bundle 2026.12.20-3; bridge 3.2; os 27.3; locale de-CH)`.
import { type Platform, PLATFORMS } from "@jetlag/api";
import type { DeviceInfo } from "./sessions.ts";

export interface ClientHeader {
  platform: Platform;
  /** The app version, as the client wrote it. */
  version: string;
  bridgeVersion?: string;
  locale?: string;
}

const HEADER = /^([a-z]+)\/([^\s()]{1,40})(?:\s*\((.{0,200})\))?\s*$/;

/** `null` for a missing header or one that does not name a platform. */
export function parseClientHeader(headers: Headers): ClientHeader | null {
  const text = headers.get("x-client");
  if (text === null) return null;
  const match = HEADER.exec(text);
  if (match === null) return null;
  const platform = match[1]!;
  if (!(PLATFORMS as readonly string[]).includes(platform)) return null;
  const out: ClientHeader = {
    platform: platform as Platform,
    version: match[2]!,
  };
  for (const part of (match[3] ?? "").split(";")) {
    const [name, ...rest] = part.trim().split(/\s+/);
    const value = rest.join(" ").slice(0, 40);
    if (value === "") continue;
    if (name === "bridge") out.bridgeVersion = value;
    if (name === "locale") out.locale = value;
  }
  return out;
}

/** The device a sign-in creates or reuses. */
export function deviceOf(
  client: ClientHeader,
  deviceId: string | undefined,
): DeviceInfo {
  return {
    platform: client.platform,
    ...(deviceId === undefined ? {} : { deviceId }),
    ...(client.platform === "web" ? {} : { nativeBuild: client.version }),
    ...(client.bridgeVersion === undefined
      ? {}
      : { bridgeVersion: client.bridgeVersion }),
    ...(client.locale === undefined ? {} : { locale: client.locale }),
  };
}

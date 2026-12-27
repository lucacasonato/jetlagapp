// The profile screens (03 §2.5): the signed-in person's devices as rows, and
// the words for a name that was not accepted. Pure: no clients, no DOM.
import type { Api } from "@jetlag/client";
import type { DeviceRow } from "../../views/profile.ts";
import type { NameCheck } from "./account.ts";
import { ref } from "../screens.ts";

type Device = Awaited<
  ReturnType<Api["me"]["devices"]["list"]>
>["items"][number];

const PLATFORM_KEYS = {
  ios: "profile.platform.ios",
  android: "profile.platform.android",
  web: "profile.platform.web",
} as const;

/** The browser and system of a user agent, as the words for them. */
export interface Here {
  readonly browser: string;
  readonly os: string;
}

/**
 * The browser and system this page runs in, from its user agent, or
 * `undefined` when either is not one it knows. The api does not name the other
 * devices, so only this one can be named like this.
 */
export function hereOf(userAgent: string): Here | undefined {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\/|Opera/.test(userAgent)
    ? "Opera"
    : /Firefox\/|FxiOS/.test(userAgent)
    ? "Firefox"
    : /Chrome\/|CriOS/.test(userAgent)
    ? "Chrome"
    : /Safari\//.test(userAgent)
    ? "Safari"
    : undefined;
  const os = /iPhone|iPad|iPod/.test(userAgent)
    ? "iOS"
    : /Android/.test(userAgent)
    ? "Android"
    : /Windows/.test(userAgent)
    ? "Windows"
    : /Mac OS X|Macintosh/.test(userAgent)
    ? "macOS"
    : /CrOS/.test(userAgent)
    ? "ChromeOS"
    : /Linux/.test(userAgent)
    ? "Linux"
    : undefined;
  return browser === undefined || os === undefined
    ? undefined
    : { browser, os };
}

/** A device seen within this long is "active now". */
const ACTIVE_NOW = Temporal.Duration.from({ minutes: 5 });

function activityOf(device: Device, now: Temporal.Instant) {
  if (device.current) {
    return ref("profile.account.deviceNow");
  }
  if (device.lastSeenAt === null) return ref("profile.account.deviceNever");
  const ago = now.since(Temporal.Instant.from(device.lastSeenAt), {
    largestUnit: "hour",
  });
  return Temporal.Duration.compare(ago, ACTIVE_NOW) < 0
    ? ref("profile.account.deviceNow")
    : ref("profile.account.deviceAgo", { ago });
}

/**
 * The device that made the request comes first, then the most recently seen.
 * `now` is the server's time.
 */
export function deviceRows(
  devices: readonly Device[],
  now: Temporal.Instant,
  here?: Here | undefined,
): DeviceRow[] {
  const seenOf = (device: Device) =>
    Temporal.Instant.from(device.lastSeenAt ?? device.signedInAt);
  return [...devices]
    .sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      return Temporal.Instant.compare(seenOf(b), seenOf(a));
    })
    .map((device) => ({
      id: device.deviceId,
      title: device.current && device.platform === "web" && here !== undefined
        ? ref("profile.platform.browserOn", { ...here })
        : ref(PLATFORM_KEYS[device.platform]),
      activity: activityOf(device, now),
      current: device.current,
    }));
}

/** What to tell the person about a name that failed the check. */
export function nameProblem(check: Exclude<NameCheck, "ok">, max: number) {
  return check === "empty"
    ? ref("onboarding.profile.empty")
    : ref("onboarding.profile.tooLong", { max });
}

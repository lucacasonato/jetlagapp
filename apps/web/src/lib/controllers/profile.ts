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
      title: ref(PLATFORM_KEYS[device.platform]),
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

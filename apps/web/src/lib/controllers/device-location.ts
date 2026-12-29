// Where this device is, for the screens that ask. One provider:
//
//   - in the iOS and Android shells, the shell's own location service through
//     the bridge (`native-location.ts`), the same one the run's background
//     sharing uses, so the OS asks once and in the app's name;
//   - on the web, and in a shell too old to offer it (`location.foreground.v1`),
//     the browser's geolocation (`ask-location.ts`);
//
// and in front of either, the made-up position of a local or staging build
// while one is set (`simulated-location.ts`). No screen reads
// `navigator.geolocation` itself.
import { systemLocalClock } from "@jetlag/client";
import {
  browserLocation,
  type GeolocationLike,
  type LocationSource,
} from "./ask-location.ts";
import type { App } from "./app.ts";
import {
  nativeLocation,
  type NativeLocationBridge,
} from "./native-location.ts";

export interface DeviceLocationEnv {
  /** Runs in an iOS or Android shell. */
  native: boolean;
  bridge: {
    capabilities: ReadonlySet<string>;
    location: NativeLocationBridge;
  };
  /** `navigator.geolocation`, where there is one. */
  geolocation: GeolocationLike | undefined;
  serverNow: () => Temporal.Instant;
  localNow: () => Temporal.Instant;
}

/** Which source reads the position here. */
export function usesNativeLocation(
  env: Pick<DeviceLocationEnv, "native" | "bridge">,
): boolean {
  return env.native && env.bridge.capabilities.has("location.foreground.v1");
}

/** The device's own position, before anything is made up. */
export function platformLocation(
  env: DeviceLocationEnv,
): LocationSource | undefined {
  return usesNativeLocation(env)
    ? nativeLocation({
      location: env.bridge.location,
      serverNow: env.serverNow,
      localNow: env.localNow,
    })
    : browserLocation({
      geolocation: env.geolocation,
      serverNow: env.serverNow,
      localNow: env.localNow,
    });
}

type DeviceApp = Pick<App, "http" | "simulatedLocation" | "native" | "bridge">;

/** One platform source per app: the shell's watch is shared by every screen. */
const platform = new WeakMap<DeviceApp, LocationSource | undefined>();

export function deviceLocation(app: DeviceApp): LocationSource | undefined {
  const serverNow = () => app.http.serverClock.now();
  if (!platform.has(app)) {
    platform.set(
      app,
      platformLocation({
        native: app.native,
        bridge: app.bridge,
        geolocation: typeof navigator === "undefined"
          ? undefined
          : navigator.geolocation,
        serverNow,
        localNow: () => systemLocalClock.wall(),
      }),
    );
  }
  const real = platform.get(app);
  return app.simulatedLocation?.override(real, serverNow) ?? real;
}

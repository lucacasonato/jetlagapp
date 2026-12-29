// `bridge.location` for the native bridge (05 §8.1): the TypeScript half of the
// shells' location sharing. The shell asks for the permission, runs the
// session (sampling, the local queue and the upload) and tells the page about
// fixes and state changes; this validates what comes back.
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import { Fix, LocationPermission, LocationSessionStatus } from "../schemas.ts";
import type {
  LocationSessionConfig,
  LocationSessionConfigPatch,
} from "../schemas.ts";
import { call, callVoid, listen } from "./plugin.ts";
import type { NativeListenable } from "./plugin.ts";

/** What the shell's plugin offers for location. Absent methods are not compiled in. */
export interface NativeLocationPlugin extends NativeListenable {
  locationPermissionStatus?(): Promise<unknown>;
  locationRequestPermission?(
    options: { level: "whenInUse" },
  ): Promise<unknown>;
  locationGetCurrent?(options: { maxAgeMs: number }): Promise<unknown>;
  locationStartWatch?(): Promise<void>;
  locationStopWatch?(): Promise<void>;
  locationStartSession?(
    options: { config: LocationSessionConfig },
  ): Promise<void>;
  locationUpdateSession?(
    options: { patch: LocationSessionConfigPatch },
  ): Promise<void>;
  locationStopSession?(): Promise<void>;
  locationGetStatus?(): Promise<unknown>;
}

export function createNativeLocationModule(
  plugin: NativeLocationPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const group: NonNullable<BridgeModule["groups"]["location"]> = {};
  const events: BridgeModule["events"] = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("location.permission.v1") &&
    typeof plugin.locationPermissionStatus === "function" &&
    typeof plugin.locationRequestPermission === "function"
  ) {
    group.permissionStatus = () =>
      call(() => plugin.locationPermissionStatus!(), LocationPermission);
    group.requestPermission = (level) =>
      call(
        () => plugin.locationRequestPermission!({ level }),
        LocationPermission,
      );
    capabilities.push("location.permission.v1");
  }
  if (
    advertised.has("location.foreground.v1") &&
    typeof plugin.locationGetCurrent === "function" &&
    typeof plugin.locationStartWatch === "function" &&
    typeof plugin.locationStopWatch === "function"
  ) {
    group.getCurrent = (maxAgeMs) =>
      call(() => plugin.locationGetCurrent!({ maxAgeMs }), Fix);
    group.startWatch = () => callVoid(() => plugin.locationStartWatch!());
    group.stopWatch = () => callVoid(() => plugin.locationStopWatch!());
    capabilities.push("location.foreground.v1");
  }
  if (
    advertised.has("location.session.v1") &&
    typeof plugin.locationStartSession === "function" &&
    typeof plugin.locationUpdateSession === "function" &&
    typeof plugin.locationStopSession === "function" &&
    typeof plugin.locationGetStatus === "function"
  ) {
    group.startSession = (config) =>
      callVoid(() => plugin.locationStartSession!({ config }));
    group.updateSession = (patch) =>
      callVoid(() => plugin.locationUpdateSession!({ patch }));
    group.stopSession = () => callVoid(() => plugin.locationStopSession!());
    group.getStatus = () =>
      call(() => plugin.locationGetStatus!(), LocationSessionStatus);
    capabilities.push("location.session.v1");
  }
  if (
    advertised.has("location.fix.v1") &&
    typeof plugin.addListener === "function"
  ) {
    events["location.fix"] = (cb) => listen(plugin, "locationFix", Fix, cb);
    capabilities.push("location.fix.v1");
  }
  if (
    advertised.has("location.status.v1") &&
    typeof plugin.addListener === "function"
  ) {
    events["location.status"] = (cb) =>
      listen(plugin, "locationStatus", LocationSessionStatus, cb);
    capabilities.push("location.status.v1");
  }
  return { capabilities, groups: { location: group }, events };
}

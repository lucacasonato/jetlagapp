// Web geolocation (05 §8.1, "Web"). `watchPosition` runs only while the page
// is visible and only while somebody listens for fixes. The server-side
// upload session is native only, so the web client uplinks fixes itself.
import type { Fix, LocationPermission } from "../schemas.ts";
import { epochMsToInstant } from "../time.ts";
import type { WebEnv } from "./env.ts";
import { createEmitter, emptyModule } from "./module.ts";
import type { WebModule } from "./module.ts";

const WATCH_OPTIONS = { enableHighAccuracy: true, maximumAge: 5000 };

// GeolocationPositionError.PERMISSION_DENIED
const PERMISSION_DENIED = 1;

function mapPermission(state: string): LocationPermission {
  return {
    authorization: state === "granted"
      ? "whenInUse"
      : state === "denied"
      ? "denied"
      : "notDetermined",
    accuracy: "unknown",
  };
}

export function createLocationModule(env: WebEnv): WebModule {
  const geolocation = env.navigator.geolocation;
  if (!geolocation) return emptyModule();

  const permissionStatus = async (): Promise<LocationPermission> => {
    const permissions = env.navigator.permissions;
    if (!permissions) return mapPermission("prompt");
    try {
      return mapPermission(
        (await permissions.query({ name: "geolocation" })).state,
      );
    } catch {
      return mapPermission("prompt");
    }
  };

  const requestPermission = (): Promise<LocationPermission> =>
    new Promise((resolve) => {
      geolocation.getCurrentPosition(
        () => resolve(mapPermission("granted")),
        (error) =>
          error.code === PERMISSION_DENIED
            ? resolve(mapPermission("denied"))
            // Position unavailable or timed out: the user did allow it.
            : resolve(permissionStatus()),
        { enableHighAccuracy: false, maximumAge: 600_000, timeout: 10_000 },
      );
    });

  let watchId: number | null = null;
  const visible = () => env.document?.visibilityState !== "hidden";

  const startWatch = () => {
    if (watchId !== null || !visible()) return;
    watchId = geolocation.watchPosition(
      (p) => {
        const fix: Fix = {
          at: epochMsToInstant(p.timestamp),
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          acc: p.coords.accuracy,
        };
        if (p.coords.speed !== null && Number.isFinite(p.coords.speed)) {
          fix.speed = Math.max(0, p.coords.speed);
        }
        if (p.coords.heading !== null && Number.isFinite(p.coords.heading)) {
          fix.heading = p.coords.heading;
        }
        fixes.emit(fix);
      },
      (error) => {
        // Without permission the watch is dead. Callers see it through
        // `permissionStatus()`; other errors are transient and the watch
        // keeps running.
        if (error.code === PERMISSION_DENIED) stopWatch();
      },
      WATCH_OPTIONS,
    );
  };

  const stopWatch = () => {
    if (watchId === null) return;
    geolocation.clearWatch(watchId);
    watchId = null;
  };

  const onVisibility = () => {
    if (!visible()) stopWatch();
    else if (fixes.size > 0) startWatch();
  };

  const fixes = createEmitter<Fix>({
    onFirst() {
      env.document?.addEventListener("visibilitychange", onVisibility);
      startWatch();
    },
    onLast() {
      env.document?.removeEventListener("visibilitychange", onVisibility);
      stopWatch();
    },
  });

  return {
    capabilities: ["location.permission.v1", "location.fix.v1"],
    groups: { location: { permissionStatus, requestPermission } },
    events: { "location.fix": fixes.subscribe },
  };
}

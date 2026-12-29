// This device's position in the iOS and Android shells: read from the shell's
// own location service through the bridge (`bridge.location`), the one the run's
// background sharing uses, so the app asks the OS once, in its own name. The
// web view's `navigator.geolocation` is not used there: WKWebView would ask a
// second time, for the page's origin ("localhost").
//
// A fix is stamped on the server's timeline like the browser's is
// (`ask-location.ts`).
import { isBridgeError, type JetlagBridge } from "@jetlag/bridge";
import type {
  DeviceFix,
  LocationEvent,
  LocationSource,
} from "./ask-location.ts";

/** The part of `bridge.location` this needs. */
export type NativeLocationBridge = Pick<
  JetlagBridge["location"],
  | "permissionStatus"
  | "requestPermission"
  | "getCurrent"
  | "startWatch"
  | "stopWatch"
  | "addListener"
>;

type WireFix = Awaited<ReturnType<NativeLocationBridge["getCurrent"]>>;

export function nativeLocation(options: {
  location: NativeLocationBridge;
  serverNow: () => Temporal.Instant;
  localNow: () => Temporal.Instant;
}): LocationSource {
  const { location } = options;

  const fixOf = (wire: WireFix): DeviceFix => {
    const taken = Temporal.Instant.from(wire.at);
    // A timestamp from the future is a device clock that is off.
    const age = taken.until(options.localNow(), { largestUnit: "second" });
    const now = options.serverNow();
    return {
      lat: wire.lat,
      lon: wire.lon,
      accuracyM: wire.acc,
      fixAt: age.sign < 0 ? now : now.subtract(age),
    };
  };

  const failed = (error: unknown): LocationEvent => ({
    kind: isBridgeError(error, "permissionDenied") ? "denied" : "unavailable",
  });

  /**
   * The OS prompt is the app's own and comes once: when nobody has decided,
   * it is asked here, through the shell's existing flow. `undefined` when
   * the person has said yes.
   */
  async function allowed(): Promise<LocationEvent | undefined> {
    try {
      let status = await location.permissionStatus();
      if (status.authorization === "notDetermined") {
        status = await location.requestPermission("whenInUse");
      }
      return status.authorization === "whenInUse"
        ? undefined
        : { kind: "denied" };
    } catch (error) {
      return failed(error);
    }
  }

  // One native watch, however many screens listen.
  const listeners = new Set<(event: LocationEvent) => void>();
  let handle: { remove(): void } | undefined;
  let starting: Promise<void> | undefined;

  const emit = (event: LocationEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };

  async function start(): Promise<void> {
    const refused = await allowed();
    if (refused !== undefined) return emit(refused);
    if (listeners.size === 0) return;
    handle ??= location.addListener("fix", (wire) =>
      emit({
        kind: "fix",
        fix: fixOf(wire),
      }));
    try {
      await location.startWatch();
    } catch (error) {
      emit(failed(error));
    }
  }

  function stop(): void {
    handle?.remove();
    handle = undefined;
    starting = undefined;
    void location.stopWatch().catch(() => {});
  }

  const source: LocationSource = {
    watch(listener) {
      listeners.add(listener);
      if (listeners.size === 1) starting = start();
      // The watch is running already: this listener gets the held position.
      else {
        void source.current().then((event) => {
          if (listeners.has(listener)) listener(event);
        });
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return;
        // A watch that is still starting is stopped once it has.
        void (starting ?? Promise.resolve()).then(() => {
          if (listeners.size === 0) stop();
        });
      };
    },
    async current(maxAgeMs = 20_000) {
      const refused = await allowed();
      if (refused !== undefined) return refused;
      try {
        return { kind: "fix", fix: fixOf(await location.getCurrent(maxAgeMs)) };
      } catch (error) {
        return failed(error);
      }
    },
  };
  return source;
}

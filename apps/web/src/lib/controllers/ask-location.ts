// The seekers' own position for asking (03 §2.9.3, §5.4): where the question
// is asked from and where a thermometer starts and ends. A fix is stamped on
// the server's timeline, because the rules judge its age against server time
// (R11): the age on this device is taken off the server's now.
//
// TODO(NAT-04a): the shells report fixes through the bridge's location
// session. Until then the browser's geolocation is used on every platform.
import type { Length } from "@jetlag/rules";

/** A position with its accuracy and when it was taken, on server time. */
export interface DeviceFix {
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
  readonly fixAt: Temporal.Instant;
}

export type LocationEvent =
  | { readonly kind: "fix"; readonly fix: DeviceFix }
  /** The person said no, or the device has it switched off. */
  | { readonly kind: "denied" }
  /** No position could be found. */
  | { readonly kind: "unavailable" };

export interface LocationSource {
  /**
   * Follows the position until the returned function is called. The listener
   * is never called from inside `watch` itself: the first event comes later,
   * as it does from a device.
   */
  watch(listener: (event: LocationEvent) => void): () => void;
  /**
   * One position, asked for now. A held one up to `maxAgeMs` old will do
   * (20 s by default); an answer needs one taken after the question, so it
   * asks for `0`.
   */
  current(maxAgeMs?: number): Promise<LocationEvent>;
}

/**
 * `source.watch(listener)` for a caller that keeps the returned function and
 * may start a watch again from its own listener. Events a source sends from
 * inside `watch`, against its contract, come a microtask later, once the
 * caller holds the function: called at once, the listener would see no watch
 * yet and start another, and so on until the stack runs out.
 */
export function followLocation(
  source: LocationSource,
  listener: (event: LocationEvent) => void,
): () => void {
  let ended = false;
  let early: LocationEvent[] | undefined = [];
  const stop = source.watch((event) => {
    if (ended) return;
    if (early !== undefined) early.push(event);
    else listener(event);
  });
  const held = early;
  early = undefined;
  if (held.length > 0) {
    queueMicrotask(() => {
      for (const event of held) if (!ended) listener(event);
    });
  }
  return () => {
    ended = true;
    stop();
  };
}

interface PositionLike {
  coords: { latitude: number; longitude: number; accuracy: number };
  timestamp: number;
}

/** What the page keeps of `navigator.geolocation`. */
export interface GeolocationLike {
  watchPosition(
    success: (position: PositionLike) => void,
    failure: (error: { code: number }) => void,
    options?: PositionOptions,
  ): number;
  getCurrentPosition(
    success: (position: PositionLike) => void,
    failure: (error: { code: number }) => void,
    options?: PositionOptions,
  ): void;
  clearWatch(id: number): void;
}

interface PositionOptions {
  enableHighAccuracy?: boolean;
  maximumAge?: number;
  timeout?: number;
}

const PERMISSION_DENIED = 1;
const OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 30_000,
};

/**
 * The browser's geolocation as a source. `serverNow` and `localNow` are read
 * together to turn the device's timestamp into server time.
 */
export function browserLocation(options: {
  geolocation: GeolocationLike | undefined;
  serverNow: () => Temporal.Instant;
  localNow: () => Temporal.Instant;
}): LocationSource | undefined {
  const { geolocation } = options;
  if (geolocation === undefined) return undefined;
  const fixOf = (position: PositionLike): LocationEvent => {
    const taken = Temporal.Instant.fromEpochMilliseconds(position.timestamp);
    // A timestamp from the future is a device clock that is off.
    const age = taken.until(options.localNow(), { largestUnit: "second" });
    const now = options.serverNow();
    return {
      kind: "fix",
      fix: {
        lat: position.coords.latitude,
        lon: position.coords.longitude,
        accuracyM: position.coords.accuracy,
        fixAt: age.sign < 0 ? now : now.subtract(age),
      },
    };
  };
  const failed = (error: { code: number }): LocationEvent => ({
    kind: error.code === PERMISSION_DENIED ? "denied" : "unavailable",
  });
  return {
    watch(listener) {
      const id = geolocation.watchPosition(
        (position) => listener(fixOf(position)),
        (error) => listener(failed(error)),
        OPTIONS,
      );
      return () => geolocation.clearWatch(id);
    },
    current(maxAgeMs = 20_000) {
      return new Promise((resolve) => {
        geolocation.getCurrentPosition(
          (position) => resolve(fixOf(position)),
          (error) => resolve(failed(error)),
          { ...OPTIONS, maximumAge: maxAgeMs, timeout: 4_000 },
        );
      });
    },
  };
}

const EARTH_RADIUS_M = 6_371_008.8;

/**
 * Straight-line distance in metres, for the thermometer's progress bar. The
 * server's check (`pinsFarEnough`) is the geodesic one and decides.
 */
export function crowFlightM(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const METRES: Readonly<Record<Length["unit"], number>> = {
  m: 1,
  km: 1000,
  cm: 0.01,
  ft: 0.3048,
  mi: 1609.344,
  in: 0.0254,
};

/** A length in metres. */
export function metresOf(length: Length): number {
  return length.value * METRES[length.unit];
}

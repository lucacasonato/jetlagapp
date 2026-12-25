// Scripted movement. A route is a list of waypoints (GPX-like: a track of
// points), a walking speed and a jitter. A walker follows it and makes one
// fix per interval, with the jitter added to each.
import { geodesicDistanceM, type LonLat } from "@jetlag/geo";
import { parseGpx } from "@jetlag/fixtures";
import type { Rng } from "./rng.ts";

export type { LonLat };

/** A fix every five seconds, as a phone in the foreground gives. */
export const FIX_INTERVAL_SECONDS = 5;
/** A brisk walk. */
export const WALKING_SPEED_MPS = 1.4;

export interface RouteSpec {
  name: string;
  waypoints: readonly LonLat[];
  speedMps: number;
  /** Standard deviation of the noise on each fix, in metres. */
  jitterM: number;
  /** At the end: turn back (`pingpong`) or stay (`stop`). */
  atEnd: "stop" | "pingpong";
}

/** A position some time into a walk. */
export interface TimedFix {
  /** Seconds since the walk began. */
  offsetSeconds: number;
  lon: number;
  lat: number;
  /** The accuracy to report, in metres. */
  accuracyM: number;
  /** Speed over the last interval, in metres per second. */
  speedMps: number;
}

const M_PER_DEG_LAT = 111_320;

/** Moves `from` by metres east and north (fine at the scale of a city). */
export function offsetBy(from: LonLat, eastM: number, northM: number): LonLat {
  const cos = Math.cos(from.lat * Math.PI / 180);
  return {
    lon: from.lon + eastM / (M_PER_DEG_LAT * cos),
    lat: from.lat + northM / M_PER_DEG_LAT,
  };
}

/** Length of the whole polyline, in metres. */
export function routeLengthM(waypoints: readonly LonLat[]): number {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += geodesicDistanceM(waypoints[i - 1]!, waypoints[i]!);
  }
  return total;
}

/** The point `along` metres from the start of the polyline. */
export function pointAlong(
  waypoints: readonly LonLat[],
  along: number,
): LonLat {
  let left = Math.max(0, along);
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]!;
    const b = waypoints[i]!;
    const length = geodesicDistanceM(a, b);
    if (left <= length || i === waypoints.length - 1) {
      const t = length === 0 ? 1 : Math.min(1, left / length);
      return {
        lon: a.lon + (b.lon - a.lon) * t,
        lat: a.lat + (b.lat - a.lat) * t,
      };
    }
    left -= length;
  }
  return waypoints[0]!;
}

/** Follows a route in steps of the fix interval. Deterministic for a seed. */
export class Walker {
  readonly spec: RouteSpec;
  readonly #rng: Rng;
  readonly #length: number;
  #seconds = 0;

  constructor(spec: RouteSpec, rng: Rng) {
    if (spec.waypoints.length === 0) {
      throw new RangeError("a route needs points");
    }
    this.spec = spec;
    this.#rng = rng;
    this.#length = routeLengthM(spec.waypoints);
  }

  /** Metres walked so far, with the turn at the end applied. */
  #along(seconds: number): number {
    const walked = seconds * this.spec.speedMps;
    if (this.#length === 0) return 0;
    if (this.spec.atEnd === "stop") return Math.min(walked, this.#length);
    const lap = walked % (2 * this.#length);
    return lap <= this.#length ? lap : 2 * this.#length - lap;
  }

  /** Where the walker is, without noise. */
  get position(): LonLat {
    return pointAlong(this.spec.waypoints, this.#along(this.#seconds));
  }

  /** Seconds walked so far. */
  get elapsedSeconds(): number {
    return this.#seconds;
  }

  /** The walker has reached the end of a `stop` route. */
  get arrived(): boolean {
    return this.spec.atEnd === "stop" &&
      this.#seconds * this.spec.speedMps >= this.#length;
  }

  /** The next fix, one interval later. */
  step(): TimedFix {
    const before = this.#along(this.#seconds);
    this.#seconds += FIX_INTERVAL_SECONDS;
    const after = this.#along(this.#seconds);
    const clean = pointAlong(this.spec.waypoints, after);
    const noisy = offsetBy(
      clean,
      this.#rng.gauss(this.spec.jitterM),
      this.#rng.gauss(this.spec.jitterM),
    );
    return {
      offsetSeconds: this.#seconds,
      lon: noisy.lon,
      lat: noisy.lat,
      accuracyM: Math.round(3 + this.#rng.next() * 7),
      speedMps: Math.abs(after - before) / FIX_INTERVAL_SECONDS,
    };
  }

  /** The fixes of the next `seconds` seconds, one per interval. */
  steps(seconds: number): TimedFix[] {
    const out: TimedFix[] = [];
    for (let s = 0; s < seconds; s += FIX_INTERVAL_SECONDS) {
      out.push(this.step());
    }
    return out;
  }
}

/** A route from the first track of a GPX file. The times are ignored. */
export function routeFromGpx(
  name: string,
  text: string,
  options: { speedMps?: number; jitterM?: number } = {},
): RouteSpec {
  return {
    name,
    waypoints: parseGpx(text).waypoints.map((w) => w.position),
    speedMps: options.speedMps ?? WALKING_SPEED_MPS,
    jitterM: options.jitterM ?? 3,
    atEnd: "stop",
  };
}

/** A place a route may visit: a station of the map. */
export interface Place {
  id: string;
  name: string;
  position: LonLat;
}

/**
 * A walk through `count` places of the map, starting at `from`. At each step
 * it goes to the nearest place not visited yet, with a little choice from the
 * generator so that bots differ.
 */
export function tourOf(
  places: readonly Place[],
  from: Place,
  count: number,
  rng: Rng,
): Place[] {
  const tour = [from];
  const left = places.filter((p) => p.id !== from.id);
  while (tour.length < count && left.length > 0) {
    const last = tour.at(-1)!;
    const byDistance = [...left].sort((a, b) =>
      geodesicDistanceM(last.position, a.position) -
      geodesicDistanceM(last.position, b.position)
    );
    const next = byDistance[rng.int(0, Math.min(2, byDistance.length - 1))]!;
    tour.push(next);
    left.splice(left.indexOf(next), 1);
  }
  return tour;
}

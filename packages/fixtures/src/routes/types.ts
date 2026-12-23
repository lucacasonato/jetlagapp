import type { LonLat } from "@jetlag/geo";

export type RouteKind = "walking" | "train" | "end_game_approach";

/** One location fix: time since the route started, and a position. */
export type RouteWaypoint = {
  readonly offset: Temporal.Duration;
  readonly position: LonLat;
};

export type FixtureRoute = {
  /** Also the GPX file name: `gpx/<id>.gpx`. */
  readonly id: string;
  readonly kind: RouteKind;
  /** The map version the route was made for. */
  readonly mapVersionId: string;
  readonly startsAt: Temporal.Instant;
  readonly timeZone: string;
  readonly waypoints: readonly RouteWaypoint[];
  /** For the end-game approach: the hiding spot the route walks to. */
  readonly target: LonLat | null;
};

/**
 * The stored form of a route: `[seconds since start, lon, lat]` per fix,
 * with coordinates rounded to 1e-6 degrees. Plain numbers keep the generated
 * data file small. `routeFromData` turns it into a `FixtureRoute`.
 */
export type RouteData = {
  readonly id: string;
  readonly kind: RouteKind;
  readonly mapVersionId: string;
  readonly target: readonly [lon: number, lat: number] | null;
  readonly fixes: readonly (readonly [
    seconds: number,
    lon: number,
    lat: number,
  ])[];
};

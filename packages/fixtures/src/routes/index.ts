// Fixture routes on the small synthetic map: walking, train and an end-game
// approach. Typed waypoints here, GPX files under `gpx/` for the simulators
// (05 §17.3). Both are generated from the map by `generate.ts` and checked by
// a test, so they cannot drift from it.
import { hours, seconds } from "@jetlag/time";
import { FIXTURE_TIME_ZONE, fixtureEpoch } from "../time.ts";
import { toGpx } from "./gpx.ts";
import { ROUTE_DATA } from "./data.ts";
import type {
  FixtureRoute,
  RouteData,
  RouteKind,
  RouteWaypoint,
} from "./types.ts";

export { parseGpx, toGpx } from "./gpx.ts";
export {
  FIX_INTERVAL_SECONDS,
  generateRoutes,
  renderRouteData,
} from "./generate.ts";
export { ROUTE_DATA } from "./data.ts";
export type {
  FixtureRoute,
  RouteData,
  RouteKind,
  RouteWaypoint,
} from "./types.ts";

/** Hours after the fixture epoch at which each route starts. */
const START_AFTER_HOURS: Readonly<Record<RouteKind, number>> = {
  walking: 0,
  train: 1,
  end_game_approach: 3,
};

export function routeFromData(data: RouteData): FixtureRoute {
  const waypoints: RouteWaypoint[] = data.fixes.map(([s, lon, lat]) => ({
    offset: seconds(s),
    position: { lon, lat },
  }));
  return {
    id: data.id,
    kind: data.kind,
    mapVersionId: data.mapVersionId,
    startsAt: fixtureEpoch().add(hours(START_AFTER_HOURS[data.kind])),
    timeZone: FIXTURE_TIME_ZONE,
    waypoints,
    target: data.target === null
      ? null
      : { lon: data.target[0], lat: data.target[1] },
  };
}

/** All fixture routes. */
export function fixtureRoutes(): readonly FixtureRoute[] {
  return ROUTE_DATA.map(routeFromData);
}

export function fixtureRoute(kind: RouteKind): FixtureRoute {
  const data = ROUTE_DATA.find((r) => r.kind === kind);
  if (data === undefined) throw new RangeError(`no route of kind ${kind}`);
  return routeFromData(data);
}

/** The GPX text of a route. Identical to the file in `gpx/`. */
export function routeGpx(kind: RouteKind): string {
  return toGpx(fixtureRoute(kind));
}

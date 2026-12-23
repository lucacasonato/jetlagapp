// GPX 1.1 for fixture routes: one track with one segment. The writer is
// stable (same route, same text) so the files under `gpx/` can be checked
// against it. Times are UTC instants from the route's start.
import type { FixtureRoute, RouteWaypoint } from "./types.ts";

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<gpx version="1.1" creator="@jetlag/fixtures" ' +
  'xmlns="http://www.topografix.com/GPX/1/1">\n';

/** The route as GPX text, ending in a newline. */
export function toGpx(route: FixtureRoute): string {
  const points = route.waypoints.map((w) =>
    `      <trkpt lat="${w.position.lat.toFixed(6)}" lon="${
      w.position.lon.toFixed(6)
    }"><time>${route.startsAt.add(w.offset).toString()}</time></trkpt>\n`
  );
  return HEADER +
    `  <trk>\n    <name>${route.id}</name>\n    <trkseg>\n` +
    points.join("") +
    "    </trkseg>\n  </trk>\n</gpx>\n";
}

/**
 * Reads the first track of a GPX file, such as one written by `toGpx`.
 * `startsAt` is the time of the first point. Other GPX features are ignored.
 */
export function parseGpx(
  text: string,
): { startsAt: Temporal.Instant; waypoints: RouteWaypoint[] } {
  const points = [
    ...text.matchAll(
      /<trkpt\s+lat="([^"]+)"\s+lon="([^"]+)"\s*>\s*<time>([^<]+)<\/time>/g,
    ),
  ];
  const first = points[0];
  if (first === undefined) throw new Error("GPX has no track points");
  const startsAt = Temporal.Instant.from(first[3]!);
  return {
    startsAt,
    waypoints: points.map((p) => ({
      offset: startsAt.until(Temporal.Instant.from(p[3]!), {
        largestUnit: "second",
      }),
      position: { lon: Number(p[2]), lat: Number(p[1]) },
    })),
  };
}

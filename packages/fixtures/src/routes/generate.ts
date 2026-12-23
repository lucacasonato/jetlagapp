// Derives the fixture routes from the small synthetic map. Pure and seeded.
// Run through the "routes are up to date" test, which compares the output
// with the committed data and GPX files. `UPDATE_FIXTURES=1` rewrites them.
import { geodesicDistanceM, type LonLat, type MapIndex } from "@jetlag/geo";
import { FOUND_DISTANCE } from "@jetlag/rules";
import { FixtureRng } from "../seed.ts";
import type { RouteData } from "./types.ts";

/** Seconds between two fixes. */
export const FIX_INTERVAL_SECONDS = 10;

const METRES_PER_DEGREE = 111_320;

const round6 = (deg: number): number => Math.round(deg * 1e6) / 1e6;

function offsetBy(p: LonLat, eastM: number, northM: number): LonLat {
  return {
    lon: p.lon +
      eastM / (METRES_PER_DEGREE * Math.cos((p.lat * Math.PI) / 180)),
    lat: p.lat + northM / METRES_PER_DEGREE,
  };
}

type Path = {
  readonly points: readonly LonLat[];
  /** Distance from the start at each point, metres. */
  readonly along: readonly number[];
  readonly length: number;
};

function pathOf(points: readonly LonLat[]): Path {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + geodesicDistanceM(points[i - 1]!, points[i]!));
  }
  return { points, along, length: along[along.length - 1]! };
}

function positionAt(path: Path, d: number): LonLat {
  if (d <= 0) return path.points[0]!;
  if (d >= path.length) return path.points[path.points.length - 1]!;
  let i = 1;
  while (path.along[i]! < d) i++;
  const span = path.along[i]! - path.along[i - 1]!;
  const t = span === 0 ? 0 : (d - path.along[i - 1]!) / span;
  const a = path.points[i - 1]!;
  const b = path.points[i]!;
  return { lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t };
}

type Walk = {
  readonly path: Path;
  /** Speed in m/s at a distance along the path. */
  readonly speed: (d: number) => number;
  /** Stand still for some seconds when reaching these distances. */
  readonly dwells?: readonly { at: number; seconds: number }[];
  /** Position noise, metres. */
  readonly noiseM?: number;
  readonly rng: FixtureRng;
};

/** Fixes every `FIX_INTERVAL_SECONDS` along a path. */
function walk(w: Walk): [number, number, number][] {
  const fixes: [number, number, number][] = [];
  const pending = [...(w.dwells ?? [])];
  const noise = w.noiseM ?? 0;
  const emit = (t: number, d: number, noisy: boolean): void => {
    let p = positionAt(w.path, d);
    if (noisy && noise > 0) {
      p = offsetBy(p, w.rng.range(-noise, noise), w.rng.range(-noise, noise));
    }
    fixes.push([t, round6(p.lon), round6(p.lat)]);
  };
  let t = 0;
  let d = 0;
  emit(t, d, false);
  for (;;) {
    const next = pending[0];
    if (next !== undefined && d >= next.at) {
      pending.shift();
      for (let s = 0; s < next.seconds; s += FIX_INTERVAL_SECONDS) {
        t += FIX_INTERVAL_SECONDS;
        emit(t, d, false);
      }
      continue;
    }
    if (d >= w.path.length) break;
    d = Math.min(w.path.length, d + w.speed(d) * FIX_INTERVAL_SECONDS);
    t += FIX_INTERVAL_SECONDS;
    emit(t, d, d < w.path.length);
  }
  return fixes;
}

function stationAt(index: MapIndex, i: number): LonLat {
  return { lon: index.stations.lon[i]!, lat: index.stations.lat[i]! };
}

function walkingRoute(index: MapIndex, rng: FixtureRng): RouteData {
  const n = index.stations.count;
  // The first pair of stations 600 to 900 m apart, in id order.
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = stationAt(index, i);
      const b = stationAt(index, j);
      const d = geodesicDistanceM(a, b);
      if (d < 600 || d > 900) continue;
      // Two legs at a right angle, like streets.
      const path = pathOf([a, { lon: b.lon, lat: a.lat }, b]);
      return {
        id: "walking",
        kind: "walking",
        mapVersionId: index.mapVersionId,
        target: null,
        fixes: walk({ path, speed: () => 1.4, noiseM: 2, rng }),
      };
    }
  }
  throw new Error("no station pair 600 to 900 m apart");
}

const TRAIN_MODES: ReadonlySet<string> = new Set([
  "rail",
  "light_rail",
  "metro",
]);
const TRAIN_STOPS = 5;
const CRUISE = 14; // m/s
const ACCEL = 0.8; // m/s^2

function trainRoute(index: MapIndex, rng: FixtureRng): RouteData {
  const pattern = index.patterns.find((p) =>
    TRAIN_MODES.has(index.lines[p.line]!.mode) &&
    p.stops.slice(0, TRAIN_STOPS).every(Boolean) &&
    p.stations.length >= TRAIN_STOPS
  );
  if (pattern === undefined) throw new Error("no train pattern found");
  const shape: LonLat[] = [];
  for (let i = 0; i < pattern.shape.length; i += 2) {
    shape.push({ lon: pattern.shape[i]!, lat: pattern.shape[i + 1]! });
  }
  // Shape vertex nearest to each of the first stops.
  const stopVertex = pattern.stations.slice(0, TRAIN_STOPS).map((s) => {
    const at = stationAt(index, s);
    let best = 0;
    let bestD = Infinity;
    shape.forEach((v, k) => {
      const d = geodesicDistanceM(at, v);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    return best;
  });
  const from = stopVertex[0]!;
  const to = stopVertex[stopVertex.length - 1]!;
  if (to <= from) throw new Error("train stops are not in shape order");
  const path = pathOf(shape.slice(from, to + 1));
  const stops = stopVertex.map((v) => path.along[v - from]!);
  const distToStop = (d: number): number =>
    Math.min(...stops.map((s) => Math.abs(s - d)));
  return {
    id: "train",
    kind: "train",
    mapVersionId: index.mapVersionId,
    target: null,
    fixes: walk({
      path,
      speed: (d) =>
        Math.max(1.5, Math.min(CRUISE, Math.sqrt(2 * ACCEL * distToStop(d)))),
      // Dwell at the stops between the first and the last.
      dwells: stops.slice(1, -1).map((at) => ({ at, seconds: 30 })),
      noiseM: 1,
      rng,
    }),
  };
}

const APPROACH_START_M = 500;

function endGameRoute(index: MapIndex, rng: FixtureRng): RouteData {
  const targetStation = Math.floor(index.stations.count / 2);
  const target = stationAt(index, targetStation);
  // Come in from a direction that starts inside the border.
  let start: LonLat | undefined;
  for (const bearing of [225, 270, 180, 315, 135, 90, 0, 45]) {
    const rad = (bearing * Math.PI) / 180;
    const p = offsetBy(
      target,
      Math.sin(rad) * APPROACH_START_M,
      Math.cos(rad) * APPROACH_START_M,
    );
    if (index.border.locate(p).length > 0) {
      start = p;
      break;
    }
  }
  if (start === undefined) throw new Error("no approach direction inside");
  // Stop at the found distance from the target, on the line in.
  const full = pathOf([start, target]);
  const stopAt = full.length - FOUND_DISTANCE.metric.value;
  const path = pathOf([start, positionAt(full, stopAt)]);
  const toGo = (d: number): number => path.length - d;
  return {
    id: "end_game_approach",
    kind: "end_game_approach",
    mapVersionId: index.mapVersionId,
    target: [round6(target.lon), round6(target.lat)],
    fixes: walk({
      path,
      // Slows down in the last 100 m, then creeps in.
      speed: (d) => toGo(d) > 100 ? 1.5 : toGo(d) > 20 ? 1 : 0.5,
      dwells: [{ at: path.length, seconds: 30 }],
      noiseM: 1.5,
      rng,
    }),
  };
}

/** The three routes on a map: walking, train and end-game approach. */
export function generateRoutes(index: MapIndex): RouteData[] {
  const rng = new FixtureRng(`routes/${index.mapVersionId}`);
  return [
    walkingRoute(index, rng.fork("walking")),
    trainRoute(index, rng.fork("train")),
    endGameRoute(index, rng.fork("end_game_approach")),
  ];
}

/** The text of `data.ts` for a set of routes. */
export function renderRouteData(routes: readonly RouteData[]): string {
  const body = routes.map((r) => {
    const fixes = r.fixes.map((f) => `      [${f.join(", ")}],\n`).join("");
    return `  {\n    id: ${JSON.stringify(r.id)},\n    kind: ${
      JSON.stringify(r.kind)
    },\n    mapVersionId: ${JSON.stringify(r.mapVersionId)},\n    target: ${
      JSON.stringify(r.target)
    },\n    fixes: [\n${fixes}    ],\n  },\n`;
  }).join("");
  return "// Generated by `generateRoutes` from the small synthetic map. " +
    "Do not edit.\n// Regenerate: UPDATE_FIXTURES=1 pnpm exec vitest run " +
    'packages/fixtures\nimport type { RouteData } from "./types.ts";\n\n' +
    `export const ROUTE_DATA: readonly RouteData[] = [\n${body}];\n`;
}

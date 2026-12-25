import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { geodesicDistanceM } from "@jetlag/geo";
import { routeGpx } from "@jetlag/fixtures";
import { monacoStations } from "./places.ts";
import { Rng } from "./rng.ts";
import {
  FIX_INTERVAL_SECONDS,
  type LonLat,
  pointAlong,
  routeFromGpx,
  routeLengthM,
  type RouteSpec,
  tourOf,
  Walker,
} from "./routes.ts";

const A: LonLat = { lon: 7.42, lat: 43.74 };
const B: LonLat = { lon: 7.43, lat: 43.74 };
const C: LonLat = { lon: 7.43, lat: 43.75 };

const spec = (over: Partial<RouteSpec> = {}): RouteSpec => ({
  name: "test",
  waypoints: [A, B, C],
  speedMps: 1.4,
  jitterM: 0,
  atEnd: "stop",
  ...over,
});

Deno.test("a seed gives the same numbers, and forks differ", () => {
  const a = new Rng(7);
  const b = new Rng(7);
  assertEquals([a.next(), a.next(), a.int(0, 9)], [
    b.next(),
    b.next(),
    b.int(0, 9),
  ]);
  assert(new Rng(7).fork("x").next() !== new Rng(7).fork("y").next());
  assertEquals(
    new Rng(3).shuffle([1, 2, 3, 4, 5]),
    new Rng(3).shuffle([
      1,
      2,
      3,
      4,
      5,
    ]),
  );
});

Deno.test("pointAlong follows the polyline", () => {
  const length = routeLengthM([A, B, C]);
  assertAlmostEquals(pointAlong([A, B, C], 0).lon, A.lon, 1e-9);
  assertAlmostEquals(pointAlong([A, B, C], length).lat, C.lat, 1e-9);
  const half = pointAlong([A, B], geodesicDistanceM(A, B) / 2);
  assertAlmostEquals(half.lon, (A.lon + B.lon) / 2, 1e-6);
});

Deno.test("a walker covers the speed, stops at the end and turns back", () => {
  const walker = new Walker(spec(), new Rng(1));
  const fixes = walker.steps(60);
  assertEquals(fixes.length, 60 / FIX_INTERVAL_SECONDS);
  assertEquals(fixes.at(-1)!.offsetSeconds, 60);
  // 60 s at 1.4 m/s is 84 m from the start.
  assertAlmostEquals(
    geodesicDistanceM(A, { lon: fixes.at(-1)!.lon, lat: fixes.at(-1)!.lat }),
    84,
    1,
  );
  const stop = new Walker(spec(), new Rng(1));
  stop.steps(3600);
  assert(stop.arrived);
  assertAlmostEquals(stop.position.lat, C.lat, 1e-9);
  const back = new Walker(spec({ atEnd: "pingpong" }), new Rng(1));
  back.steps(3600);
  assert(!back.arrived);
});

Deno.test("jitter is bounded and repeats for a seed", () => {
  const noisy = (seed: number) =>
    new Walker(spec({ jitterM: 5 }), new Rng(seed)).steps(120);
  assertEquals(noisy(4), noisy(4));
  assert(JSON.stringify(noisy(4)) !== JSON.stringify(noisy(5)));
  const clean = new Walker(spec(), new Rng(4)).steps(120);
  noisy(4).forEach((fix, i) => {
    const off = geodesicDistanceM(
      { lon: fix.lon, lat: fix.lat },
      { lon: clean[i]!.lon, lat: clean[i]!.lat },
    );
    // Three uniforms at most 1.5 each way, doubled: under 3 deviations per axis.
    assert(off < 5 * 3 * Math.SQRT2, `${off} m`);
  });
});

Deno.test("a GPX track becomes a route", () => {
  const route = routeFromGpx("walking", routeGpx("walking"));
  assert(route.waypoints.length > 10);
  assertEquals(route.atEnd, "stop");
});

Deno.test("Monaco has stations to walk between, and tours are repeatable", async () => {
  const places = await monacoStations();
  assert(places.length >= 20);
  const tour = (seed: number) =>
    tourOf(places, places[0]!, 5, new Rng(seed)).map((p) => p.id);
  assertEquals(tour(1), tour(1));
  assertEquals(new Set(tour(1)).size, 5);
});

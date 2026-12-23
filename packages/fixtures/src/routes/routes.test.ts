import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { geodesicDistanceM } from "@jetlag/geo";
import { FOUND_DISTANCE } from "@jetlag/rules";
import { loadSmallMap } from "../map.ts";
import { generateRoutes, renderRouteData } from "./generate.ts";
import { parseGpx, toGpx } from "./gpx.ts";
import {
  fixtureRoute,
  fixtureRoutes,
  routeFromData,
  routeGpx,
} from "./index.ts";

const here = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));
const update = process.env["UPDATE_FIXTURES"] === "1";

describe("generated route files", () => {
  test("data.ts and gpx/*.gpx match the small map", async () => {
    const { index } = await loadSmallMap();
    const generated = generateRoutes(index);
    const dataText = renderRouteData(generated);
    const gpxFiles = generated.map((d) => ({
      path: here(`../../gpx/${d.id}.gpx`),
      text: toGpx(routeFromData(d)),
    }));
    if (update) {
      writeFileSync(here("./data.ts"), dataText);
      for (const f of gpxFiles) writeFileSync(f.path, f.text);
    }
    // `deno fmt` reformats data.ts, so compare the values, not the text.
    expect(fixtureRoutes().map((r) => r.id)).toEqual(
      generated.map((d) => d.id),
    );
    const { ROUTE_DATA } = await import("./data.ts");
    expect(JSON.parse(JSON.stringify(ROUTE_DATA))).toEqual(
      JSON.parse(JSON.stringify(generated)),
    );
    for (const f of gpxFiles) {
      expect(readFileSync(f.path, "utf8")).toBe(f.text);
    }
  });

  test("generation is deterministic", async () => {
    const { index } = await loadSmallMap();
    expect(generateRoutes(index)).toEqual(generateRoutes(index));
  });
});

describe("routes", () => {
  test("one route per kind, made for the small map", async () => {
    const { index } = await loadSmallMap();
    expect(fixtureRoutes().map((r) => r.kind)).toEqual([
      "walking",
      "train",
      "end_game_approach",
    ]);
    for (const r of fixtureRoutes()) {
      expect(r.mapVersionId).toBe(index.mapVersionId);
      expect(r.timeZone).toBe("Europe/Zurich");
      expect(r.waypoints.length).toBeGreaterThan(20);
      expect(r.waypoints.length).toBeLessThan(400);
    }
  });

  test("offsets are exact, start at zero and strictly increase", () => {
    for (const r of fixtureRoutes()) {
      expect(r.waypoints[0]!.offset.total("seconds")).toBe(0);
      for (let i = 1; i < r.waypoints.length; i++) {
        const prev = r.waypoints[i - 1]!.offset;
        const cur = r.waypoints[i]!.offset;
        expect(Temporal.Duration.compare(cur, prev)).toBe(1);
        expect(cur.subtract(prev).total("seconds")).toBe(10);
      }
    }
  });

  test("every fix is inside the map border", async () => {
    const { index } = await loadSmallMap();
    for (const r of fixtureRoutes()) {
      for (const w of r.waypoints) {
        expect(index.border.locate(w.position)).toEqual(["border"]);
      }
    }
  });

  test("speeds are plausible for each kind", () => {
    const peak = (kind: Parameters<typeof fixtureRoute>[0]): number => {
      const w = fixtureRoute(kind).waypoints;
      let max = 0;
      for (let i = 1; i < w.length; i++) {
        max = Math.max(
          max,
          geodesicDistanceM(w[i - 1]!.position, w[i]!.position) / 10,
        );
      }
      return max;
    };
    expect(peak("walking")).toBeLessThan(2.5);
    expect(peak("end_game_approach")).toBeLessThan(2.5);
    expect(peak("train")).toBeGreaterThan(8);
    expect(peak("train")).toBeLessThan(20);
  });

  test("the train route follows a line and stops at stations", async () => {
    const { index } = await loadSmallMap();
    const train = fixtureRoute("train");
    const slow = train.waypoints.filter((w, i) =>
      i > 0 &&
      w.position.lon === train.waypoints[i - 1]!.position.lon &&
      w.position.lat === train.waypoints[i - 1]!.position.lat
    );
    // Three intermediate stops, 30 s each: the fix repeats twice after arrival.
    expect(slow.length).toBe(6);
    for (const w of slow) {
      let nearest = Infinity;
      for (let s = 0; s < index.stations.count; s++) {
        nearest = Math.min(
          nearest,
          geodesicDistanceM(w.position, {
            lon: index.stations.lon[s]!,
            lat: index.stations.lat[s]!,
          }),
        );
      }
      expect(nearest).toBeLessThan(150);
    }
  });

  test("the end-game route ends at the found distance from the target", () => {
    const route = fixtureRoute("end_game_approach");
    expect(route.target).not.toBeNull();
    const first = route.waypoints[0]!.position;
    const last = route.waypoints[route.waypoints.length - 1]!.position;
    expect(geodesicDistanceM(first, route.target!)).toBeGreaterThan(450);
    expect(geodesicDistanceM(last, route.target!)).toBeLessThan(
      FOUND_DISTANCE.metric.value + 0.1,
    );
  });
});

describe("GPX", () => {
  test("files match the typed routes and read back", () => {
    for (const kind of ["walking", "train", "end_game_approach"] as const) {
      const route = fixtureRoute(kind);
      const text = routeGpx(kind);
      expect(text).toBe(
        readFileSync(here(`../../gpx/${route.id}.gpx`), "utf8"),
      );
      const back = parseGpx(text);
      expect(back.startsAt.equals(route.startsAt)).toBe(true);
      expect(back.waypoints).toHaveLength(route.waypoints.length);
      route.waypoints.forEach((w, i) => {
        const b = back.waypoints[i]!;
        expect(Temporal.Duration.compare(b.offset, w.offset)).toBe(0);
        expect(b.position).toEqual(w.position);
      });
    }
  });

  test("is GPX 1.1 with a single track", () => {
    const text = routeGpx("walking");
    expect(text).toContain('<gpx version="1.1"');
    expect(text.match(/<trk>/g)).toHaveLength(1);
    expect(text).toMatch(/<time>2026-06-13T07:00:00Z<\/time>/);
  });
});

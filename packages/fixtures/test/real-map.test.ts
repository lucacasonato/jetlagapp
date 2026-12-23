import { describe, expect, test } from "vitest";
import { computeAnswer, MapFileError } from "@jetlag/geo";
import {
  loadRealMap,
  REAL_MAP_PINS,
  type RealMapReader,
} from "../src/real-map.ts";
import { fsReader, loadRealMapFromDisk } from "../node/real-map.ts";
import { CASES, distanceM, PLACES, run } from "./real-map-cases.ts";

describe("the Monaco fixture map", () => {
  test("loads from the pinned files and caches", async () => {
    const map = await loadRealMapFromDisk();
    expect(map.manifestSha256).toBe(REAL_MAP_PINS.monaco);
    expect(await loadRealMapFromDisk()).toBe(map);
    expect(map.bundle.mapVersionId).toBe(map.manifest.mapVersionId);
    expect(map.index.primaryTimeZone).toBe("Europe/Monaco");
    expect(map.index.stations.count).toBe(83);
    expect(map.index.lines.length).toBe(28);
    // Every present file of the manifest was read and checked.
    const present = map.manifest.files.filter((f) => f.status === "present");
    expect(map.files.size).toBe(present.length);
  });

  test("has the layers the geo engine reads", async () => {
    const { extras } = await loadRealMapFromDisk();
    expect(Object.keys(extras.layers).sort()).toEqual([
      "admin_border_1",
      "admin_border_2",
      "admin_division_1",
      "admin_division_2",
      "admin_division_3",
      "body_of_water",
      "coastline",
      "international_border",
      "landmass",
    ]);
    expect(extras.streets!.length).toBeGreaterThan(300);
    // Hills: Monaco-Ville is on a rock, the port is at the sea.
    expect(extras.dem!.elevationM(...PLACES.port)).toBeLessThan(10);
    expect(extras.dem!.elevationM(...PLACES.casino)).toBeGreaterThan(30);
  });

  test("the validation report has no errors and the expected warnings", async () => {
    const { bundle } = await loadRealMapFromDisk();
    expect(bundle.validation.filter((v) => v.severity === "error")).toEqual(
      [],
    );
    // The warnings that remain after curation: see maps/monaco/README.md.
    expect(
      bundle.validation.filter((v) => v.severity === "warning")
        .map((v) => v.code),
    ).toEqual([
      "REVIEW_QUEUE_UNRESOLVED",
      "CATEGORY_EMPTY",
      "CATEGORY_EMPTY",
      "CATEGORY_EMPTY",
      "CATEGORY_EMPTY",
      "CATEGORY_EMPTY",
      "STATION_NO_PATTERN",
      "ADMIN_LEVEL_GAPS",
      "ADMIN_LEVEL_GAPS",
      "ADMIN_LEVEL_GAPS",
    ]);
  });

  test("the sources and licences travel with the map", async () => {
    const { bundle } = await loadRealMapFromDisk();
    const byKind = new Map(bundle.attribution.map((a) => [a.kind, a]));
    expect(byKind.get("osm")?.license).toBe("ODbL-1.0");
    expect(byKind.get("feed")?.license).toBe("etalab-2.0");
    expect(byKind.get("dem")?.license).toBe("Copernicus DEM licence");
    expect(byKind.get("basemap")?.text).toBe("Protomaps");
  });

  test("a changed file is refused", async () => {
    const map = await loadRealMapFromDisk();
    const layer = map.manifest.files.find((f) => f.id === "layer:coastline")!;
    if (layer.status !== "present") throw new Error("no coastline");
    const name = layer.path.slice(layer.path.lastIndexOf("/") + 1);
    const read = fsReader("monaco");
    const reader: RealMapReader = async (file) => {
      const bytes = await read(file);
      if (file === name) bytes[bytes.length - 1]! ^= 1;
      return bytes;
    };
    await expect(loadRealMap({ reader })).rejects.toBeInstanceOf(MapFileError);
  });

  test("the manifest must match its pin", async () => {
    await expect(
      loadRealMap({ reader: () => Promise.resolve(new Uint8Array([1, 2, 3])) }),
    ).rejects.toThrow("does not match its pin");
  });
});

describe("real answers", () => {
  for (const c of CASES) {
    test(`${c.id}: ${c.why}`, async () => {
      const map = await loadRealMapFromDisk();
      const result = run(map, c);
      if (result.status !== "answer") throw new Error(result.reason);
      expect(result.answer).toEqual(c.answer);
      expect(result.borderline).toBe(false);
    });
  }

  test("the radar distance is the geodesic distance", async () => {
    const map = await loadRealMapFromDisk();
    const result = run(map, CASES[0]!);
    if (result.status !== "answer") throw new Error(result.reason);
    if (result.explanation.kind !== "radar") throw new Error("not radar");
    expect(result.explanation.distanceCm / 100).toBeCloseTo(
      distanceM("casino", "fontvieille"),
      1,
    );
  });

  test("the nearest museum to the Casino is the gallery next to it", async () => {
    const map = await loadRealMapFromDisk();
    const c = CASES.find((x) => x.id === "museum-nearest-differs")!;
    const result = run(map, c);
    if (result.status !== "answer") throw new Error(result.reason);
    if (result.explanation.kind !== "matching_nearest") throw new Error("kind");
    expect(result.explanation.seeker?.name).toBe("Hauser & Wirth");
    expect(result.explanation.hider?.name).toBe("Musée naval");
  });

  test("the French border is named and about 275 m from the Casino", async () => {
    const map = await loadRealMapFromDisk();
    const c = CASES.find((x) => x.id === "border-closer-casino")!;
    const result = run(map, c);
    if (result.status !== "answer") throw new Error(result.reason);
    if (result.explanation.kind !== "measuring_distance") throw new Error("k");
    expect(result.explanation.layer).toBe("international_border");
    expect(result.explanation.hider?.name).toBe("France - Mùnegu");
    expect(result.explanation.hider?.distanceCm).toBeGreaterThan(26_000);
    expect(result.explanation.hider?.distanceCm).toBeLessThan(29_000);
  });

  test("a hider in France has no country on this map", async () => {
    // The Monaco extract holds Monaco's boundaries only.
    const map = await loadRealMapFromDisk();
    const now = Temporal.Instant.from("2026-12-22T18:00:00Z");
    const [lon, lat] = PLACES.beausoleil;
    const result = computeAnswer(map.answerMap, {
      units: "metric",
      now,
      question: "matching.admin_1",
      anchor: { lon: PLACES.casino[0], lat: PLACES.casino[1], accuracyM: 5 },
      hider: { lon, lat, accuracyM: 5, fixAt: now.subtract({ seconds: 5 }) },
    });
    if (result.status !== "answer") throw new Error(result.reason);
    if (result.explanation.kind !== "matching_division") throw new Error("k");
    expect(result.explanation.seeker?.name).toBe("Monaco");
    expect(result.explanation.hider).toBeNull();
    expect(result.answer).toBe("no");
  });

  test("station name length compares grapheme counts of the curated names", async () => {
    const map = await loadRealMapFromDisk();
    const { index } = map;
    const names = index.stations.names;
    const id = (name: string) => index.stations.ids[names.indexOf(name)]!;
    const length = (s: string) =>
      [...new Intl.Segmenter("fr", { granularity: "grapheme" }).segment(s)]
        .length;
    const now = Temporal.Instant.from("2026-12-22T18:00:00Z");
    const compute = (a: string, b: string) =>
      computeAnswer(map.answerMap, {
        units: "metric",
        now,
        hider: null,
        question: "matching.station_name_length",
        hiderStation: id(a),
        seekerStation: id(b),
      });
    for (
      const [a, b] of [["Stade Louis II", "Hôpital"], ["Hôpital", "Pasteur"], [
        "Liberté",
        "Athanée",
      ]]
    ) {
      const result = compute(a!, b!);
      if (result.status !== "answer") throw new Error(result.reason);
      expect(result.answer).toBe(length(a!) === length(b!) ? "yes" : "no");
    }
  });

  test("transit line: a station is on a pattern only if its stops say so", async () => {
    const map = await loadRealMapFromDisk();
    const { index } = map;
    const now = Temporal.Instant.from("2026-12-22T18:00:00Z");
    const station = index.stations.names.indexOf("Stade Louis II");
    const on = index.patterns.findIndex((p) =>
      p.stations.some((s, i) => s === station && p.stops[i])
    );
    const off = index.patterns.findIndex((p) => !p.stations.includes(station));
    for (const [pattern, expected] of [[on, "yes"], [off, "no"]] as const) {
      const result = computeAnswer(map.answerMap, {
        units: "metric",
        now,
        hider: null,
        question: "matching.transit_line",
        hiderStation: index.stations.ids[station]!,
        pattern,
      });
      if (result.status !== "answer") throw new Error(result.reason);
      expect(result.answer).toBe(expected);
    }
  });
});

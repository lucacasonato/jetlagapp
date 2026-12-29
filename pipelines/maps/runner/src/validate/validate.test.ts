import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  CATEGORY_KEYS,
  type CategoryKey,
  degToE6,
  deltaEncode,
  MapBundle,
  TRANSIT_MODES,
} from "@jetlag/geo/format";
import { QUESTIONS } from "@jetlag/rules";
import { makeBundle, makeSnapshot, versionIdOf } from "../bundle.ts";
import { TEST_INPUTS } from "../testing.ts";
import { computeAvailability, layerVerdicts } from "./availability.ts";
import { deckRecommendations } from "./deck.ts";
import { type BuildFacts, buildFacts, type BundleBody } from "./facts.ts";
import {
  codesWithoutCheck,
  runChecks,
  validateBuild,
  VALIDATION_REGISTRY,
} from "./registry.ts";
import { entry } from "./types.ts";

const AT = Temporal.Instant.from("2026-12-22T21:21:12Z");
const snapshot = makeSnapshot(AT, "20261222");
const id = await versionIdOf(TEST_INPUTS, snapshot);

/** Every layer built, a DEM, nothing to decide. */
const FULL: BuildFacts = {
  layers: {
    coastline: "built",
    international_border: "built",
    admin_border_1: "built",
    admin_border_2: "built",
    high_speed_line: "built",
    body_of_water: "built",
    landmass: "built",
    metro_line: "built",
    street: "built",
  },
  dem: "present",
  featureQueue: 0,
  orphanedFeatureDecisions: 0,
  coastlineReview: 0,
  waterReview: 0,
  questionOverrides: {},
};

const counts = (n: Partial<Record<CategoryKey, number>>, base = 5) =>
  ({
    ...Object.fromEntries(CATEGORY_KEYS.map((k) => [k, base])),
    ...n,
  }) as Record<CategoryKey, number>;

/** A bundle body with the given changes. The base has no stations. */
function body(change: Partial<BundleBody> = {}): BundleBody {
  const {
    questionAvailability: _a,
    validation: _v,
    deckRecommendations: _d,
    ...base
  } = makeBundle(TEST_INPUTS, snapshot, id);
  return {
    ...base,
    stats: { ...base.stats, featureCounts: counts({}) },
    divisions: [1, 2, 3, 4].map((level) => ({
      level,
      applicable: true,
      name: -1,
      coveragePct: 100,
    })),
    ...change,
  };
}

/** Stations by name and position, 0.001 degrees is about 111 m of latitude. */
function stations(
  list: readonly { id: string; name: string; lon: number; lat: number }[],
  tz = "Europe/Monaco",
): Partial<BundleBody> {
  const strings = [...list.map((s) => s.name), tz];
  return {
    strings,
    stations: {
      id: list.map((s) => s.id),
      name: list.map((_, i) => i),
      nameLength: list.map((s) => s.name.length),
      lonE6: deltaEncode(list.map((s) => degToE6(s.lon))),
      latE6: deltaEncode(list.map((s) => degToE6(s.lat))),
      tz: list.map(() => list.length),
      parent: list.map(() => -1),
      modes: list.map(() => 1),
    },
  };
}

const codes = (b: BundleBody, facts = FULL) =>
  validateBuild({
    bundle: b,
    snapshot,
    facts,
    transit: { reviewQueue: 0, orphans: 0 },
  }).validation;

Deno.test("availability: every question of the catalog gets a verdict", () => {
  const a = computeAvailability(body(), FULL);
  assertEquals(Object.keys(a).sort(), QUESTIONS.map((q) => q.id).sort());
  // Nothing in the data stops these.
  assertEquals(a["radar.r5"], { state: "available" });
  assertEquals(a["thermometer.t1"], { state: "available" });
  assertEquals(a["photo.tree"], { state: "available" });
  assertEquals(a["matching.station_name_length"], { state: "available" });
});

Deno.test("availability: point categories answer null when empty and are disabled when the author turned them off", () => {
  const b = body({
    stats: {
      stationCount: 0,
      areaM2: 1,
      featureCounts: counts({ aquarium: 0, zoo: 3 }),
    },
  });
  const a = computeAvailability(b, FULL);
  for (
    const q of ["matching.aquarium", "measuring.aquarium", "tentacle.aquariums"]
  ) {
    assertEquals(a[q], {
      state: "alwaysNull",
      reason: "category_empty",
      params: { layer: "aquarium" },
    });
  }
  assertEquals(a["matching.zoo"], { state: "available" });

  const off = body({
    categories: b.categories.map((c) =>
      c.key === "zoo" ? { ...c, enabled: false } : c
    ),
  });
  assertEquals(computeAvailability(off, FULL)["tentacle.zoos"], {
    state: "disabled",
    reason: "category_disabled",
    params: { layer: "zoo" },
  });
});

Deno.test("availability: division levels", () => {
  const b = body({
    divisions: [
      { level: 1, applicable: true, name: -1, coveragePct: 100 },
      { level: 2, applicable: true, name: -1, coveragePct: 49.6 },
      { level: 3, applicable: true, name: -1, coveragePct: 50 },
      { level: 4, applicable: false, name: -1, coveragePct: 0 },
    ],
  });
  const a = computeAvailability(b, FULL);
  assertEquals(a["matching.admin_1"], { state: "available" });
  assertEquals(a["matching.admin_2"], {
    state: "disabled",
    reason: "coverage_below_half",
    params: { layer: "admin_division_2", coveragePct: 50 },
  });
  assertEquals(a["matching.admin_3"], { state: "available" });
  assertEquals(a["matching.admin_4"]!.reason, "level_not_applicable");
  const report = codes(b);
  // Both coverages are over land. 49.6% and 50% have gaps (under 90%); level 4
  // has none to report.
  assertEquals(
    report.filter((v) => v.code === "ADMIN_LEVEL_GAPS").map((v) =>
      v.params.level
    ),
    [2, 3],
  );
});

Deno.test("availability: line layers are null when empty and disabled when no step built them", () => {
  const facts: BuildFacts = {
    ...FULL,
    layers: {
      ...FULL.layers,
      coastline: "empty",
      admin_border_1: "not_built",
      landmass: "not_built",
    },
  };
  const a = computeAvailability(body(), facts);
  assertEquals(a["measuring.coastline"]!.state, "alwaysNull");
  assertEquals(a["measuring.admin_1_border"], {
    state: "disabled",
    reason: "layer_not_built",
    params: { layer: "admin_border_1" },
  });
  assertEquals(a["matching.landmass"]!.reason, "layer_not_built");
  assertEquals(a["measuring.admin_2_border"], { state: "available" });
  // Not built is not the same as empty: only the empty ones are CATEGORY_EMPTY.
  const empty = codes(body(), facts).filter((v) => v.code === "CATEGORY_EMPTY");
  // The body has no metro line either.
  assertEquals(empty.map((v) => v.params.category), [
    "coastline",
    "metro_line",
  ]);
});

Deno.test("availability: streets, patterns, elevation and metro lines", () => {
  const none: BuildFacts = {
    ...FULL,
    layers: { ...FULL.layers, street: "empty" },
    dem: "missing",
  };
  const a = computeAvailability(body(), none);
  assertEquals(a["matching.street_or_path"]!.reason, "street_layer_empty");
  assertEquals(a["measuring.sea_level"]!.reason, "dem_missing");
  // No metro line in the bundle: the tentacle answers null.
  assertEquals(a["tentacle.metro_lines"]!.state, "alwaysNull");
  // The body has no patterns.
  assertEquals(a["matching.transit_line"]!.reason, "no_stop_patterns");

  const metro = body({
    lines: {
      id: ["m1"],
      name: [0],
      color: [0],
      mode: [TRANSIT_MODES.indexOf("metro")],
    },
    patterns: {
      line: [0],
      headsign: [-1],
      station: [[0, 1]],
      stops: ["11"],
      shape: [[]],
      source: ["gtfs"],
      tripCount: [1],
      weekdayMask: [127],
      serviceStart: [null],
      serviceEnd: [null],
    },
  });
  assertEquals(computeAvailability(metro, FULL)["tentacle.metro_lines"], {
    state: "available",
  });
  assertEquals(computeAvailability(metro, FULL)["matching.transit_line"], {
    state: "available",
  });
  const unbuilt = {
    ...FULL,
    layers: { ...FULL.layers, metro_line: undefined },
  };
  assertEquals(
    computeAvailability(metro, unbuilt)["tentacle.metro_lines"]!.reason,
    "layer_not_built",
  );
  // A light rail line is a metro line, too; a tram is not.
  const lightRail = {
    ...metro,
    lines: { ...metro.lines, mode: [TRANSIT_MODES.indexOf("light_rail")] },
  };
  assertEquals(
    computeAvailability(lightRail, FULL)["tentacle.metro_lines"]!.state,
    "available",
  );
  const tram = {
    ...metro,
    lines: { ...metro.lines, mode: [TRANSIT_MODES.indexOf("tram")] },
  };
  assertEquals(
    computeAvailability(tram, FULL)["tentacle.metro_lines"]!.state,
    "alwaysNull",
  );
  // The step ran and found no metro line: empty, which is not "not built".
  const empty = {
    ...FULL,
    layers: { ...FULL.layers, metro_line: "empty" as const },
  };
  assertEquals(
    computeAvailability(metro, empty)["tentacle.metro_lines"]!.state,
    "alwaysNull",
  );
});

Deno.test("facts: the metro line layer is built or empty, never left unbuilt", () => {
  const features = {
    layers: [],
    categories: [],
    orphans: [],
  } as unknown as Parameters<
    typeof buildFacts
  >[1];
  const physical = {
    artifacts: [],
    absent: [],
    orphans: [],
    review: {
      coastline: [{ id: "c" }, { id: "d" }],
      bodyOfWater: [{ id: "w" }],
    },
    demHasSource: true,
  } as unknown as Parameters<typeof buildFacts>[2];
  const built = buildFacts(TEST_INPUTS, features, physical, 0, {
    layer: "metro_line",
  });
  assertEquals(built.layers.metro_line, "built");
  assertEquals([built.coastlineReview, built.waterReview], [2, 1]);
  const none = buildFacts(TEST_INPUTS, features, physical, 0, null);
  assertEquals(none.layers.metro_line, "empty");
});

Deno.test("availability: an author override wins, and the layer stays available for other questions", () => {
  const facts: BuildFacts = {
    ...FULL,
    questionOverrides: {
      "matching.museum": { disabled: true, authorReason: "Closed for works" },
    },
  };
  const a = computeAvailability(body(), facts);
  assertEquals(a["matching.museum"], {
    state: "disabled",
    reason: "author_disabled",
    authorReason: "Closed for works",
  });
  assertEquals(a["measuring.museum"], { state: "available" });
});

Deno.test("availability: the verdicts of a layer agree with its questions", () => {
  const verdicts = layerVerdicts(body(), { ...FULL, dem: "missing" });
  assertEquals(verdicts.get("elevation")!.reason, "dem_missing");
  assertEquals(verdicts.get("museum"), { state: "available" });
});

Deno.test("checks: duplicate names far apart and unmerged ones close together", () => {
  const b = body(stations([
    { id: "a", name: "Central", lon: 7.4, lat: 43.7 },
    { id: "b", name: "Central", lon: 7.4, lat: 43.701 }, // 111 m
    { id: "c", name: "Harbour", lon: 7.4, lat: 43.71 },
    { id: "d", name: "Harbour", lon: 7.45, lat: 43.75 }, // kilometres
    { id: "e", name: "Unique", lon: 7.42, lat: 43.72 },
  ]));
  const report = codes(b);
  const find = (code: string) => report.find((v) => v.code === code);
  assertEquals(find("UNMERGED_DUPLICATES")!.featureRefs, ["a", "b"]);
  assertEquals(find("STATION_NAME_DUPLICATE")!.featureRefs, ["c", "d"]);
  // The body has no patterns, so every station is unserved.
  assertEquals(find("STATION_NO_PATTERN")!.params, { count: 5 });
  assert(!report.some((v) => v.code === "NO_STATIONS"));
});

Deno.test("checks: a station that a pattern only passes through is not served", () => {
  const b = body({
    ...stations([
      { id: "a", name: "A", lon: 7.4, lat: 43.7 },
      { id: "b", name: "B", lon: 7.41, lat: 43.7 },
      { id: "c", name: "C", lon: 7.42, lat: 43.7 },
    ]),
    lines: { id: ["l"], name: [0], color: [0], mode: [0] },
    patterns: {
      line: [0],
      headsign: [-1],
      station: [[0, 1, 2]],
      stops: ["101"],
      shape: [[]],
      source: ["gtfs"],
      tripCount: [1],
      weekdayMask: [127],
      serviceStart: [null],
      serviceEnd: ["2026-12-01"],
    },
  });
  const report = codes(b);
  assertEquals(
    report.find((v) => v.code === "STATION_NO_PATTERN")!.featureRefs,
    ["b"],
  );
  // The calendar ended before the extract's date.
  assertEquals(report.find((v) => v.code === "STALE_SOURCE")!.params, {
    expiredPatterns: 1,
    patterns: 1,
    oldFeeds: 0,
    days: 90,
  });
});

Deno.test("checks: unknown opening hours, time zones, queues", () => {
  const base = body(stations([{ id: "a", name: "A", lon: 7.4, lat: 43.7 }]));
  const museum = base.categories.map((c) =>
    c.key === "museum"
      ? {
        ...c,
        features: {
          id: ["m1", "m2"],
          name: [-1, -1],
          lonE6: [0, 0],
          latE6: [0, 0],
          openingHours: [-1, 0],
          tz: [-1, -1],
          provenance: [0, 0],
        },
      }
      : c
  );
  const report = validateBuild({
    bundle: { ...base, categories: museum },
    snapshot,
    facts: {
      ...FULL,
      featureQueue: 2,
      orphanedFeatureDecisions: 2,
      coastlineReview: 4,
      waterReview: 1,
    },
    transit: { reviewQueue: 3, orphans: 1 },
  }).validation;
  const find = (code: string) => report.find((v) => v.code === code);
  assertEquals(find("OPENING_HOURS_UNKNOWN")!.featureRefs, ["m1"]);
  assertEquals(find("REVIEW_QUEUE_UNRESOLVED")!.params, {
    count: 10,
    stations: 3,
    features: 2,
    coastline: 4,
    water: 1,
  });
  assertEquals(find("REVIEW_QUEUE_UNRESOLVED")!.severity, "warning");
  // Station and feature decisions count together.
  assertEquals(find("ORPHANED_DECISIONS")!.params, {
    count: 3,
    stations: 1,
    features: 2,
  });

  const zones = body({
    ...stations([{ id: "a", name: "A", lon: 7.4, lat: 43.7 }], "Europe/Paris"),
  });
  assertEquals(find("MULTI_TIMEZONE"), undefined);
  assertEquals(
    codes(zones).find((v) => v.code === "MULTI_TIMEZONE")!.params,
    { count: 2 },
  );
});

Deno.test("deck: empty layers advise removing the curses that need them", () => {
  const b = body({
    stats: {
      stationCount: 0,
      areaM2: 1,
      featureCounts: counts({ bridge: 0, body_of_water: 0, museum: 0 }),
    },
  });
  const recs = deckRecommendations(b, FULL).map((r) => `${r.card} ${r.reason}`);
  assertEquals(recs, [
    "curse_bridge_troll NO_BRIDGES",
    "curse_water_weight NO_WATER",
    "x_curse_seabird NO_WATER",
    "x_curse_curious_explorer NO_MUSEUM",
    "x_curse_shrewd_critic ASSERTED_ONLY_CURSE",
  ]);
  // A map that has everything still advises about Shrewd Critic only.
  assertEquals(
    deckRecommendations(body(), FULL).map((r) => r.reason),
    ["ASSERTED_ONLY_CURSE"],
  );
});

Deno.test("deck: limited Street View countries", () => {
  const recs = deckRecommendations(body(), { ...FULL, country: "DE" });
  assert(
    recs.some((r) =>
      r.card === "curse_unguided_tourist" && r.reason === "NO_STREET_VIEW"
    ),
  );
  const entries = codes(body(), { ...FULL, country: "DE" });
  assertEquals(
    entries.find((v) => v.code === "NO_STREET_VIEW")!.params,
    { cards: 1, country: "DE" },
  );
  assert(
    !deckRecommendations(body(), { ...FULL, country: "CH" }).some((r) =>
      r.reason === "NO_STREET_VIEW"
    ),
  );
});

Deno.test("registry: entries follow the order of the codes, and a check cannot report a code it did not declare", () => {
  const report = codes(
    body(stations([{ id: "a", name: "A", lon: 7, lat: 43 }])),
    {
      ...FULL,
      dem: "missing",
    },
  );
  const order = report.map((v) => v.code);
  assertEquals(
    order.indexOf("DEM_MISSING") < order.indexOf("CATEGORY_EMPTY") ||
      !order.includes("CATEGORY_EMPTY"),
    true,
  );
  for (const v of report) assert(v.severity === entry(v.code).severity);

  assertThrows(
    () =>
      runChecks(
        {
          bundle: body(),
          snapshot,
          facts: FULL,
          transit: { reviewQueue: 0, orphans: 0 },
          availability: {},
        },
        [{ codes: ["NO_STATIONS"], run: () => [entry("NO_WATER")] }],
      ),
    RangeError,
  );
});

Deno.test("registry: the codes without a check are the ones the pipeline has no data for", () => {
  assertEquals(codesWithoutCheck(), [
    "PATTERN_ORDER_SUSPECT",
    "STATION_NEAR_BORDER",
    "ZONE_OVERLAPS_EXCLUSION",
    "SIZE_MISMATCH",
    "DENSE_CLUSTER",
  ]);
  assert(VALIDATION_REGISTRY.length > 0);
});

Deno.test("checks: stations the border or an exclusion zone took out, and a border that joins to nothing", () => {
  const report = validateBuild({
    bundle: body(),
    snapshot,
    facts: FULL,
    transit: {
      reviewQueue: 0,
      orphans: 0,
      outsideBorder: 2,
      inExclusion: ["st_a", "st_b"],
    },
    borderInvalid: true,
  }).validation;
  const find = (code: string) => report.find((v) => v.code === code);
  assertEquals(find("STATION_OUTSIDE_BORDER")!.params, { count: 2 });
  assertEquals(find("STATION_OUTSIDE_BORDER")!.severity, "info");
  assertEquals(find("STATION_IN_EXCLUSION")!.params, { count: 2 });
  assertEquals(find("STATION_IN_EXCLUSION")!.featureRefs, ["st_a", "st_b"]);
  assertEquals(find("BORDER_INVALID")!.severity, "error");
  assertEquals(find("BORDER_INVALID")!.params, { reason: "empty" });
  // Nothing dropped, a valid border: no entries.
  const clean = codes(body()).map((v) => v.code);
  for (
    const code of [
      "BORDER_INVALID",
      "STATION_OUTSIDE_BORDER",
      "STATION_IN_EXCLUSION",
    ]
  ) assert(!clean.includes(code as never));
});

Deno.test("a bundle with a report parses", () => {
  const empty = body();
  const b = {
    ...empty,
    stats: { ...empty.stats, featureCounts: counts({}, 0) },
  };
  const parsed = MapBundle.parse({
    ...b,
    ...validateBuild({
      bundle: b,
      snapshot,
      facts: FULL,
      transit: { reviewQueue: 0, orphans: 0 },
    }),
  });
  assertEquals(
    Object.keys(parsed.questionAvailability).length,
    QUESTIONS.length,
  );
});

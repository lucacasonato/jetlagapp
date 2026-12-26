import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import type { SeekerTrack } from "@jetlag/geo";
import {
  baseCard,
  type GeoAnswerInput,
  type GeoFix,
  type QuestionDefId,
} from "@jetlag/rules";
import { FakeClock } from "@jetlag/time";
import { GOLDEN_CASES } from "../../../packages/geo/test/golden/expectations.ts";
import type {
  AnswerInput as GoldenInput,
  GoldenCase,
  PointE7,
  SeekerFix,
} from "../../../packages/geo/test/golden/types.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { openStorage } from "../db/open.ts";
import { seedGame } from "../db/testing.ts";
import { Logger } from "../log.ts";
import { GeoEngine } from "./engine.ts";
import { GeoMapError, GeoMaps, MEMORY_FACTOR } from "./maps.ts";
import { GeoUnavailableError } from "./port.ts";
import {
  checkRecord,
  GEO_ENGINE_VERSION,
  MemoryReplayLog,
  SqliteReplayLog,
} from "./replay.ts";
import {
  buildGoldenMap,
  goldenExtras,
  otherVersion,
  publishBundle,
  publishPipelineMap,
} from "./testing.ts";

const golden = await buildGoldenMap();
const MAP_ID = golden.bundle.mapVersionId;
const extras = goldenExtras(golden);

async function setup(options: { maxBytes?: number; layers?: boolean } = {}) {
  const store = new MemoryBlobStore();
  await publishBundle(store, golden.bundle);
  const lines: string[] = [];
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-12-22T18:11:00Z")),
    level: "debug",
    sink: (l) => lines.push(l),
  });
  const maps = new GeoMaps({
    store,
    logger,
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    ...(options.layers === false
      ? {}
      : { extras: () => Promise.resolve(extras) }),
  });
  const replay = new MemoryReplayLog();
  const engine = new GeoEngine({ maps, replay, logger });
  return { store, maps, replay, engine, lines };
}

const deg = (p: PointE7) => ({ lon: p[0] / 1e7, lat: p[1] / 1e7 });

/** The golden case's input as the rules would hand it to the port. */
function portInput(input: GoldenInput): GeoAnswerInput {
  const now = Temporal.Instant.from(input.now);
  const fix = (s: SeekerFix): GeoFix => ({
    ...deg(s.at),
    accuracyM: s.accuracyM,
    fixAt: now,
  });
  const hider: GeoFix | null = input.hider === null ? null : {
    ...deg(input.hider.at),
    accuracyM: input.hider.accuracyM,
    fixAt: now.subtract(Temporal.Duration.from(input.hider.age)),
  };
  const base = {
    question: input.question as QuestionDefId,
    units: input.units,
    now,
    hider,
  };
  if ("start" in input) {
    return {
      ...base,
      anchor: fix(input.end),
      thermometer: { start: fix(input.start), end: fix(input.end) },
    };
  }
  if (input.question === "matching.station_name_length") {
    const i = golden.bundle.stations.id.indexOf(input.seekerStation);
    return { ...base, anchor: stationFix(i, now) };
  }
  if (input.question === "matching.transit_line") {
    return {
      ...base,
      anchor: stationFix(0, now),
      routePattern: String(input.pattern),
    };
  }
  return {
    ...base,
    anchor: fix(input.anchor),
    ...(input.question === "radar.choose"
      ? {
        customRadius: {
          value: input.distance.value,
          unit: input.distance.unit,
        } as GeoAnswerInput["customRadius"],
      }
      : {}),
  };
}

function stationFix(index: number, now: Temporal.Instant): GeoFix {
  // E6 degrees from the delta-coded columns.
  const sum = (a: readonly number[]) =>
    a.slice(0, index + 1).reduce((x, y) => x + y, 0);
  return {
    lon: sum(golden.bundle.stations.lonE6) / 1e6,
    lat: sum(golden.bundle.stations.latE6) / 1e6,
    accuracyM: 5,
    fixAt: now,
  };
}

const hiderStationOf = (c: GoldenCase): string | null =>
  "hiderStation" in c.input ? c.input.hiderStation : null;

async function forGame(
  engine: GeoEngine,
  options: {
    gameId?: string;
    hiderStation?: string | null;
    seekers?: SeekerTrack[];
    now?: Temporal.Instant;
  } = {},
) {
  return await engine.forGame({
    gameId: options.gameId ?? "gam_1",
    mapVersionId: MAP_ID,
    seekers: () => options.seekers ?? [],
    now: () => options.now ?? Temporal.Instant.from("2026-12-22T18:11:03Z"),
    hiderStation: () => options.hiderStation ?? null,
    hider: () => null,
  });
}

// ---- Loading and the cache --------------------------------------------------

Deno.test("a map version loads from the store on first use and is shared", async () => {
  const { maps, lines } = await setup();
  const a = await maps.acquire(MAP_ID);
  const b = await maps.acquire(MAP_ID);
  assert(a.map === b.map);
  assertEquals(maps.loaded(), [MAP_ID]);
  assertEquals(lines.filter((l) => l.includes("geo.map.loaded")).length, 1);
  a.release();
  b.release();
});

Deno.test("concurrent first acquires load the version once", async () => {
  const { store, maps } = await setup();
  let gets = 0;
  const get = store.get.bind(store);
  store.get = (key, range) => {
    gets++;
    return get(key, range);
  };
  const [a, b, c] = await Promise.all([
    maps.acquire(MAP_ID),
    maps.acquire(MAP_ID),
    maps.acquire(MAP_ID),
  ]);
  assertEquals(gets, 2); // the manifest and the bundle
  for (const l of [a, b, c]) l.release();
});

Deno.test("games on one version release their leases one by one and back to back", async () => {
  const { maps } = await setup();
  const first = await maps.acquire(MAP_ID);
  const second = await maps.acquire(MAP_ID);
  assertEquals(maps.holds(MAP_ID), 2);
  first.release();
  first.release();
  assertEquals(maps.holds(MAP_ID), 1);
  second.release();
  assertEquals(maps.holds(MAP_ID), 0);
  const third = await maps.acquire(MAP_ID);
  assertEquals(maps.holds(MAP_ID), 1);
  third.release();
});

Deno.test("an unknown or malformed version id is not found", async () => {
  const { maps } = await setup();
  for (const id of [`mv_${"e".repeat(64)}`, "../x", "mv_short"]) {
    const error = await assertRejects(() => maps.acquire(id), GeoMapError);
    assertEquals(error.code, "geo.map_not_found");
  }
  assertEquals(maps.loaded(), []);
});

Deno.test("a bundle that does not match its manifest is refused and not cached", async () => {
  const { store, maps } = await setup();
  const path = (await store.list(`maps/pm/${MAP_ID}/`))
    .find((k) => k.key.endsWith(".json.gz"))!.key;
  await store.put(path, new Uint8Array([1, 2, 3]));
  const error = await assertRejects(() => maps.acquire(MAP_ID), GeoMapError);
  assertEquals(error.code, "geo.map_invalid");
  assertEquals(maps.loaded(), []);
});

Deno.test("idle versions are evicted least recently used first, held ones stay", async () => {
  const store = new MemoryBlobStore();
  const ids: string[] = [];
  for (const letter of ["a", "b", "c"]) {
    const bundle = otherVersion(golden.bundle, letter);
    ids.push(bundle.mapVersionId);
    await publishBundle(store, bundle);
  }
  // Measure the versions, then budget for the two largest.
  const probe = new GeoMaps({ store });
  const sizes: number[] = [];
  for (const id of ids) {
    const lease = await probe.acquire(id);
    sizes.push(lease.map.bytes);
    lease.release();
  }
  assert(sizes.every((n) => n > 0 && n % MEMORY_FACTOR === 0));
  const budget = [...sizes].sort((a, b) => b - a).slice(0, 2)
    .reduce((x, y) => x + y, 0);
  assert(budget < sizes.reduce((x, y) => x + y, 0));

  const maps = new GeoMaps({ store, maxBytes: budget });
  const a = await maps.acquire(ids[0]!);
  const b = await maps.acquire(ids[1]!);
  a.release(); // a is idle and older than b
  const c = await maps.acquire(ids[2]!); // over budget: a goes
  assertEquals(maps.loaded(), [ids[1], ids[2]]);
  b.release();
  c.release();
  assertEquals(maps.loaded(), [ids[1], ids[2]]);

  // Touch b, then load a again: c is now the least recently used.
  (await maps.acquire(ids[1]!)).release();
  (await maps.acquire(ids[0]!)).release();
  assertEquals(maps.loaded(), [ids[1], ids[0]]);
});

Deno.test("a held version is never evicted, even over budget", async () => {
  const store = new MemoryBlobStore();
  const ids: string[] = [];
  for (const letter of ["a", "b"]) {
    const bundle = otherVersion(golden.bundle, letter);
    ids.push(bundle.mapVersionId);
    await publishBundle(store, bundle);
  }
  const maps = new GeoMaps({ store, maxBytes: 1 });
  const a = await maps.acquire(ids[0]!);
  const b = await maps.acquire(ids[1]!);
  assertEquals(maps.loaded().length, 2);
  a.release();
  assertEquals(maps.loaded(), [ids[1]]);
  b.release();
  assertEquals(maps.loaded(), []);
  // Reloaded on demand.
  (await maps.acquire(ids[0]!)).release();
});

// ---- Layer availability -----------------------------------------------------

Deno.test("a version without layer files, street file and DEM has those layers unavailable", async () => {
  const { engine } = await setup({ layers: false });
  const geo = await forGame(engine);
  const port = geo.port;
  // From the bundle.
  for (
    const l of ["museum", "rail_station", "commercial_airport", "patterns"]
  ) {
    assert(port.layerAvailable(l as never), l);
  }
  // Need layer files, the street file or the DEM.
  for (
    const l of [
      "coastline",
      "admin_division_1",
      "landmass",
      "metro_line",
      "street",
      "elevation",
    ]
  ) {
    assert(!port.layerAvailable(l as never), l);
  }
  const fix: GeoFix = {
    lat: 0.3,
    lon: 0,
    accuracyM: 5,
    fixAt: Temporal.Instant.from("2026-12-22T18:11:00Z"),
  };
  const error = assertThrows(
    () =>
      port.computeAnswer({
        question: "measuring.sea_level",
        units: "metric",
        now: fix.fixAt,
        hider: fix,
        anchor: fix,
      }),
    GeoUnavailableError,
  );
  assertEquals(error.code, "geo.layer_unavailable");
  geo.release();
});

Deno.test("with the layers every question's layers are available, empty categories included", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  for (const l of geo.map.layers) assert(geo.port.layerAvailable(l));
  assert(geo.port.layerAvailable("commercial_airport"), "curated but empty");
  assert(geo.port.layerAvailable("elevation"));
  assert(geo.port.layerAvailable("street"));
  geo.release();
});

Deno.test("hasFeature knows point features, lines and streets", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const p = geo.port;
  assert(p.hasFeature("museum", "mus-1"));
  assert(!p.hasFeature("museum", "mus-99"));
  assert(!p.hasFeature("zoo", "mus-1"));
  assert(p.hasFeature("metro_line", golden.layers.metro_line![0]!.id));
  assert(p.hasFeature("street", "way-08"));
  assert(!p.hasFeature("elevation", "x"));
  geo.release();
});

Deno.test("pinsFarEnough compares the geodesic distance with the exact length", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const a = { lat: 0, lon: 0 };
  // 0.01 degrees of longitude on the equator is 1113.19 m.
  const b = { lat: 0, lon: 0.01 };
  assert(geo.port.pinsFarEnough(a, b, { value: 1, unit: "km" }));
  assert(!geo.port.pinsFarEnough(a, b, { value: 1.2, unit: "km" }));
  assert(geo.port.pinsFarEnough(a, b, { value: 0.5, unit: "mi" }) === true);
  assert(!geo.port.pinsFarEnough(a, b, { value: 0.75, unit: "mi" }));
  geo.release();
});

// ---- Answers: the golden cases through the port ------------------------------

Deno.test("every golden case gives the golden answer through the port", async () => {
  const { engine, replay } = await setup();
  let n = 0;
  for (const c of GOLDEN_CASES) {
    const geo = await forGame(engine, { hiderStation: hiderStationOf(c) });
    const result = geo.port.computeAnswer(portInput(c.input));
    if (c.expected.status === "location_unavailable") {
      assertEquals(result.status, "location_unavailable", c.id);
    } else {
      assertEquals(result.status, "answer", c.id);
      if (result.status !== "answer") continue;
      const a = c.expected.answer;
      assertEquals(
        result.answer,
        typeof a === "object"
          ? { kind: "place", featureId: a.place }
          : { kind: a },
        c.id,
      );
      if (c.expected.borderline !== undefined) {
        assertEquals(result.borderline, c.expected.borderline, c.id);
      }
    }
    geo.release();
    n++;
  }
  assert(n > 100, "the golden set is large");
  assertEquals(replay.list("gam_1").length, n);
});

Deno.test("a stale or missing hider fix is location_unavailable with the reason", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const anchor: GeoFix = { lat: 0, lon: 0, accuracyM: 5, fixAt: now };
  const ask = (hider: GeoFix | null) =>
    geo.port.computeAnswer({
      question: "radar.r1",
      units: "metric",
      now,
      hider,
      anchor,
    });
  assertEquals(ask(null), {
    status: "location_unavailable",
    reason: "missing",
  });
  assertEquals(
    ask({ ...anchor, fixAt: now.subtract({ seconds: 61 }) }),
    { status: "location_unavailable", reason: "stale" },
  );
  assertEquals(
    ask({ ...anchor, accuracyM: 51 }),
    { status: "location_unavailable", reason: "inaccurate" },
  );
  geo.release();
});

Deno.test("the trace carries the hider-side explanation and the basis the fix", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const fixAt = now.subtract({ seconds: 4 });
  const anchor: GeoFix = { lat: 0, lon: 0, accuracyM: 5, fixAt: now };
  const r = geo.port.computeAnswer({
    question: "radar.r2",
    units: "metric",
    now,
    hider: { lat: 0, lon: 0.001, accuracyM: 7, fixAt },
    anchor,
  });
  assert(r.status === "answer");
  assertEquals(r.answer, { kind: "yes" });
  assertEquals(r.basis.accuracyM, 7);
  assert(r.basis.fixAt.equals(fixAt));
  const trace = r.trace as {
    explanation: { kind: string; distanceCm: number };
  };
  assertEquals(trace.explanation.kind, "radar");
  assertEquals(trace.explanation.distanceCm, 11132);
  geo.release();
});

Deno.test("station questions without a locked station fall back to assertion and log nothing", async () => {
  const { engine, replay } = await setup();
  const geo = await forGame(engine, { hiderStation: null });
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const anchor = stationFix(0, now);
  const r = geo.port.computeAnswer({
    question: "matching.station_name_length",
    units: "metric",
    now,
    hider: null,
    anchor,
  });
  assertEquals(r, { status: "location_unavailable", reason: "missing" });
  assertEquals(replay.list("gam_1"), []);
  geo.release();
});

// ---- Seekers' side facts -----------------------------------------------------

Deno.test("seeker side facts hold the seekers' side only", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const anchor: GeoFix = { lat: 0.25, lon: -0.6, accuracyM: 5, fixAt: now };
  for (
    const question of [
      "radar.r3",
      "matching.museum",
      "matching.admin_2",
      "matching.landmass",
      "matching.street_or_path",
      "matching.station_name_length",
      "measuring.museum",
      "measuring.coastline",
      "measuring.sea_level",
      "tentacle.museums",
    ] as QuestionDefId[]
  ) {
    const facts = geo.port.seekerSideFacts({
      question,
      units: "metric",
      anchor,
    });
    assert(Object.keys(facts).length > 0, question);
    const text = JSON.stringify(facts);
    assert(!text.includes('"hider"'), `${question} leaks a hider side`);
    assert(!text.includes("marginCm"), question);
    assert(!text.includes("borderline"), question);
  }
  const facts = geo.port.seekerSideFacts({
    question: "matching.museum",
    units: "metric",
    anchor,
  }) as { seeker: { id: string; distanceCm: number } | null };
  assert(facts.seeker !== null && facts.seeker.id.startsWith("mus-"));
  // Public facts are not replayed: they are not the hider's answer.
  geo.release();
});

Deno.test("seeker side facts for the transit line are the pattern's stops", async () => {
  const { engine } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const facts = geo.port.seekerSideFacts({
    question: "matching.transit_line",
    units: "metric",
    anchor: stationFix(0, now),
    routePattern: "0",
  }) as { stops: { id: string; stops: boolean }[]; line: { id: string } };
  assertEquals(facts.line.id, "s1");
  assertEquals(facts.stops.map((s) => s.id), [
    "st-a",
    "st-b",
    "st-c",
    "st-d",
    "st-e",
  ]);
  assertEquals(JSON.stringify(facts).includes("hiderStops"), false);
  geo.release();
});

// ---- Seekers' transit --------------------------------------------------------

function trail(
  id: string,
  from: [number, number],
  to: [number, number],
  steps: number,
  end: Temporal.Instant,
  extra: { activity?: "still" | "walking" } = {},
): SeekerTrack {
  const samples = [];
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    samples.push({
      lon: from[0] + (to[0] - from[0]) * t,
      lat: from[1] + (to[1] - from[1]) * t,
      accuracyM: 5,
      fixAt: end.subtract({ seconds: 10 * (steps - 1 - i) }),
      ...extra,
    });
  }
  return { id, samples };
}

Deno.test("seekersTransit: nobody tracked, standing still, and riding a pattern", async () => {
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const { engine } = await setup();

  const none = await forGame(engine, { now });
  assertEquals(none.port.seekersTransit(), {
    onMovingTransit: false,
    routePattern: null,
  });
  none.release();

  const still = await forGame(engine, {
    now,
    seekers: [trail("s1", [0, 0.3], [0, 0.3], 6, now, { activity: "still" })],
  });
  assertEquals(still.port.seekersTransit().onMovingTransit, false);
  still.release();

  // T1 runs along y = 350 mdeg between x = -20 and x = 60 (pattern 3).
  const riding = await forGame(engine, {
    now,
    seekers: [trail("s1", [-0.015, 0.35], [0.015, 0.35], 12, now)],
  });
  assertEquals(riding.port.seekersTransit(), {
    onMovingTransit: true,
    routePattern: "3",
  });
  riding.release();

  // Two patterns share the S1 shape: the pattern is ambiguous, not guessed.
  const shared = await forGame(engine, {
    now,
    seekers: [trail("s1", [-0.07, 0.3], [-0.04, 0.3], 12, now)],
  });
  assertEquals(shared.port.seekersTransit(), {
    onMovingTransit: true,
    routePattern: null,
  });
  shared.release();

  // A seeker on the move and one standing still: not "the seekers on transit".
  const split = await forGame(engine, {
    now,
    seekers: [
      trail("s1", [-0.015, 0.35], [0.015, 0.35], 12, now),
      trail("s2", [0, 0.3], [0, 0.3], 6, now, { activity: "walking" }),
    ],
  });
  assertEquals(split.port.seekersTransit().onMovingTransit, false);
  split.release();
});

// ---- Replay ------------------------------------------------------------------

Deno.test("every answer is logged with its inputs and map version, and recomputes the same", async () => {
  const { engine, replay, maps } = await setup();
  const geo = await forGame(engine, { hiderStation: "st-a" });
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const hider: GeoFix = {
    lat: 0.3,
    lon: -0.05,
    accuracyM: 6,
    fixAt: now.subtract({ seconds: 2 }),
  };
  const anchor: GeoFix = { lat: 0.31, lon: -0.04, accuracyM: 4, fixAt: now };
  geo.port.computeAnswer({
    question: "radar.r4",
    units: "imperial",
    now,
    hider,
    anchor,
  });
  geo.port.computeAnswer({
    question: "matching.museum",
    units: "metric",
    now,
    hider,
    anchor,
  });
  geo.port.computeAnswer({
    question: "matching.station_name_length",
    units: "metric",
    now,
    hider: null,
    anchor: stationFix(0, now),
  });
  const rows = replay.list("gam_1");
  assertEquals(rows.map((r) => r.subject), [
    "radar.r4",
    "matching.museum",
    "matching.station_name_length",
  ]);
  const radar = rows[0]!;
  assertEquals(radar.kind, "answer");
  assertEquals(radar.mapVersionId, MAP_ID);
  assertEquals(radar.engineVersion, GEO_ENGINE_VERSION);
  assertEquals(radar.geoAlgoVersion, golden.bundle.geoAlgoVersion);
  assertEquals(radar.at.toString(), now.toString());
  const inputs = radar.inputs as {
    question: string;
    units: string;
    hider: { lat: number; lon: number; accuracyM: number; fixAt: string };
    anchor: { lat: number };
  };
  assertEquals(inputs.question, "radar.r4");
  assertEquals(inputs.units, "imperial");
  assertEquals(inputs.hider.lat, 0.3);
  assertEquals(inputs.hider.fixAt, hider.fixAt.toString());
  assertEquals(inputs.anchor.lat, 0.31);

  const checks = await engine.verify("gam_1");
  assertEquals(checks.length, 3);
  assert(checks.every((c) => c.same));
  assertEquals(maps.loaded(), [MAP_ID]);
  geo.release();
});

Deno.test("verify reports a stored result that no longer matches", async () => {
  const { engine, replay } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const here: GeoFix = { lat: 0.3, lon: 0, accuracyM: 5, fixAt: now };
  geo.port.computeAnswer({
    question: "radar.r1",
    units: "metric",
    now,
    hider: here,
    anchor: here,
  });
  const [row] = replay.list("gam_1");
  const tampered = {
    ...row!,
    outputs: { ...(row!.outputs as object), answer: "no" },
  };
  const check = checkRecord(tampered, geo.map);
  assertEquals(check.same, false);
  assertEquals((check.recomputed as { answer: string }).answer, "yes");
  geo.release();
});

Deno.test("conditions are logged with inputs and recompute the same", async () => {
  const { engine, replay } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const card = baseCard("curse_bridge_troll" as never)!;
  assert(card !== undefined);
  const ctx = {
    units: "metric" as const,
    size: "M" as const,
    now,
    hider: { lat: 0.3, lon: 0, accuracyM: 5, fixAt: now },
    seekers: [
      {
        id: "s1",
        samples: [{ lat: 0.3, lon: 0.2, accuracyM: 5, fixAt: now }],
      },
      {
        id: "s2",
        samples: [{ lat: 0.3, lon: 0.01, accuracyM: 5, fixAt: now }],
      },
    ],
  };
  const results = geo.evaluateConditions(card, ctx);
  assertEquals(results.map((r) => r.id), ["seekers_far_from_hider"]);
  const outcome = results[0]!.outcome;
  assertEquals(outcome.check, "computed");
  // s2 is 1.1 km away, under the 10 km of a medium game.
  assert(outcome.check === "computed" && !outcome.pass);

  const rows = replay.list("gam_1");
  assertEquals(rows.length, 1);
  assertEquals(rows[0]!.kind, "conditions");
  assertEquals(rows[0]!.subject, card.id);
  assertEquals(rows[0]!.mapVersionId, MAP_ID);
  const checks = await engine.verify("gam_1");
  assert(checks.every((c) => c.same));
  geo.release();
});

Deno.test("the replay log in main.db is append-only and server-only", () => {
  const storage = openStorage(":memory:");
  try {
    seedGame(storage.main, "gam_1");
    const table = new SqliteReplayLog(storage.main);
    const at = Temporal.Instant.from("2026-12-22T18:11:03Z");
    const id = table.append({
      gameId: "gam_1",
      kind: "answer",
      subject: "radar.r1",
      at,
      mapVersionId: MAP_ID,
      geoAlgoVersion: "0",
      engineVersion: GEO_ENGINE_VERSION,
      inputs: { now: at, hider: null },
      outputs: { status: "location_unavailable", reason: "missing" },
    });
    assertEquals(id, 1);
    const [row] = table.list("gam_1");
    assertEquals(row!.inputs, { now: at.toString(), hider: null });
    assert(row!.at.equals(at));
    assertEquals(table.list("gam_2"), []);
    assertThrows(
      () => storage.main.exec("UPDATE geo_computations SET subject = 'x'"),
      Error,
      "append-only",
    );
    assertThrows(
      () => storage.main.exec("DELETE FROM geo_computations"),
      Error,
      "append-only",
    );
  } finally {
    storage.close();
  }
});

Deno.test("computations reach the structured log without coordinates", async () => {
  const { engine, lines } = await setup();
  const geo = await forGame(engine);
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const here: GeoFix = {
    lat: 0.123456,
    lon: 0.654321,
    accuracyM: 5,
    fixAt: now,
  };
  geo.port.computeAnswer({
    question: "radar.r1",
    units: "metric",
    now,
    hider: here,
    anchor: here,
  });
  const line = lines.find((l) => l.includes("geo.computed"))!;
  assert(line !== undefined);
  assert(!line.includes("0.123456") && !line.includes("0.654321"));
  const record = JSON.parse(line);
  assertEquals(record.gameId, "gam_1");
  assertEquals(record.subject, "radar.r1");
  assertEquals(record.status, "answer");
  assert(!("droppedFields" in record));
  geo.release();
});

// ---- Files built by the map pipeline ---------------------------------------

Deno.test("the default loader reads the pipeline's layer, street and DEM files", async () => {
  const store = new MemoryBlobStore();
  const id = await publishPipelineMap(store);
  const maps = new GeoMaps({ store });
  const lease = await maps.acquire(id);
  const { layers, map } = lease.map;
  for (
    const l of [
      "coastline",
      "body_of_water",
      "international_border",
      "street",
      "elevation",
    ] as const
  ) {
    assert(layers.has(l), l);
  }
  assert(!layers.has("admin_division_1"));
  assertEquals(map.streets?.length, 3);
  // The DEM is the pipeline's: sea at sea level, a slope inland.
  assertEquals(map.dem.elevationM(7.45, 43.714), 0);
  assert(map.dem.elevationM(7.45, 43.777) > 200);
  lease.release();
});

Deno.test("a layer file that does not match the manifest makes the version invalid", async () => {
  const store = new MemoryBlobStore();
  const id = await publishPipelineMap(store);
  const key =
    (await store.list(`maps/pm/${id}/`)).find((k) => k.key.endsWith(".fgb"))!
      .key;
  const blob = (await store.get(key))!;
  blob.bytes[60] ^= 1;
  await store.put(key, blob.bytes);
  const maps = new GeoMaps({ store });
  const error = await assertRejects(() => maps.acquire(id), GeoMapError);
  assertEquals(error.code, "geo.map_invalid");
});

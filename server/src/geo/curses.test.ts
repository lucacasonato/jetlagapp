// The curse condition port and the Time Trap port on the geo engine
// (RULES-11c), on the golden map.
import { assert, assertEquals } from "@std/assert";
import type { SeekerTrack } from "@jetlag/geo";
import {
  type AskConstraintRequest,
  cardDef,
  type CardDefId,
  type GeoFix,
  QUESTIONS,
  type StationId,
} from "@jetlag/rules";
import { FakeClock } from "@jetlag/time";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { Logger } from "../log.ts";
import { centroidOf } from "./conditions.ts";
import { GeoEngine } from "./engine.ts";
import { buildGeoMap, GeoMaps } from "./maps.ts";
import { MemoryReplayLog } from "./replay.ts";
import { buildGoldenMap, goldenExtras, publishBundle } from "./testing.ts";

const golden = await buildGoldenMap();
const extras = goldenExtras(golden);
const NOW = Temporal.Instant.from("2026-12-22T18:11:03Z");
const at = (seconds: number) => NOW.add({ seconds });

async function game(options: {
  seekers?: SeekerTrack[];
  hider?: GeoFix | null;
  lines?: string[];
}) {
  const store = new MemoryBlobStore();
  await publishBundle(store, golden.bundle);
  const lines = options.lines ?? [];
  const logger = new Logger({
    clock: new FakeClock(NOW),
    level: "debug",
    sink: (l) => lines.push(l),
  });
  const maps = new GeoMaps({
    store,
    logger,
    extras: () => Promise.resolve(extras),
  });
  const replay = new MemoryReplayLog();
  const engine = new GeoEngine({ maps, replay, logger });
  const geo = await engine.forGame({
    gameId: "gam_1",
    mapVersionId: golden.bundle.mapVersionId,
    seekers: () => options.seekers ?? [],
    now: () => NOW,
    hiderStation: () => null,
    hider: () => options.hider ?? null,
  });
  return { geo, replay };
}

const sample = (lat: number, lon: number, fixAt: Temporal.Instant) => ({
  lat,
  lon,
  accuracyM: 5,
  fixAt,
});

const askFix = (lat: number, lon: number, accuracyM = 5) => ({
  lat,
  lon,
  accuracyM,
  fixAt: NOW,
});

function request(
  card: string,
  constraint: string,
  fix: ReturnType<typeof askFix>,
  reference: { lat: number; lon: number } | null,
  extra: Partial<AskConstraintRequest> = {},
): AskConstraintRequest {
  return {
    card: cardDef(card as CardDefId)!,
    constraint,
    size: "M",
    units: "metric",
    now: NOW,
    askFix: fix,
    manual: false,
    reference,
    ...extra,
  };
}

Deno.test("evaluate runs the card's conditions through the engine and logs them", async () => {
  const seekers = [
    { id: "s1", samples: [sample(0.3, 0.2, NOW)] },
    { id: "s2", samples: [sample(0.3, 0.01, NOW)] },
  ];
  const { geo, replay } = await game({
    seekers,
    hider: sample(0.3, 0, NOW),
  });
  const results = geo.conditions.evaluate({
    card: cardDef("curse_bridge_troll" as CardDefId)!,
    size: "M",
    units: "metric",
    now: NOW,
  });
  assertEquals(results.map((r) => r.id), ["seekers_far_from_hider"]);
  const outcome = results[0]!.outcome;
  // s2 is 1.1 km away, under the 10 km of a medium game.
  assert(outcome.check === "computed" && !outcome.pass);
  assertEquals(replay.list("gam_1").map((r) => r.kind), ["conditions"]);
  geo.release();
});

Deno.test("without a hider fix a hider condition falls back to the hider's assertion, and says why", async () => {
  const { geo } = await game({ hider: null });
  const results = geo.conditions.evaluate({
    card: cardDef("x_curse_grass_toucher" as CardDefId)!,
    size: "M",
    units: "metric",
    now: NOW,
  });
  assertEquals(results[0]!.outcome, {
    check: "asserted",
    reason: "hider_fix_unusable",
  });
  geo.release();
});

Deno.test("the seekers' centroid uses only usable fixes", async () => {
  const { geo } = await game({
    seekers: [
      { id: "s1", samples: [sample(0.3, 0.0, NOW)] },
      { id: "s2", samples: [sample(0.3, 0.02, NOW)] },
      // Too old at the cast: two minutes.
      { id: "s3", samples: [sample(5, 5, at(-120))] },
    ],
  });
  const c = geo.conditions.seekerCentroid(NOW)!;
  assert(Math.abs(c.lat - 0.3) < 1e-6);
  assert(Math.abs(c.lon - 0.01) < 1e-6);
  assertEquals(geo.conditions.seekerCentroid(at(600)), null);
  geo.release();
});

Deno.test("the centroid is right across the antimeridian", () => {
  const c = centroidOf([{ lat: 0, lon: 179 }, { lat: 0, lon: -179 }])!;
  assert(Math.abs(Math.abs(c.lon) - 180) < 1e-9);
  assertEquals(centroidOf([]), null);
  assertEquals(centroidOf([{ lat: 0, lon: 0 }, { lat: 0, lon: 180 }]), null);
});

Deno.test("Rewind: the ask must come from the last place, give or take 25 m or the accuracy", async () => {
  const { geo } = await game({});
  const last = { lat: 0.3, lon: 0 };
  const judge = (lat: number, accuracyM: number, manual = false) =>
    geo.conditions.constraint(
      request(
        "x_curse_rewind",
        "rewind_ask_from_last_place",
        askFix(lat, 0, accuracyM),
        last,
        { manual },
      ),
    );
  // 0.0001 degrees of latitude is 11.1 m, 0.0002 is 22.2 m: both within 25 m.
  assert(judge(0.3001, 0).check === "computed");
  assertEquals((judge(0.3001, 0) as { pass: boolean }).pass, true);
  assertEquals((judge(0.3002, 0) as { pass: boolean }).pass, true);
  // 0.0003 degrees is 33.3 m: out, unless the fix is that inaccurate. The
  // slack is the larger of 25 m and the accuracy, not their sum.
  assertEquals((judge(0.3003, 0) as { pass: boolean }).pass, false);
  assertEquals((judge(0.3003, 10) as { pass: boolean }).pass, false);
  assertEquals((judge(0.3003, 40) as { pass: boolean }).pass, true);
  // A pin placed by hand has no accuracy to lean on: 25 m.
  assertEquals((judge(0.3003, 40, true) as { pass: boolean }).pass, false);
  assertEquals((judge(0.3002, 40, true) as { pass: boolean }).pass, true);
  const none = geo.conditions.constraint(
    request(
      "x_curse_rewind",
      "rewind_ask_from_last_place",
      askFix(0.3, 0),
      null,
    ),
  );
  assertEquals(none, { check: "asserted", reason: "missing_input" });
  geo.release();
});

Deno.test("Grass-Toucher: the ask must be 75 m from a named street", async () => {
  const { geo } = await game({});
  const judge = (lat: number, lon: number) =>
    geo.conditions.constraint(
      request(
        "x_curse_grass_toucher",
        "grass_toucher_far_from_named_street",
        askFix(lat, lon),
        null,
      ),
    );
  // On Jet Lag St.
  const near = judge(0.35, 1.05);
  assert(near.check === "computed" && !near.pass);
  // Midway between two streets, kilometres from both.
  const far = judge(0.325, 1.05);
  assert(far.check === "computed" && far.pass);
  assertEquals(far.facts["thresholdCm"], 7500);
  // Imperial: 250 ft.
  const imperial = geo.conditions.constraint(
    request(
      "x_curse_grass_toucher",
      "grass_toucher_far_from_named_street",
      askFix(0.325, 1.05),
      null,
      { units: "imperial" },
    ),
  );
  assert(
    imperial.check === "computed" && imperial.facts["thresholdCm"] === 7620,
  );
  geo.release();
});

Deno.test("Blind Wanderer: the ask must be far enough from where the seekers cast it", async () => {
  const { geo } = await game({});
  const cast = { lat: 0.3, lon: 0 };
  const judge = (lat: number) =>
    geo.conditions.constraint(
      request(
        "x_curse_blind_wanderer",
        "ask_far_from_cast_location",
        askFix(lat, 0),
        cast,
      ),
    );
  // A medium game asks for 5 km: 0.04 degrees is 4.4 km, 0.05 is 5.6 km.
  assertEquals((judge(0.34) as { pass: boolean }).pass, false);
  assertEquals((judge(0.35) as { pass: boolean }).pass, true);
  assertEquals(
    geo.conditions.constraint(
      request(
        "x_curse_blind_wanderer",
        "ask_far_from_cast_location",
        askFix(0.35, 0),
        null,
      ),
    ),
    { check: "asserted", reason: "missing_input" },
  );
  geo.release();
});

Deno.test("Plagued Word: an ask inside the circle of an earlier question is refused", async () => {
  const { geo } = await game({});
  const zone = { lat: 0.3, lon: 0 };
  const judge = (lat: number) =>
    geo.conditions.constraint(
      request(
        "x_curse_plagued_word",
        "question_area_ban",
        askFix(lat, 0),
        zone,
      ),
    );
  // A medium game bans 1 mi... in metric 2 km: 0.01 degrees is 1.1 km, 0.03 is 3.3 km.
  assertEquals((judge(0.31) as { pass: boolean }).pass, false);
  assertEquals((judge(0.33) as { pass: boolean }).pass, true);
  geo.release();
});

Deno.test("Freewheeler: still seekers are off transit, no seeker fix is unknown", async () => {
  const still = (id: string) => ({
    id,
    samples: [
      { ...sample(0.3, 0, at(-20)), speedMps: 0, activity: "still" as const },
      { ...sample(0.3, 0, at(-10)), speedMps: 0, activity: "still" as const },
      { ...sample(0.3, 0, NOW), speedMps: 0, activity: "still" as const },
    ],
  });
  const a = await game({ seekers: [still("s1"), still("s2")] });
  assertEquals(
    a.geo.conditions.constraint(
      request(
        "x_curse_freewheeler",
        "ask_on_moving_transit",
        askFix(0.3, 0),
        null,
      ),
    ),
    { check: "classifier", hint: "off_transit" },
  );
  a.geo.release();
  const b = await game({ seekers: [] });
  assertEquals(
    b.geo.conditions.constraint(
      request(
        "x_curse_freewheeler",
        "ask_on_moving_transit",
        askFix(0.3, 0),
        null,
      ),
    ),
    { check: "classifier", hint: "unknown" },
  );
  b.geo.release();
});

Deno.test("an unknown constraint is left to the seekers' declaration", async () => {
  const { geo } = await game({});
  assertEquals(
    geo.conditions.constraint(
      request("x_curse_rewind", "something_else", askFix(0, 0), null),
    ),
    { check: "asserted", reason: "unsupported" },
  );
  geo.release();
});

Deno.test("constraint checks reach the structured log without coordinates", async () => {
  const lines: string[] = [];
  const { geo } = await game({ lines });
  geo.conditions.constraint(
    request(
      "x_curse_rewind",
      "rewind_ask_from_last_place",
      askFix(0.123456, 0.654321),
      { lat: 0.123456, lon: 0.654321 },
    ),
  );
  const line = lines.find((l) => l.includes("geo.computed"))!;
  assert(line !== undefined);
  assert(!line.includes("0.123456") && !line.includes("0.654321"));
  const record = JSON.parse(line);
  assertEquals(record.kind, "constraint");
  assertEquals(record.status, "pass");
  geo.release();
});

// ---- Time Traps -------------------------------------------------------------

const station = (index: number) => {
  const sum = (a: readonly number[]) =>
    a.slice(0, index + 1).reduce((x, y) => x + y, 0);
  return {
    id: golden.bundle.stations.id[index]! as StationId,
    lon: sum(golden.bundle.stations.lonE6) / 1e6,
    lat: sum(golden.bundle.stations.latE6) / 1e6,
  };
};

Deno.test("a seeker at the station after the placement is a pass, at the time of the sample", async () => {
  const st = station(2);
  const { geo } = await game({
    seekers: [{
      id: "s1",
      samples: [
        sample(st.lat + 0.02, st.lon, at(-600)),
        sample(st.lat, st.lon, at(-300)),
        sample(st.lat + 0.02, st.lon, at(-100)),
      ],
    }],
  });
  const r = geo.timeTraps.passThrough({ stationId: st.id, since: at(-900) });
  assertEquals(r.passed, true);
  assertEquals(r.passedAt?.toString(), at(-300).toString());
  geo.release();
});

Deno.test("a pass before the placement does not count", async () => {
  const st = station(2);
  const { geo } = await game({
    seekers: [{
      id: "s1",
      samples: [
        sample(st.lat, st.lon, at(-300)),
        sample(st.lat + 0.02, st.lon, at(-100)),
      ],
    }],
  });
  const late = geo.timeTraps.passThrough({ stationId: st.id, since: at(-299) });
  assertEquals(late, { passed: false, passedAt: null });
  // Placed at the very second of the sample: it counts.
  const exact = geo.timeTraps.passThrough({
    stationId: st.id,
    since: at(-300),
  });
  assertEquals(exact.passed, true);
  geo.release();
});

Deno.test("the first pass of any seeker is the one that counts", async () => {
  const st = station(1);
  const { geo } = await game({
    seekers: [
      { id: "s2", samples: [sample(st.lat, st.lon, at(-100))] },
      { id: "s1", samples: [sample(st.lat, st.lon, at(-400))] },
    ],
  });
  const r = geo.timeTraps.passThrough({ stationId: st.id, since: at(-1000) });
  assertEquals(r.passedAt?.toString(), at(-400).toString());
  geo.release();
});

Deno.test("seekers elsewhere pass nothing", async () => {
  const st = station(1);
  const { geo } = await game({
    seekers: [{ id: "s1", samples: [sample(st.lat + 0.1, st.lon, at(-100))] }],
  });
  assertEquals(
    geo.timeTraps.passThrough({ stationId: st.id, since: at(-1000) }),
    { passed: false, passedAt: null },
  );
  geo.release();
});

// ---- Layer availability from the bundle ------------------------------------

/** The golden bundle with `state` for every question that needs `layer`. */
function withState(layer: string, state: "disabled" | "alwaysNull") {
  const availability = { ...golden.bundle.questionAvailability };
  for (const q of QUESTIONS) {
    if (q.requiredLayers.includes(layer as never)) {
      availability[q.id] = state === "disabled"
        ? { state, reason: "category_disabled" }
        : { state, reason: "category_empty" };
    }
  }
  return { ...golden.bundle, questionAvailability: availability };
}

Deno.test("a layer is unavailable when its questions are disabled, whatever data is loaded", () => {
  const map = buildGeoMap(withState("museum", "disabled"), extras, 0);
  assert(!map.layers.has("museum"));
  assert(map.layers.has("zoo"));
});

Deno.test("an always-null layer is available without its file", () => {
  const loaded = buildGeoMap(golden.bundle, { layers: {} }, 0);
  assert(!loaded.layers.has("coastline"));
  const empty = buildGeoMap(withState("coastline", "alwaysNull"), {
    layers: {},
  }, 0);
  assert(empty.layers.has("coastline"));
  // The street file and the DEM have no empty reading.
  const streets = buildGeoMap(withState("street", "alwaysNull"), {
    layers: {},
  }, 0);
  assert(!streets.layers.has("street"));
});

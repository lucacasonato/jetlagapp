import { assert, assertEquals } from "@std/assert";
import { TransitInputs } from "@jetlag/maps-protocol";
import { MapBundle } from "@jetlag/geo/format";
import {
  EMPTY_LAYER,
  makeBundle,
  makeSnapshot,
  versionIdOf,
} from "../bundle.ts";
import { stepEntries, TEST_INPUTS } from "../testing.ts";
import { deriveTransit, type TransitLayer } from "./layer.ts";
import { gtfsStopRef } from "./gtfs-source.ts";
import { maskOf } from "./modes.ts";
import { mergeStations } from "./stations.ts";
import { BBOX, fixtureGtfs, fixtureOsm, inputsWith, ref } from "./testing.ts";
import type { Candidate, SourceData } from "./types.ts";

const derive = async (transit: Record<string, unknown> = {}) =>
  deriveTransit(inputsWith(transit), [await fixtureGtfs(), await fixtureOsm()]);

const names = (r: Awaited<ReturnType<typeof derive>>) =>
  r.stations.map((s) => s.name);

Deno.test("fixture: stations, lines and patterns from the feed and the OSM objects", async () => {
  const r = await derive();
  // Z-order of the border, so not alphabetical.
  assertEquals(names(r), [
    "Fixture Marina",
    "Fixture Central",
    "Harbour Road",
    "Hill Top",
    "Quay",
    "Quai Alt",
  ]);
  // OSM names the station and places the icon (rank 3); the stop area joined platform and station.
  const central = r.stations[1]!;
  assertEquals(central.members, [
    "gtfs:fixture/mini:P1",
    "gtfs:fixture/mini:S1a",
    "osm:n1",
  ]);
  assertEquals([central.lon, central.lat], [7.42, 43.73]);
  // Modes: the OSM station is rail, the tram stops there (the tram passes Harbour Road without stopping).
  assertEquals(r.stations.map((s) => s.modes), [
    maskOf(["rail"]),
    maskOf(["rail", "tram"]),
    maskOf(["bus"]),
    maskOf(["tram", "bus"]),
    maskOf(["bus"]),
    maskOf(["bus"]),
  ]);
  assertEquals(r.network.lines.map((l) => [l.name, l.mode, l.color]), [
    ["R1", "rail", 0xaa0000],
    ["T1", "tram", 0x0000ff],
    ["10", "bus", 0x808080],
  ]);
  const t1 = r.network.patterns.filter((p) => p.line === 1);
  assertEquals(
    t1.map((p) => [p.stations, p.stops, p.tripCount, p.weekdayMask]),
    [
      [[1, 2, 3], "101", 2, 0b0011111],
      [[3, 2, 1], "101", 1, 0b1110000],
    ],
  );
  assertEquals(t1[0]!.source, "gtfs");
  assertEquals(t1[0]!.serviceStart, "2026-12-01");
  assertEquals(r.network.patterns.filter((p) => p.source === "osm").length, 1);
  assertEquals(r.network.patterns.length, 6);
  // Every pattern has a shape, from the feed or from its stations.
  assert(r.network.patterns.every((p) => p.shape.length >= 2));
  // Quay and Quai Alt are 37 m apart with unlike names: the author decides.
  assertEquals(r.reviewQueue.length, 1);
  assertEquals(r.reviewQueue[0]!.kind, "merge");
  assertEquals(r.orphans, []);
});

Deno.test("fixture: the result does not depend on the order of the sources", async () => {
  const a = deriveTransit(inputsWith(), [
    await fixtureGtfs(),
    await fixtureOsm(),
  ]);
  const b = deriveTransit(inputsWith(), [
    await fixtureOsm(),
    await fixtureGtfs(),
  ]);
  assertEquals(a, b);
});

Deno.test("fixture: the transit tables go into a valid bundle", async () => {
  const layer: TransitLayer = {
    ...(await derive()),
    attribution: [],
    feeds: [],
  };
  const snapshot = makeSnapshot(
    Temporal.Instant.from("2026-12-22T21:21:12Z"),
    "20261222",
  );
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const bundle = makeBundle(TEST_INPUTS, snapshot, id, undefined, layer);
  assertEquals(
    MapBundle.parse(JSON.parse(JSON.stringify(bundle))).stats.stationCount,
    6,
  );
  assertEquals(bundle.stations.nameLength.slice(0, 3), [14, 15, 12]);
  assertEquals(stepEntries(bundle.validation).map((v) => v.code), [
    "REVIEW_QUEUE_UNRESOLVED",
  ]);
  assertEquals(bundle.lines.mode, [0, 3, 4]);
  assertEquals(bundle.patterns.stops[1], "101");
  assertEquals(
    makeBundle(TEST_INPUTS, snapshot, id).validation[0]!.code,
    "NO_STATIONS",
  );
  assertEquals(EMPTY_LAYER.stations.length, 0);
});

// ---- Merge rules, on hand-made stops ----

const at = (lat: number, lon: number) => ({ lat, lon });
/** Metres north of a point, as degrees of latitude. */
const north = (m: number) => m / 111_195;

function stop(
  ref: string,
  name: string,
  where: { lat: number; lon: number },
  patch: Partial<Candidate> = {},
): Candidate {
  return {
    ref,
    source: "gtfs",
    rank: 1,
    name,
    ...where,
    modes: maskOf(["bus"]),
    railStation: false,
    xrefs: [],
    tz: null,
    ...patch,
  };
}

function merge(
  candidates: Candidate[],
  groups: string[][] = [],
  overrides: Record<string, unknown> = {},
) {
  const source: SourceData = { candidates, groups, lines: [], patterns: [] };
  return mergeStations(
    [source],
    TransitInputs.parse({ overrides }).overrides,
    { bbox: BBOX, primaryTimeZone: "Europe/Monaco" },
  );
}

const A = at(43.73, 7.42);

Deno.test("merge: same name merges up to 100 m, asks between 100 and 150 m, never beyond", () => {
  const r = (m: number) =>
    merge([
      stop("a", "Main Street", A),
      stop("b", "Main Street", at(A.lat + north(m), A.lon)),
    ]);
  assertEquals(r(30).stations.length, 1);
  assertEquals(r(90).stations.length, 1);
  const asked = r(120);
  assertEquals(asked.stations.length, 2);
  assertEquals(asked.reviewQueue.map((q) => [q.kind, q.refs]), [["merge", [
    "a",
    "b",
  ]]]);
  assertEquals(r(200).stations.length, 2);
  assertEquals(r(200).reviewQueue, []);
});

Deno.test("merge: stops within 40 m merge if the names are alike, otherwise ask", () => {
  const near = at(A.lat + north(25), A.lon);
  assertEquals(
    merge([stop("a", "Hill Top", A), stop("b", "Hilltop", near)]).stations
      .length,
    1,
  );
  const unlike = merge([
    stop("a", "Hill Top", A),
    stop("b", "Market Place", near),
  ]);
  assertEquals(unlike.stations.length, 2);
  assertEquals(unlike.reviewQueue.length, 1);
  // Unnamed platforms are placed by distance alone.
  assertEquals(
    merge([stop("a", "Hill Top", A), stop("b", "", near)]).stations.length,
    1,
  );
  const far = at(A.lat + north(80), A.lon);
  // An unnamed stop further away has no name to be a station by.
  const lonely = merge([stop("a", "Hill Top", A), stop("b", "", far)]);
  assertEquals([lonely.stations.length, lonely.unnamed], [1, 1]);
});

Deno.test("merge: two railway stations with different names are never merged", () => {
  const rail = { railStation: true, source: "osm" as const, rank: 3 as const };
  const r = merge([
    stop("a", "Alpha", A, rail),
    stop("b", "Beta", at(A.lat + north(15), A.lon), rail),
  ]);
  assertEquals(r.stations.length, 2);
  assertEquals(r.reviewQueue, []);
});

Deno.test("merge: a shared id joins stops of different sources even with different names", () => {
  const r = merge([
    stop("osm:n1", "Zürich HB", A, {
      source: "osm",
      rank: 3,
      xrefs: ["8503000"],
    }),
    stop(
      "gtfs:f:8503000:0:3",
      "Zürich Hauptbahnhof",
      at(A.lat + north(250), A.lon),
      {
        xrefs: ["8503000:0:3", "8503000"],
      },
    ),
  ]);
  assertEquals(r.stations.length, 1);
  assertEquals(r.stations[0]!.name, "Zürich HB"); // OSM names the station
  // Names that differ after joining are the author's to settle.
  assertEquals(r.reviewQueue.map((q) => q.kind), ["name"]);
});

Deno.test("merge: parent stations group their stops and give the icon", () => {
  const r = merge([
    stop("p", "Central", at(A.lat, A.lon), { rank: 2 }),
    stop("c1", "Central 1", at(A.lat + north(300), A.lon)),
    stop("c2", "Central 2", at(A.lat - north(300), A.lon)),
  ], [["p", "c1", "c2"]]);
  assertEquals(r.stations.length, 1);
  assertEquals([r.stations[0]!.lon, r.stations[0]!.lat], [A.lon, A.lat]);
  assertEquals(r.stations[0]!.name, "Central");
});

// ---- Author overrides ----

Deno.test("overrides: rename, move and remove by any member ref or by station id", async () => {
  const base = await derive();
  const hill = base.stations.find((s) => s.name === "Hill Top")!;
  const r = await derive({
    overrides: {
      stations: [
        { ref: "osm:n20", rename: "Hilltop Terminal" }, // an OSM member
        { ref: ref("S2b"), move: { lon: 7.431, lat: 43.741 } }, // a GTFS member
        {
          ref: base.stations.find((s) => s.name === "Quay")!.id,
          remove: { reason: "closed" },
        },
      ],
    },
  });
  assertEquals(r.orphans, []);
  assertEquals(r.stations.length, 5);
  const renamed = r.stations.find((s) => s.name === "Hilltop Terminal")!;
  assertEquals(renamed.id, hill.id); // ids come from the stops, not from the edits
  const harbour = r.stations.find((s) => s.name === "Harbour Road")!;
  assertEquals([harbour.lon, harbour.lat], [7.431, 43.741]);
  // The removed station is gone from the lines: its pattern needs two stations left.
  assert(!r.stations.some((s) => s.name === "Quay"));
  // Without Quay the bus pattern Harbour-Hill-Quay is Harbour-Hill, like another one: they become one.
  assertEquals(r.network.patterns.length, 5);
  const bus = r.network.patterns.filter((p) => p.line === 2);
  assertEquals(bus.map((p) => [p.stations.length, p.tripCount]), [[2, 2], [
    2,
    1,
  ]]);
  assertEquals(bus[0]!.weekdayMask, 0b1111111);
  // The new name settles any name conflict, and the rest of the queue stays.
  assertEquals(r.reviewQueue.map((q) => q.kind), ["merge"]);
});

Deno.test("overrides: merges answer the review queue, keepSeparate too, splits detach a stop", async () => {
  const merged = await derive({
    overrides: { merges: [{ refs: [ref("S6"), ref("S6o")] }] },
  });
  assertEquals(merged.stations.length, 5);
  assertEquals(merged.reviewQueue, []);
  assertEquals(
    merged.stations.find((s) => s.name === "Quay")!.members.length,
    2,
  );

  const apart = await derive({
    overrides: { keepSeparate: [{ refs: [ref("S6"), ref("S6o")] }] },
  });
  assertEquals(apart.stations.length, 6);
  assertEquals(apart.reviewQueue, []);

  const split = await derive({ overrides: { splits: [{ ref: ref("S2b") }] } });
  assertEquals(split.stations.length, 7);
  assertEquals(
    split.stations.filter((s) => s.name === "Harbour Road").length,
    2,
  );
});

Deno.test("overrides: added stations are stations, and can be merged into", async () => {
  const r = await derive({
    overrides: {
      added: [{
        id: "pier",
        name: "Pier 9",
        lon: 7.47,
        lat: 43.77,
        modes: ["ferry"],
      }],
    },
  });
  assertEquals(r.stations.length, 7);
  const pier = r.stations.find((s) => s.name === "Pier 9")!;
  assertEquals(pier.members, ["manual:pier"]);
  assertEquals(pier.modes, maskOf(["ferry"]));
  const joined = await derive({
    overrides: {
      added: [{
        id: "pier",
        name: "Pier 9",
        lon: 7.47,
        lat: 43.77,
        modes: ["ferry"],
      }],
      merges: [{ refs: ["manual:pier", ref("S6")] }],
    },
  });
  const quay = joined.stations.find((s) => s.members.includes("manual:pier"))!;
  assertEquals(quay.name, "Pier 9"); // the manual point is the better anchor
  assert(joined.stations.length === 7 - 1);
});

Deno.test("overrides: line edits, and edits that match nothing are reported", async () => {
  const r = await derive({
    overrides: {
      lines: [
        {
          ref: "gtfs:fixture/mini:route:R1",
          rename: "Hill Tram",
          color: 0x123456,
        },
        { ref: "osm:r31", remove: true },
        { ref: "gtfs:fixture/mini:route:GONE", rename: "Nothing" },
      ],
      stations: [{ ref: "osm:n999", rename: "Nowhere" }],
      merges: [{ refs: [ref("S6"), "gtfs:other:S1"] }],
      splits: [{ ref: "osm:n998" }],
      keepSeparate: [{ refs: ["osm:n997", ref("S6")] }],
    },
  });
  assertEquals(r.network.lines.map((l) => [l.name, l.color]), [
    ["Hill Tram", 0x123456],
    ["10", 0x808080],
  ]);
  assertEquals(r.orphans.map((o) => [o.kind, o.ref]).sort(), [
    ["keepSeparate", "osm:n997"],
    ["line", "gtfs:fixture/mini:route:GONE"],
    ["merge", "gtfs:other:S1"],
    ["split", "osm:n998"],
    ["station", "osm:n999"],
  ]);
  // Orphans change nothing else.
  assertEquals(r.stations.length, 6);
});

Deno.test("overrides: they are re-applied when the data changes", async () => {
  const overrides = {
    stations: [
      { ref: ref("S3"), rename: "Summit" },
      { ref: "osm:n21", rename: "Marina Halt" },
      { ref: ref("S2"), remove: { reason: "duplicate" } },
    ],
    merges: [{ refs: [ref("S6"), ref("S6o")] }],
  };
  const before = await derive({ overrides });
  assertEquals(before.orphans, []);
  assertEquals(names(before), [
    "Marina Halt",
    "Fixture Central",
    "Summit",
    "Quay",
  ]);

  // Fresher data: the feed no longer has the bus route (and with it S2, S6, S6o).
  const feed = await fixtureGtfs({ excludeRoutes: new Set(["R2"]) });
  const after = deriveTransit(inputsWith({ overrides }), [
    feed,
    await fixtureOsm(),
  ]);
  // S3 is still served by the tram and keeps its name through the OSM stop that is merged with it.
  assertEquals(names(after), ["Marina Halt", "Fixture Central", "Summit"]);
  // The merge and the removal pointed at stops that are gone: reported, not applied.
  assertEquals(after.orphans.map((o) => o.kind).sort(), [
    "merge",
    "merge",
    "station",
  ]);
  // And ids of the stations that stayed are the same.
  const idOf = (r: typeof before, name: string) =>
    r.stations.find((s) => s.name === name)!.id;
  assertEquals(idOf(after, "Summit"), idOf(before, "Summit"));
  assertEquals(idOf(after, "Fixture Central"), idOf(before, "Fixture Central"));

  // Only OSM: the GTFS refs are gone, the OSM ones still apply.
  const osmOnly = deriveTransit(
    inputsWith({
      overrides: {
        stations: [{ ref: "osm:n20", rename: "Summit" }, {
          ref: ref("S3"),
          rename: "Lost",
        }],
      },
    }),
    [await fixtureOsm()],
  );
  assertEquals(names(osmOnly), ["Fixture Marina", "Fixture Central", "Summit"]);
  assertEquals(osmOnly.orphans.map((o) => o.ref), [ref("S3")]);
});

Deno.test("overrides: the bundle reports unresolved questions and orphaned decisions", async () => {
  const layer: TransitLayer = {
    ...(await derive({
      overrides: { stations: [{ ref: "osm:n999", rename: "X" }] },
    })),
    attribution: [],
    feeds: [],
  };
  const snapshot = makeSnapshot(
    Temporal.Instant.from("2026-12-22T21:21:12Z"),
    "20261222",
  );
  const id = await versionIdOf(TEST_INPUTS, snapshot);
  const bundle = makeBundle(TEST_INPUTS, snapshot, id, undefined, layer);
  assertEquals(
    stepEntries(bundle.validation).map((v) => [v.code, v.params]),
    [
      [
        "REVIEW_QUEUE_UNRESOLVED",
        { count: 1, stations: 1, features: 0, coastline: 0, water: 0 },
      ],
      ["ORPHANED_DECISIONS", { count: 1, stations: 1, features: 0 }],
    ],
  );
});

Deno.test("lines: an OSM line joins the feed's line of the same ref and stations", async () => {
  const gtfs = await fixtureGtfs();
  // The same tram as an OSM route relation: ref T1, same stops (one variant is the feed's own).
  const osm: SourceData = {
    candidates: [],
    groups: [],
    lines: [{
      ref: "osm:r500",
      source: "osm",
      mode: "tram",
      name: "T1",
      matchRef: "t1",
      color: 0x00ff00,
    }],
    patterns: [
      {
        line: "osm:r500",
        stops: [
          gtfsStopRef("fixture/mini", "S1a"),
          gtfsStopRef("fixture/mini", "S3"),
        ],
        flags: "11",
        shape: [],
        source: "osm",
        tripCount: null,
        weekdayMask: null,
        serviceStart: null,
        serviceEnd: null,
        headsign: null,
      },
      {
        line: "osm:r500",
        stops: [
          gtfsStopRef("fixture/mini", "S1a"),
          gtfsStopRef("fixture/mini", "S2"),
          gtfsStopRef("fixture/mini", "S3"),
        ],
        flags: "111",
        shape: [],
        source: "osm",
        tripCount: null,
        weekdayMask: null,
        serviceStart: null,
        serviceEnd: null,
        headsign: null,
      },
    ],
  };
  const r = deriveTransit(inputsWith(), [gtfs, osm]);
  const tram = r.network.lines.filter((l) => l.mode === "tram");
  assertEquals(tram.length, 1);
  assertEquals(tram[0]!.refs, ["gtfs:fixture/mini:route:R1", "osm:r500"]);
  assertEquals(tram[0]!.color, 0x0000ff); // the feed's colour wins
  const idx = r.network.lines.indexOf(tram[0]!);
  const patterns = r.network.patterns.filter((p) => p.line === idx);
  // Two feed patterns, the OSM "all stops" variant (S2 as a stop), and the short variant.
  // The OSM variant with stations 1-2-3 has the feed's stations, so it is dropped as a duplicate.
  assertEquals(patterns.map((p) => p.source), ["gtfs", "gtfs", "osm"]);
  // An override on the merged line can name either route.
  const renamed = deriveTransit(
    inputsWith({
      overrides: { lines: [{ ref: "osm:r500", rename: "Tram One" }] },
    }),
    [gtfs, osm],
  );
  assert(renamed.network.lines.some((l) => l.name === "Tram One"));
  assertEquals(renamed.orphans, []);
});

import { assert, assertEquals } from "@std/assert";
import { MAX_FEATURES_PER_CATEGORY } from "@jetlag/geo/format";
import type { BBoxDeg } from "@jetlag/maps-protocol";
import { buildCandidates, type CategoryResult } from "./candidates.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import { line, node, square } from "./fixtures.ts";
import type {
  AirportIndex,
  OsmFeature,
  Signals,
  WikidataRecord,
} from "./types.ts";

const BBOX: BBoxDeg = [7.4, 43.7, 7.5, 43.8];

function run(
  features: OsmFeature[],
  extra: {
    config?: Parameters<typeof buildCandidates>[0]["config"];
    signals?: Signals;
  } = {},
) {
  return buildCandidates({
    features,
    bbox: BBOX,
    config: extra.config,
    signals: extra.signals ?? {},
  });
}

const get = (
  r: Map<FeatureCategoryKey, CategoryResult>,
  key: FeatureCategoryKey,
) => r.get(key)!;

Deno.test("high, medium and low candidates get their status", () => {
  const r = run([
    node(1, { tourism: "museum", name: "Musée A" }, 7.42, 43.73),
    node(2, { tourism: "museum" }, 7.43, 43.73),
    node(3, { tourism: "gallery", name: "Galerie" }, 7.44, 43.73),
  ]);
  const museums = get(r, "museum").candidates;
  assertEquals(
    museums.map((c) => [c.id, c.status, c.confidence]),
    [
      ["osm:n1", "included", "high"],
      ["osm:n2", "queue", "medium"],
      ["osm:n3", "queue", "medium"],
    ],
  );
  assertEquals(museums[0]!.lonE6, 7_420_000);
  assertEquals(museums[0]!.osmTag, "tourism=museum");
});

Deno.test("an area gets its pole of inaccessibility and its size", () => {
  const r = run([
    square(10, { leisure: "park", name: "Parc" }, 7.42, 43.73, 0.004),
  ]);
  const [park] = get(r, "park").candidates;
  assertEquals(park!.status, "included");
  assert(park!.areaHa! > 10);
  // The centre of the square.
  assert(Math.abs(park!.lonE6 - 7_422_000) < 50);
  assert(Math.abs(park!.latE6 - 43_732_000) < 50);
});

Deno.test("objects outside the border do not exist, near ones are info only", () => {
  const r = run([
    node(1, { tourism: "museum", name: "In" }, 7.45, 43.75),
    // About 70 m west of the border.
    node(2, { tourism: "museum", name: "Near" }, 7.3991, 43.75),
    // About 1 km.
    node(3, { tourism: "museum", name: "Far" }, 7.385, 43.75),
  ]);
  const museums = get(r, "museum").candidates;
  assertEquals(museums.map((c) => [c.id, c.status]), [
    ["osm:n1", "included"],
    ["osm:n2", "outside_border"],
  ]);
  assert(museums[1]!.signals.includes("outside_border_near"));
});

Deno.test("a node inside an area of the same name absorbs the area", () => {
  const r = run([
    square(10, { tourism: "museum", name: "Kunsthaus" }, 7.42, 43.73),
    node(11, { tourism: "museum", name: "Kunsthaus" }, 7.4205, 43.7305),
  ]);
  const museums = get(r, "museum").candidates;
  assertEquals(museums.length, 1);
  const m = museums[0]!;
  assertEquals(m.id, "osm:n11");
  assertEquals(m.sources.map((s) => s.ref), ["osm:n11", "osm:w10"]);
  assertEquals(m.status, "included");
});

Deno.test("duplicates: the best one stays, the others go to the queue with a merge suggestion", () => {
  const r = run([
    node(1, { tourism: "museum", name: "Musée Océanographique" }, 7.42, 43.73),
    node(
      2,
      { tourism: "museum", name: "Musee oceanographique" },
      7.4205,
      43.7302,
    ),
    // Same name, far away: not a duplicate.
    node(3, { tourism: "museum", name: "Musée Océanographique" }, 7.48, 43.78),
  ]);
  const byId = Object.fromEntries(
    get(r, "museum").candidates.map((c) => [c.id, c]),
  );
  assertEquals(byId["osm:n1"]!.status, "included");
  assertEquals(byId["osm:n1"]!.mergeWith, ["osm:n2"]);
  assertEquals(byId["osm:n2"]!.status, "queue");
  assertEquals(byId["osm:n2"]!.mergeWith, ["osm:n1"]);
  assert(byId["osm:n2"]!.signals.includes("duplicate_cluster"));
  assertEquals(byId["osm:n3"]!.status, "included");
  assertEquals(byId["osm:n3"]!.mergeWith, undefined);
});

Deno.test("station parts and bridge ways merge without a queue entry", () => {
  const r = run([
    node(1, { railway: "station", name: "Gare" }, 7.42, 43.73),
    node(
      2,
      { public_transport: "station", name: "Gare", train: "yes" },
      7.4202,
      43.7301,
    ),
    line(3, { bridge: "yes", highway: "primary", name: "Pont" }, [
      [7.43, 43.73],
      [7.431, 43.73],
    ]),
    line(4, { bridge: "yes", highway: "primary", name: "Pont" }, [[
      7.431,
      43.73,
    ], [7.432, 43.73]]),
  ]);
  assertEquals(get(r, "rail_station").candidates.length, 1);
  assertEquals(get(r, "rail_station").candidates[0]!.sources.length, 2);
  const bridges = get(r, "bridge").candidates;
  assertEquals(bridges.length, 1);
  assertEquals(bridges[0]!.status, "included");
});

Deno.test("a Wikidata class match lifts a weak candidate, a conflict stays", () => {
  const wikidata = new Map<string, WikidataRecord>([
    ["Q1", { qid: "Q1", categories: ["museum"], sitelinks: 20 }],
    ["Q2", { qid: "Q2", categories: ["museum"], sitelinks: 3 }],
    ["Q3", { qid: "Q3", categories: ["park"], sitelinks: 3 }],
  ]);
  const r = run([
    node(1, { tourism: "museum", wikidata: "Q1" }, 7.42, 43.73),
    node(
      2,
      { tourism: "museum", wikidata: "Q2", shop: "art", name: "M" },
      7.43,
      43.73,
    ),
    node(3, { tourism: "museum", wikidata: "Q3" }, 7.44, 43.73),
    node(4, { tourism: "museum", wikidata: "Q9" }, 7.45, 43.73),
  ], { signals: { wikidata } });
  const byId = Object.fromEntries(
    get(r, "museum").candidates.map((c) => [c.id, c]),
  );
  // Unnamed but class-matched: lifted to high.
  assertEquals(byId["osm:n1"]!.status, "included");
  assertEquals(byId["osm:n1"]!.signals, [
    "name_missing",
    "wikidata_link",
    "wikidata_sitelinks",
    "wikidata_class_match",
  ]);
  assertEquals(byId["osm:n1"]!.wikidataSitelinks, 20);
  // Conflicting tags are not repaired by Wikidata.
  assertEquals(byId["osm:n2"]!.status, "queue");
  // The item is a park, not a museum: no lift.
  assertEquals(byId["osm:n3"]!.status, "queue");
  assertEquals(byId["osm:n4"]!.status, "queue");
});

Deno.test("Wikidata items without an OSM object become low suggestions", () => {
  const wikidata = new Map<string, WikidataRecord>([
    ["Q10", {
      qid: "Q10",
      categories: ["museum"],
      sitelinks: 8,
      name: "Musée Perdu",
      lon: 7.46,
      lat: 43.76,
    }],
    // Matched by id.
    ["Q11", {
      qid: "Q11",
      categories: ["museum"],
      sitelinks: 8,
      name: "Other name",
      lon: 7.47,
      lat: 43.77,
    }],
    // Matched by name and place.
    ["Q12", {
      qid: "Q12",
      categories: ["museum"],
      sitelinks: 8,
      name: "Musée de Monaco",
      lon: 7.4201,
      lat: 43.7301,
    }],
    // Outside the border.
    ["Q13", {
      qid: "Q13",
      categories: ["museum"],
      sitelinks: 8,
      name: "Far",
      lon: 8.5,
      lat: 44,
    }],
  ]);
  const r = run([
    node(
      1,
      { tourism: "museum", name: "Musée Monaco", wikidata: "Q11" },
      7.2,
      43.0,
    ),
    node(2, { tourism: "museum", name: "Musée de Monaco" }, 7.42, 43.73),
    node(3, { tourism: "museum", name: "Solo", wikidata: "Q11" }, 7.47, 43.77),
  ], { signals: { wikidata } });
  const museums = get(r, "museum").candidates;
  const suggestion = museums.find((c) => c.status === "suggestion")!;
  assertEquals(suggestion.id, "wikidata:Q10");
  assertEquals(suggestion.confidence, "low");
  assertEquals(suggestion.signals, ["wikidata_only"]);
  assertEquals(museums.filter((c) => c.status === "suggestion").length, 1);
});

Deno.test("Overture corroborates matches and suggests only well-supported unmatched places", () => {
  const overture = [
    {
      id: "a",
      name: "Musée de Monaco",
      category: "museum",
      confidence: 0.95,
      sources: 3,
      lon: 7.4201,
      lat: 43.7301,
    },
    {
      id: "b",
      name: "Musée Nouveau",
      category: "museum",
      confidence: 0.9,
      sources: 2,
      lon: 7.46,
      lat: 43.76,
    },
    {
      id: "c",
      name: "Musée Faible",
      category: "museum",
      confidence: 0.5,
      sources: 3,
      lon: 7.47,
      lat: 43.77,
    },
    {
      id: "d",
      name: "Musée Seul",
      category: "museum",
      confidence: 0.9,
      sources: 1,
      lon: 7.48,
      lat: 43.78,
    },
    {
      id: "e",
      name: "Un parc",
      category: "park",
      confidence: 0.9,
      sources: 2,
      lon: 7.49,
      lat: 43.79,
    },
  ];
  const r = run([
    node(2, { tourism: "museum", name: "Musée de Monaco" }, 7.42, 43.73),
  ], { signals: { overture } });
  const museums = get(r, "museum").candidates;
  assertEquals(museums.map((c) => [c.id, c.status]), [
    ["osm:n2", "included"],
    ["overture:b", "suggestion"],
  ]);
  assertEquals(museums[0]!.sources.map((s) => s.kind), ["osm", "overture"]);
  assert(museums[0]!.signals.includes("overture_corroborated"));
  assertEquals(museums[1]!.signals, ["overture_only"]);
  assertEquals(get(r, "park").candidates.map((c) => c.id), ["overture:e"]);
});

Deno.test("OurAirports decides which airports count and suggests missing ones", () => {
  const airports: AirportIndex = {
    byIata: new Map(),
    all: [
      {
        id: "1",
        name: "Nice",
        lon: 7.41,
        lat: 43.71,
        iata: "NCE",
        scheduledService: true,
        type: "large_airport",
      },
      {
        id: "2",
        name: "Cannes",
        lon: 7.45,
        lat: 43.75,
        iata: "CEQ",
        scheduledService: false,
        type: "small_airport",
      },
      {
        id: "3",
        name: "Sharjah",
        lon: 55,
        lat: 25,
        iata: "SHJ",
        scheduledService: true,
        type: "large_airport",
      },
    ],
  };
  for (const a of airports.all) {
    (airports.byIata as Map<string, unknown>).set(a.iata, a);
  }
  const r = run([
    node(1, { aeroway: "aerodrome", name: "Cannes", iata: "CEQ" }, 7.45, 43.75),
  ], { signals: { airports } });
  const list = get(r, "commercial_airport").candidates;
  assertEquals(list.map((c) => [c.id, c.status]), [
    ["osm:n1", "queue"],
    ["ourairports:1", "suggestion"],
  ]);
  assertEquals(list[0]!.signals, ["no_scheduled_service"]);
});

Deno.test("review policy and disabled categories", () => {
  const features = [
    node(1, { tourism: "museum" }, 7.42, 43.73),
    node(2, { tourism: "museum", name: "M" }, 7.43, 43.73),
  ];
  const inclusive = run(features, {
    config: { museum: { reviewPolicy: "inclusive" } },
  });
  assertEquals(
    get(inclusive, "museum").candidates.map((c) => c.status),
    ["included", "included"],
  );
  const off = run(features, { config: { museum: { enabled: false } } });
  assertEquals(get(off, "museum").enabled, false);
  assertEquals(get(off, "museum").candidates, []);
  const opts = run(
    [node(1, { tourism: "gallery", name: "G" }, 7.42, 43.73)],
    { config: { museum: { options: { galleriesCount: true } } } },
  );
  assertEquals(get(opts, "museum").candidates[0]!.status, "included");
  assertEquals(get(opts, "museum").options, { galleriesCount: true });
  // Lifecycle objects stay in the queue even when inclusive.
  const gone = run(
    [node(1, { "disused:tourism": "museum", name: "Old" }, 7.42, 43.73)],
    { config: { museum: { reviewPolicy: "inclusive" } } },
  );
  assertEquals(get(gone, "museum").candidates[0]!.status, "queue");
  assertEquals(get(gone, "museum").candidates[0]!.suggestReject, true);
  // Strict drops low suggestions.
  const wikidata = new Map<string, WikidataRecord>([
    ["Q10", {
      qid: "Q10",
      categories: ["museum"],
      sitelinks: 8,
      name: "X",
      lon: 7.46,
      lat: 43.76,
    }],
  ]);
  const strict = run([], {
    config: { museum: { reviewPolicy: "strict" } },
    signals: { wikidata },
  });
  assertEquals(get(strict, "museum").candidates, []);
  assertEquals(
    get(run([], { signals: { wikidata } }), "museum").candidates.length,
    1,
  );
});

Deno.test("the high-speed line category keeps ways with their path", () => {
  const r = run([
    line(1, { railway: "rail", highspeed: "yes", name: "LGV" }, [
      [7.41, 43.71],
      [7.42, 43.72],
      [7.43, 43.72],
    ]),
    line(2, { railway: "rail", maxspeed: "220" }, [[7.44, 43.72], [
      7.45,
      43.72,
    ]]),
    line(3, { railway: "rail", maxspeed: "100" }, [[7.44, 43.73], [
      7.45,
      43.73,
    ]]),
  ]);
  const list = get(r, "high_speed_line").candidates;
  assertEquals(list.map((c) => [c.id, c.status]), [
    ["osm:w1", "included"],
    ["osm:w2", "queue"],
  ]);
  assertEquals(list[0]!.path!.length, 6);
});

Deno.test("over the cap, named features stay and the rest become suggestions", () => {
  const n = MAX_FEATURES_PER_CATEGORY + 3;
  const features: OsmFeature[] = [];
  for (let i = 0; i < n; i++) {
    features.push(
      line(i + 1, { bridge: "yes", highway: "path" }, [
        [7.41 + (i % 100) * 0.0005, 43.71 + Math.floor(i / 100) * 0.0004],
        [7.4102 + (i % 100) * 0.0005, 43.71 + Math.floor(i / 100) * 0.0004],
      ]),
    );
  }
  // A named one with the highest id still survives the cut.
  features.push(
    line(n + 10, { bridge: "yes", highway: "path", name: "Named" }, [[
      7.46,
      43.79,
    ], [7.4602, 43.79]]),
  );
  const bridges = get(run(features), "bridge");
  const included = bridges.candidates.filter((c) => c.status === "included");
  assertEquals(included.length, MAX_FEATURES_PER_CATEGORY);
  assertEquals(bridges.overCap, 4);
  assert(included.some((c) => c.name === "Named"));
});

Deno.test("the result does not depend on the order of the input", () => {
  const features = [
    node(1, { tourism: "museum", name: "A" }, 7.42, 43.73),
    node(2, { tourism: "museum", name: "A" }, 7.4201, 43.7301),
    square(3, { leisure: "park", name: "P" }, 7.43, 43.74, 0.004),
    node(4, { amenity: "library", name: "L" }, 7.44, 43.75),
    node(5, { tourism: "museum" }, 7.45, 43.76),
  ];
  const a = run(features);
  const b = run([...features].reverse());
  assertEquals(
    JSON.stringify([...a.values()]),
    JSON.stringify([...b.values()]),
  );
});

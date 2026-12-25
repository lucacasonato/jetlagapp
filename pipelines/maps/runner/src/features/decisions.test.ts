import { assert, assertEquals } from "@std/assert";
import type { BBoxDeg, CurationDecision } from "@jetlag/maps-protocol";
import { buildCurated } from "./candidates.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import { node, square } from "./fixtures.ts";
import type { OsmFeature } from "./types.ts";

const BBOX: BBoxDeg = [7.4, 43.7, 7.5, 43.8];

const stamp = (id: string) => ({
  id,
  by: "user_1",
  at: "2026-12-24T10:00:00Z",
});

const FEATURES: OsmFeature[] = [
  node(1, { tourism: "museum", name: "Musée A" }, 7.42, 43.73),
  node(2, { tourism: "museum" }, 7.43, 43.73),
  node(3, { tourism: "gallery", name: "Galerie" }, 7.44, 43.73),
  square(4, { leisure: "park", name: "Parc" }, 7.45, 43.74, 0.004),
];

function run(
  decisions: CurationDecision[],
  features: OsmFeature[] = FEATURES,
  config?: Parameters<typeof buildCurated>[0]["config"],
) {
  const built = buildCurated({
    features,
    bbox: BBOX,
    config,
    signals: {},
    decisions,
  });
  const of = (key: FeatureCategoryKey) => built.categories.get(key)!.candidates;
  const byId = (key: FeatureCategoryKey, id: string) =>
    of(key).find((c) => c.id === id);
  return { ...built, of, byId };
}

Deno.test("accept lifts a queued feature, reject drops a rule-included one", () => {
  const r = run([
    { ...stamp("d1"), action: "accept", category: "museum", target: "osm:n2" },
    {
      ...stamp("d2"),
      action: "reject",
      category: "museum",
      target: "osm:n1",
      reason: "closed_permanently",
    },
  ]);
  const accepted = r.byId("museum", "osm:n2")!;
  assertEquals(accepted.status, "included");
  assertEquals(accepted.selectedBy, { decisionId: "d1" });
  assertEquals(accepted.decisions!.map((d) => d.id), ["d1"]);
  const rejected = r.byId("museum", "osm:n1")!;
  assertEquals(rejected.status, "rejected");
  assertEquals(rejected.selectedBy, undefined);
  // A feature nobody decided names the rule that included it.
  assertEquals(r.byId("park", "osm:w4")!.selectedBy, {
    ruleId: "park.confidence.high",
  });
  assertEquals(r.orphans, []);
});

Deno.test("a later decision wins, and restore goes back to the rules", () => {
  const accept = {
    ...stamp("d1"),
    action: "accept" as const,
    category: "museum" as const,
    target: "osm:n2",
  };
  const reject = { ...accept, ...stamp("d2"), action: "reject" as const };
  const restore = { ...accept, ...stamp("d3"), action: "restore" as const };
  assertEquals(
    run([accept, reject]).byId("museum", "osm:n2")!.status,
    "rejected",
  );
  assertEquals(
    run([reject, accept]).byId("museum", "osm:n2")!.status,
    "included",
  );
  const back = run([accept, restore]).byId("museum", "osm:n2")!;
  assertEquals(back.status, "queue");
  // The history stays, restore is a decision too.
  assertEquals(back.decisions!.map((d) => d.action), ["accept", "restore"]);
});

Deno.test("rename and move change the name and the icon", () => {
  const r = run([
    {
      ...stamp("d1"),
      action: "rename",
      category: "museum",
      target: "osm:n1",
      name: "Musée Alpha",
    },
    {
      ...stamp("d2"),
      action: "move",
      category: "museum",
      target: "osm:n1",
      lon: 7.44,
      lat: 43.75,
    },
  ]);
  const c = r.byId("museum", "osm:n1")!;
  assertEquals([c.name, c.lonE6, c.latE6], [
    "Musée Alpha",
    7_440_000,
    43_750_000,
  ]);
  assertEquals(c.status, "included");

  // A feature moved out of the border does not exist in the game.
  const out = run([{
    ...stamp("d3"),
    action: "move",
    category: "museum",
    target: "osm:n1",
    lon: 8,
    lat: 43.75,
  }]).byId("museum", "osm:n1")!;
  assertEquals(out.status, "outside_border");
  assert(out.signals.includes("outside_border_near"));
});

Deno.test("recategorize moves a feature into another category, included", () => {
  const r = run([{
    ...stamp("d1"),
    action: "recategorize",
    category: "museum",
    target: "osm:n3",
    to: "library",
  }]);
  assertEquals(r.byId("museum", "osm:n3"), undefined);
  const moved = r.byId("library", "osm:n3")!;
  assertEquals([moved.category, moved.status], ["library", "included"]);
  assertEquals(moved.selectedBy, { decisionId: "d1" });
});

Deno.test("merge keeps one feature and its members in the provenance", () => {
  const twins = [
    node(10, { tourism: "museum", name: "Musée B" }, 7.42, 43.73),
    node(11, { tourism: "museum", name: "Musée B" }, 7.4205, 43.73),
  ];
  const before = run([], twins);
  assertEquals(
    before.of("museum").map((c) => [c.id, c.status, c.mergeWith]),
    [["osm:n10", "included", ["osm:n11"]], ["osm:n11", "queue", ["osm:n10"]]],
  );
  const r = run([{
    ...stamp("d1"),
    action: "merge",
    category: "museum",
    target: "osm:n10",
    members: ["osm:n11"],
    name: "Musée B (Haut)",
  }], twins);
  assertEquals(r.of("museum").map((c) => c.id), ["osm:n10"]);
  const c = r.byId("museum", "osm:n10")!;
  assertEquals(c.sources.map((s) => s.ref), ["osm:n10", "osm:n11"]);
  assertEquals(c.mergedFrom, ["osm:n11"]);
  assertEquals(c.name, "Musée B (Haut)");
  assertEquals(c.mergeWith, undefined);
  assert(!c.signals.includes("duplicate_cluster"));
});

Deno.test("split keeps a feature out of the pipeline's duplicate clusters", () => {
  const twins = [
    node(10, { tourism: "museum", name: "Musée B" }, 7.42, 43.73),
    node(11, { tourism: "museum", name: "Musée B" }, 7.4205, 43.73),
  ];
  const r = run([{
    ...stamp("d1"),
    action: "split",
    category: "museum",
    target: "osm:n11",
  }], twins);
  assertEquals(
    r.of("museum").map((c) => [c.id, c.status, c.mergeWith]),
    [["osm:n10", "included", undefined], ["osm:n11", "included", undefined]],
  );
  assertEquals(r.byId("museum", "osm:n11")!.decisions!.map((d) => d.id), [
    "d1",
  ]);
  assertEquals(r.orphans, []);
});

Deno.test("split undoes a silent pipeline merge of a station's parts", () => {
  const parts = [
    node(20, { railway: "station", name: "Gare" }, 7.42, 43.73),
    square(21, { railway: "station", name: "Gare" }, 7.4195, 43.7295, 0.002),
  ];
  const merged = run([], parts).of("rail_station");
  assertEquals(merged.length, 1);
  const split = run([{
    ...stamp("d1"),
    action: "split",
    category: "rail_station",
    target: "osm:w21",
  }], parts).of("rail_station");
  assertEquals(split.map((c) => c.id).sort(), ["osm:n20", "osm:w21"]);
});

Deno.test("add puts a manual feature on the map", () => {
  const r = run([
    {
      ...stamp("d1"),
      action: "add",
      category: "zoo",
      target: "manual:z1",
      name: "Petit Zoo",
      lon: 7.46,
      lat: 43.76,
    },
    {
      ...stamp("d2"),
      action: "add",
      category: "zoo",
      target: "manual:z2",
      name: "Zoo hors carte",
      lon: 9,
      lat: 43.76,
    },
  ]);
  const zoo = r.byId("zoo", "manual:z1")!;
  assertEquals(zoo.status, "included");
  assertEquals(zoo.sources, [{ kind: "manual", ref: "manual:z1" }]);
  assertEquals(zoo.selectedBy, { decisionId: "d1" });
  assertEquals(r.byId("zoo", "manual:z2")!.status, "outside_border");
  // The author can still change it.
  const renamed = run([
    {
      ...stamp("d1"),
      action: "add",
      category: "zoo",
      target: "manual:z1",
      name: "Petit Zoo",
      lon: 7.46,
      lat: 43.76,
    },
    {
      ...stamp("d3"),
      action: "rename",
      category: "zoo",
      target: "manual:z1",
      name: "Zoo",
    },
  ]);
  assertEquals(renamed.byId("zoo", "manual:z1")!.name, "Zoo");
});

Deno.test("decisions whose target is gone are orphans and change nothing", () => {
  const decisions: CurationDecision[] = [
    { ...stamp("d1"), action: "accept", category: "museum", target: "osm:n99" },
    {
      ...stamp("d2"),
      action: "merge",
      category: "museum",
      target: "osm:n1",
      members: ["osm:n2", "osm:n98"],
    },
    {
      ...stamp("d3"),
      action: "move",
      category: "park",
      target: "osm:w4",
      lon: 7.46,
      lat: 43.75,
    },
  ];
  const r = run(decisions);
  assertEquals(
    r.orphans.map((o) => [o.decisionId, o.target, o.missing]),
    [["d1", "osm:n99", undefined], ["d2", "osm:n1", ["osm:n98"]]],
  );
  // The merge still applied to the member that exists.
  assertEquals(r.byId("museum", "osm:n1")!.mergedFrom, ["osm:n2"]);
  // The park is an area with an icon, so it moves.
  assertEquals(r.byId("park", "osm:w4")!.lonE6, 7_460_000);

  // A line has no icon to move.
  const line = run([{
    ...stamp("d4"),
    action: "move",
    category: "high_speed_line",
    target: "osm:w5",
    lon: 7.46,
    lat: 43.75,
  }], [{
    ref: "osm:w5",
    type: "way",
    id: 5,
    tags: { railway: "rail", highspeed: "yes" },
    geometry: {
      type: "LineString",
      coordinates: [[7.41, 43.71], [7.42, 43.72]],
    },
  }]);
  assertEquals(line.orphans.map((o) => o.decisionId), ["d4"]);
});

Deno.test("decisions of a disabled category wait, they are not orphans", () => {
  const decision: CurationDecision = {
    ...stamp("d1"),
    action: "accept",
    category: "museum",
    target: "osm:n2",
  };
  const off = run([decision], FEATURES, { museum: { enabled: false } });
  assertEquals(off.orphans, []);
  assertEquals(off.of("museum"), []);
  // Enabled again, it applies.
  assertEquals(run([decision]).byId("museum", "osm:n2")!.status, "included");
});

Deno.test("the same inputs give the same candidates, build after build", () => {
  const decisions: CurationDecision[] = [
    { ...stamp("d1"), action: "accept", category: "museum", target: "osm:n2" },
    {
      ...stamp("d2"),
      action: "rename",
      category: "museum",
      target: "osm:n3",
      name: "Galerie d'art",
    },
    {
      ...stamp("d3"),
      action: "add",
      category: "zoo",
      target: "manual:z1",
      name: "Petit Zoo",
      lon: 7.46,
      lat: 43.76,
    },
  ];
  const a = run(decisions);
  const b = run(decisions, [...FEATURES].reverse());
  assertEquals(
    JSON.stringify([...a.categories]),
    JSON.stringify([...b.categories]),
  );
});

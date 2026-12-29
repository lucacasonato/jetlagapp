import { expect, test } from "vitest";
import {
  applyPatch,
  basicsPatch,
  bboxOf,
  borderPatch,
  buildViewOf,
  DEFAULT_BASEMAP_BUILD,
  draftGaps,
  duplicatesOf,
  type EditorMapData,
  exclusionsPatch,
  modesPatch,
  OSM_SYSTEM,
  reasonCode,
  reasonOf,
  stationCountFor,
  stationViews,
  systemPatch,
  transitSystems,
} from "./map-draft.ts";

const SQUARE = [[7.40, 43.72], [7.44, 43.72], [7.44, 43.75], [
  7.40,
  43.75,
]] as const;

const DATA: EditorMapData = {
  stations: [
    { id: "st_a", name: "Monaco", at: [7.42, 43.74], modes: ["rail"] },
    { id: "st_b", name: "Casino", at: [7.427, 43.739], modes: ["bus"] },
    { id: "st_c", name: "Casino", at: [7.4272, 43.7392], modes: ["bus"] },
  ],
  lines: [
    {
      id: "ln_1",
      name: "TER",
      colour: "#112233",
      mode: "rail",
      source: "gtfs",
      stations: ["st_a"],
    },
    {
      id: "ln_2",
      name: "1",
      colour: "#ff0000",
      mode: "bus",
      source: "osm",
      stations: ["st_b", "st_c"],
    },
  ],
};

test("patches add, replace and remove members and array items, and leave the input alone", () => {
  const doc = { a: { list: [1, 2] }, b: 1 };
  const out = applyPatch(doc, [
    { op: "add", path: "/a/list/-", value: 3 },
    { op: "add", path: "/a/list/0", value: 0 },
    { op: "replace", path: "/b", value: 2 },
    { op: "add", path: "/c~1d", value: true },
    { op: "remove", path: "/a/list/1" },
  ]);
  expect(out).toEqual({ a: { list: [0, 2, 3] }, b: 2, "c/d": true });
  expect(doc).toEqual({ a: { list: [1, 2] }, b: 1 });
  expect(() => applyPatch(doc, [{ op: "add", path: "/x/y", value: 1 }]))
    .toThrow();
});

test("the border keeps its shapes and the box round its areas, and goes when none is left", () => {
  const cut = {
    id: "cut",
    mode: "subtract" as const,
    ring: [[0, 0], [50, 0], [50, 50]] as [number, number][],
  };
  const ops = borderPatch({}, [{
    id: "p1",
    mode: "add",
    ring: SQUARE,
    name: "Monaco",
  }, cut]);
  const doc = applyPatch({}, ops) as {
    border: { bbox: number[]; shapes: unknown[] };
  };
  // A cut-out does not grow the box.
  expect(doc.border.bbox).toEqual([7.40, 43.72, 7.44, 43.75]);
  expect(doc.border.shapes).toHaveLength(2);
  expect(borderPatch(doc as never, [cut])).toEqual([{
    op: "remove",
    path: "/border",
  }]);
  expect(borderPatch({}, [])).toEqual([]);
  expect(bboxOf([])).toBeUndefined();
});

test("exclusions drop empty labels", () => {
  const [op] = exclusionsPatch([
    { id: "z1", ring: SQUARE, label: "  " },
    { id: "z2", ring: SQUARE, label: " Works " },
  ]);
  expect(op).toMatchObject({
    op: "add",
    path: "/exclusions",
    value: [{ id: "z1" }, { id: "z2", label: "Works" }],
  });
  expect((op as { value: { label?: string }[] }).value[0]!.label)
    .toBeUndefined();
});

test("basics pin a basemap once, and the gaps say what a build still needs", () => {
  const ops = basicsPatch({}, { region: "europe/monaco" });
  const doc = applyPatch({}, ops);
  expect(doc).toEqual({
    region: "europe/monaco",
    basemapBuild: DEFAULT_BASEMAP_BUILD,
  });
  expect(basicsPatch(doc, { primaryTimeZone: "Europe/Monaco" })).toHaveLength(
    1,
  );
  expect(draftGaps({})).toEqual(["region", "timeZone", "border"]);
  expect(draftGaps({ region: "Europe Monaco" })).toContain("region");
  expect(
    draftGaps({
      region: "europe/monaco",
      primaryTimeZone: "Europe/Monaco",
      border: { bbox: [0, 0, 1, 1] },
    }),
  )
    .toEqual([]);
});

test("modes and systems rewrite the transit selection and keep one mode at least", () => {
  const doc = {
    transit: { modes: ["bus" as const], overrides: { stations: [] } },
  };
  expect(modesPatch(doc, "bus", false)).toEqual([]);
  const on = applyPatch(doc, modesPatch(doc, "rail", true)) as typeof doc;
  expect(on.transit.modes).toEqual(["rail", "bus"]);
  expect(on.transit.overrides).toEqual({ stations: [] });
  const off = applyPatch(doc, systemPatch(doc, OSM_SYSTEM, false));
  expect(off).toMatchObject({ transit: { osm: { enabled: false } } });
  const feeds = {
    transit: { feeds: [{ catalog: "transitous", feedId: "mc/bus" }] },
  };
  const dropped = applyPatch(
    feeds,
    systemPatch(feeds, "gtfs:transitous:mc/bus", false),
  );
  expect(dropped).toEqual({ transit: { feeds: [] } });
});

test("stations follow the draft's decisions: renamed, taken out, merged away and added", () => {
  const doc = {
    transit: {
      overrides: {
        stations: [
          { ref: "st_a", rename: "Monaco-Monte-Carlo" },
          { ref: "st_b", remove: { reason: "not_transit" } },
        ],
        merges: [{ refs: ["st_a", "st_c"] }],
        added: [{
          id: "x1",
          name: "Port",
          lon: 7.425,
          lat: 43.735,
          modes: ["ferry" as const],
        }],
      },
    },
  };
  const views = stationViews(DATA, doc);
  expect(views.map((s) => [s.id, s.name, s.state, s.reason])).toEqual([
    ["st_a", "Monaco-Monte-Carlo", "included", undefined],
    ["st_b", "Casino", "excluded", "notTransit"],
    ["manual:x1", "Port", "added", undefined],
  ]);
  expect(stationCountFor(views, ["rail"])).toBe(1);
  expect(stationCountFor(views, ["rail", "ferry", "bus"])).toBe(2);
});

test("two stations in the game with one name get a warning and are each other's duplicates", () => {
  const views = stationViews(DATA, {});
  expect(views.filter((s) => s.issue !== undefined).map((s) => s.id)).toEqual([
    "st_b",
    "st_c",
  ]);
  expect(duplicatesOf(views, "st_b").map((s) => s.id)).toEqual(["st_c"]);
  expect(duplicatesOf(views, "missing")).toEqual([]);
});

test("reason codes go to the wire in snake case and come back", () => {
  expect(reasonCode("notTransit")).toBe("not_transit");
  expect(reasonOf("not_transit")).toBe("notTransit");
  expect(reasonOf("closed")).toBe("closed");
  expect(reasonOf("something_else")).toBe("other");
});

test("transit systems: the feed's lines and the OpenStreetMap lines, which go when OSM is off", () => {
  const doc = {
    region: "europe/monaco",
    transit: { feeds: [{ catalog: "transitous", feedId: "mc/bus" }] },
  };
  const systems = transitSystems(DATA, doc);
  expect(systems.map((s) => [s.id, s.source, s.lines.map((l) => l.id)]))
    .toEqual([
      ["gtfs:transitous:mc/bus", "gtfs", ["ln_1"]],
      [OSM_SYSTEM, "osm", ["ln_2"]],
    ]);
  expect(
    transitSystems(DATA, { transit: { osm: { enabled: false } } }).map((s) =>
      s.id
    ),
  ).toEqual(["gtfs"]);
  expect(transitSystems(undefined, {}).map((s) => [s.id, s.lines.length]))
    .toEqual([[OSM_SYSTEM, 0]]);
});

test("a build reads as none, running at a step, done, stale or failed", () => {
  expect(buildViewOf(undefined)).toEqual({ state: "none" });
  const base = { id: "b", matchesDraft: true, entries: [] };
  expect(buildViewOf({ ...base, state: "running", step: "layers" })).toEqual({
    state: "running",
    step: "layers",
  });
  expect(buildViewOf({ ...base, state: "running", step: "nope" })).toEqual({
    state: "running",
  });
  expect(buildViewOf({ ...base, state: "succeeded" })).toEqual({
    state: "succeeded",
  });
  expect(buildViewOf({ ...base, state: "succeeded", matchesDraft: false }))
    .toEqual({ state: "stale" });
  expect(buildViewOf({ ...base, state: "failed", failure: "tool.failed" }))
    .toEqual({
      state: "failed",
      failure: "tool.failed",
    });
  expect(buildViewOf({ ...base, state: "lost" })).toEqual({
    state: "failed",
    failure: "internal",
  });
});

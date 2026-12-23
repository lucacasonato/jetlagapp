import { assertAlmostEquals, assertEquals } from "@std/assert";
import type { AdminLevelRule, BBoxDeg } from "@jetlag/maps-protocol";
import {
  type AdminPolygon,
  COUNTRY_DEFAULTS,
  countryOf,
  coveragePct,
  defaultsFor,
  evaluateRules,
} from "./admin.ts";
import type { Geometry } from "./geometry.ts";

const BBOX: BBoxDeg = [0, 0, 10, 10];

const box = (x: number, y: number, w: number, h: number): Geometry => ({
  type: "Polygon",
  coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]],
});

const rel = (
  id: number,
  osmLevel: number,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  iso?: string,
): AdminPolygon => ({
  ref: `osm:r${id}`,
  relationId: id,
  osmLevel,
  name,
  ...(iso ? { iso } : {}),
  geometry: box(x, y, w, h),
});

// A country with two states, one split in two counties, with a city at level 6 in one county.
const POLYGONS: AdminPolygon[] = [
  rel(1, 2, "Land", 0, 0, 10, 10, "XX"),
  rel(10, 4, "North", 0, 5, 10, 5),
  rel(11, 4, "South", 0, 0, 10, 5),
  rel(20, 6, "West county", 0, 0, 5, 5),
  rel(21, 6, "East county", 5, 0, 5, 5),
  rel(22, 6, "City", 1, 6, 2, 2),
  rel(30, 8, "Town", 1, 1, 1, 1),
];

const rules = (...r: AdminLevelRule[]) => r;

Deno.test("an osmLevel rule selects every boundary of that level", () => {
  const { divisions } = evaluateRules(
    rules({ kind: "osmLevel", level: 6 }),
    POLYGONS,
    [],
  );
  assertEquals(divisions.map((d) => d.id), ["osm:r20", "osm:r21", "osm:r22"]);
});

Deno.test("osmLevel within a relation keeps only boundaries inside it", () => {
  const north = evaluateRules(
    rules({ kind: "osmLevel", level: 6, within: 10 }),
    POLYGONS,
    [],
  );
  assertEquals(north.divisions.map((d) => d.name), ["City"]);
  const unknown = evaluateRules(
    rules({ kind: "osmLevel", level: 6, within: 999 }),
    POLYGONS,
    [],
  );
  assertEquals(unknown.divisions, []);
});

Deno.test("rules are united, in order, without duplicates", () => {
  const { divisions } = evaluateRules(
    rules(
      { kind: "osmLevel", level: 8 },
      { kind: "osmRelations", ids: [22, 30, 404] },
      { kind: "osmLevel", level: 8 },
    ),
    POLYGONS,
    [],
  );
  assertEquals(divisions.map((d) => d.id), ["osm:r22", "osm:r30"]);
});

Deno.test("none ends the list; a list that starts with it is not applicable", () => {
  const stopped = evaluateRules(
    rules(
      { kind: "osmLevel", level: 4 },
      { kind: "none" },
      { kind: "osmLevel", level: 6 },
    ),
    POLYGONS,
    [],
  );
  assertEquals(stopped.divisions.length, 2);
  assertEquals(stopped.notApplicable, false);
  const none = evaluateRules(
    rules({ kind: "none" }, { kind: "osmLevel", level: 6 }),
    POLYGONS,
    [],
  );
  assertEquals(none.divisions, []);
  assertEquals(none.notApplicable, true);
  assertEquals(evaluateRules([], POLYGONS, []).notApplicable, true);
});

Deno.test("custom rules use the author polygons of their own rule", () => {
  const custom: AdminPolygon[] = [
    {
      ref: "custom:3:1:0",
      gameLevel: 3,
      ruleIndex: 1,
      name: "Mine",
      geometry: box(0, 0, 1, 1),
    },
    {
      ref: "custom:3:2:0",
      gameLevel: 3,
      ruleIndex: 2,
      geometry: box(2, 2, 1, 1),
    },
  ];
  const { divisions } = evaluateRules(
    rules(
      { kind: "osmLevel", level: 8 },
      { kind: "custom", features: { type: "FeatureCollection", features: [] } },
    ),
    POLYGONS,
    custom,
  );
  assertEquals(divisions.map((d) => d.id), ["custom:3:1:0", "osm:r30"]);
});

Deno.test("the country comes from the level 2 boundary under the border centre", () => {
  assertEquals(countryOf(POLYGONS, BBOX), "XX");
  assertEquals(countryOf(POLYGONS.slice(1), BBOX), undefined);
  // Centre in the sea: a single country is still the answer, two are not.
  const coast = [rel(1, 2, "A", 0, 0, 4, 10, "AA")];
  assertEquals(countryOf(coast, BBOX), "AA");
  assertEquals(
    countryOf([...coast, rel(2, 2, "B", 0, 0, 3, 10, "BB")], BBOX),
    undefined,
  );
  // A state extract has no level 2 boundary: the state's ISO code names the country.
  assertEquals(
    countryOf([rel(5, 4, "Bremen", 0, 0, 10, 10, "DE")], BBOX),
    "DE",
  );
});

Deno.test("defaults follow the spec table; other countries get the generic list", () => {
  const ch = defaultsFor("CH");
  assertEquals(ch.known, true);
  assertEquals(ch.rules[2], [{ kind: "osmLevel", level: 6 }]);
  assertEquals(ch.rules[4], [{ kind: "osmLevel", level: 9 }]);
  assertEquals(defaultsFor("US").rules[4], [{ kind: "none" }]);
  assertEquals(defaultsFor("JP").rules[3], [{ kind: "osmLevel", level: 7 }]);
  const other = defaultsFor("ZZ");
  assertEquals(other.known, false);
  assertEquals(other.rules[1], [{ kind: "osmLevel", level: 4 }]);
  assertEquals(defaultsFor(undefined).known, false);
  assertEquals(
    Object.keys(COUNTRY_DEFAULTS).sort(),
    ["CH", "DE", "FR", "GB", "JP", "US"],
  );
});

Deno.test("coverage is the share of the border the polygons cover", () => {
  const pick = (ids: number[]) =>
    evaluateRules(rules({ kind: "osmRelations", ids }), POLYGONS, []).divisions;
  // Sampled on a grid and weighted by latitude: close, not exact.
  const near = (got: number, want: number) => assertAlmostEquals(got, want, 1);
  near(coveragePct(BBOX, pick([1])), 100);
  near(coveragePct(BBOX, pick([10])), 50);
  near(coveragePct(BBOX, pick([20])), 25);
  near(coveragePct(BBOX, pick([20, 21])), 50);
  assertEquals(coveragePct(BBOX, pick([])), 0);
  // A city inside a state: the union does not count twice.
  near(coveragePct(BBOX, pick([10, 22])), 50);
});

// A decision names a category that has features to decide on, or it is
// refused when the draft is saved, instead of being ignored by every build.
import { assertEquals } from "@std/assert";
import { BuildInputs, TransitInputs } from "./mod.ts";

const INPUTS = {
  region: "europe/monaco",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 15,
  transit: TransitInputs.parse({}),
};
const STAMP = { id: "dec_1", by: "user_1", at: "2026-12-24T10:00:00Z" };

const parse = (decision: unknown) =>
  BuildInputs.safeParse({ ...INPUTS, curation: { decisions: [decision] } })
    .success;

Deno.test("accept, reject and restore take feature categories and the review items of the physical layers", () => {
  for (const action of ["accept", "reject", "restore"]) {
    for (
      const category of [
        "museum",
        "high_speed_line",
        "coastline",
        "body_of_water",
      ]
    ) {
      assertEquals(
        parse({ ...STAMP, action, category, target: "osm:w1" }),
        true,
        `${action} ${category}`,
      );
    }
    for (
      const category of [
        "international_border",
        "admin_division_1",
        "landmass",
        "world_countries",
        "not_a_category",
      ]
    ) {
      assertEquals(
        parse({ ...STAMP, action, category, target: "osm:w1" }),
        false,
        `${action} ${category}`,
      );
    }
  }
});

Deno.test("the other decisions need a feature category", () => {
  const rename = {
    ...STAMP,
    action: "rename",
    target: "osm:n1",
    name: "Musée",
  };
  assertEquals(parse({ ...rename, category: "museum" }), true);
  assertEquals(parse({ ...rename, category: "coastline" }), false);
  assertEquals(parse({ ...rename, category: "body_of_water" }), false);
  assertEquals(
    parse({
      ...STAMP,
      action: "split",
      category: "coastline",
      target: "r1",
    }),
    false,
  );
});

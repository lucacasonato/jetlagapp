import { assertEquals } from "@std/assert";
import { BuildInputs, computeInputHash, TransitInputs } from "./mod.ts";

const INPUTS: BuildInputs = {
  region: "europe/monaco",
  border: { bbox: [7.4, 43.7, 7.5, 43.8] },
  primaryTimeZone: "Europe/Monaco",
  basemapBuild: "20261222",
  basemapMaxZoom: 15,
  transit: TransitInputs.parse({}),
};

const STAMP = { id: "dec_1", by: "user_1", at: "2026-12-24T10:00:00Z" };

Deno.test("decisions are build inputs: they change the hash, their absence does not", async () => {
  const plain = await computeInputHash(INPUTS);
  // A draft without `curation` hashes as before.
  assertEquals(plain, await computeInputHash(BuildInputs.parse(INPUTS)));
  const decided = BuildInputs.parse({
    ...INPUTS,
    curation: {
      decisions: [{
        ...STAMP,
        action: "reject",
        category: "museum",
        target: "osm:n1",
        reason: "closed_permanently",
      }],
    },
  });
  assertEquals(decided.curation!.decisions.length, 1);
  if (await computeInputHash(decided) === plain) {
    throw new Error("a decision must change the hash");
  }
  // Who decided is part of the inputs, so it is part of the version.
  const other = BuildInputs.parse({
    ...decided,
    curation: {
      decisions: [{ ...decided.curation!.decisions[0]!, by: "user_2" }],
    },
  });
  if (await computeInputHash(other) === await computeInputHash(decided)) {
    throw new Error("the author must change the hash");
  }
});

Deno.test("decisions are checked: manual refs, point categories, reason codes", () => {
  const parse = (decision: unknown) =>
    BuildInputs.safeParse({ ...INPUTS, curation: { decisions: [decision] } })
      .success;
  const add = {
    ...STAMP,
    action: "add",
    category: "zoo",
    target: "manual:z1",
    name: "Zoo",
    lon: 7.4,
    lat: 43.7,
  };
  assertEquals(parse(add), true);
  // An added feature is a manual ref, in a point category.
  assertEquals(parse({ ...add, target: "osm:n1" }), false);
  assertEquals(parse({ ...add, category: "high_speed_line" }), false);
  const reject = {
    ...STAMP,
    action: "reject",
    category: "museum",
    target: "osm:n1",
  };
  assertEquals(parse({ ...reject, reason: "not_public" }), true);
  assertEquals(parse({ ...reject, reason: "Not Public!" }), false);
  assertEquals(parse({ ...reject, action: "shred" }), false);
  // Station answers carry the same stamp.
  assertEquals(
    TransitInputs.safeParse({
      overrides: {
        stations: [{ ref: "osm:n1", rename: "X", decision: STAMP }],
      },
    }).success,
    true,
  );
});

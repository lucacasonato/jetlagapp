import { assertEquals } from "@std/assert";
import type { CurationDecision } from "@jetlag/maps-protocol";
import {
  areaIdOfOsmRef,
  areaVerdicts,
  attachDecisions,
  unresolved,
} from "./decisions.ts";
import { osmRefOfAreaId } from "./mod.ts";

let n = 0;
const decision = (
  action: "accept" | "reject" | "restore",
  category: "coastline" | "body_of_water",
  target: string,
): CurationDecision => ({
  id: `dec_${++n}`,
  by: "user_1",
  at: "2026-12-25T10:00:00Z",
  action,
  category,
  target,
});

Deno.test("area ids are the OSM refs the other way round", () => {
  assertEquals(areaIdOfOsmRef("osm:w123"), "a246");
  assertEquals(areaIdOfOsmRef("osm:r123"), "a247");
  for (const ref of ["osm:w1", "osm:r99", "osm:w123456789"]) {
    assertEquals(osmRefOfAreaId(areaIdOfOsmRef(ref)!), ref);
  }
  // Nodes and other sources are not water areas.
  assertEquals(areaIdOfOsmRef("osm:n123"), null);
  assertEquals(areaIdOfOsmRef("wikidata:Q1"), null);
  assertEquals(areaIdOfOsmRef("osm:w1'; DROP TABLE x;--"), null);
});

Deno.test("the newest verdict stands, and a restore takes it back", () => {
  const verdicts = areaVerdicts([
    decision("accept", "coastline", "rb"),
    decision("reject", "coastline", "ra"),
    decision("accept", "coastline", "rc"),
    decision("reject", "coastline", "rc"),
    decision("accept", "coastline", "rd"),
    decision("restore", "coastline", "rd"),
    decision("accept", "body_of_water", "osm:w5"),
    decision("accept", "body_of_water", "osm:r6"),
    decision("accept", "body_of_water", "osm:w7"),
    decision("reject", "body_of_water", "osm:w7"),
    // Feature decisions are not for the physical layers.
    {
      ...decision("accept", "coastline", "x"),
      category: "museum",
    } as unknown as CurationDecision,
  ]);
  assertEquals(verdicts, {
    coastAccepted: ["rb"],
    coastRejected: ["ra", "rc"],
    waterAccepted: ["a10", "a13"],
  });
  assertEquals(areaVerdicts([]), {
    coastAccepted: [],
    coastRejected: [],
    waterAccepted: [],
  });
});

Deno.test("decisions are recorded on their items, the rest are orphans", () => {
  const review = {
    coastline: [{ id: "ra" }, { id: "rb" }] as {
      id: string;
      decisions?: CurationDecision[];
    }[],
    bodyOfWater: [{ ref: "osm:w5" }] as {
      ref: string;
      decisions?: CurationDecision[];
    }[],
  };
  const first = decision("accept", "coastline", "ra");
  const second = decision("restore", "coastline", "ra");
  const water = decision("accept", "body_of_water", "osm:w5");
  const gone = decision("reject", "coastline", "r-old");
  const goneWater = decision("accept", "body_of_water", "osm:w404");
  const orphans = attachDecisions(review, [
    first,
    gone,
    second,
    water,
    goneWater,
  ]);
  assertEquals(review.coastline[0]!.decisions, [first, second]);
  assertEquals(review.coastline[1]!.decisions, undefined);
  assertEquals(review.bodyOfWater[0]!.decisions, [water]);
  assertEquals(orphans, [
    {
      decisionId: gone.id,
      action: "reject",
      category: "coastline",
      target: "r-old",
    },
    {
      decisionId: goneWater.id,
      action: "accept",
      category: "body_of_water",
      target: "osm:w404",
    },
  ]);
  // An item is open until it is accepted or rejected, and open again after a restore.
  assertEquals(unresolved({}), true);
  assertEquals(unresolved(review.coastline[0]!), true);
  assertEquals(unresolved(review.bodyOfWater[0]!), false);
});

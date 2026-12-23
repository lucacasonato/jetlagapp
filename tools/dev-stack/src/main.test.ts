import { assertEquals, assertThrows } from "@std/assert";
import { parseArgs } from "./main.ts";

Deno.test("parseArgs defaults", () => {
  assertEquals(parseArgs(["stack"]), {
    command: "stack",
    seed: "demo",
    skipTrust: false,
    pipeline: false,
    maps: {},
  });
  assertEquals(parseArgs(["stack", "--pipeline"]).pipeline, true);
  assertEquals(parseArgs(["maps", "--region", "europe/monaco"]).maps, {
    region: "europe/monaco",
  });
  assertEquals(
    parseArgs([
      "maps",
      "--feeds",
      "mc/x,mdb:tdg-1",
      "--modes",
      "bus",
      "--no-osm",
    ])
      .maps,
    { feeds: "mc/x,mdb:tdg-1", modes: "bus", "no-osm": "1" },
  );
  assertEquals(parseArgs(["stack", "--no-seed"]).seed, null);
  assertEquals(parseArgs(["stack", "--seed", "empty"]).seed, "empty");
  assertEquals(parseArgs(["setup", "--skip-trust"]).skipTrust, true);
});

Deno.test("parseArgs rejects unknown and unavailable options", () => {
  assertThrows(() => parseArgs([]));
  assertThrows(() => parseArgs(["stack", "--wat"]));
  assertThrows(() => parseArgs(["stack", "--ios"]), Error, "PLAT-04");
});

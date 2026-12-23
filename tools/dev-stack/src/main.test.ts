import { assertEquals, assertThrows } from "@std/assert";
import { parseArgs } from "./main.ts";

Deno.test("parseArgs defaults", () => {
  assertEquals(parseArgs(["stack"]), {
    command: "stack",
    seed: "demo",
    skipTrust: false,
    pipeline: false,
    maps: {},
    devices: {
      ios: false,
      android: false,
      headless: false,
      keepDevices: false,
    },
    route: { route: "", speed: 1 },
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

Deno.test("parseArgs device flags", () => {
  assertEquals(parseArgs(["stack", "--ios"]).devices.ios, true);
  assertEquals(parseArgs(["stack", "--ios"]).devices.android, false);
  const all = parseArgs(["stack", "--all", "--headless", "--keep-devices"]);
  assertEquals(all.devices, {
    ios: true,
    android: true,
    headless: true,
    keepDevices: true,
  });
});

Deno.test("parseArgs route", () => {
  const walking = parseArgs(["route", "walking"]);
  assertEquals(walking.route, { route: "walking", speed: 1 });
  assertEquals(walking.devices.ios && walking.devices.android, true);
  const android = parseArgs(["route", "train", "--android", "--speed", "10"]);
  assertEquals(android.route, { route: "train", speed: 10 });
  assertEquals(android.devices.ios, false);
  assertEquals(android.devices.android, true);
});

Deno.test("parseArgs rejects unknown and incomplete options", () => {
  assertThrows(() => parseArgs([]));
  assertThrows(() => parseArgs(["stack", "--wat"]));
  assertThrows(() => parseArgs(["route"]), Error, "missing route");
  assertThrows(() => parseArgs(["route", "walking", "--speed", "0"]));
  assertThrows(() => parseArgs(["setup", "--ios", "extra"]));
});

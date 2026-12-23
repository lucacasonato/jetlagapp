import { assertAlmostEquals, assertEquals, assertThrows } from "@std/assert";
import { GPX_DIR } from "./config.ts";
import { distanceMeters, parseGpxFixes, simctlStartArgs } from "./route.ts";

const GPX = `<gpx><trk><trkseg>
  <trkpt lat="47.000000" lon="8.000000"><time>2026-06-13T07:00:00Z</time></trkpt>
  <trkpt lat="47.001000" lon="8.000000"><time>2026-06-13T07:01:00Z</time></trkpt>
  <trkpt lat="47.002000" lon="8.000000"><time>2026-06-13T07:02:00Z</time></trkpt>
</trkseg></trk></gpx>`;

Deno.test("parseGpxFixes reads positions and offsets", () => {
  const fixes = parseGpxFixes(GPX);
  assertEquals(fixes.length, 3);
  assertEquals(fixes[2]!.lat, 47.002);
  assertEquals(fixes[2]!.lon, 8);
  assertEquals(fixes[2]!.offset.total({ unit: "seconds" }), 120);
  assertThrows(() => parseGpxFixes("<gpx/>"));
});

Deno.test("distanceMeters", () => {
  const [a, b] = parseGpxFixes(GPX);
  // 0.001 degrees of latitude.
  assertAlmostEquals(distanceMeters(a!, b!), 111.2, 0.5);
});

Deno.test("simctlStartArgs plays at the recorded speed", () => {
  const args = simctlStartArgs(parseGpxFixes(GPX), 1);
  assertEquals(args[0], "start");
  // About 222 m in 120 s.
  assertAlmostEquals(Number(args[1]!.replace("--speed=", "")), 1.85, 0.02);
  assertEquals(args.slice(3), ["47,8", "47.001,8", "47.002,8"]);
  const fast = simctlStartArgs(parseGpxFixes(GPX), 10);
  assertAlmostEquals(Number(fast[1]!.replace("--speed=", "")), 18.5, 0.2);
});

Deno.test("the fixture GPX files parse", async () => {
  for (const name of ["walking", "train", "end_game_approach"]) {
    const fixes = parseGpxFixes(
      await Deno.readTextFile(`${GPX_DIR}/${name}.gpx`),
    );
    assertEquals(fixes.length > 10, true, name);
  }
});

import { ClipArea } from "@jetlag/geo";
import { TransitInputs } from "@jetlag/maps-protocol";
import { assert, assertEquals } from "@std/assert";
import { deriveTransit } from "./layer.ts";
import { metroFeatures } from "./metro.ts";
import { osmSource, readOpl } from "./osm.ts";
import { BBOX, inputsWith, METRO_OPL } from "./testing.ts";

async function network() {
  const dir = await Deno.makeTempDir();
  try {
    const path = `${dir}/metro.opl`;
    await Deno.writeTextFile(path, METRO_OPL);
    const source = osmSource(await readOpl(path), {
      bbox: BBOX,
      modes: new Set(TransitInputs.parse({}).modes),
    });
    return deriveTransit(inputsWith(), [source]).network;
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const [minLon, minLat, maxLon, maxLat] = BBOX;
const RING = [[minLon, minLat], [maxLon, minLat], [maxLon, maxLat], [
  minLon,
  maxLat,
]] as const;
/** A strip across the whole box, 0.001 degrees wide. */
const strip = (lon: number) =>
  [
    [lon - 0.0005, minLat],
    [lon + 0.0005, minLat],
    [lon + 0.0005, maxLat],
    [lon - 0.0005, maxLat],
  ] as const;

Deno.test("metro layer: lines are cut to a drawn border, its cut-outs, and the zones that do not count", async () => {
  const net = await network();
  const whole = metroFeatures(net, BBOX);
  const m1 = whole.find((f) => f.name === "M1")!;
  const lons = m1.coordinates[0]!.map(([lon]) => lon);
  const mid = (Math.min(...lons) + Math.max(...lons)) / 2;

  // A drawn border over the whole box changes nothing.
  const full = new ClipArea({
    bbox: BBOX,
    shapes: [{ mode: "add", ring: RING }],
  });
  assertEquals(
    metroFeatures(net, full).map((f) => [f.id, f.coordinates.length]),
    whole.map((f) => [f.id, f.coordinates.length]),
  );

  // A cut-out across the middle of M1 leaves two parts, and none of it inside.
  const holed = new ClipArea({
    bbox: BBOX,
    shapes: [{ mode: "add", ring: RING }, {
      mode: "subtract",
      ring: strip(mid),
    }],
  });
  const cut = metroFeatures(net, holed).find((f) => f.name === "M1")!;
  assertEquals(cut.coordinates.length, 2);
  for (const part of cut.coordinates) {
    for (const [lon] of part) assert(Math.abs(lon - mid) >= 0.0005 - 1e-6);
  }

  // An exclusion zone cuts the layer only when its features do not count.
  const zone = [{ id: "z", ring: strip(mid) }];
  const counts = new ClipArea({
    bbox: BBOX,
    shapes: [{ mode: "add", ring: RING }],
    exclusions: zone,
  });
  assertEquals(
    metroFeatures(net, counts).find((f) => f.name === "M1")!.coordinates.length,
    1,
  );
  const doesNot = new ClipArea({
    bbox: BBOX,
    shapes: [{ mode: "add", ring: RING }],
    exclusions: zone,
    featuresInExclusionsCount: false,
  });
  assertEquals(
    metroFeatures(net, doesNot).find((f) => f.name === "M1")!.coordinates
      .length,
    2,
  );
});

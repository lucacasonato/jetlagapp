import { assert, assertEquals } from "@std/assert";
import { deriveTransit } from "./layer.ts";
import {
  clipToBBox,
  isMetroLineMode,
  metroFeatures,
  metroLineIds,
  writeMetroLayer,
} from "./metro.ts";
import { osmSource, readOpl } from "./osm.ts";
import { TransitInputs } from "@jetlag/maps-protocol";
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

Deno.test("metro lines: metro, light rail and monorail only", () => {
  assertEquals(
    ["rail", "metro", "light_rail", "tram", "bus", "ferry", "monorail"]
      .filter((m) => isMetroLineMode(m as "rail")),
    ["metro", "light_rail", "monorail"],
  );
});

Deno.test("metro lines: one feature per line with the track once, ordered by id", async () => {
  const net = await network();
  assertEquals(net.lines.map((l) => [l.name, l.mode]).toSorted(), [
    ["L1", "light_rail"],
    ["M1", "metro"],
    ["T1", "tram"],
  ]);
  const features = metroFeatures(net, BBOX);
  assertEquals(
    features.map((f) => f.id),
    net.lines.filter((l) => l.mode !== "tram").map((l) => l.id).toSorted(),
  );
  assertEquals(metroLineIds(net, BBOX), features.map((f) => f.id));
  const m1 = features.find((f) => f.name === "M1")!;
  // Both directions follow the same way: one line string, from a quantised shape.
  assertEquals(m1.coordinates.length, 1);
  for (const [lon, lat] of m1.coordinates[0]!) {
    assertEquals(lon, Math.round(lon * 1e6) / 1e6);
    assertEquals(lat, Math.round(lat * 1e6) / 1e6);
  }
  assertEquals(m1.coordinates[0]![0]![0], 7.41);
});

Deno.test("metro layer file: properties, geometry and the tools call", async () => {
  const net = await network();
  const dir = await Deno.makeTempDir();
  const calls: string[] = [];
  try {
    const out = await writeMetroLayer(net, BBOX, dir, {
      toFlatGeobuf(_input, output, layer, kind) {
        calls.push(`${layer}:${kind}`);
        return Deno.writeTextFile(output, "fgb");
      },
    });
    assertEquals(calls, ["metro_line:line"]);
    assert(out !== null);
    assertEquals(out.layer, "metro_line");
    assertEquals(out.features, 2);
    assertEquals(out.path, `${dir}/layer-metro_line.fgb`);
    const rows = (await Deno.readTextFile(`${dir}/metro_line.geojsonseq`))
      .trim().split("\n").map((l) => JSON.parse(l));
    for (const row of rows) {
      assertEquals(row.geometry.type, "MultiLineString");
      // The feature id is the line id of the bundle.
      assertEquals(row.properties.id, row.properties.lineId);
      assert(net.lines.some((l) => l.id === row.properties.id));
    }
    assertEquals(
      rows.map((r) => r.properties.name).toSorted(),
      ["L1", "M1"],
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("metro layer file: none when the map has no metro line", async () => {
  const net = await network();
  const trams = {
    ...net,
    lines: net.lines.map((l) => ({ ...l, mode: "tram" as const })),
  };
  const dir = await Deno.makeTempDir();
  try {
    const out = await writeMetroLayer(trams, BBOX, dir, {
      toFlatGeobuf: () => Promise.reject(new Error("no file expected")),
    });
    assertEquals(out, null);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("metro layer: lines are clipped to the border", async () => {
  const box = [0, 0, 10, 10] as const;
  // Crosses out and back in: two parts, cut on the edge.
  assertEquals(
    clipToBBox([[2, 2], [8, 2], [12, 2], [12, 6], [8, 6], [2, 6]], box),
    [[[2, 2], [8, 2], [10, 2]], [[10, 6], [8, 6], [2, 6]]],
  );
  // Entirely outside: nothing.
  assertEquals(clipToBBox([[11, 1], [11, 9]], box), []);
  assertEquals(clipToBBox([[-5, 5], [-1, 5]], box), []);
  // A segment through the box with both ends outside is cut at both edges.
  assertEquals(clipToBBox([[-5, 5], [15, 5]], box), [[[0, 5], [10, 5]]]);

  // A line that never enters the border has no feature.
  const net = await network();
  assertEquals(metroFeatures(net, [20, 20, 21, 21]), []);
  // Cutting the border in half cuts the lines in half.
  const half = metroFeatures(net, [BBOX[0], BBOX[1], 7.43, BBOX[3]]);
  assertEquals(half.length > 0, true);
  for (const f of half) {
    for (const line of f.coordinates) {
      for (const [lon] of line) assertEquals(lon <= 7.43, true);
    }
  }
});

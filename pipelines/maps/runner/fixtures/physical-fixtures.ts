// Writes the source files of the physical-layer fixtures (made-up place, not a
// real one): `physical.osm`, `land.geojson` and `dem.asc`. `build-fixtures.sh`
// turns them into the binary fixtures. Run from this directory:
//   deno run --allow-write physical-fixtures.ts
//
// The place is centred on 7.45 E 43.75 N. Coordinates below are metres east
// (x) and north (y) of that centre.
//
//   sea            y < -2000
//   wide bay       x -3500..-500, y -2000..1000   (3 km mouth: coast)
//   lagoon         x 1100..3500, y -500..1500, mouth x 2100..2500 (400 m: not coast)
//   lake           x -3000..-1500, y 3000..4500   (OSM water, not connected)
//   border         admin_level 2 way at y = 3000 (land) and one at y = -4000 (sea)
//   streets        "Fixture Street" in two touching ways, one apart, and some that must not count

const LON0 = 7.45;
const LAT0 = 43.75;
const M_PER_DEG_LAT = 111_200;
const M_PER_DEG_LON = 111_320 * Math.cos(LAT0 * Math.PI / 180);

const lon = (x: number) => Number((LON0 + x / M_PER_DEG_LON).toFixed(7));
const lat = (y: number) => Number((LAT0 + y / M_PER_DEG_LAT).toFixed(7));

// ---- Land polygons: land north of the coast, with the bay and the lagoon cut out.

const FAR = 70_000;
const ring: [number, number][] = [
  [-FAR, -2000],
  [-3500, -2000],
  [-3500, 1000],
  [-500, 1000],
  [-500, -2000],
  [2100, -2000],
  [2100, -500],
  [1100, -500],
  [1100, 1500],
  [3500, 1500],
  [3500, -500],
  [2500, -500],
  [2500, -2000],
  [FAR, -2000],
  [FAR, FAR],
  [-FAR, FAR],
  [-FAR, -2000],
];
await Deno.writeTextFile(
  "land.geojson",
  JSON.stringify({
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { id: 1 },
      geometry: {
        type: "Polygon",
        coordinates: [ring.map(([x, y]) => [lon(x), lat(y)])],
      },
    }],
  }) + "\n",
);

// ---- OSM objects.

let nodeId = 0;
const nodes: string[] = [];
const ways: string[] = [];
const stamp = 'version="1" timestamp="2026-12-20T10:00:00Z"';

function node(x: number, y: number): number {
  const id = ++nodeId;
  nodes.push(`  <node id="${id}" ${stamp} lat="${lat(y)}" lon="${lon(x)}"/>`);
  return id;
}

let wayId = 100;
function way(
  id: number | null,
  points: readonly (number | [number, number])[],
  tags: Record<string, string>,
): number {
  const wid = id ?? ++wayId;
  const refs = points.map((p) => typeof p === "number" ? p : node(p[0], p[1]));
  ways.push(
    [
      `  <way id="${wid}" ${stamp}>`,
      ...refs.map((r) => `    <nd ref="${r}"/>`),
      ...Object.entries(tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`),
      "  </way>",
    ].join("\n"),
  );
  return wid;
}

// The lake: a closed way.
const l0 = node(-3000, 3000);
const l1 = node(-1500, 3000);
const l2 = node(-1500, 4500);
const l3 = node(-3000, 4500);
way(201, [l0, l1, l2, l3, l0], {
  natural: "water",
  name: "Fixture Lake",
});
// A pool and a wastewater basin: not bodies of water.
const p0 = node(500, 4000);
const p1 = node(700, 4000);
const p2 = node(700, 4200);
const p3 = node(500, 4200);
way(202, [p0, p1, p2, p3, p0], {
  natural: "water",
  water: "wastewater",
  name: "Fixture Basin",
});

// Borders: one on land, one at sea, one maritime on land.
way(301, [[-4500, 3000], [4500, 3000]], {
  boundary: "administrative",
  admin_level: "2",
});
way(302, [[-4500, -4000], [4500, -4000]], {
  boundary: "administrative",
  admin_level: "2",
});
way(303, [[-4500, 5000], [4500, 5000]], {
  boundary: "administrative",
  admin_level: "2",
  maritime: "yes",
});
// A commune border is not an international border.
way(304, [[-4500, 2000], [4500, 2000]], {
  boundary: "administrative",
  admin_level: "8",
});

// One station, so that the skeleton's station count has something to count.
nodes.push(
  `  <node id="${++nodeId}" ${stamp} lat="${lat(1000)}" lon="${lon(0)}">\n` +
    '    <tag k="railway" v="station"/>\n' +
    '    <tag k="name" v="Fixture Halt"/>\n' +
    "  </node>",
);

// Streets: "Fixture Street" is two ways that share a node, plus a separate piece.
const s1 = node(-2000, 2200);
const s2 = node(0, 2200);
const s3 = node(2000, 2200);
way(401, [s1, s2], { highway: "residential", name: "Fixture Street" });
way(402, [s2, s3], { highway: "residential", name: "Fixture Street" });
way(403, [[-2000, 3500], [0, 3500]], {
  highway: "residential",
  name: "Fixture Street",
});
way(404, [[-2000, 4800], [2000, 4800]], {
  highway: "footway",
  name: "Fixture Path",
});
way(405, [[-2000, 5200], [2000, 5200]], { highway: "residential" });
way(406, [[-2000, -3000], [2000, -3000]], {
  highway: "motorway",
  name: "Fixture Motorway",
});
way(407, [[-2000, 400], [-1000, 400]], {
  highway: "service",
  name: "Fixture Private",
  access: "private",
});

await Deno.writeTextFile(
  "physical.osm",
  [
    "<?xml version='1.0' encoding='UTF-8'?>",
    "<!-- Made-up data for the physical layer tests. Not a real place. Written by physical-fixtures.ts. -->",
    '<osm version="0.6" generator="physical-fixtures.ts">',
    ...nodes,
    ...ways,
    "</osm>",
    "",
  ].join("\n"),
);

// ---- DEM: one 1 degree GLO-30 style tile, N43 E007, on a coarse grid.
// Sea level below the coast, then a slope of 5 m per 100 m up to y = 8000.

const CELLS = 100;
const CELL_DEG = 0.01;
const rows: string[] = [];
for (let r = 0; r < CELLS; r++) {
  const cellLat = 43 + (CELLS - 1 - r + 0.5) * CELL_DEG;
  const y = (cellLat - LAT0) * M_PER_DEG_LAT;
  const e = Math.max(0, (y + 2000) * 0.05);
  rows.push(Array.from({ length: CELLS }, () => e.toFixed(2)).join(" "));
}
await Deno.writeTextFile(
  "dem.asc",
  [
    `ncols ${CELLS}`,
    `nrows ${CELLS}`,
    "xllcorner 7",
    "yllcorner 43",
    `cellsize ${CELL_DEG}`,
    "NODATA_value -9999",
    ...rows,
    "",
  ].join("\n"),
);

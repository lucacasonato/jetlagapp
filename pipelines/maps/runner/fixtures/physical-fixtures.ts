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
//   narrow inlet   x 3700..5200, y -2000..500     (1.5 km mouth: within 20% of the 1.6 km width, review)
//   lake           x -3000..-1500, y 3000..4500   (OSM water, not connected)
//   pond, big lake a named pond of 400 m2 and an unnamed lake of 16 ha (both review items)
//   inland sea     x 1000..3000, y 3500..4600, with an island x 1500..2500, y 3800..4300
//   sea island     x -300..700, y -4900..-4200   (its own landmass)
//   divisions      two admin_level 4 relations, north and south of y = 2000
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
const seaHole: [number, number][] = [
  [1000, 3500],
  [3000, 3500],
  [3000, 4600],
  [1000, 4600],
  [1000, 3500],
];
const lakeIsland: [number, number][] = [
  [1500, 3800],
  [2500, 3800],
  [2500, 4300],
  [1500, 4300],
  [1500, 3800],
];
const seaIsland: [number, number][] = [
  [-300, -4900],
  [700, -4900],
  [700, -4200],
  [-300, -4200],
  [-300, -4900],
];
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
  [3700, -2000],
  [3700, 500],
  [5200, 500],
  [5200, -2000],
  [FAR, -2000],
  [FAR, FAR],
  [-FAR, FAR],
  [-FAR, -2000],
];
const landParts: [number, [number, number][][]][] = [
  [1, [ring, seaHole]],
  [2, [lakeIsland]],
  [3, [seaIsland]],
];
await Deno.writeTextFile(
  "land.geojson",
  JSON.stringify({
    type: "FeatureCollection",
    features: landParts.map(([id, rings]) => ({
      type: "Feature",
      properties: { id },
      geometry: {
        type: "Polygon",
        coordinates: rings.map((r) => r.map(([x, y]) => [lon(x), lat(y)])),
      },
    })),
  }) + "\n",
);

// ---- OSM objects.

let nodeId = 0;
const nodes: string[] = [];
const ways: string[] = [];
const relations: string[] = [];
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

// Water the rules do not settle: a named pond of 400 m2 and an unnamed lake of 16 ha.
const q0 = node(-500, 3800);
const q1 = node(-480, 3800);
const q2 = node(-480, 3820);
const q3 = node(-500, 3820);
way(203, [q0, q1, q2, q3, q0], { natural: "water", name: "Fixture Pond" });
const u0 = node(-1000, 3700);
const u1 = node(-600, 3700);
const u2 = node(-600, 4100);
const u3 = node(-1000, 4100);
way(204, [u0, u1, u2, u3, u0], { natural: "water" });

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
// A commune border is not an international border. It is also the line
// between the two divisions of game level 1 below.
const dW = node(-4500, 2000);
const dE = node(4500, 2000);
// Nodes inside the border: osmium keeps a relation when one of its nodes is in the box.
const dM = [node(-2000, 2000), node(0, 2000), node(2000, 2000)];
way(304, [dW, ...dM, dE], {
  boundary: "administrative",
  admin_level: "8",
});
// Two level 4 divisions, north and south of that line. Both reach far beyond
// the border, so only their shared line is a division border inside it.
function division(id: number, name: string, far: number, edge: number) {
  const nE = node(4500, far);
  const nW = node(-4500, far);
  const outline = way(edge, [dE, nE, nW, dW], {});
  relations.push(
    [
      `  <relation id="${id}" ${stamp}>`,
      `    <member type="way" ref="304" role="outer"/>`,
      `    <member type="way" ref="${outline}" role="outer"/>`,
      '    <tag k="type" v="boundary"/>',
      '    <tag k="boundary" v="administrative"/>',
      '    <tag k="admin_level" v="4"/>',
      `    <tag k="name" v="${name}"/>`,
      "  </relation>",
    ].join("\n"),
  );
}
division(501, "Fixture North", 9000, 311);
division(502, "Fixture South", -9000, 312);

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
    ...relations,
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

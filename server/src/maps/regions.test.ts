// A build's Geofabrik region, picked from its border (02 §2.2), against a
// stubbed Geofabrik: the smallest extract that holds the whole border, else
// a larger one; its size from a HEAD. No test reaches Geofabrik.
import { assertEquals, assertRejects } from "@std/assert";
import {
  borderRings,
  extractsOf,
  RegionFinder,
  smallestContaining,
} from "./regions.ts";

type Pair = [number, number];

const box = (w: number, s: number, e: number, n: number): Pair[] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];

const feature = (
  id: string,
  path: string,
  ring: Pair[],
  parent?: string,
  name = id,
) => ({
  type: "Feature",
  properties: {
    id,
    name,
    ...(parent === undefined ? {} : { parent }),
    urls: { pbf: `https://download.geofabrik.de/${path}-latest.osm.pbf` },
  },
  geometry: { type: "Polygon", coordinates: [ring] },
});

// Italy, its north-west (Turin), its north-east, and Europe round them.
const INDEX = {
  type: "FeatureCollection",
  features: [
    feature("europe", "europe", box(-25, 34, 45, 72), undefined, "Europe"),
    feature(
      "italy",
      "europe/italy",
      box(6.6, 36.6, 18.6, 47.1),
      "europe",
      "Italy",
    ),
    feature(
      "nord-ovest",
      "europe/italy/nord-ovest",
      box(6.6, 43.7, 10.6, 46.5),
      "italy",
      "Nord-Ovest",
    ),
    feature(
      "nord-est",
      "europe/italy/nord-est",
      box(10.4, 44.0, 13.9, 47.1),
      "italy",
      "Nord-Est",
    ),
    // Not a download (no pbf url): left out.
    { type: "Feature", properties: { id: "x" }, geometry: null },
  ],
};

// Turin and its surroundings, drawn by hand.
const TURIN: Pair[] = [[7.55, 45.0], [7.80, 45.0], [7.80, 45.15], [
  7.55,
  45.15,
]];
// From Turin to Venice: across two regions of Italy.
const ACROSS: Pair[] = [[7.6, 45.0], [12.3, 45.0], [12.3, 45.5], [7.6, 45.5]];

Deno.test("the smallest extract that holds the whole border is the region", () => {
  const extracts = extractsOf(INDEX);
  assertEquals(extracts.map((x) => x.path).sort(), [
    "europe",
    "europe/italy",
    "europe/italy/nord-est",
    "europe/italy/nord-ovest",
  ]);
  // Turin: the north-west, not Italy (2.27 GB, over the pipeline's cap).
  assertEquals(
    smallestContaining(extracts, [TURIN])?.path,
    "europe/italy/nord-ovest",
  );
  // A border over two regions: the smallest one that holds it all, Italy.
  assertEquals(smallestContaining(extracts, [ACROSS])?.path, "europe/italy");
  // A border no extract holds.
  assertEquals(
    smallestContaining(extracts, [[[-60, 0], [-59, 0], [-59, 1]]]),
    undefined,
  );
});

Deno.test("an extract in a folder of its own name is the folder's region", () => {
  // How Geofabrik's index lists most extracts now.
  const extracts = extractsOf({
    type: "FeatureCollection",
    features: [
      feature(
        "noord-holland",
        "europe/netherlands/noord-holland/noord-holland",
        box(4.4, 52.1, 5.4, 53.2),
      ),
      feature("monaco", "europe/monaco/monaco", box(7.4, 43.7, 7.5, 43.8)),
      // Not a folder of its own name: kept.
      feature("x", "europe/x/y", box(0, 0, 1, 1)),
    ],
  });
  assertEquals(extracts.map((x) => x.path), [
    "europe/netherlands/noord-holland",
    "europe/monaco",
    "europe/x/y",
  ]);
});

Deno.test("the border's areas, else its box, are what must fit", () => {
  assertEquals(
    borderRings({
      border: {
        bbox: [7.55, 45.0, 7.8, 45.15],
        shapes: [
          { id: "a", mode: "add", ring: TURIN },
          { id: "c", mode: "subtract", ring: TURIN },
        ],
      },
    }),
    [TURIN],
  );
  assertEquals(borderRings({ border: { bbox: [1, 2, 3, 4] } }), [
    [[1, 2], [3, 2], [3, 4], [1, 4]],
  ]);
  assertEquals(borderRings({}), []);
});

Deno.test("the finder reads Geofabrik's index once, and the size by a HEAD", async () => {
  const asked: string[] = [];
  const fetchFn = ((input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname === "/index-v1.json") {
      return Promise.resolve(Response.json(INDEX));
    }
    return Promise.resolve(
      new Response(null, { headers: { "content-length": "599000000" } }),
    );
  }) as typeof fetch;
  const finder = new RegionFinder({ url: "https://geofabrik.test/", fetchFn });
  const region = await finder.regionFor([TURIN]);
  assertEquals(region, {
    path: "europe/italy/nord-ovest",
    name: "Nord-Ovest",
    parentName: "Italy",
    bytes: 599_000_000,
  });
  await finder.regionFor([TURIN]);
  assertEquals(asked, [
    "GET /index-v1.json",
    "HEAD /europe/italy/nord-ovest-latest.osm.pbf",
  ]);

  const down = new RegionFinder({
    fetchFn: () => Promise.resolve(new Response("no", { status: 503 })),
  });
  await assertRejects(() => down.regionFor([TURIN]));
});

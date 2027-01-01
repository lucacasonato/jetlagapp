// A build's Geofabrik region, picked from its border (02 §2.2), against a
// stubbed Geofabrik: the smallest extract that holds the whole border, else
// a larger one; its size from a HEAD. No test reaches Geofabrik.
import { assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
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

const indexFetch = (
  onIndex: () => Response | Promise<Response>,
): typeof fetch =>
  ((input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/index-v1.json") {
      return Promise.resolve(onIndex());
    }
    return Promise.resolve(
      new Response(init?.method === "HEAD" ? null : "", {
        headers: { "content-length": "1000" },
      }),
    );
  }) as typeof fetch;

Deno.test("a read that fails at once does not fail every later call", async () => {
  let calls = 0;
  const fetchFn = ((input: URL | RequestInfo, init?: RequestInit) => {
    calls++;
    // Throws, not rejects: the read fails before it awaits anything.
    if (calls === 1) throw new TypeError("sync failure");
    return indexFetch(() => Response.json(INDEX))(input, init);
  }) as typeof fetch;
  const finder = new RegionFinder({ url: "https://geofabrik.test", fetchFn });
  await assertRejects(() => finder.regionFor([TURIN]), TypeError);
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
});

Deno.test("a failed read is tried again by the next call", async () => {
  let fail = true;
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn: indexFetch(() =>
      fail ? new Response("busy", { status: 503 }) : Response.json(INDEX)
    ),
  });
  await assertRejects(() => finder.regionFor([TURIN]));
  fail = false;
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
});

Deno.test("the held index serves while Geofabrik is down, and is read again after five minutes", async () => {
  const clock = new FakeClock(Temporal.Instant.from("2027-01-01T19:00:00Z"));
  let down = false;
  let reads = 0;
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    now: () => clock.now(),
    fetchFn: indexFetch(() => {
      reads++;
      return down ? new Response("no", { status: 503 }) : Response.json(INDEX);
    }),
  });
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
  // A day on: the index is due, Geofabrik is down, the held one is used.
  clock.advance(Temporal.Duration.from({ hours: 25 }));
  down = true;
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
  assertEquals(reads, 2);
  // It does not read again on every call while it is down.
  await finder.regionFor([TURIN]);
  assertEquals(reads, 2);
  clock.advance(Temporal.Duration.from({ minutes: 6 }));
  down = false;
  await finder.regionFor([TURIN]);
  assertEquals(reads, 3);
});

Deno.test("a Turin border in any shape finds Piemonte's extract", async () => {
  // Geofabrik's index holds MultiPolygons: several areas, and holes.
  const multi = (
    id: string,
    path: string,
    polygons: Pair[][][],
    parent?: string,
  ) => ({
    type: "Feature",
    properties: {
      id,
      name: id,
      ...(parent === undefined ? {} : { parent }),
      urls: { pbf: `https://download.geofabrik.de/${path}-latest.osm.pbf` },
    },
    geometry: { type: "MultiPolygon", coordinates: polygons },
  });
  const index = {
    type: "FeatureCollection",
    features: [
      multi("europe", "europe", [[box(-25, 34, 45, 72)]]),
      multi("italy", "europe/italy", [[box(6.6, 36.6, 18.6, 47.1)]], "europe"),
      // Two areas, the second far off, and a hole (a lake) that the border
      // does not touch.
      multi(
        "piemonte",
        "europe/italy/piemonte/piemonte",
        [
          [box(6.6, 44.0, 9.3, 46.5), box(8.0, 45.3, 8.2, 45.4)],
          [box(9.9, 44.1, 10.0, 44.2)],
        ],
        "italy",
      ),
    ],
  };
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn: indexFetch(() => Response.json(index)),
  });
  const piemonte = "europe/italy/piemonte";
  // Open and closed rings, several areas, a single corner.
  assertEquals((await finder.regionFor([TURIN]))?.path, piemonte);
  assertEquals(
    (await finder.regionFor([[...TURIN, TURIN[0]!]]))?.path,
    piemonte,
  );
  assertEquals(
    (await finder.regionFor([TURIN, [[7.0, 44.5], [7.1, 44.5], [7.1, 44.6]]]))
      ?.path,
    piemonte,
  );
  assertEquals((await finder.regionFor([[[7.6, 45.0]]]))?.path, piemonte);
  // Across the extract's edge: Italy.
  assertEquals(
    (await finder.regionFor([[[7.6, 45.0], [9.6, 45.0], [9.6, 45.2]]]))?.path,
    "europe/italy",
  );
  // A border with no corner: no region, and no error.
  assertEquals(await finder.regionFor([[]]), undefined);
});

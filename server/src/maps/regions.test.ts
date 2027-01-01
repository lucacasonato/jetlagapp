// A build's Geofabrik region, picked from its border (02 §2.2), against a
// stubbed Geofabrik: the smallest extract that holds the whole border, else
// a larger one; its size from a HEAD. No test reaches Geofabrik.
import { assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import {
  borderRings,
  extractsOf,
  type GeofabrikRefusal,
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

const DAY = Temporal.Duration.from({ hours: 24 });
const MINUTES = (minutes: number) => Temporal.Duration.from({ minutes });
const START = Temporal.Instant.from("2027-01-01T19:00:00Z");

Deno.test("a read that fails at once does not fail every later call", async () => {
  const clock = new FakeClock(START);
  let calls = 0;
  const fetchFn = ((input: URL | RequestInfo, init?: RequestInit) => {
    calls++;
    // Throws, not rejects: the read fails before it awaits anything.
    if (calls === 1) throw new TypeError("sync failure");
    return indexFetch(() => Response.json(INDEX))(input, init);
  }) as typeof fetch;
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn,
    now: () => clock.now(),
  });
  await assertRejects(() => finder.regionFor([TURIN]), TypeError);
  clock.advance(MINUTES(11));
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
});

Deno.test("a failed read is not tried again until the backoff is over", async () => {
  const clock = new FakeClock(START);
  let fail = true;
  let reads = 0;
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    now: () => clock.now(),
    fetchFn: indexFetch(() => {
      reads++;
      return fail
        ? new Response("busy", { status: 503 })
        : Response.json(INDEX);
    }),
  });
  await assertRejects(() => finder.regionFor([TURIN]));
  // Every call in the backoff fails at once, with no request to Geofabrik.
  for (let i = 0; i < 5; i++) {
    await assertRejects(() => finder.regionFor([TURIN]));
  }
  clock.advance(MINUTES(9));
  await assertRejects(() => finder.regionFor([TURIN]));
  assertEquals(reads, 1);
  clock.advance(MINUTES(2));
  fail = false;
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
});

Deno.test("the held index serves while Geofabrik is down, and is read again after ten minutes", async () => {
  const clock = new FakeClock(START);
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
  clock.advance(MINUTES(9));
  await finder.regionFor([TURIN]);
  assertEquals(reads, 2);
  clock.advance(MINUTES(2));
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

/** A Geofabrik stub that counts its requests and keeps what was asked. */
function stub(options: { etag?: string; slow?: boolean } = {}) {
  const log: { method: string; path: string; headers: Headers }[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetchFn = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    log.push({ method: init?.method ?? "GET", path: url.pathname, headers });
    if (options.slow) await gate;
    if (url.pathname === "/index-v1.json") {
      if (
        options.etag !== undefined &&
        headers.get("if-none-match") === options.etag
      ) return new Response(null, { status: 304 });
      return Response.json(INDEX, {
        headers: options.etag === undefined ? {} : { etag: options.etag },
      });
    }
    return new Response(null, { headers: { "content-length": "42000" } });
  }) as typeof fetch;
  return { fetchFn, log, release: () => release?.() };
}

const indexReads = (log: { path: string }[]) =>
  log.filter((r) => r.path === "/index-v1.json").length;

Deno.test("the index is kept for a day, then asked for again", async () => {
  const clock = new FakeClock(START);
  const { fetchFn, log } = stub();
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn,
    now: () => clock.now(),
  });
  await finder.regionFor([TURIN]);
  clock.advance(Temporal.Duration.from({ hours: 23 }));
  for (let i = 0; i < 10; i++) await finder.regionFor([TURIN]);
  assertEquals(indexReads(log), 1);
  clock.advance(Temporal.Duration.from({ hours: 2 }));
  await finder.regionFor([TURIN]);
  assertEquals(indexReads(log), 2);
});

Deno.test("a due index is asked for with its ETag, and a 304 keeps it for another day", async () => {
  const clock = new FakeClock(START);
  const { fetchFn, log } = stub({ etag: '"v1"' });
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn,
    now: () => clock.now(),
  });
  await finder.regionFor([TURIN]);
  assertEquals(log[0]!.headers.get("if-none-match"), null);
  clock.advance(DAY.add(MINUTES(1)));
  assertEquals(
    (await finder.regionFor([TURIN]))?.path,
    "europe/italy/nord-ovest",
  );
  const reads = log.filter((r) => r.path === "/index-v1.json");
  assertEquals(reads.length, 2);
  assertEquals(reads[1]!.headers.get("if-none-match"), '"v1"');
  // The 304 started a new day: nothing more is asked for.
  clock.advance(Temporal.Duration.from({ hours: 23 }));
  await finder.regionFor([TURIN]);
  assertEquals(indexReads(log), 2);
});

Deno.test("calls at the same time share one read of the index and one HEAD", async () => {
  const { fetchFn, log, release } = stub({ slow: true });
  const finder = new RegionFinder({ url: "https://geofabrik.test", fetchFn });
  const all = Promise.all(
    Array.from({ length: 8 }, () => finder.regionFor([TURIN])),
  );
  // Let the calls reach the request before it answers.
  await new Promise((resolve) => setTimeout(resolve, 10));
  release();
  const regions = await all;
  assertEquals(new Set(regions.map((r) => r?.bytes)), new Set([42_000]));
  assertEquals(indexReads(log), 1);
  assertEquals(log.filter((r) => r.method === "HEAD").length, 1);
});

Deno.test("an extract's size is asked for once a day, and a failure waits ten minutes", async () => {
  const clock = new FakeClock(START);
  let heads = 0;
  let headFails = true;
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    now: () => clock.now(),
    fetchFn: ((input: URL | RequestInfo, init?: RequestInit) => {
      if (new URL(String(input)).pathname === "/index-v1.json") {
        return Promise.resolve(Response.json(INDEX));
      }
      assertEquals(init?.method, "HEAD");
      heads++;
      return Promise.resolve(
        headFails
          ? new Response(null, { status: 503 })
          : new Response(null, { headers: { "content-length": "7" } }),
      );
    }) as typeof fetch,
  });
  assertEquals((await finder.regionFor([TURIN]))?.bytes, undefined);
  await finder.regionFor([TURIN]);
  assertEquals(heads, 1);
  clock.advance(MINUTES(11));
  headFails = false;
  assertEquals((await finder.regionFor([TURIN]))?.bytes, 7);
  assertEquals(heads, 2);
  // Kept all day, though the index is due again meanwhile.
  clock.advance(Temporal.Duration.from({ hours: 23 }));
  await finder.regionFor([TURIN]);
  assertEquals(heads, 2);
  clock.advance(Temporal.Duration.from({ hours: 2 }));
  await finder.regionFor([TURIN]);
  assertEquals(heads, 3);
});

Deno.test("every request names the app with a contact URL", async () => {
  const { fetchFn, log } = stub();
  await new RegionFinder({ url: "https://geofabrik.test", fetchFn })
    .regionFor([TURIN]);
  assertEquals(log.length, 2);
  for (const request of log) {
    const agent = request.headers.get("user-agent")!;
    assertEquals(agent.includes("https://github.com/"), true);
    assertEquals(agent.includes("@"), false);
  }
});

Deno.test("a refused connection or a refusing status is reported once", async () => {
  const clock = new FakeClock(START);
  const refusals: GeofabrikRefusal[] = [];
  let mode: "refused" | "blocked" = "refused";
  const finder = new RegionFinder({
    url: "https://geofabrik.test",
    now: () => clock.now(),
    onRefused: (r) => refusals.push(r),
    fetchFn: (() =>
      mode === "refused"
        ? Promise.reject(new Deno.errors.ConnectionRefused("refused"))
        : Promise.resolve(new Response("no", { status: 429 }))) as typeof fetch,
  });
  await assertRejects(() => finder.regionFor([TURIN]));
  await assertRejects(() => finder.regionFor([TURIN]));
  assertEquals(refusals.length, 1);
  assertEquals(refusals[0]!.host, "geofabrik.test");
  assertEquals(refusals[0]!.errorName, "ConnectionRefused");
  clock.advance(MINUTES(11));
  mode = "blocked";
  await assertRejects(() => finder.regionFor([TURIN]));
  assertEquals(refusals.length, 2);
  assertEquals(refusals[1]!.status, 429);
});

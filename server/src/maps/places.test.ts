// The border step's place search (02 §1.3) against a stubbed Nominatim:
// what it asks, how it spaces and caches requests (Nominatim's usage
// policy), what it makes of the answer, and the route. No test calls the
// real service.
import { assert, assertEquals, assertRejects } from "@std/assert";
import type { Problem } from "@jetlag/api";
import { createTestAuth } from "../auth/testing.ts";
import { createApp } from "../server.ts";
import { createMaps } from "./mod.ts";
import {
  MAX_PLACE_POINTS,
  PLACE_SEARCH_USER_AGENT,
  PlaceSearch,
  PlaceSearchUnavailable,
  simplifyPlace,
  simplifyRing,
  zoneIn,
} from "./places.ts";

type Pair = [number, number];

/** A circle of `n` corners round a point, closed, as GeoJSON has it. */
function circle(lon: number, lat: number, r: number, n: number): Pair[] {
  const ring: Pair[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([lon + r * Math.cos(a), lat + r * Math.sin(a)]);
  }
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

const MONACO = {
  place_id: 1,
  osm_type: "relation",
  osm_id: 1124039,
  name: "Monaco",
  display_name: "Monaco",
  addresstype: "country",
  address: { country: "Monaco", country_code: "mc" },
  category: "boundary",
  type: "administrative",
  boundingbox: ["43.72", "43.75", "7.40", "7.44"],
  geojson: { type: "Polygon", coordinates: [circle(7.42, 43.735, 0.015, 400)] },
};

const ZURICH = {
  osm_type: "relation",
  osm_id: 1682248,
  name: "Zürich",
  display_name: "Zürich, Bezirk Zürich, Zürich, Schweiz/Suisse/Svizzera",
  addresstype: "city",
  address: { "ISO3166-2-lvl4": "CH-ZH", country_code: "ch" },
  geojson: {
    type: "MultiPolygon",
    coordinates: [
      [circle(8.54, 47.37, 0.05, 60), circle(8.54, 47.37, 0.01, 12)],
      [circle(8.7, 47.37, 0.01, 12)],
    ],
  },
};

/** A point result: no outline, so nothing to add to a border. */
const STATION = {
  osm_type: "node",
  osm_id: 42,
  name: "Monaco-Monte-Carlo",
  display_name: "Monaco-Monte-Carlo, Monaco",
  addresstype: "railway",
  geojson: { type: "Point", coordinates: [7.42, 43.74] },
};

interface Stub {
  fetch: typeof fetch;
  requests: { url: URL; headers: Headers; sentAt: Temporal.Instant }[];
  answer: (url: URL) => Response;
}

function nominatim(now: () => Temporal.Instant): Stub {
  const stub: Stub = {
    requests: [],
    answer: () => Response.json([MONACO, STATION]),
    fetch: ((input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      stub.requests.push({
        url,
        headers: new Headers(init?.headers),
        sentAt: now(),
      });
      return Promise.resolve(stub.answer(url));
    }) as typeof fetch,
  };
  return stub;
}

/** A clock that only moves when the search sleeps, or a test moves it. */
function fakeTime() {
  let current = Temporal.Instant.from("2026-12-29T12:00:00Z");
  return {
    now: () => current,
    sleep: (wait: Temporal.Duration) => {
      current = current.add(wait);
      return Promise.resolve();
    },
    advance: (wait: Temporal.DurationLike) => {
      current = current.add(wait);
    },
  };
}

const gap = (a: Temporal.Instant, b: Temporal.Instant) =>
  a.until(b).total("seconds");

Deno.test("asks Nominatim's search for outlines, naming the app and no one else", async () => {
  const time = fakeTime();
  const stub = nominatim(time.now);
  const search = new PlaceSearch({
    url: "https://nominatim.test/",
    fetchFn: stub.fetch,
    ...time,
  });
  const places = await search.search("  Monaco ", "fr");
  const [request] = stub.requests;
  assert(request !== undefined);
  assertEquals(
    request.url.origin + request.url.pathname,
    "https://nominatim.test/search",
  );
  assertEquals(request.url.searchParams.get("q"), "Monaco");
  assertEquals(request.url.searchParams.get("format"), "jsonv2");
  assertEquals(request.url.searchParams.get("polygon_geojson"), "1");
  assertEquals(request.url.searchParams.get("accept-language"), "fr");
  assertEquals(request.headers.get("user-agent"), PLACE_SEARCH_USER_AGENT);
  assert(!/@|cookie|authorization/i.test([...request.headers].join(" ")));
  // The point result has no outline and is left out.
  assertEquals(places.map((p) => [p.id, p.name, p.kind]), [
    ["r1124039", "Monaco", "country"],
  ]);
  const [monaco] = places;
  assert(monaco !== undefined);
  assertEquals(monaco.context, undefined);
  const ring = monaco.geometry[0]![0]!;
  // Closed, simplified, inside the box it reports.
  assertEquals(ring[0], ring.at(-1));
  assert(ring.length < 400);
  const [w, s, e, n] = monaco.bbox;
  assert(w > 7.40 && e < 7.44 && s > 43.71 && n < 43.76);
});

Deno.test("a multipolygon keeps its parts and holes; the context names where it is", async () => {
  const time = fakeTime();
  const stub = nominatim(time.now);
  stub.answer = () => Response.json([ZURICH]);
  const search = new PlaceSearch({ fetchFn: stub.fetch, ...time });
  const [zurich] = await search.search("Zürich");
  assert(zurich !== undefined);
  assertEquals(zurich.context, "Bezirk Zürich, Schweiz/Suisse/Svizzera");
  assertEquals(zurich.geometry.length, 2);
  // The largest first, with its hole.
  assertEquals(zurich.geometry[0]!.length, 2);
  assertEquals(zurich.geometry[1]!.length, 1);
});

Deno.test("one request a second, for every search together", async () => {
  const time = fakeTime();
  const stub = nominatim(time.now);
  const search = new PlaceSearch({ fetchFn: stub.fetch, ...time });
  await Promise.all([
    search.search("Monaco"),
    search.search("Nice"),
    search.search("Menton"),
  ]);
  const sent = stub.requests.map((r) => r.sentAt);
  assertEquals(sent.length, 3);
  assert(gap(sent[0]!, sent[1]!) >= 1, `${sent}`);
  assert(gap(sent[1]!, sent[2]!) >= 1, `${sent}`);
});

Deno.test("answers are cached: the same search, however typed, asks once", async () => {
  const time = fakeTime();
  const stub = nominatim(time.now);
  const search = new PlaceSearch({
    fetchFn: stub.fetch,
    cacheFor: Temporal.Duration.from({ minutes: 1 }),
    ...time,
  });
  const [a, b] = await Promise.all([
    search.search("Monaco"),
    search.search("monaco"),
  ]);
  await search.search("  MONACO  ");
  assertEquals(stub.requests.length, 1);
  assertEquals(a, b);
  // Another language is another answer.
  await search.search("Monaco", "de");
  assertEquals(stub.requests.length, 2);
  // An old answer is asked again.
  time.advance({ seconds: 61 });
  await search.search("Monaco");
  assertEquals(stub.requests.length, 3);
});

Deno.test("a failing or slow Nominatim is unavailable, never retried", async () => {
  const time = fakeTime();
  const stub = nominatim(time.now);
  stub.answer = () => new Response("busy", { status: 429 });
  const search = new PlaceSearch({ fetchFn: stub.fetch, ...time });
  await assertRejects(() => search.search("Monaco"), PlaceSearchUnavailable);
  assertEquals(stub.requests.length, 1);
  // A failure is not cached.
  stub.answer = () => Response.json([MONACO]);
  assertEquals((await search.search("Monaco")).length, 1);

  // Too many waiting for their turn: refused at once.
  const crowded = new PlaceSearch({
    fetchFn: stub.fetch,
    maxWaiting: 1,
    now: time.now,
    sleep: () => new Promise(() => {}),
  });
  void crowded.search("a place");
  void crowded.search("another place").catch(() => {});
  await assertRejects(() => crowded.search("one more"), PlaceSearchUnavailable);
});

Deno.test("outlines are simplified to the corner budget", () => {
  const big = circle(10, 50, 2, 20_000);
  const islands = Array.from(
    { length: 60 },
    (_, i) => [circle(20 + i * 0.1, 40, 0.02, 30)],
  );
  const out = simplifyPlace([[big], ...islands]);
  const points = out.flat(2).length;
  assert(points <= MAX_PLACE_POINTS, String(points));
  // The mainland first; no more than 40 polygons.
  assert(out.length <= 40);
  assert(out[0]![0]!.length > 30);
  // A ring too small to be one goes.
  assertEquals(simplifyRing([[0, 0], [1, 0], [0, 0]], 0.1), []);
});

Deno.test("GET /v1/map-places answers places, and 503 when the search cannot", async () => {
  const t = createTestAuth();
  const time = fakeTime();
  const stub = nominatim(time.now);
  const maps = createMaps({
    db: t.storage.main,
    clock: t.clock,
    places: new PlaceSearch({ fetchFn: stub.fetch, ...time }),
  });
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, trustedProxyHops: 1, maps },
  });
  const author = t.auth.accounts.createUser({
    displayName: "Author",
    locale: "en",
    verified: true,
  });
  t.auth.entitlements.grant(author, "base", "admin", "test");
  const session = await t.auth.sessions.createSession(author, {
    platform: "web",
  });
  const get = (path: string) =>
    app.handler(
      new Request(`http://localhost${path}`, {
        headers: { authorization: `Bearer ${session.accessToken}` },
      }),
    );

  const res = await get("/v1/map-places?q=Monaco");
  assertEquals(res.status, 200, await res.clone().text());
  const body = await res.json() as {
    items: { id: string; geometry: unknown[] }[];
  };
  assertEquals(body.items.map((p) => p.id), ["r1124039"]);
  assertEquals(body.items[0]!.geometry.length, 1);

  // One letter is not a search.
  assertEquals((await get("/v1/map-places?q=M")).status, 422);

  stub.answer = () => new Response("down", { status: 503 });
  const down = await get("/v1/map-places?q=Nice");
  const problem = await down.json() as Problem;
  assertEquals([down.status, problem.code], [503, "server.unavailable"]);

  // Without the base unlock the search is not for this account.
  const reader = t.auth.accounts.createUser({
    displayName: "Reader",
    locale: "en",
    verified: true,
  });
  const readerSession = await t.auth.sessions.createSession(reader, {
    platform: "web",
  });
  const forbidden = await app.handler(
    new Request("http://localhost/v1/map-places?q=Monaco", {
      headers: { authorization: `Bearer ${readerSession.accessToken}` },
    }),
  );
  assertEquals(forbidden.status, 403);
  await forbidden.body?.cancel();
});

Deno.test("a border's time zone: the country's zone, the nearest when it has several", async () => {
  // Turin is in Italy: Europe/Rome, though Monaco and Zurich are nearer.
  assertEquals(zoneIn("it", 7.68, 45.07), "Europe/Rome");
  // The United States: the zone whose principal place is nearest.
  assertEquals(zoneIn("us", -122.4, 37.8), "America/Los_Angeles");
  assertEquals(zoneIn("us", -74.0, 40.7), "America/New_York");
  assertEquals(zoneIn("zz", 0, 0), null);

  const time = fakeTime();
  const asked: string[] = [];
  const fetchFn = ((input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(`${url.pathname}?lat=${url.searchParams.get("lat")}`);
    assertEquals(
      new Headers(init?.headers).get("user-agent"),
      PLACE_SEARCH_USER_AGENT,
    );
    return Promise.resolve(
      Response.json(
        url.searchParams.get("lat") === "0"
          ? { error: "Unable to geocode" }
          : { address: { country: "Italia", country_code: "it" } },
      ),
    );
  }) as typeof fetch;
  const search = new PlaceSearch({ fetchFn, ...time });
  assertEquals(await search.zoneAt(7.68, 45.07), "Europe/Rome");
  // The same place again is not asked again.
  assertEquals(await search.zoneAt(7.68, 45.07), "Europe/Rome");
  assertEquals(asked, ["/reverse?lat=45.07"]);
  // At sea: no zone.
  assertEquals(await search.zoneAt(0, 0), null);
});

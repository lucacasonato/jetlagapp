// The place search of the border step (02 §1.3 "Pick admin area(s)"). The
// plan's own admin index (02 §2.2: OSM boundary names in SQLite FTS5) is not
// built yet, so the search asks OpenStreetMap's Nominatim, from the server
// and never from the client, as its usage policy asks
// (https://operations.osmfoundation.org/policies/nominatim/):
//
//   - a User-Agent that names the app (and nothing about the user),
//   - at most one request a second, for the whole server,
//   - answers cached, so the same search is asked once.
//
// The outlines come back simplified (Nominatim's `polygon_threshold`, then
// ours), small enough for the draft: a border shape keeps at most 5,000
// corners (`@jetlag/maps-protocol`).

/** Nominatim's public instance. `PLACE_SEARCH_URL` points elsewhere. */
export const NOMINATIM_URL = "https://nominatim.openstreetmap.org";

/** Names the app, as the usage policy asks. No user data, ever. */
export const PLACE_SEARCH_USER_AGENT =
  "JetLagHideAndSeek-MapEditor/1.0 (server-side place search)";

type Pair = [number, number];

/** A place with an outline: what the border step can add or cut out. */
export interface Place {
  /** The OSM element: `r62422` (a relation), `w…`, `n…`. */
  readonly id: string;
  /** The name (data). */
  readonly name: string;
  /** What it is: `country`, `state`, `city`, … (Nominatim's address type). */
  readonly kind: string;
  /**
   * The Geofabrik extract the place is in (`europe/monaco`), the region a
   * map is built from: the smallest one whose ISO 3166 code the place has.
   */
  readonly region?: string | undefined;
  /** Where it is, to tell two of one name apart (data). */
  readonly context?: string | undefined;
  /** `[west, south, east, north]` in degrees. */
  readonly bbox: [number, number, number, number];
  /** Polygons of closed rings, outer ring first. */
  readonly geometry: Pair[][][];
}

/** The search cannot answer now: Nominatim failed, or too many wait. */
export class PlaceSearchUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaceSearchUnavailable";
  }
}

export interface PlaceSearchOptions {
  /** Nominatim's base URL. */
  url?: string;
  fetchFn?: typeof fetch;
  /**
   * Real time, for the request spacing and the cache (Nominatim counts real
   * seconds, whatever the game clock says).
   */
  now?: () => Temporal.Instant;
  sleep?: (wait: Temporal.Duration) => Promise<void>;
  /** Default a second: one request a second. */
  spacing?: Temporal.Duration;
  /** Searches that may wait for their turn. More are refused. Default 8. */
  maxWaiting?: number;
  /** How long an answer is kept. Default a day. */
  cacheFor?: Temporal.Duration;
  /** How many answers are kept. Default 500. */
  cacheEntries?: number;
  /** Geofabrik's index of extracts, to name a place's region. */
  geofabrikIndexUrl?: string;
}

/** Corners per place, over all its rings. */
export const MAX_PLACE_POINTS = 3_000;
/** Polygons per place: the largest are kept (a country's islands). */
export const MAX_PLACE_POLYGONS = 40;
const RESULTS = 8;

interface NominatimResult {
  osm_type?: string;
  osm_id?: number;
  name?: string;
  display_name?: string;
  addresstype?: string;
  type?: string;
  boundingbox?: [string, string, string, string];
  geojson?: { type: string; coordinates: unknown };
  address?: Record<string, string>;
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

function isPair(value: unknown): value is Pair {
  return Array.isArray(value) && value.length >= 2 &&
    typeof value[0] === "number" && typeof value[1] === "number" &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

function polygonsOf(
  geojson: NominatimResult["geojson"],
): Pair[][][] {
  if (geojson === undefined) return [];
  const rings = (poly: unknown): Pair[][] =>
    Array.isArray(poly)
      ? poly.filter(Array.isArray).map((ring: unknown[]) =>
        ring.filter(isPair).map(([lon, lat]) => [lon, lat] as Pair)
      )
      : [];
  if (geojson.type === "Polygon") return [rings(geojson.coordinates)];
  if (geojson.type === "MultiPolygon" && Array.isArray(geojson.coordinates)) {
    return geojson.coordinates.map(rings);
  }
  return [];
}

/** Twice the signed area, planar in degrees: enough to rank rings. */
function ringArea(ring: readonly Pair[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  }
  return Math.abs(sum) / 2;
}

function distanceToSegment(p: Pair, a: Pair, b: Pair): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length),
  );
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker on a closed ring; the result is closed, or empty. */
export function simplifyRing(ring: readonly Pair[], tolerance: number): Pair[] {
  const open = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] &&
      ring[0]![1] === ring.at(-1)![1]
    ? ring.slice(0, -1)
    : ring.slice();
  if (open.length < 3) return [];
  const keep = new Uint8Array(open.length);
  keep[0] = 1;
  // Split at the corner furthest from the first, so the ring is two lines.
  let far = 0;
  let farDistance = -1;
  for (let i = 1; i < open.length; i++) {
    const d = Math.hypot(open[i]![0] - open[0]![0], open[i]![1] - open[0]![1]);
    if (d > farDistance) {
      far = i;
      farDistance = d;
    }
  }
  keep[far] = 1;
  const stack: [number, number][] = [[0, far], [far, open.length]];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    const a = open[from]!;
    const b = open[to % open.length]!;
    let best = -1;
    let bestDistance = tolerance;
    for (let i = from + 1; i < to; i++) {
      const d = distanceToSegment(open[i]!, a, b);
      if (d > bestDistance) {
        best = i;
        bestDistance = d;
      }
    }
    if (best !== -1) {
      keep[best] = 1;
      stack.push([from, best], [best, to]);
    }
  }
  const out = open.filter((_, i) => keep[i] === 1).map(([lon, lat]) =>
    [round(lon), round(lat)] as Pair
  );
  if (out.length < 3) return [];
  out.push([out[0]![0], out[0]![1]]);
  return out;
}

/**
 * The outline small enough for the draft: the largest polygons, each ring
 * simplified, the tolerance doubled until the corners fit the budget.
 */
export function simplifyPlace(
  polygons: readonly (readonly (readonly Pair[])[])[],
  maxPoints = MAX_PLACE_POINTS,
): Pair[][][] {
  const ranked = polygons
    .filter((p) => p[0] !== undefined && p[0].length >= 4)
    .map((p) => ({ p, area: ringArea(p[0]!) }))
    .sort((x, y) => y.area - x.area)
    .slice(0, MAX_PLACE_POLYGONS);
  const largest = ranked[0]?.area ?? 0;
  // Specks next to a country (rocks, sandbanks) are not part of a border.
  const kept = ranked.filter((x) => x.area >= largest * 1e-5).map((x) => x.p);
  let tolerance = 0.00005; // about 5 m (02 §1.3)
  for (let attempt = 0; attempt < 24; attempt++) {
    const out: Pair[][][] = [];
    for (const polygon of kept) {
      const rings = polygon.map((r) => simplifyRing(r, tolerance));
      if (rings[0] === undefined || rings[0].length === 0) continue;
      out.push([rings[0], ...rings.slice(1).filter((r) => r.length > 0)]);
    }
    const points = out.reduce(
      (sum, poly) => sum + poly.reduce((n, ring) => n + ring.length, 0),
      0,
    );
    if (points <= maxPoints) return out;
    tolerance *= 2;
  }
  return [];
}

function bboxOf(geometry: Pair[][][]): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const poly of geometry) {
    for (const [lon, lat] of poly[0] ?? []) {
      w = Math.min(w, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  return [w, s, e, n];
}

/** "Zürich, Bezirk Zürich, Zürich, Switzerland" → "Zürich, Switzerland". */
function contextOf(
  name: string,
  display: string | undefined,
): string | undefined {
  if (display === undefined) return undefined;
  const parts = display.split(",").map((p) => p.trim()).filter((p) => p !== "");
  if (parts[0] === name) parts.shift();
  const unique = parts.filter((p, i) => p !== name && parts.indexOf(p) === i);
  if (unique.length === 0) return undefined;
  return unique.length <= 2
    ? unique.join(", ")
    : `${unique[0]}, ${unique.at(-1)}`;
}

function placeOf(result: NominatimResult): Place | undefined {
  const name = result.name?.trim() ||
    result.display_name?.split(",")[0]?.trim();
  if (name === undefined || name === "" || result.osm_id === undefined) {
    return undefined;
  }
  const geometry = simplifyPlace(polygonsOf(result.geojson));
  if (geometry.length === 0) return undefined;
  const context = contextOf(name, result.display_name);
  return {
    id: `${(result.osm_type ?? "x").slice(0, 1)}${result.osm_id}`,
    name: name.slice(0, 200),
    kind: (result.addresstype ?? result.type ?? "area").slice(0, 40),
    ...(context === undefined ? {} : { context: context.slice(0, 200) }),
    bbox: bboxOf(geometry),
    geometry,
  };
}

/** Normalises a query for the cache: case, spaces and the language. */
const cacheKey = (query: string, lang: string) =>
  `${lang}\u0000${
    query.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim()
  }`;

export class PlaceSearch {
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => Temporal.Instant;
  readonly #sleep: (wait: Temporal.Duration) => Promise<void>;
  readonly #spacing: Temporal.Duration;
  readonly #maxWaiting: number;
  readonly #cacheFor: Temporal.Duration;
  readonly #cacheEntries: number;
  readonly #cache = new Map<
    string,
    { savedAt: Temporal.Instant; places: Place[] }
  >();
  readonly #inFlight = new Map<string, Promise<Place[]>>();
  /** The turn of the last request, chained: one at a time, spaced. */
  #turn: Promise<void> = Promise.resolve();
  #lastAsked: Temporal.Instant | undefined;
  #waiting = 0;
  readonly #geofabrikIndex: string;

  constructor(options: PlaceSearchOptions = {}) {
    this.#url = (options.url ?? NOMINATIM_URL).replace(/\/+$/, "");
    this.#fetch = options.fetchFn ?? fetch;
    this.#now = options.now ?? (() => Temporal.Now.instant());
    this.#sleep = options.sleep ??
      ((wait) =>
        new Promise((resolve) =>
          setTimeout(resolve, wait.total("milliseconds"))
        ));
    this.#spacing = options.spacing ?? Temporal.Duration.from({ seconds: 1 });
    this.#maxWaiting = options.maxWaiting ?? 8;
    this.#cacheFor = options.cacheFor ?? Temporal.Duration.from({ hours: 24 });
    this.#cacheEntries = options.cacheEntries ?? 500;
    this.#geofabrikIndex = options.geofabrikIndexUrl ?? GEOFABRIK_INDEX_URL;
  }

  /** Places with an outline that match `query`, best first. */
  search(query: string, lang = "en"): Promise<Place[]> {
    const key = cacheKey(query, lang);
    const cached = this.#cache.get(key);
    if (
      cached !== undefined &&
      Temporal.Instant.compare(
          this.#now(),
          cached.savedAt.add(this.#cacheFor),
        ) < 0
    ) {
      // Most recently used last, so the oldest goes first.
      this.#cache.delete(key);
      this.#cache.set(key, cached);
      return Promise.resolve(cached.places);
    }
    const running = this.#inFlight.get(key);
    if (running !== undefined) return running;
    if (this.#waiting >= this.#maxWaiting) {
      return Promise.reject(
        new PlaceSearchUnavailable("too many searches waiting"),
      );
    }
    const asked = this.#ask(query.trim(), lang).then((places) => {
      this.#cache.delete(key);
      this.#cache.set(key, { savedAt: this.#now(), places });
      while (this.#cache.size > this.#cacheEntries) {
        const oldest = this.#cache.keys().next().value;
        if (oldest === undefined) break;
        this.#cache.delete(oldest);
      }
      return places;
    }).finally(() => this.#inFlight.delete(key));
    this.#inFlight.set(key, asked);
    return asked;
  }

  /** Waits for its turn: one request a second, for the whole server. */
  async #ask(query: string, lang: string): Promise<Place[]> {
    this.#waiting++;
    const previous = this.#turn;
    const mine = Promise.withResolvers<void>();
    this.#turn = mine.promise;
    try {
      await previous;
      if (this.#lastAsked !== undefined) {
        const wait = this.#now().until(this.#lastAsked.add(this.#spacing));
        if (wait.sign > 0) await this.#sleep(wait);
      }
      this.#lastAsked = this.#now();
    } finally {
      this.#waiting--;
      mine.resolve();
    }
    const url = new URL(`${this.#url}/search`);
    url.search = new URLSearchParams({
      q: query,
      format: "jsonv2",
      polygon_geojson: "1",
      // Nominatim simplifies first (degrees), which keeps the answer small.
      polygon_threshold: "0.0005",
      limit: String(RESULTS),
      dedupe: "1",
      // The ISO 3166 codes, to name the Geofabrik region.
      addressdetails: "1",
      "accept-language": lang,
    }).toString();
    let response: Response;
    try {
      response = await this.#fetch(url, {
        headers: {
          "user-agent": PLACE_SEARCH_USER_AGENT,
          accept: "application/json",
        },
      });
    } catch (error) {
      throw new PlaceSearchUnavailable(
        `place search failed: ${error instanceof Error ? error.name : "error"}`,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new PlaceSearchUnavailable(
        `place search answered ${response.status}`,
      );
    }
    const body: unknown = await response.json().catch(() => null);
    if (!Array.isArray(body)) {
      throw new PlaceSearchUnavailable("place search answered no list");
    }
    const regions = await this.#regions();
    const places: Place[] = [];
    const seen = new Set<string>();
    for (const item of body as NominatimResult[]) {
      const place = placeOf(item);
      if (place === undefined || seen.has(place.id)) continue;
      seen.add(place.id);
      const region = regionOf(item.address, regions);
      places.push(region === undefined ? place : { ...place, region });
    }
    return places;
  }

  #index: { readAt: Temporal.Instant; regions: GeofabrikRegions } | undefined;

  /**
   * Geofabrik's extracts by ISO 3166 code, read once a day. Without it the
   * places have no region: the author names it in Basics.
   */
  async #regions(): Promise<GeofabrikRegions> {
    const known = this.#index;
    if (
      known !== undefined &&
      Temporal.Instant.compare(this.#now(), known.readAt.add(this.#cacheFor)) <
        0
    ) return known.regions;
    let regions: GeofabrikRegions = new Map();
    try {
      const response = await this.#fetch(this.#geofabrikIndex, {
        headers: { "user-agent": PLACE_SEARCH_USER_AGENT },
      });
      if (response.ok) regions = geofabrikRegions(await response.json());
      else await response.body?.cancel();
    } catch {
      // No index: no region, and it is asked again next time.
      return regions;
    }
    if (regions.size > 0) this.#index = { readAt: this.#now(), regions };
    return regions;
  }
}

/** Geofabrik paths by ISO 3166 code (`MC`, `US-CA`). */
export type GeofabrikRegions = ReadonlyMap<string, string>;

/** Where Geofabrik lists its extracts, without their outlines. */
export const GEOFABRIK_INDEX_URL =
  "https://download.geofabrik.de/index-v1-nogeom.json";

/**
 * The extracts of Geofabrik's index by ISO code, as paths (`europe/monaco`):
 * an extract's path is its `id` under its parents'. A code two extracts share
 * keeps the smaller one (the deeper path).
 */
export function geofabrikRegions(index: unknown): GeofabrikRegions {
  const features = (index as { features?: unknown })?.features;
  if (!Array.isArray(features)) return new Map();
  const parentOf = new Map<string, string>();
  const codes = new Map<string, string[]>();
  // The download URL is the path: `.../europe/monaco-latest.osm.pbf`.
  const pbfPath = new Map<string, string>();
  for (const f of features) {
    const p = (f as { properties?: Record<string, unknown> })?.properties;
    const id = p?.["id"];
    if (typeof id !== "string") continue;
    if (typeof p?.["parent"] === "string") parentOf.set(id, p["parent"]);
    const own = [
      ...(Array.isArray(p?.["iso3166-1:alpha2"]) ? p["iso3166-1:alpha2"] : []),
      ...(Array.isArray(p?.["iso3166-2"]) ? p["iso3166-2"] : []),
    ].filter((c): c is string => typeof c === "string");
    codes.set(id, own);
    const pbf = (p?.["urls"] as { pbf?: unknown } | undefined)?.pbf;
    const fromUrl = typeof pbf === "string"
      ? /^https?:\/\/[^/]+\/(.+)-latest\.osm\.pbf$/.exec(pbf)?.[1]
      : undefined;
    if (fromUrl !== undefined) pbfPath.set(id, fromUrl);
  }
  const pathOf = (id: string): string => {
    const parts = [id];
    let at = parentOf.get(id);
    for (let i = 0; at !== undefined && i < 8; i++) {
      parts.unshift(at);
      at = parentOf.get(at);
    }
    return parts.join("/");
  };
  const out = new Map<string, string>();
  for (const [id, own] of codes) {
    const path = pbfPath.get(id) ?? pathOf(id);
    if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(path)) continue;
    for (const code of own) {
      const known = out.get(code.toUpperCase());
      if (
        known === undefined || known.split("/").length < path.split("/").length
      ) {
        out.set(code.toUpperCase(), path);
      }
    }
  }
  return out;
}

/** The smallest extract with one of the place's codes: state, then country. */
export function regionOf(
  address: Record<string, string> | undefined,
  regions: GeofabrikRegions,
): string | undefined {
  if (address === undefined) return undefined;
  const codes = [
    address["ISO3166-2-lvl6"],
    address["ISO3166-2-lvl4"],
    address["country_code"],
  ].filter((c): c is string => typeof c === "string");
  for (const code of codes) {
    const path = regions.get(code.toUpperCase());
    if (path !== undefined) return path;
  }
  return undefined;
}

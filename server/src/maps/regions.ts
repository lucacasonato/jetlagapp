// The Geofabrik region a map is built from (02 §2.2), picked from the border
// itself at build time: the smallest extract whose outline holds the whole
// border, else the smallest larger one that does (a border across two
// countries takes their continent). The author never names it; a region left
// in an old draft is ignored.
//
// Geofabrik's index (`index-v1.json`) has every extract's outline and path;
// the download size comes from a HEAD of the extract, so the editor can say
// "Map data: Nord-Ovest, 599 MB" and warn when it is over the pipeline's cap.

/** Geofabrik's download server. `GEOFABRIK_URL` points elsewhere (tests). */
export const GEOFABRIK_URL = "https://download.geofabrik.de";

/** How long to leave Geofabrik alone after a failed or refused request. */
const RETRY_AFTER = Temporal.Duration.from({ minutes: 10 });

/**
 * Names the app and says where to reach its makers, as Geofabrik's usage
 * policy asks of automated clients. Sent on every request to Geofabrik.
 */
export const USER_AGENT =
  "JetLagHideAndSeek-MapEditor/1.0 (+https://github.com/lucacasonato/jetlagapp; server-side region lookup)";

/** A request Geofabrik did not answer, or answered with a refusal. */
export interface GeofabrikRefusal {
  host: string;
  status?: number | undefined;
  errorName?: string | undefined;
  errorMessage?: string | undefined;
}

/** Statuses that mean "go away" rather than "not found". */
const REFUSING = new Set([403, 429, 451, 503]);

type Pair = [number, number];
type Polygon = Pair[][];

interface Extract {
  readonly id: string;
  readonly name: string;
  readonly parent?: string | undefined;
  /** `europe/italy/nord-ovest`. */
  readonly path: string;
  readonly polygons: readonly Polygon[];
  readonly bbox: readonly [number, number, number, number];
  readonly area: number;
}

/** The region a border is built from, and what downloading it costs. */
export interface BuildRegion {
  /** `europe/italy/nord-ovest`: the protocol's `region`. */
  readonly path: string;
  /** Geofabrik's name of it ("Nord-Ovest"), and of what it is in ("Italy"). */
  readonly name: string;
  readonly parentName?: string | undefined;
  /** The extract's size, when Geofabrik said. */
  readonly bytes?: number | undefined;
}

export interface RegionFinderOptions {
  url?: string;
  fetchFn?: typeof fetch;
  now?: () => Temporal.Instant;
  /** How long the index and extract sizes are kept. Default a day. */
  keepFor?: Temporal.Duration;
  /** How long to wait after a failed request. Default 10 minutes. */
  retryAfter?: Temporal.Duration;
  /** Told once per refused or failed request (log `map.geofabrik.refused`). */
  onRefused?: (refusal: GeofabrikRefusal) => void;
}

function bboxOf(
  rings: readonly (readonly Pair[])[],
): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  }
  return [w, s, e, n];
}

function ringArea(ring: readonly Pair[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  }
  return Math.abs(sum) / 2;
}

function inRing(p: Pair, ring: readonly Pair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (
      (yi > p[1]) !== (yj > p[1]) &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    ) inside = !inside;
  }
  return inside;
}

function inPolygons(p: Pair, polygons: readonly Polygon[]): boolean {
  return polygons.some((poly) =>
    poly[0] !== undefined && inRing(p, poly[0]) &&
    !poly.slice(1).some((hole) => inRing(p, hole))
  );
}

function isPair(v: unknown): v is Pair {
  return Array.isArray(v) && typeof v[0] === "number" &&
    typeof v[1] === "number";
}

function polygonsOf(geometry: unknown): Polygon[] {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (g === null || g === undefined || !Array.isArray(g.coordinates)) return [];
  const rings = (poly: unknown): Pair[][] =>
    Array.isArray(poly)
      ? poly.filter(Array.isArray).map((r: unknown[]) => r.filter(isPair))
      : [];
  if (g.type === "Polygon") return [rings(g.coordinates)];
  if (g.type === "MultiPolygon") return g.coordinates.map(rings);
  return [];
}

const PATH = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;

/** The extracts of Geofabrik's index, with their outlines. */
export function extractsOf(index: unknown): Extract[] {
  const features = (index as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: Extract[] = [];
  for (const f of features) {
    const p = (f as { properties?: Record<string, unknown> })?.properties;
    const id = p?.["id"];
    if (typeof id !== "string") continue;
    const pbf = (p?.["urls"] as { pbf?: unknown } | undefined)?.pbf;
    // Geofabrik moved most extracts into a folder of their own name
    // (`europe/netherlands/noord-holland/noord-holland-latest.osm.pbf`).
    // The region is the folder: the pipeline adds the file name to it.
    const path = typeof pbf === "string"
      ? /^https?:\/\/[^/]+\/(.+)-latest\.osm\.pbf$/.exec(pbf)?.[1]
        ?.replace(/(^|\/)([^/]+)\/\2$/, "$1$2")
      : undefined;
    if (path === undefined || !PATH.test(path)) continue;
    const polygons = polygonsOf((f as { geometry?: unknown }).geometry);
    if (polygons.length === 0) continue;
    out.push({
      id,
      name: typeof p?.["name"] === "string" ? p["name"] : id,
      parent: typeof p?.["parent"] === "string" ? p["parent"] : undefined,
      path,
      polygons,
      bbox: bboxOf(polygons.map((poly) => poly[0] ?? [])),
      area: polygons.reduce((sum, poly) => sum + ringArea(poly[0] ?? []), 0),
    });
  }
  return out;
}

/** At most this many corners of the border are tested: enough for a border. */
const SAMPLE = 400;

/**
 * The smallest extract that holds every corner of the border. None holds a
 * border no extract covers (the open sea): `undefined`.
 */
export function smallestContaining(
  extracts: readonly Extract[],
  border: readonly (readonly Pair[])[],
): Extract | undefined {
  const corners = border.flat();
  if (corners.length === 0) return undefined;
  const step = Math.max(1, Math.ceil(corners.length / SAMPLE));
  const sample = corners.filter((_, i) => i % step === 0);
  const [w, s, e, n] = bboxOf(border);
  const candidates = extracts
    .filter((x) =>
      x.bbox[0] <= w && x.bbox[1] <= s && x.bbox[2] >= e && x.bbox[3] >= n
    )
    .sort((a, b) => a.area - b.area);
  return candidates.find((x) =>
    sample.every((p) => inPolygons(p as Pair, x.polygons))
  );
}

/**
 * The outlines of a draft's border: its added areas, or its box when it has
 * no shapes (drafts from before the editor kept them).
 */
export function borderRings(doc: unknown): Pair[][] {
  const border = (doc as { border?: unknown } | null)?.border as
    | {
      bbox?: unknown;
      shapes?: { mode?: unknown; ring?: unknown }[];
    }
    | undefined;
  if (border === undefined) return [];
  const shapes = Array.isArray(border.shapes) ? border.shapes : [];
  const rings = shapes
    .filter((shape) => shape.mode === "add" && Array.isArray(shape.ring))
    .map((shape) => (shape.ring as unknown[]).filter(isPair));
  if (rings.length > 0) return rings;
  const b = border.bbox;
  if (
    Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === "number")
  ) {
    const [w, s, e, n] = b as number[];
    return [[[w!, s!], [e!, s!], [e!, n!], [w!, n!]]];
  }
  return [];
}

/**
 * Finds a border's region in Geofabrik's index. Polite to Geofabrik: the
 * index is read at most once a day (and revalidated with its ETag), one read
 * at a time, and after a failure nothing is asked again for `retryAfter`;
 * each extract's size is asked for (a HEAD) at most once a day.
 */
export class RegionFinder {
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => Temporal.Instant;
  readonly #keepFor: Temporal.Duration;
  readonly #retryAfter: Temporal.Duration;
  readonly #onRefused: ((refusal: GeofabrikRefusal) => void) | undefined;
  #index:
    | {
      readAt: Temporal.Instant;
      etag: string | null;
      lastModified: string | null;
      extracts: Extract[];
      byId: Map<string, Extract>;
    }
    | undefined;
  #reading: Promise<Extract[]> | undefined;
  /** No index read before this, after a failed one. */
  #indexRetryAt: Temporal.Instant | undefined;
  #indexError: unknown;
  readonly #sizes = new Map<
    string,
    { bytes: number | undefined; until: Temporal.Instant }
  >();
  readonly #sizing = new Map<string, Promise<number | undefined>>();

  constructor(options: RegionFinderOptions = {}) {
    this.#url = (options.url ?? GEOFABRIK_URL).replace(/\/+$/, "");
    this.#fetch = options.fetchFn ?? fetch;
    this.#now = options.now ?? (() => Temporal.Now.instant());
    this.#keepFor = options.keepFor ?? Temporal.Duration.from({ hours: 24 });
    this.#retryAfter = options.retryAfter ?? RETRY_AFTER;
    this.#onRefused = options.onRefused;
  }

  #refused(refusal: Omit<GeofabrikRefusal, "host">): void {
    this.#onRefused?.({ host: new URL(this.#url).host, ...refusal });
  }

  #failed(error: unknown): void {
    this.#refused({
      errorName: error instanceof Error ? error.name : "unknown",
      errorMessage: error instanceof Error ? error.message.slice(0, 200) : "",
    });
  }

  async #extracts(): Promise<Extract[]> {
    const known = this.#index;
    const now = this.#now();
    if (
      known !== undefined &&
      Temporal.Instant.compare(now, known.readAt.add(this.#keepFor)) < 0
    ) return known.extracts;
    if (
      this.#indexRetryAt !== undefined &&
      Temporal.Instant.compare(now, this.#indexRetryAt) < 0
    ) {
      // Backing off: serve the old index, or the last error, without a request.
      if (known !== undefined) return known.extracts;
      throw this.#indexError;
    }
    if (this.#reading === undefined) {
      // Cleared only once it has settled, and after it is stored here: a read
      // that fails at once (a `fetch` that throws) must not stay in `#reading`
      // and fail every later call.
      const reading = this.#read().finally(() => {
        this.#reading = undefined;
      });
      this.#reading = reading;
    }
    return await this.#reading;
  }

  /**
   * Reads the index, asking only for a change when one is held (`ETag`). When
   * Geofabrik cannot be reached and an older index is held, the older one is
   * used; either way the next read waits for `retryAfter`.
   */
  async #read(): Promise<Extract[]> {
    const old = this.#index;
    try {
      const headers: Record<string, string> = { "user-agent": USER_AGENT };
      if (old?.etag) headers["if-none-match"] = old.etag;
      else if (old?.lastModified) {
        headers["if-modified-since"] = old.lastModified;
      }
      let response: Response;
      try {
        response = await this.#fetch(`${this.#url}/index-v1.json`, {
          headers,
        });
      } catch (error) {
        this.#failed(error);
        throw error;
      }
      if (response.status === 304 && old !== undefined) {
        await response.body?.cancel();
        old.readAt = this.#now();
        this.#indexRetryAt = undefined;
        return old.extracts;
      }
      if (!response.ok) {
        await response.body?.cancel();
        if (REFUSING.has(response.status)) {
          this.#refused({ status: response.status });
        }
        throw new Error(`geofabrik index: ${response.status}`);
      }
      const extracts = extractsOf(await response.json());
      this.#index = {
        readAt: this.#now(),
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        extracts,
        byId: new Map(extracts.map((x) => [x.id, x])),
      };
      this.#indexRetryAt = undefined;
      return extracts;
    } catch (error) {
      this.#indexRetryAt = this.#now().add(this.#retryAfter);
      this.#indexError = error;
      if (old === undefined) throw error;
      return old.extracts;
    }
  }

  /**
   * The extract's size from Geofabrik, by a HEAD of it. Kept for a day (and a
   * failure for `retryAfter`); one HEAD at a time per extract.
   */
  #bytes(path: string): Promise<number | undefined> {
    const kept = this.#sizes.get(path);
    if (
      kept !== undefined &&
      Temporal.Instant.compare(this.#now(), kept.until) < 0
    ) return Promise.resolve(kept.bytes);
    let pending = this.#sizing.get(path);
    if (pending === undefined) {
      pending = this.#head(path).finally(() => this.#sizing.delete(path));
      this.#sizing.set(path, pending);
    }
    return pending;
  }

  async #head(path: string): Promise<number | undefined> {
    let bytes: number | undefined;
    let ok = false;
    try {
      const response = await this.#fetch(
        `${this.#url}/${path}-latest.osm.pbf`,
        { method: "HEAD", headers: { "user-agent": USER_AGENT } },
      );
      await response.body?.cancel();
      const length = Number(response.headers.get("content-length"));
      ok = response.ok;
      bytes = ok && Number.isFinite(length) && length > 0 ? length : undefined;
      if (REFUSING.has(response.status)) {
        this.#refused({ status: response.status });
      }
    } catch (error) {
      this.#failed(error);
    }
    this.#sizes.set(path, {
      bytes,
      until: this.#now().add(ok ? this.#keepFor : this.#retryAfter),
    });
    return bytes;
  }

  /**
   * The region of a border (its areas' outlines, open or closed rings). Throws
   * when the index cannot be read; `undefined` when no extract holds it.
   */
  async regionFor(
    border: readonly (readonly Pair[])[],
  ): Promise<BuildRegion | undefined> {
    const extracts = await this.#extracts();
    const found = smallestContaining(extracts, border);
    if (found === undefined) return undefined;
    const parent = found.parent === undefined
      ? undefined
      : this.#index?.byId.get(found.parent);
    const bytes = await this.#bytes(found.path);
    return {
      path: found.path,
      name: found.name,
      ...(parent === undefined ? {} : { parentName: parent.name }),
      ...(bytes === undefined ? {} : { bytes }),
    };
  }
}

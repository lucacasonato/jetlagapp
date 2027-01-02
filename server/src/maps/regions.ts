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

/** How long a held index is kept after a failed read of a new one. */
const RETRY_AFTER = Temporal.Duration.from({ minutes: 5 });

/** Names the app, as Geofabrik asks of automated clients. */
const USER_AGENT =
  "JetLagHideAndSeek-MapEditor/1.0 (server-side region lookup)";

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
  /** How long the index is kept. Default a day. */
  keepFor?: Temporal.Duration;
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

/** Finds a border's region in Geofabrik's index, read once a day. */
export class RegionFinder {
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => Temporal.Instant;
  readonly #keepFor: Temporal.Duration;
  #index:
    | {
      readAt: Temporal.Instant;
      extracts: Extract[];
      byId: Map<string, Extract>;
    }
    | undefined;
  #reading: Promise<Extract[]> | undefined;
  readonly #sizes = new Map<string, number | undefined>();

  constructor(options: RegionFinderOptions = {}) {
    this.#url = (options.url ?? GEOFABRIK_URL).replace(/\/+$/, "");
    this.#fetch = options.fetchFn ?? fetch;
    this.#now = options.now ?? (() => Temporal.Now.instant());
    this.#keepFor = options.keepFor ?? Temporal.Duration.from({ hours: 24 });
  }

  async #extracts(): Promise<Extract[]> {
    const known = this.#index;
    if (
      known !== undefined &&
      Temporal.Instant.compare(this.#now(), known.readAt.add(this.#keepFor)) <
        0
    ) return known.extracts;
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
   * Reads the index. When Geofabrik cannot be reached and an older index is
   * held, the older one is used and the next read is tried after
   * `RETRY_AFTER`, so an outage does not stop builds or hit Geofabrik on every
   * call.
   */
  async #read(): Promise<Extract[]> {
    try {
      const response = await this.#fetch(`${this.#url}/index-v1.json`, {
        headers: { "user-agent": USER_AGENT },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`geofabrik index: ${response.status}`);
      }
      const extracts = extractsOf(await response.json());
      this.#index = {
        readAt: this.#now(),
        extracts,
        byId: new Map(extracts.map((x) => [x.id, x])),
      };
      return extracts;
    } catch (error) {
      const old = this.#index;
      if (old === undefined) throw error;
      old.readAt = this.#now().add(RETRY_AFTER).subtract(this.#keepFor);
      return old.extracts;
    }
  }

  /** The extract's size from Geofabrik, by a HEAD of it; kept. */
  async #bytes(path: string): Promise<number | undefined> {
    if (this.#sizes.has(path)) return this.#sizes.get(path);
    let bytes: number | undefined;
    try {
      const response = await this.#fetch(
        `${this.#url}/${path}-latest.osm.pbf`,
        { method: "HEAD", headers: { "user-agent": USER_AGENT } },
      );
      await response.body?.cancel();
      const length = Number(response.headers.get("content-length"));
      bytes = response.ok && Number.isFinite(length) && length > 0
        ? length
        : undefined;
    } catch {
      return undefined;
    }
    this.#sizes.set(path, bytes);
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

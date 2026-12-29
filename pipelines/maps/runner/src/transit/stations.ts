// Stop to station merge and author overrides (02 §1.6).
import { createHash } from "node:crypto";
import type { TransitOverrides } from "@jetlag/maps-protocol";
import { distanceM, mortonKey, PointGrid } from "./geo.ts";
import { maskOf } from "./modes.ts";
import { nameSimilarity, normalizeName } from "./names.ts";
import type { Candidate, SourceData } from "./types.ts";

/** Same name, closer than this: one station. Between this and `NAME_REVIEW_M`: ask the author. */
const NAME_MERGE_M = 100;
const NAME_REVIEW_M = 150;
/** Any two stops closer than this are one station if their names are alike. */
const NEAR_M = 40;
/** Names less alike than this are not merged silently. */
const SIMILAR = 0.8;
/** A GTFS stop and an OSM element that share an id are the same stop within this distance. */
const XREF_M = 500;

export interface StationDraft {
  id: string;
  name: string;
  lon: number;
  lat: number;
  /** Bitmask over `TRANSIT_MODES`. */
  modes: number;
  tz: string;
  /** Candidate refs, sorted. */
  members: string[];
  /** The member whose ref names the station in the id. */
  anchor: string;
}

/** A decision the pipeline did not take for the author (02 §1.10). */
export interface ReviewItem {
  /** `merge`: two stations may be one. `name`: the sources name one station differently. */
  kind: "merge" | "name";
  /** Anchor refs of the two stations, or of the sources of the two names. */
  refs: [string, string];
  distanceM?: number;
  similarity?: number;
  names?: [string, string];
}

/** An author decision that names something the build no longer has. */
export interface Orphan {
  kind: "station" | "merge" | "split" | "keepSeparate" | "line";
  ref: string;
}

export interface StationResult {
  /** Final order: spatially coherent (Z-order), then by anchor. */
  stations: StationDraft[];
  /** Candidate ref to index in `stations`. Removed and unnamed stops are absent. */
  stationOf: Map<string, number>;
  reviewQueue: ReviewItem[];
  orphans: Orphan[];
  /** Groups left out because no member has a name. */
  unnamed: number;
  /** Stations the border or an exclusion zone took out (02 §1.4). */
  dropped: {
    /** Outside the drawn border, or in one of its cut-outs. */
    outside: number;
    /** Ids of the stations inside an exclusion zone. */
    excluded: string[];
  };
}

export function stationIdOf(anchorRef: string, length = 12): string {
  return `st_${
    createHash("sha256").update(anchorRef).digest("hex").slice(0, length)
  }`;
}

class UnionFind {
  readonly #parent: number[];
  constructor(n: number) {
    this.#parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.#parent[i] !== i) {
      this.#parent[i] = this.#parent[this.#parent[i]!]!;
      i = this.#parent[i]!;
    }
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    // The lower index stays the root, so results don't depend on call order.
    if (ra < rb) this.#parent[rb] = ra;
    else if (rb < ra) this.#parent[ra] = rb;
  }
}

const better = (a: Candidate, b: Candidate) =>
  b.rank - a.rank || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

export function mergeStations(
  sources: readonly SourceData[],
  overrides: TransitOverrides,
  options: {
    bbox: readonly [number, number, number, number];
    primaryTimeZone: string;
    /**
     * Where a station lies relative to the drawn border and the exclusion
     * zones. Checked after the author's moves, so a moved station counts where
     * it ends up.
     */
    place?: (lon: number, lat: number) => "in" | "outside" | "excluded";
  },
): StationResult {
  // Candidates in a fixed order: sources as given, manual stations last.
  const candidates: Candidate[] = [];
  const index = new Map<string, number>();
  const push = (c: Candidate) => {
    if (index.has(c.ref)) return;
    index.set(c.ref, candidates.length);
    candidates.push(c);
  };
  for (const source of sources) source.candidates.forEach(push);
  for (const m of overrides.added) {
    push({
      ref: `manual:${m.id}`,
      source: "manual",
      rank: 3,
      name: m.name,
      lon: m.lon,
      lat: m.lat,
      modes: maskOf(m.modes),
      railStation: false,
      xrefs: [],
      tz: options.primaryTimeZone,
    });
  }
  const n = candidates.length;

  // A decision may name a station by the id an earlier build gave it.
  const byStationId = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    byStationId.set(stationIdOf(candidates[i]!.ref), i);
  }
  const resolve = (ref: string): number | null =>
    index.get(ref) ?? byStationId.get(ref) ?? null;

  const orphans: Orphan[] = [];
  const uf = new UnionFind(n);

  const detached = new Set<number>();
  for (const { ref } of overrides.splits) {
    const i = resolve(ref);
    if (i === null) orphans.push({ kind: "split", ref });
    else detached.add(i);
  }
  const keepApart = new Set<string>();
  const pairKey = (a: number, b: number) => a < b ? `${a}|${b}` : `${b}|${a}`;
  const keepPairs: [number, number][] = [];
  for (const { refs } of overrides.keepSeparate) {
    const a = resolve(refs[0]);
    const b = resolve(refs[1]);
    if (a === null || b === null) {
      for (const ref of refs) {
        if (resolve(ref) === null) orphans.push({ kind: "keepSeparate", ref });
      }
    } else {
      keepApart.add(pairKey(a, b));
      keepPairs.push([a, b]);
    }
  }
  const free = (i: number) => !detached.has(i);
  const joinable = (a: number, b: number) =>
    free(a) && free(b) && !keepApart.has(pairKey(a, b));

  // 1. What the sources say: GTFS parent stations, OSM stop areas.
  for (const source of sources) {
    for (const group of source.groups) {
      const members = group.map((ref) => index.get(ref)).filter((
        i,
      ): i is number => i !== undefined);
      for (let k = 1; k < members.length; k++) {
        if (joinable(members[0]!, members[k]!)) {
          uf.union(members[0]!, members[k]!);
        }
      }
    }
  }

  // 2. Shared ids across sources (UIC, IFOPT, GTFS stop id).
  const byXref = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    for (const x of candidates[i]!.xrefs) {
      const list = byXref.get(x);
      if (list) list.push(i);
      else byXref.set(x, [i]);
    }
  }
  for (const list of byXref.values()) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const ca = candidates[list[a]!]!;
        const cb = candidates[list[b]!]!;
        if (ca.source === cb.source) continue;
        if (
          distanceM(ca.lon, ca.lat, cb.lon, cb.lat) <= XREF_M &&
          joinable(list[a]!, list[b]!)
        ) uf.union(list[a]!, list[b]!);
      }
    }
  }

  // 3. Names and distance.
  const grid = new PointGrid(
    candidates.map((c) => c.lon),
    candidates.map((c) => c.lat),
    NAME_REVIEW_M,
  );
  const doubts: { a: number; b: number; d: number; sim: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = candidates[i]!;
    if (a.source === "manual") continue;
    for (const j of grid.near(a.lon, a.lat, NAME_REVIEW_M)) {
      const b = candidates[j]!;
      if (j <= i || b.source === "manual" || !joinable(i, j)) continue;
      if (uf.find(i) === uf.find(j)) continue;
      const na = normalizeName(a.name);
      const nb = normalizeName(b.name);
      // Two railway stations with different names are two stations.
      if (a.railStation && b.railStation && na !== nb) continue;
      const d = distanceM(a.lon, a.lat, b.lon, b.lat);
      const sim = nameSimilarity(a.name, b.name);
      const unnamed = na === "" || nb === "";
      if (d <= NEAR_M) {
        if (sim >= SIMILAR) uf.union(i, j);
        else doubts.push({ a: i, b: j, d, sim });
      } else if (!unnamed && na === nb) {
        if (d <= NAME_MERGE_M) uf.union(i, j);
        else doubts.push({ a: i, b: j, d, sim });
      }
    }
  }

  // 4. The author's merges.
  for (const { refs } of overrides.merges) {
    const found: number[] = [];
    for (const ref of refs) {
      const i = resolve(ref);
      if (i === null) orphans.push({ kind: "merge", ref });
      else found.push(i);
    }
    for (let k = 1; k < found.length; k++) uf.union(found[0]!, found[k]!);
  }

  // Groups, in the order of their lowest candidate.
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }

  interface Draft extends StationDraft {
    removed: boolean;
    renamed: boolean;
  }
  const drafts = new Map<number, Draft>();
  const review: ReviewItem[] = [];
  let unnamed = 0;
  for (const [root, members] of groups) {
    const cands = members.map((i) => candidates[i]!).sort(better);
    const anchor = cands[0]!;
    const point = anchor.rank >= 2 ? anchor : {
      lon: cands.reduce((s, c) => s + c.lon, 0) / cands.length,
      lat: cands.reduce((s, c) => s + c.lat, 0) / cands.length,
    };
    const named = (source: Candidate["source"]) =>
      cands.find((c) => c.source === source && c.name !== "");
    const osmName = named("osm");
    const gtfsName = named("gtfs");
    // A name the author typed for a manual stop is as good as a rename.
    const chosen = named("manual") ?? osmName ?? gtfsName;
    if (!chosen) {
      unnamed++;
      continue;
    }
    drafts.set(root, {
      id: "",
      name: chosen.name,
      lon: point.lon,
      lat: point.lat,
      modes: cands.reduce((m, c) => m | c.modes, 0),
      tz: cands.find((c) => c.tz !== null)?.tz ?? options.primaryTimeZone,
      members: cands.map((c) => c.ref).sort(),
      anchor: anchor.ref,
      removed: false,
      renamed: false,
    });
    if (
      osmName && gtfsName &&
      normalizeName(osmName.name) !== normalizeName(gtfsName.name)
    ) {
      review.push({
        kind: "name",
        refs: [osmName.ref, gtfsName.ref],
        names: [osmName.name, gtfsName.name],
        similarity: nameSimilarity(osmName.name, gtfsName.name),
      });
    }
  }

  // Doubtful merges: one item per pair of stations, unless the author has answered.
  const answered = new Set(
    keepPairs.map(([a, b]) => pairKey(uf.find(a), uf.find(b))),
  );
  const asked = new Set<string>();
  for (const { a, b, d, sim } of doubts) {
    const ra = uf.find(a);
    const rb = uf.find(b);
    const key = pairKey(ra, rb);
    if (ra === rb || answered.has(key) || asked.has(key)) continue;
    asked.add(key);
    const da = drafts.get(ra);
    const db = drafts.get(rb);
    if (!da || !db) continue;
    review.push({
      kind: "merge",
      refs: da.anchor < db.anchor
        ? [da.anchor, db.anchor]
        : [db.anchor, da.anchor],
      distanceM: Math.round(d),
      similarity: Math.round(sim * 100) / 100,
    });
  }

  // 5. The author's edits to single stations.
  for (const edit of overrides.stations) {
    const i = resolve(edit.ref);
    const draft = i === null ? undefined : drafts.get(uf.find(i));
    if (!draft) {
      orphans.push({ kind: "station", ref: edit.ref });
      continue;
    }
    if (edit.rename !== undefined) {
      draft.name = edit.rename;
      draft.renamed = true;
    }
    if (edit.move) {
      draft.lon = edit.move.lon;
      draft.lat = edit.move.lat;
    }
    if (edit.remove) draft.removed = true;
  }

  // 6. The border and the exclusion zones: a station outside the border, or
  //    inside an exclusion zone, is not a valid station (02 §1.4).
  const dropped = { outside: 0, excluded: [] as string[] };
  if (options.place) {
    for (const d of drafts.values()) {
      if (d.removed) continue;
      const place = options.place(d.lon, d.lat);
      if (place === "in") continue;
      d.removed = true;
      if (place === "outside") dropped.outside++;
      else dropped.excluded.push(stationIdOf(d.anchor));
    }
    dropped.excluded.sort();
  }

  const kept = [...drafts.values()].filter((d) => !d.removed);
  kept.sort((a, b) =>
    mortonKey(a.lon, a.lat, options.bbox) -
      mortonKey(b.lon, b.lat, options.bbox) ||
    (a.anchor < b.anchor ? -1 : a.anchor > b.anchor ? 1 : 0)
  );
  const used = new Set<string>();
  for (const d of kept) {
    let length = 12;
    let id = stationIdOf(d.anchor, length);
    while (used.has(id)) id = stationIdOf(d.anchor, ++length);
    used.add(id);
    d.id = id;
  }

  const stationOf = new Map<string, number>();
  kept.forEach((d, k) => {
    for (const ref of d.members) stationOf.set(ref, k);
  });
  // A name conflict the author settled by renaming is not a question any more.
  const renamedAnchors = new Set(
    kept.filter((d) => d.renamed).flatMap((d) => d.members),
  );
  const reviewQueue = review
    .filter((item) =>
      item.kind === "merge" || !renamedAnchors.has(item.refs[0])
    )
    .sort((a, b) =>
      a.kind === b.kind
        ? (a.refs.join("|") < b.refs.join("|") ? -1 : 1)
        : a.kind < b.kind
        ? -1
        : 1
    );

  return {
    stations: kept.map(({ removed: _r, renamed: _n, ...draft }) => draft),
    stationOf,
    reviewQueue,
    orphans,
    unnamed,
    dropped,
  };
}

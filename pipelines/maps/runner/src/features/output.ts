// What the feature step contributes to the build outputs: bundle tables and
// the candidates file for the curation tools.
import {
  artifactKey,
  canonicalJson,
  type CategoryKey,
  degToE6,
  deltaEncode,
  e6ToDeg,
  type FeatureTable,
  sha256Hex,
  type SourceSnapshot,
} from "@jetlag/geo/format";
import {
  CANDIDATES_FORMAT,
  CANDIDATES_FORMAT_VERSION,
  type CandidatesFile,
  type OrphanedDecision,
  type SignalSources,
} from "@jetlag/maps-protocol";
import type { BuiltCandidate, CategoryResult } from "./candidates.ts";
import { compareIds } from "./candidates.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import type { FeatureStepResult } from "./step.ts";
import type { CoastReviewSegment, WaterReviewItem } from "../physical/mod.ts";
import { PointGrid } from "../transit/geo.ts";
import type { StationService } from "../transit/services.ts";
import type { Orphan, ReviewItem, StationDraft } from "../transit/stations.ts";

/** Interned strings of the bundle. Index 0 is added by the caller if it wants "". */
export class StringTable {
  readonly list: string[] = [];
  readonly #index = new Map<string, number>();
  add(s: string): number {
    let i = this.#index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.#index.set(s, i);
    }
    return i;
  }
}

export interface BundleFeatures {
  strings: string[];
  divisions: {
    level: 1 | 2 | 3 | 4;
    applicable: boolean;
    name: number;
    coveragePct: number;
  }[];
  categories: Map<
    FeatureCategoryKey,
    {
      enabled: boolean;
      options: Record<string, boolean | number>;
      features?: FeatureTable;
    }
  >;
  /** Included features per category. */
  featureCounts: Partial<Record<CategoryKey, number>>;
}

/**
 * Included features in a stable, spatially coherent order: 0.02 degree bands
 * of latitude, then longitude, then id. Neighbours are close in the table, so
 * the delta-encoded columns stay small.
 */
export function bundleOrder(a: BuiltCandidate, b: BuiltCandidate): number {
  return Math.floor(a.latE6 / 20_000) - Math.floor(b.latE6 / 20_000) ||
    a.lonE6 - b.lonE6 || compareIds(a.id, b.id);
}

function featureTable(
  included: readonly BuiltCandidate[],
  strings: StringTable,
): FeatureTable {
  const rows = [...included].sort(bundleOrder);
  return {
    id: rows.map((c) => c.id),
    name: rows.map((c) => c.name === undefined ? -1 : strings.add(c.name)),
    lonE6: deltaEncode(rows.map((c) => c.lonE6)),
    latE6: deltaEncode(rows.map((c) => c.latE6)),
    openingHours: rows.map((c) =>
      c.openingHours === undefined ? -1 : strings.add(c.openingHours)
    ),
    tz: rows.map(() => -1),
    // The primary source ref is the feature id.
    provenance: rows.map((c) => strings.add(c.id)),
  };
}

export function bundleFeatures(result: FeatureStepResult): BundleFeatures {
  const strings = new StringTable();
  const categories: BundleFeatures["categories"] = new Map();
  const featureCounts: BundleFeatures["featureCounts"] = {};
  for (const r of result.categories) {
    const included = r.candidates.filter((c) => c.status === "included");
    featureCounts[r.key] = included.length;
    categories.set(r.key, {
      enabled: r.enabled,
      options: r.options,
      // Line categories keep their geometry in a layer file.
      ...(r.key === "high_speed_line"
        ? {}
        : { features: featureTable(included, strings) }),
    });
  }
  return {
    strings: strings.list,
    divisions: result.divisions.map((d) => ({
      level: d.level,
      applicable: d.applicable,
      name: d.name === undefined ? -1 : strings.add(d.name),
      coveragePct: d.coveragePct,
    })),
    categories,
    featureCounts,
  };
}

// ---- Candidates file for the curation tools (MAP-06b) ----
// The schema lives in the protocol package, where the api reads it.

export { CANDIDATES_FORMAT, CANDIDATES_FORMAT_VERSION };

/** A candidate's impact counts the stations within this distance (02 §1.10). */
export const IMPACT_RADIUS_M = 1_000;

/**
 * What the author still has to decide besides the point categories above
 * (02 §1.10): the station merge and name questions of the transit layer, and
 * the physical layers' doubtful segments. One list per kind, newest build only.
 */
export interface ReviewQueues {
  transit: ReviewItem[];
  coastline: CoastReviewSegment[];
  bodyOfWater: WaterReviewItem[];
}

/** What the file needs from the other steps of the build. */
export interface CandidatesContext {
  review?: ReviewQueues;
  stations?: readonly StationDraft[];
  /** What serves each of `stations`, in the same order. */
  services?: readonly StationService[];
  transitOrphans?: readonly Orphan[];
  /** Decisions on coastline and water items that this build does not have. */
  physicalOrphans?: readonly OrphanedDecision[];
  snapshot: SourceSnapshot;
  signals?: SignalSources | undefined;
}

function countsOf(r: CategoryResult): Record<string, number> {
  const counts: Record<string, number> = {
    included: 0,
    queue: 0,
    suggestion: 0,
    rejected: 0,
    outside_border: 0,
  };
  for (const c of r.candidates) counts[c.status]!++;
  return counts;
}

/**
 * Sets `impact` on the candidates that wait for a decision: the number of
 * stations within `IMPACT_RADIUS_M`, because those are the answers a wrong
 * feature can change. Sorting by it puts the items that matter first.
 */
function withImpact(
  candidates: readonly BuiltCandidate[],
  stations: readonly StationDraft[],
): BuiltCandidate[] {
  const grid = new PointGrid(
    stations.map((s) => s.lon),
    stations.map((s) => s.lat),
    IMPACT_RADIUS_M,
  );
  return candidates.map((c) =>
    c.status === "queue" || c.status === "suggestion"
      ? {
        ...c,
        impact: grid.near(e6ToDeg(c.lonE6), e6ToDeg(c.latE6), IMPACT_RADIUS_M)
          .length,
      }
      : c
  );
}

export function candidatesFile(
  result: FeatureStepResult,
  mapVersionId: string,
  context: CandidatesContext,
): CandidatesFile {
  const stations = context.stations ?? [];
  const review = context.review ??
    { transit: [], coastline: [], bodyOfWater: [] };
  return {
    format: CANDIDATES_FORMAT,
    formatVersion: CANDIDATES_FORMAT_VERSION,
    mapVersionId,
    ...(result.country === undefined ? {} : { country: result.country }),
    genericAdminDefaults: result.genericAdminDefaults,
    divisions: result.divisions,
    sourceSnapshot: {
      osmReplicationAt: context.snapshot.osmReplicationAt,
      ...(context.snapshot.overtureRelease === undefined
        ? {}
        : { overtureRelease: context.snapshot.overtureRelease }),
      ...(context.snapshot.wikidataDumpAt === undefined
        ? {}
        : { wikidataDumpAt: context.snapshot.wikidataDumpAt }),
      ...(context.signals?.ourAirportsDate === undefined
        ? {}
        : { ourAirportsDate: context.signals.ourAirportsDate }),
    },
    review,
    stations: stations.map((s, i) => {
      const service = context.services?.[i];
      return {
        id: s.id,
        name: s.name,
        lonE6: degToE6(s.lon),
        latE6: degToE6(s.lat),
        members: s.members,
        anchor: s.anchor,
        ...(service === undefined ? {} : { lines: service.lines }),
        ...(service?.departuresPerDay === undefined
          ? {}
          : { departuresPerDay: service.departuresPerDay }),
      };
    }),
    orphans: {
      features: [...result.orphans, ...(context.physicalOrphans ?? [])],
      transit: [...(context.transitOrphans ?? [])],
    },
    categories: Object.fromEntries(
      result.categories.map((r) => [r.key, {
        enabled: r.enabled,
        options: r.options,
        counts: countsOf(r),
        overCap: r.overCap,
        candidates: withImpact(r.candidates, stations),
      }]),
    ),
  };
}

/** Candidates still to review: queue entries of the enabled categories. */
export function queueSize(result: FeatureStepResult): number {
  return result.categories.reduce(
    (n, r) => n + r.candidates.filter((c) => c.status === "queue").length,
    0,
  );
}

export async function encodeCandidates(
  file: CandidatesFile,
  gzip: (bytes: Uint8Array) => Promise<Uint8Array>,
): Promise<{ path: string; sha256: string; bytes: number; data: Uint8Array }> {
  const data = await gzip(new TextEncoder().encode(canonicalJson(file)));
  const sha256 = await sha256Hex(data);
  return {
    data,
    sha256,
    bytes: data.byteLength,
    path: artifactKey(file.mapVersionId, sha256, "candidates.json.gz"),
  };
}

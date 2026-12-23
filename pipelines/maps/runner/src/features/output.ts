// What the feature step contributes to the build outputs: bundle tables and
// the candidates file for the curation tools.
import {
  artifactKey,
  canonicalJson,
  type CategoryKey,
  deltaEncode,
  type FeatureTable,
  sha256Hex,
} from "@jetlag/geo/format";
import type { BuiltCandidate, CategoryResult } from "./candidates.ts";
import { compareIds } from "./candidates.ts";
import type { FeatureCategoryKey } from "./categories.ts";
import type { DivisionReport, FeatureStepResult } from "./step.ts";
import type { CoastReviewSegment, WaterReviewItem } from "../physical/mod.ts";
import type { ReviewItem } from "../transit/stations.ts";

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

export const CANDIDATES_FORMAT = "jetlag.map-candidates";
export const CANDIDATES_FORMAT_VERSION = 1;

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

export interface CandidatesFile {
  format: typeof CANDIDATES_FORMAT;
  formatVersion: typeof CANDIDATES_FORMAT_VERSION;
  mapVersionId: string;
  /** ISO 3166-1 alpha-2 of the border centre. Absent when no country boundary was found. */
  country?: string;
  /** The author has not set a level and the country is not in the defaults table. */
  genericAdminDefaults: boolean;
  divisions: DivisionReport[];
  review: ReviewQueues;
  categories: Record<
    string,
    {
      enabled: boolean;
      options: Record<string, boolean | number>;
      /** Candidates per status. */
      counts: Record<string, number>;
      /** Included candidates over the per-category cap, moved to suggestions. */
      overCap: number;
      candidates: BuiltCandidate[];
    }
  >;
}

function countsOf(r: CategoryResult): Record<string, number> {
  const counts: Record<string, number> = {
    included: 0,
    queue: 0,
    suggestion: 0,
    outside_border: 0,
  };
  for (const c of r.candidates) counts[c.status]!++;
  return counts;
}

export function candidatesFile(
  result: FeatureStepResult,
  mapVersionId: string,
  review: ReviewQueues = { transit: [], coastline: [], bodyOfWater: [] },
): CandidatesFile {
  return {
    format: CANDIDATES_FORMAT,
    formatVersion: CANDIDATES_FORMAT_VERSION,
    mapVersionId,
    ...(result.country === undefined ? {} : { country: result.country }),
    genericAdminDefaults: result.genericAdminDefaults,
    divisions: result.divisions,
    review,
    categories: Object.fromEntries(
      result.categories.map((r) => [r.key, {
        enabled: r.enabled,
        options: r.options,
        counts: countsOf(r),
        overCap: r.overCap,
        candidates: r.candidates,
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

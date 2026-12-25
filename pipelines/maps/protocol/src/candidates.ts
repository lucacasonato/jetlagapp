// The candidates file of a build (`maps/pm/{id}/{sha}.candidates.json.gz`):
// what the curation tools read (02 §1.10). The pipeline writes it, the api
// reads it. Players never load it.
import { z } from "zod";
import { CATEGORY_KEYS, InstantString } from "@jetlag/geo/format";
import { CurationDecision, OrphanedDecision } from "./curation.ts";

export const CANDIDATES_FORMAT = "jetlag.map-candidates";
export const CANDIDATES_FORMAT_VERSION = 2;

export const CANDIDATE_STATUSES = [
  "included",
  "queue",
  "suggestion",
  "rejected",
  "outside_border",
] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export const CANDIDATE_SOURCE_KINDS = [
  "osm",
  "wikidata",
  "overture",
  "ourairports",
  "manual",
] as const;

const Category = z.enum(CATEGORY_KEYS);
const Confidence = z.enum(["high", "medium", "low"]);

export const CandidateSource = z.object({
  kind: z.enum(CANDIDATE_SOURCE_KINDS),
  ref: z.string().min(1),
});
export type CandidateSource = z.infer<typeof CandidateSource>;

export const CandidateRecord = z.object({
  /** Stable: the primary source ref, or `manual:{id}`. */
  id: z.string().min(1),
  category: Category,
  name: z.string().optional(),
  lonE6: z.int(),
  latE6: z.int(),
  confidence: Confidence,
  /** Signal codes; the editor renders `map.signal.<code>`. */
  signals: z.array(z.string()),
  suggestReject: z.boolean(),
  status: z.enum(CANDIDATE_STATUSES),
  sources: z.array(CandidateSource),
  openingHours: z.string().optional(),
  areaHa: z.number().optional(),
  mergeWith: z.array(z.string()).optional(),
  wikidataSitelinks: z.int().optional(),
  osmTag: z.string().optional(),
  /** Packed E6 coordinates of the way, for line categories. */
  path: z.array(z.int()).optional(),
  /** Stations within the impact radius: how many answers this may decide. */
  impact: z.int().min(0).optional(),
  /** Why an included feature is in the game: a rule of the pipeline or an author decision. */
  selectedBy: z.union([
    z.object({ ruleId: z.string() }),
    z.object({ decisionId: z.string() }),
  ]).optional(),
  /** Decisions that were applied to the feature, oldest first. */
  decisions: z.array(CurationDecision).optional(),
  /** Candidates an author merge absorbed. Their sources are in `sources`. */
  mergedFrom: z.array(z.string()).optional(),
});
export type CandidateRecord = z.infer<typeof CandidateRecord>;

export const TransitReviewItem = z.object({
  kind: z.enum(["merge", "name"]),
  refs: z.tuple([z.string(), z.string()]),
  distanceM: z.number().optional(),
  similarity: z.number().optional(),
  names: z.tuple([z.string(), z.string()]).optional(),
});
export type TransitReviewItem = z.infer<typeof TransitReviewItem>;

export const CoastReviewItem = z.object({
  id: z.string(),
  included: z.boolean(),
  lengthM: z.number(),
  widthRangeM: z.tuple([z.number(), z.number()]),
  geometry: z.object({
    type: z.literal("LineString"),
    coordinates: z.array(z.tuple([z.number(), z.number()])),
  }),
  /** The author's accept, reject and restore decisions the build applied, oldest first. */
  decisions: z.array(CurationDecision).optional(),
});

export const WaterReviewItem = z.object({
  id: z.string(),
  ref: z.string(),
  name: z.string().optional(),
  areaM2: z.number(),
  lonE6: z.int(),
  latE6: z.int(),
  confidence: z.literal("medium"),
  signals: z.array(z.string()),
  /** The author's accept, reject and restore decisions the build applied, oldest first. */
  decisions: z.array(CurationDecision).optional(),
});

export const StationRecord = z.object({
  id: z.string(),
  name: z.string(),
  lonE6: z.int(),
  latE6: z.int(),
  /** Source refs of the stops the station was made of. */
  members: z.array(z.string()),
  /** The member that names the station in its id. */
  anchor: z.string(),
  /** Route refs of every line that stops here (`osm:r123`, `gtfs:{feed}:route:{id}`). */
  lines: z.array(z.string()).optional(),
  /**
   * Departures on the busiest weekday, from the feeds' trip counts. Absent
   * when no feed has a schedule for the station (OSM lines have none).
   */
  departuresPerDay: z.number().min(0).optional(),
});
export type StationRecord = z.infer<typeof StationRecord>;

/** The source versions behind the refs of the file. */
export const CandidateSnapshot = z.object({
  osmReplicationAt: InstantString,
  overtureRelease: z.string().optional(),
  wikidataDumpAt: InstantString.optional(),
  ourAirportsDate: z.string().optional(),
});

export const CategoryCandidates = z.object({
  enabled: z.boolean(),
  options: z.record(z.string(), z.union([z.boolean(), z.number()])),
  /** Candidates per status. */
  counts: z.record(z.string(), z.int().min(0)),
  /** Included candidates over the per-category cap, moved to suggestions. */
  overCap: z.int().min(0),
  candidates: z.array(CandidateRecord),
});

export const CandidatesFile = z.object({
  format: z.literal(CANDIDATES_FORMAT),
  formatVersion: z.literal(CANDIDATES_FORMAT_VERSION),
  mapVersionId: z.string(),
  country: z.string().optional(),
  genericAdminDefaults: z.boolean(),
  divisions: z.array(z.object({
    level: z.int().min(1).max(4),
    applicable: z.boolean(),
    name: z.string().optional(),
    coveragePct: z.number(),
    count: z.int().min(0),
    fromDefault: z.boolean(),
  })),
  sourceSnapshot: CandidateSnapshot,
  review: z.object({
    transit: z.array(TransitReviewItem),
    coastline: z.array(CoastReviewItem),
    bodyOfWater: z.array(WaterReviewItem),
  }),
  stations: z.array(StationRecord),
  /** Decisions that matched nothing in this build. */
  orphans: z.object({
    features: z.array(OrphanedDecision),
    /** Transit decisions: the ref of the station, stop, line or pair that is gone. */
    transit: z.array(z.object({ kind: z.string(), ref: z.string() })),
  }),
  categories: z.record(z.string(), CategoryCandidates),
});
export type CandidatesFile = z.infer<typeof CandidatesFile>;

// Author decisions on features (02 §1.10) as build inputs. They are part of
// the frozen draft, so they are part of the input hash, and every build
// applies them again to the candidates it finds. They are keyed by stable
// source refs (`osm:n123`, `wikidata:Q42`), never by positions. A decision
// whose target is gone is reported (`ORPHANED_DECISIONS`) and has no effect.
import { z } from "zod";
import { POINT_CATEGORY_KEYS } from "@jetlag/geo/format";
import { DecisionId, DecisionStamp } from "./stamp.ts";
import { SourceRef } from "./transit.ts";

export { DecisionId, DecisionStamp, ReasonCode } from "./stamp.ts";

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

/** Categories whose features are candidates: the point categories and the high-speed lines. */
export const FEATURE_CATEGORY_KEYS = [
  "high_speed_line",
  ...POINT_CATEGORY_KEYS,
] as const;
/**
 * Categories whose doubtful items the physical layers hold (coastline
 * stretches, bodies of water). The author can accept or reject them, and
 * nothing else.
 */
export const AREA_CATEGORY_KEYS = ["coastline", "body_of_water"] as const;
/** Every category a decision may name. Any other one is refused, not ignored. */
export const DECISION_CATEGORY_KEYS = [
  ...FEATURE_CATEGORY_KEYS,
  ...AREA_CATEGORY_KEYS,
] as const;

const Category = z.enum(FEATURE_CATEGORY_KEYS);
const VerdictCategory = z.enum(DECISION_CATEGORY_KEYS);
const PointCategory = z.enum(POINT_CATEGORY_KEYS);

/** Manual features are `manual:{id}`. */
export const ManualFeatureRef = z.string().regex(
  /^manual:[A-Za-z0-9_-]{1,40}$/,
);

const Target = {
  /** The category the candidate is in when the author decides. */
  category: Category,
  /** Id of the candidate: its primary source ref. */
  target: SourceRef,
};

/**
 * Like `Target`, and also for the review items of the physical layers: the
 * target of a `coastline` decision is the id of the stretch of shore, the
 * target of a `body_of_water` decision is the OSM ref of the water.
 */
const VerdictTarget = { category: VerdictCategory, target: SourceRef };

/**
 * One decision on one feature. Decisions apply in array order, so a later one
 * wins over an earlier one on the same target. History is kept: a decision is
 * never removed, `restore` reverts the verdict of earlier `accept`/`reject`.
 */
export const CurationDecision = z.discriminatedUnion("action", [
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("accept"),
    ...VerdictTarget,
  }),
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("reject"),
    ...VerdictTarget,
  }),
  /** Back to what the rules say. Names and icon moves stay. */
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("restore"),
    ...VerdictTarget,
  }),
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("rename"),
    ...Target,
    name: z.string().trim().min(1).max(200),
  }),
  /** Moves the representative point (the map icon). */
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("move"),
    ...Target,
    lon,
    lat,
  }),
  /** Moves a point feature to another category, included. */
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("recategorize"),
    ...Target,
    to: PointCategory,
  }),
  /**
   * `target` survives and absorbs `members` (candidate ids of the same
   * category). The members stay in its provenance.
   */
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("merge"),
    ...Target,
    members: z.array(SourceRef).min(1).max(50),
    name: z.string().trim().min(1).max(200).optional(),
    point: z.object({ lon, lat }).optional(),
  }),
  /** Keeps `target` out of every pipeline merge and duplicate cluster. */
  z.object({ ...DecisionStamp.shape, action: z.literal("split"), ...Target }),
  /** A feature the author adds. `target` is its `manual:{id}`. */
  z.object({
    ...DecisionStamp.shape,
    action: z.literal("add"),
    category: PointCategory,
    target: ManualFeatureRef,
    name: z.string().trim().min(1).max(200),
    lon,
    lat,
  }),
]);
export type CurationDecision = z.infer<typeof CurationDecision>;
export type CurationAction = CurationDecision["action"];

export const MAX_DECISIONS = 20_000;

export const CurationInputs = z.object({
  decisions: z.array(CurationDecision).max(MAX_DECISIONS).default([]),
});
export type CurationInputs = z.infer<typeof CurationInputs>;

/** A decision that matched nothing in this build. */
export const OrphanedDecision = z.object({
  decisionId: DecisionId,
  action: z.enum([
    "accept",
    "reject",
    "restore",
    "rename",
    "move",
    "recategorize",
    "merge",
    "split",
  ]),
  category: VerdictCategory,
  target: SourceRef,
  /** For a merge: the members that were not found. */
  missing: z.array(SourceRef).optional(),
});
export type OrphanedDecision = z.infer<typeof OrphanedDecision>;

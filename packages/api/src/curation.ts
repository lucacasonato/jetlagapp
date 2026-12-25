// Curation routes of a map draft (02 §1.9, §1.10): review queues, decisions in
// bulk, adding, renaming, merging and splitting features, category
// definitions and per-feature provenance.
//
// The queues come from the candidates file of a finished build. Decisions are
// written into the draft (`curation.decisions`, `transit.overrides`) as one
// undoable edit, keyed by source refs, and every build applies them again.
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zMapId } from "./maps.ts";
import { zPage, zPageQuery } from "./pagination.ts";

const tags = ["maps"] as const;
const userPolicy = { kind: "user", verified: true } as const;
/** Writes need the base unlock (D10). */
const authorPolicy = {
  ...userPolicy,
  entitlement: "base",
  rateLimit: "user.default",
} as const;

/** The most targets one action may name or select. */
export const MAX_CURATION_TARGETS = 5_000;

/** The most stations a result names, however many a bulk action touches. */
export const MAX_CURATION_PREVIEW = 200;

export const CURATION_STATUSES = [
  "included",
  "queue",
  "suggestion",
  "rejected",
  "outside_border",
] as const;
export const zCurationStatus = z.enum(CURATION_STATUSES);
export type CurationStatus = z.infer<typeof zCurationStatus>;

export const CURATION_SOURCE_KINDS = [
  "osm",
  "wikidata",
  "overture",
  "ourairports",
  "manual",
] as const;

const zCategory = z.string().min(1).max(40);
/** A source ref: `osm:n123`, `wikidata:Q42`, `manual:abc`. */
const zRef = z.string().min(1).max(200);
const zReason = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const zNote = z.string().max(500);
const zLon = z.number().min(-180).max(180);
const zLat = z.number().min(-90).max(90);

const zBuildParam = z.object({
  mapId: zMapId,
  /** A finished build of this map. Omitted: the newest one. */
  buildId: z.string().min(1).optional(),
});

// ---- Reading the queues ----

export const zCurationCounts = z.object({
  included: z.number().int().min(0),
  queue: z.number().int().min(0),
  suggestion: z.number().int().min(0),
  rejected: z.number().int().min(0),
  outside_border: z.number().int().min(0),
}).strict();

export const zCurationSummary = z.object({
  buildId: z.string(),
  /** The draft's build inputs are the ones of this build. Otherwise the queues may be out of date. */
  matchesDraft: z.boolean(),
  categories: z.array(
    z.object({
      key: z.string(),
      enabled: z.boolean(),
      counts: zCurationCounts,
      /** Included candidates over the cap, shown as suggestions. */
      overCap: z.number().int().min(0),
    }).strict(),
  ),
  /** Open station questions (02 §1.6). */
  stations: z.object({
    merge: z.number().int().min(0),
    name: z.number().int().min(0),
  }).strict(),
  /** Stretches of coast and bodies of water the author has not decided. */
  coastline: z.number().int().min(0),
  bodyOfWater: z.number().int().min(0),
  orphans: z.object({
    features: z.number().int().min(0),
    transit: z.number().int().min(0),
  }).strict(),
  /** Decisions in the draft, features and stations. */
  decisions: z.number().int().min(0),
}).strict();

export const zCurationDecisionRef = z.object({
  id: z.string(),
  action: z.string(),
  by: z.string(),
  at: zInstant,
  reason: z.string().optional(),
  note: z.string().optional(),
}).strict();

export const zCurationSource = z.object({
  kind: z.enum(CURATION_SOURCE_KINDS),
  ref: z.string(),
}).strict();

export const zCurationFeature = z.object({
  /** The primary source ref: the key of every decision. */
  id: z.string(),
  category: z.string(),
  name: z.string().nullable(),
  lon: z.number(),
  lat: z.number(),
  confidence: z.enum(["high", "medium", "low"]),
  /** Signal codes: `map.signal.<code>`. */
  signals: z.array(z.string()),
  suggestReject: z.boolean(),
  /** Where the feature stands with the author's pending decisions counted. */
  status: zCurationStatus,
  /** Where it stood when the build ended. */
  builtStatus: zCurationStatus,
  sources: z.array(zCurationSource),
  openingHours: z.string().nullable(),
  areaHa: z.number().nullable(),
  /** Candidates this one may be a duplicate of. */
  mergeWith: z.array(z.string()),
  osmTag: z.string().nullable(),
  /** Stations within 1 km: how many answers it may decide. Queue and suggestions only. */
  impact: z.number().int().nullable(),
  /** A line: it has a path and no icon to move. */
  line: z.boolean(),
  /** The author's newest decision on it, when there is one. */
  decision: zCurationDecisionRef.nullable(),
  /** The decision is not in the build yet. */
  pending: z.boolean(),
}).strict();
export type CurationFeatureView = z.infer<typeof zCurationFeature>;

export const zCurationSort = z.enum(["impact", "name", "id"]);

export const zFeatureQuery = zPageQuery.extend({
  mapId: zMapId,
  buildId: z.string().min(1).optional(),
  category: zCategory,
  /** The tab: `queue`, `suggestion`, `included`, `rejected` (Excluded), `outside_border`. */
  status: zCurationStatus.default("queue"),
  /** Part of the name, case ignored. */
  q: z.string().trim().max(80).optional(),
  /** Only features that have this signal. */
  signal: z.string().max(60).optional(),
  source: z.enum(CURATION_SOURCE_KINDS).optional(),
  sort: zCurationSort.default("impact"),
});

/** What changed in a candidate since the version that is compared. */
export const CURATION_CHANGES = [
  "confidence",
  "signals",
  "tags",
  "opening_hours",
  "area",
  "name",
  "location",
  "sources",
] as const;

export type CurationChange = (typeof CURATION_CHANGES)[number];

export const zCurationNewFeature = zCurationFeature.extend({
  /** `new`: the version does not have it. `changed`: it has it, and the source data differs. */
  change: z.enum(["new", "changed"]),
  /** What differs, for `changed`. Empty for `new`. */
  changes: z.array(z.enum(CURATION_CHANGES)),
}).strict();
export type CurationNewFeatureView = z.infer<typeof zCurationNewFeature>;

export const zNewQuery = zPageQuery.extend({
  mapId: zMapId,
  buildId: z.string().min(1).optional(),
  /** The published version to compare with (its number). */
  since: z.coerce.number().int().min(1),
  /** One category. Omitted: every category with candidates. */
  category: zCategory.optional(),
  /** One tab. Omitted: every one except `outside_border`. */
  status: zCurationStatus.optional(),
  sort: zCurationSort.default("impact"),
});

export const zStationQuestion = z.object({
  kind: z.enum(["merge", "name"]),
  /** Source refs of the two stations (merge) or of the two names. */
  refs: z.tuple([z.string(), z.string()]),
  distanceM: z.number().nullable(),
  similarity: z.number().nullable(),
  names: z.tuple([z.string(), z.string()]).nullable(),
  /** The stations behind the refs, when the build has them. */
  stations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      lon: z.number(),
      lat: z.number(),
    }).strict(),
  ),
  /** The draft already answers it. The question goes away with the next build. */
  answered: z.boolean(),
}).strict();

export const zAreaItem = z.object({
  id: z.string(),
  /** What decisions name: the id of a stretch of coast, the OSM ref of a water. */
  ref: z.string(),
  kind: z.enum(["coastline", "body_of_water"]),
  name: z.string().nullable(),
  /** A point on it. */
  lon: z.number().nullable(),
  lat: z.number().nullable(),
  areaM2: z.number().nullable(),
  lengthM: z.number().nullable(),
  /** The rules include it. */
  included: z.boolean().nullable(),
  signals: z.array(z.string()),
  /** `queue` until the author decides: then `included` or `rejected`, pending decisions counted. */
  status: zCurationStatus,
  /** The author's newest decision on it, when there is one. */
  decision: zCurationDecisionRef.nullable(),
  /** The decision is not in the build yet. */
  pending: z.boolean(),
}).strict();

export const zOrphans = z.object({
  features: z.array(
    z.object({
      decisionId: z.string(),
      action: z.string(),
      category: z.string(),
      target: z.string(),
      missing: z.array(z.string()),
    }).strict(),
  ),
  transit: z.array(z.object({ kind: z.string(), ref: z.string() }).strict()),
}).strict();

export const zFeatureProvenance = z.object({
  id: z.string(),
  category: z.string(),
  name: z.string().nullable(),
  status: zCurationStatus,
  confidence: z.enum(["high", "medium", "low"]),
  signals: z.array(z.string()),
  /** Where the feature comes from, with the version of each source. */
  sources: z.array(
    zCurationSource.extend({
      sourceVersion: z.string().nullable(),
    }).strict(),
  ),
  /** Why it is on the map: a rule of the pipeline or a decision. Null when it is not included. */
  selectedBy: z.union([
    z.object({ ruleId: z.string() }).strict(),
    z.object({ decisionId: z.string() }).strict(),
  ]).nullable(),
  /** Every decision on it, oldest first. */
  decisions: z.array(zCurationDecisionRef),
  /** Candidates an author merge absorbed. */
  mergedFrom: z.array(z.string()),
  manual: z.boolean(),
}).strict();

export const zStationProvenance = z.object({
  id: z.string(),
  name: z.string(),
  lon: z.number(),
  lat: z.number(),
  /** The stops it was made of. */
  members: z.array(
    zCurationSource.extend({
      sourceVersion: z.string().nullable(),
    }).strict(),
  ),
  decisions: z.array(zCurationDecisionRef),
}).strict();

// ---- Deciding ----

const zTarget = z.object({ category: zCategory, ref: zRef }).strict();

/** Features picked by what the queue shows, for "all in this queue". */
export const zCurationSelect = z.object({
  category: zCategory,
  status: zCurationStatus.default("queue"),
  /** Only features with at least one of these signals. */
  signals: z.array(z.string().max(60)).max(40).optional(),
  source: z.enum(CURATION_SOURCE_KINDS).optional(),
  q: z.string().trim().max(80).optional(),
  /** Only features that touch at least this many stations. */
  minImpact: z.number().int().min(0).optional(),
}).strict();

const zPick = {
  targets: z.array(zTarget).min(1).max(MAX_CURATION_TARGETS).optional(),
  select: zCurationSelect.optional(),
};
const onePick = (v: { targets?: unknown; select?: unknown }) =>
  (v.targets === undefined) !== (v.select === undefined);
const pickMessage = { message: "name `targets` or `select`, not both" };

const zVerdict = <T extends "accept" | "reject">(type: T) =>
  z.object({
    type: z.literal(type),
    ...zPick,
    reason: zReason.optional(),
    note: zNote.optional(),
  }).strict().refine(onePick, pickMessage);

const zRestore = z.object({ type: z.literal("restore"), ...zPick }).strict()
  .refine(onePick, pickMessage);

const zName = z.string().trim().min(1).max(200);

export const zCurationAction = z.union([
  zVerdict("accept"),
  zVerdict("reject"),
  zRestore,
  z.object({
    type: z.literal("rename"),
    category: zCategory,
    ref: zRef,
    name: zName,
  }).strict(),
  z.object({
    type: z.literal("move"),
    category: zCategory,
    ref: zRef,
    lon: zLon,
    lat: zLat,
  }).strict(),
  z.object({
    type: z.literal("recategorize"),
    category: zCategory,
    ref: zRef,
    to: zCategory,
  }).strict(),
  z.object({
    type: z.literal("merge"),
    category: zCategory,
    /** The feature that survives. */
    ref: zRef,
    members: z.array(zRef).min(1).max(50),
    name: zName.optional(),
    point: z.object({ lon: zLon, lat: zLat }).strict().optional(),
  }).strict(),
  z.object({ type: z.literal("split"), category: zCategory, ref: zRef })
    .strict(),
  z.object({
    type: z.literal("add"),
    category: zCategory,
    name: zName,
    lon: zLon,
    lat: zLat,
    note: zNote.optional(),
  }).strict(),
  // Stations (02 §1.6): the answers go to `transit.overrides`.
  z.object({
    type: z.literal("station.merge"),
    refs: z.array(zRef).min(2).max(50),
  }).strict(),
  z.object({
    type: z.literal("station.keep_separate"),
    refs: z.tuple([zRef, zRef]),
  }).strict(),
  z.object({ type: z.literal("station.split"), ref: zRef }).strict(),
  z.object({ type: z.literal("station.rename"), ref: zRef, name: zName })
    .strict(),
  z.object({
    type: z.literal("station.move"),
    ref: zRef,
    lon: zLon,
    lat: zLat,
  }).strict(),
  z.object({
    type: z.literal("station.remove"),
    ref: zRef,
    reason: zReason,
    note: zNote.optional(),
  }).strict(),
  /** Takes a removal, a rename and a move of the station back. */
  z.object({ type: z.literal("station.restore"), ref: zRef }).strict(),
  // Bulk tools (02 §1.6): one removal answer per station they pick.
  z.object({
    type: z.literal("station.remove_by_route"),
    /** A route ref of a line (`osm:r123`, `gtfs:{feed}:route:{id}`). */
    route: zRef,
    reason: zReason,
    note: zNote.optional(),
  }).strict(),
  z.object({
    type: z.literal("station.remove_near_border"),
    /** Stations this close to the border line, inside or outside. */
    maxDistanceM: z.number().min(0).max(10_000),
    reason: zReason,
    note: zNote.optional(),
  }).strict(),
  z.object({
    type: z.literal("station.remove_by_departures"),
    /** Keeps the stations with at least this many departures on their busiest weekday. */
    minPerDay: z.number().min(1).max(100_000),
    /** Stations without a schedule (OSM only). */
    unscheduled: z.enum(["keep", "remove"]).default("keep"),
    reason: zReason,
    note: zNote.optional(),
  }).strict(),
  z.object({
    type: z.literal("station.add"),
    name: zName,
    lon: zLon,
    lat: zLat,
    modes: z.array(z.string().min(1).max(20)).min(1).max(20),
  }).strict(),
]);
export type CurationActionInput = z.infer<typeof zCurationAction>;

export const zDecide = z.object({
  mapId: zMapId,
  /** The draft revision the actions were made against. */
  baseRevision: z.number().int().min(0),
  /** The build the targets are looked up in. Omitted: the newest one. */
  buildId: z.string().min(1).optional(),
  /** Several actions are still one undoable edit. */
  actions: z.array(zCurationAction).min(1).max(100),
  /** Count what would change, and write nothing. */
  dryRun: z.boolean().default(false),
  label: z.string().max(80).optional(),
}).strict();

export const zDecideResult = z.object({
  /** The draft revision after the edit. Unchanged for a dry run. */
  revision: z.number().int().min(0),
  dryRun: z.boolean(),
  /** Feature decisions and station answers that were (or would be) written. */
  decisions: z.number().int().min(0),
  /** How many features each category's actions touch. */
  byCategory: z.record(z.string(), z.number().int().min(0)),
  /** How many of those features carry each signal, before applying (02 §1.10). */
  bySignal: z.record(z.string(), z.number().int().min(0)),
  /** Manual features and stations the actions created. */
  added: z.array(z.object({ category: z.string(), ref: z.string() }).strict()),
  /** Stations the bulk station actions remove, the first `MAX_CURATION_PREVIEW` of them. */
  stations: z.array(
    z.object({ id: z.string(), name: z.string() }).strict(),
  ).max(MAX_CURATION_PREVIEW),
  canUndo: z.boolean(),
  canRedo: z.boolean(),
}).strict();

// ---- Category definitions ----

const zOptionValue = z.union([z.boolean(), z.number()]);

export const zCategoryDefinition = z.object({
  key: z.string(),
  enabled: z.boolean(),
  /** The default definition text: `map.category.<key>.definition` in the message catalog. */
  definitionKey: z.string(),
  /** The author's sentences after it. */
  authorDefinition: z.string().nullable(),
  reviewPolicy: z.enum(["strict", "balanced", "inclusive"]),
  /** The options the last build used, defaults included. Empty without a build. */
  options: z.record(z.string(), zOptionValue),
  counts: zCurationCounts.nullable(),
}).strict();

export const zCategoryUpdate = z.object({
  mapId: zMapId,
  key: zCategory,
  baseRevision: z.number().int().min(0),
  enabled: z.boolean().optional(),
  reviewPolicy: z.enum(["strict", "balanced", "inclusive"]).optional(),
  /** `null` removes the author's sentences. */
  authorDefinition: z.string().max(1000).nullable().optional(),
  /** Options to set. `null` puts one back to its default. */
  options: z.record(z.string().max(60), zOptionValue.nullable()).optional(),
}).strict();

export const curationRoutes = {
  summary: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation",
    summary: "Counts of the review queues of a build",
    tags,
    policy: authorPolicy,
    input: zBuildParam,
    output: zCurationSummary,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "server.unavailable",
    ),
  }),
  features: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/features",
    summary:
      "Features of one category and tab: queue, suggestions, included, excluded",
    tags,
    policy: authorPolicy,
    input: zFeatureQuery,
    output: zPage(zCurationFeature),
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.category_unknown",
      "server.unavailable",
    ),
  }),
  newSince: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/new",
    summary:
      "Candidates that are new or changed since a published version (the new-since queue)",
    tags,
    policy: authorPolicy,
    input: zNewQuery,
    output: zPage(zCurationNewFeature),
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.version_not_found",
      "map.category_unknown",
      "server.unavailable",
    ),
  }),
  provenance: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/provenance",
    summary: "Where a feature comes from and who decided what",
    tags,
    policy: authorPolicy,
    input: zBuildParam.extend({ category: zCategory, ref: zRef }),
    output: zFeatureProvenance,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.category_unknown",
      "map.feature_not_found",
      "server.unavailable",
    ),
  }),
  stations: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/stations",
    summary: "Open station questions: merges and name conflicts",
    tags,
    policy: authorPolicy,
    input: zPageQuery.extend({
      mapId: zMapId,
      buildId: z.string().min(1).optional(),
      kind: z.enum(["merge", "name"]).optional(),
    }),
    output: zPage(zStationQuestion),
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "server.unavailable",
    ),
  }),
  stationProvenance: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/stations/provenance",
    summary: "The stops a station was made of and the decisions on it",
    tags,
    policy: authorPolicy,
    input: zBuildParam.extend({ id: z.string().min(1).max(60) }),
    output: zStationProvenance,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.feature_not_found",
      "server.unavailable",
    ),
  }),
  areas: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/areas",
    summary: "Doubtful stretches of coast and bodies of water",
    tags,
    policy: authorPolicy,
    input: zPageQuery.extend({
      mapId: zMapId,
      buildId: z.string().min(1).optional(),
      kind: z.enum(["coastline", "body_of_water"]),
      /** One tab. Omitted: all of them. */
      status: zCurationStatus.optional(),
    }),
    output: zPage(zAreaItem),
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "server.unavailable",
    ),
  }),
  orphans: route({
    method: "GET",
    path: "/v1/maps/{mapId}/curation/orphans",
    summary: "Decisions whose source is gone from the data of the build",
    tags,
    policy: authorPolicy,
    input: zBuildParam,
    output: zOrphans,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "server.unavailable",
    ),
  }),
  decide: route({
    method: "POST",
    path: "/v1/maps/{mapId}/curation/decisions",
    summary:
      "Accept, reject, add, rename, move, merge or split, in bulk, as one edit",
    tags,
    policy: authorPolicy,
    input: zDecide,
    output: zDecideResult,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.category_unknown",
      "map.feature_not_found",
      "map.draft_conflict",
      "map.draft_locked",
      "map.draft_invalid",
      "map.patch_invalid",
      "server.unavailable",
    ),
  }),
  categories: {
    list: route({
      method: "GET",
      path: "/v1/maps/{mapId}/curation/categories",
      summary: "Definitions, review policy and options of every category",
      tags,
      policy: authorPolicy,
      input: zBuildParam,
      output: z.object({ items: z.array(zCategoryDefinition) }).strict(),
      errors: problemErrors("map.not_found", "auth.forbidden"),
    }),
    update: route({
      method: "PATCH",
      path: "/v1/maps/{mapId}/curation/categories/{key}",
      summary: "Change what a category is on this map",
      tags,
      policy: authorPolicy,
      input: zCategoryUpdate,
      output: z.object({
        category: zCategoryDefinition,
        revision: z.number().int().min(0),
      }).strict(),
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_conflict",
        "map.draft_locked",
        "map.draft_invalid",
        "map.patch_invalid",
      ),
    }),
  },
};

export type CurationSummaryView = z.infer<typeof zCurationSummary>;
export type FeatureProvenanceView = z.infer<typeof zFeatureProvenance>;
export type StationQuestionView = z.infer<typeof zStationQuestion>;
export type StationProvenanceView = z.infer<typeof zStationProvenance>;
export type AreaItemView = z.infer<typeof zAreaItem>;
export type OrphansView = z.infer<typeof zOrphans>;
export type CategoryDefinitionView = z.infer<typeof zCategoryDefinition>;

// Map authoring routes (02 §1.12, 05 §4.2): maps, their draft with autosave
// and undo, builds of the draft, publishing into immutable versions, sandbox
// rooms, sharing and forking.
//
// Reading a shared map needs a verified account only. Creating, editing,
// publishing, forking and sandboxes need the base unlock (D10).
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zPage, zPageQuery } from "./pagination.ts";

export const MAP_VISIBILITIES = ["private", "unlisted", "public"] as const;
export type MapVisibility = (typeof MAP_VISIBILITIES)[number];

export const MAP_SIZES = ["S", "M", "L"] as const;

export const MAX_CHANGELOG_CHARS = 500;
export const MAX_TITLE_CHARS = 120;
export const MAX_DESCRIPTION_CHARS = 2000;
/** Operations a patch may carry. A bulk curation action is one patch. */
export const MAX_PATCH_OPS = 5_000;

export const zMapId = z.string().min(1).max(80);
export const zMapVersionId = z.string().regex(/^mv_[0-9a-f]{64}$/);

export const zMapVersionStamp = z.object({
  id: zMapVersionId,
  number: z.number().int().min(1),
  lifecycle: z.enum(["current", "superseded", "deprecated"]),
  publishedAt: zInstant,
}).strict();

export const zPlayerMap = z.object({
  id: zMapId,
  ownerId: z.string(),
  /** The viewer owns the map. */
  mine: z.boolean(),
  title: z.string(),
  description: z.string().nullable(),
  visibility: z.enum(MAP_VISIBILITIES),
  recommendedSize: z.enum(MAP_SIZES).nullable(),
  forkedFrom: z.object({ versionId: z.string() }).strict().nullable(),
  createdAt: zInstant,
  updatedAt: zInstant,
  /** The newest published version that is not deprecated, or the newest. */
  latestVersion: zMapVersionStamp.nullable(),
  /** Owner only. */
  draftRevision: z.number().int().min(0).nullable(),
}).strict();
export type PlayerMapView = z.infer<typeof zPlayerMap>;

export const zCreateMap = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
  description: z.string().max(MAX_DESCRIPTION_CHARS).optional(),
  visibility: z.enum(MAP_VISIBILITIES).default("private"),
}).strict();

export const zUpdateMap = z.object({
  mapId: zMapId,
  title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
  description: z.string().max(MAX_DESCRIPTION_CHARS).nullable().optional(),
  visibility: z.enum(MAP_VISIBILITIES).optional(),
  recommendedSize: z.enum(MAP_SIZES).nullable().optional(),
}).strict();

// ---- Draft ----

/**
 * One change to the draft document. Paths are JSON Pointers (RFC 6901) into
 * the document. `add` inserts into an array at an index or `-` (the end) and
 * sets an object member; `replace` needs an existing value.
 */
export const zPatchOp = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add"),
    path: z.string().max(500),
    value: z.json(),
  }).strict(),
  z.object({
    op: z.literal("replace"),
    path: z.string().max(500),
    value: z.json(),
  }).strict(),
  z.object({ op: z.literal("remove"), path: z.string().max(500) }).strict(),
]);
export type PatchOp = z.infer<typeof zPatchOp>;

export const zDraftLock = z.object({
  /** This session holds the lock. Otherwise the draft is read-only here. */
  heldBySelf: z.boolean(),
  expiresAt: zInstant,
}).strict();

/**
 * The working copy of the build inputs (`BuildInputs` of the maps protocol,
 * every field optional while the author is still working).
 */
const zDraftDocument = z.record(z.string(), z.json());

export const zMapDraft = z.object({
  mapId: zMapId,
  revision: z.number().int().min(0),
  updatedAt: zInstant,
  document: zDraftDocument,
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  lock: zDraftLock.nullable(),
}).strict();

export const zDraftEdit = z.object({
  mapId: zMapId,
  /** The revision the patch was made against. */
  baseRevision: z.number().int().min(0),
  patch: z.array(zPatchOp).min(1).max(MAX_PATCH_OPS),
  /** What the edit was, for the history ("Move station"). Author-visible only. */
  label: z.string().max(80).optional(),
}).strict();

export const zDraftEditResult = z.object({
  revision: z.number().int().min(0),
  updatedAt: zInstant,
  /** What changed in the document, for undo and redo. Equals the request for an edit. */
  applied: z.array(zPatchOp),
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  lock: zDraftLock,
}).strict();

export const zDraftStep = z.object({
  mapId: zMapId,
  baseRevision: z.number().int().min(0),
}).strict();

// ---- Builds, reports and versions ----

export const zValidationEntry = z.object({
  code: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  featureRefs: z.array(z.string()),
  fix: z.string().optional(),
}).strict();

export const zValidationReport = z.object({
  /** Warnings are acknowledged by their index in this list. */
  entries: z.array(zValidationEntry),
  errors: z.number().int().min(0),
  warnings: z.number().int().min(0),
  infos: z.number().int().min(0),
  blocksPublishing: z.boolean(),
}).strict();

export const zQuestionAvailability = z.object({
  state: z.enum(["available", "alwaysNull", "disabled"]),
  reason: z.string().optional(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
  authorReason: z.string().optional(),
}).strict();

export const zMapStats = z.object({
  stationCount: z.number().int().min(0),
  areaM2: z.number().min(0),
  featureCounts: z.record(z.string(), z.number().int().min(0)),
}).strict();

export const zMapVersion = z.object({
  id: zMapVersionId,
  mapId: zMapId,
  /** 0 for the preview of a draft. */
  number: z.number().int().min(0),
  lifecycle: z.enum(["preview", "current", "superseded", "deprecated"]),
  publishedAt: zInstant.nullable(),
  publishedBy: z.string().nullable(),
  changelog: z.string(),
  previousVersionId: z.string().nullable(),
  /** Set on previews. */
  expiresAt: zInstant.nullable(),
  stats: zMapStats,
  gameDataBytes: z.number().int().min(0),
  validation: z.object({
    errors: z.number().int().min(0),
    warnings: z.number().int().min(0),
    infos: z.number().int().min(0),
  }).strict(),
}).strict();
export type MapVersionView = z.infer<typeof zMapVersion>;

export const zMapDiff = z.object({
  /** The version the new one is compared with. */
  previousVersionId: z.string().nullable(),
  /** Top-level groups of the inputs that differ (`border`, `transit`, ...). */
  changedInputs: z.array(z.string()),
  stations: z.object({
    added: z.number().int().min(0),
    removed: z.number().int().min(0),
    renamed: z.number().int().min(0),
    moved: z.number().int().min(0),
    /** The first ids of each kind, for the list in the dialog. */
    addedIds: z.array(z.string()),
    removedIds: z.array(z.string()),
  }).strict(),
  /** Categories whose feature count changed, with the new minus the old count. */
  featureCountDeltas: z.record(z.string(), z.number().int()),
  areaDeltaM2: z.number(),
  availabilityChanges: z.array(
    z.object({
      question: z.string(),
      from: z.enum(["available", "alwaysNull", "disabled"]).nullable(),
      to: z.enum(["available", "alwaysNull", "disabled"]).nullable(),
    }).strict(),
  ),
  deckRecommendations: z.object({
    added: z.array(z.string()),
    removed: z.array(z.string()),
  }).strict(),
}).strict();
export type MapDiffView = z.infer<typeof zMapDiff>;

export const zMapVersionDetail = zMapVersion.extend({
  report: zValidationReport,
  questionAvailability: z.record(z.string(), zQuestionAvailability),
  diff: zMapDiff.nullable(),
  /**
   * A newer published version of the same map, for the banner in a lobby.
   * Null when this is the newest.
   */
  newerVersion: zMapVersionStamp.extend({ changelog: z.string() }).strict()
    .nullable(),
}).strict();
export type MapVersionDetail = z.infer<typeof zMapVersionDetail>;

export const zBuildEvent = z.object({
  seq: z.number().int().min(1),
  at: zInstant,
  type: z.enum([
    "job.queued",
    "step.started",
    "step.progress",
    "step.finished",
    "job.succeeded",
    "job.failed",
  ]),
  step: z.string().optional(),
  index: z.number().int().optional(),
  count: z.number().int().optional(),
  code: z.string().optional(),
  cached: z.boolean().optional(),
  bytes: z.number().int().optional(),
  totalBytes: z.number().int().optional(),
}).strict();

export const zMapBuild = z.object({
  id: z.string(),
  mapId: zMapId,
  /** The draft revision the build was started from. */
  draftRevision: z.number().int().min(0),
  /** The current draft has the same build inputs as this build. */
  matchesDraft: z.boolean(),
  state: z.enum(["running", "succeeded", "failed", "lost"]),
  createdAt: zInstant,
  finishedAt: zInstant.nullable(),
  /** Events after `after`, for the progress display. */
  events: z.array(zBuildEvent),
  failure: z.object({
    step: z.string(),
    code: z.string(),
    params: z.record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean()]),
    ),
  }).strict().nullable(),
  /** The outcome, once the build succeeded. */
  result: z.object({
    versionId: zMapVersionId,
    report: zValidationReport,
    diff: zMapDiff.nullable(),
    stats: zMapStats,
    gameDataBytes: z.number().int().min(0),
    previousVersionId: z.string().nullable(),
  }).strict().nullable(),
}).strict();
export type MapBuildView = z.infer<typeof zMapBuild>;

export const zPublish = z.object({
  mapId: zMapId,
  buildId: z.string().min(1),
  /** Required, 1 to 500 characters (02 §1.12). */
  changelog: z.string().trim().min(1).max(MAX_CHANGELOG_CHARS),
  /** Indexes of the warnings in the build's report. Every warning needs one. */
  acknowledgedWarnings: z.array(z.number().int().min(0)).max(1000).default([]),
}).strict();

// ---- Sandbox ----

export const zSandbox = z.object({
  roomId: z.string(),
  mapId: zMapId,
  versionId: zMapVersionId,
  createdAt: zInstant,
  expiresAt: zInstant,
}).strict();

// ---- Access to the files of a version (05 §3.5, §4.6.6) ----

export const MAP_ACCESS_PARTS = ["gameData", "basemap"] as const;

/** What a file is, as in the version's manifest. The server's geo index is not offered. */
export const MAP_ACCESS_ROLES = [
  "bundle",
  "layer",
  "streets",
  "overlay_tiles",
  "dem",
  "basemap",
] as const;

export const zMapAccessFile = z.object({
  /** The manifest id: `bundle`, `layer:coastline`, ... */
  id: z.string().min(1),
  role: z.enum(MAP_ACCESS_ROLES),
  /** The layer key of a `layer` file. */
  layer: z.string().optional(),
  /** Offline pack part. Game data is required before a player is ready. */
  part: z.enum(MAP_ACCESS_PARTS),
  /** The object key in the maps bucket, which is also the name in an offline pack. */
  path: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().min(0),
  /** A GET with Range support. Sent as it is: the signature covers nothing else. */
  url: z.string().min(1),
}).strict();

export const zMapAccess = z.object({
  mapVersionId: zMapVersionId,
  /**
   * When the URLs stop working: the UTC midnight after the next one. Every
   * caller gets the same URLs for the whole UTC day, so caches are shared.
   */
  expiresAt: zInstant,
  /** The version's manifest file, with the hashes and chunk hashes of the pack. */
  manifest: z.object({
    path: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().min(0),
    url: z.string().min(1),
  }).strict(),
  /** Every file the pipeline produced for the clients, in manifest order. */
  files: z.array(zMapAccessFile),
  sizes: z.object({
    gameDataBytes: z.number().int().min(0),
    basemapBytes: z.number().int().min(0),
  }).strict(),
}).strict();
export type MapAccess = z.infer<typeof zMapAccess>;

const zLonLat = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-90).max(90),
]);

/**
 * A place the border step's search found (02 §1.3): an OSM area with its
 * outline, simplified for the draft. Names are OSM data, not catalog text.
 */
export const zPlace = z.object({
  /** The OSM element: `r62422`. */
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  /** `country`, `state`, `city`, … (Nominatim's address type). */
  kind: z.string().min(1).max(40),
  context: z.string().max(200).optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** Polygons of closed rings, outer ring first. */
  geometry: z.array(z.array(z.array(zLonLat).min(4).max(5_000)).min(1))
    .min(1).max(100),
}).strict();
export type PlaceView = z.infer<typeof zPlace>;

export const MAX_PLACE_QUERY_CHARS = 120;

/**
 * The Geofabrik region a draft's border builds from (02 §2.2), picked by the
 * server: names are Geofabrik's data, not catalog text.
 */
export const zDraftRegion = z.object({
  /** `europe/italy/nord-ovest`. */
  path: z.string(),
  name: z.string(),
  parentName: z.string().optional(),
  /** The extract's download size, when Geofabrik said. */
  bytes: z.number().int().min(0).optional(),
  capBytes: z.number().int().min(0),
  /** Over the pipeline's cap: a build would fail `map.too_large`. */
  overCap: z.boolean(),
}).strict();

const userPolicy = { kind: "user", verified: true } as const;
/** Writes need the base unlock (D10). */
const authorPolicy = {
  ...userPolicy,
  entitlement: "base",
  rateLimit: "user.default",
} as const;
const tags = ["maps"] as const;

const mapParam = z.object({ mapId: zMapId });

export const mapRoutes = {
  list: route({
    method: "GET",
    path: "/v1/maps",
    summary: "The viewer's maps",
    tags,
    policy: userPolicy,
    input: zPageQuery,
    output: zPage(zPlayerMap),
  }),
  create: route({
    method: "POST",
    path: "/v1/maps",
    summary: "Create a map with an empty draft",
    tags,
    policy: authorPolicy,
    input: zCreateMap,
    output: zPlayerMap,
  }),
  get: route({
    method: "GET",
    path: "/v1/maps/{mapId}",
    summary: "A map the viewer owns or that is shared",
    tags,
    policy: userPolicy,
    input: mapParam,
    output: zPlayerMap,
    errors: problemErrors("map.not_found"),
  }),
  update: route({
    method: "PATCH",
    path: "/v1/maps/{mapId}",
    summary: "Change the title, description, size or sharing of a map",
    tags,
    policy: authorPolicy,
    input: zUpdateMap,
    output: zPlayerMap,
    errors: problemErrors("map.not_found", "auth.forbidden"),
  }),
  delete: route({
    method: "DELETE",
    path: "/v1/maps/{mapId}",
    summary:
      "Delete a map, or archive it when it has a published version. Versions that rooms use stay readable",
    tags,
    policy: authorPolicy,
    input: mapParam,
    output: z.object({
      mapId: zMapId,
      /** `archived`: it had a published version, which stays for the games that use it. */
      outcome: z.enum(["deleted", "archived"]),
    }).strict(),
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_running",
    ),
  }),
  gallery: route({
    method: "GET",
    path: "/v1/gallery/maps",
    summary: "Public maps with a published version",
    tags,
    policy: userPolicy,
    input: zPageQuery.extend({ q: z.string().trim().max(80).optional() }),
    output: zPage(zPlayerMap),
  }),
  places: route({
    method: "GET",
    path: "/v1/map-places",
    summary: "Places with an outline, for a map's border (OpenStreetMap)",
    tags,
    policy: authorPolicy,
    input: z.object({
      q: z.string().trim().min(2).max(MAX_PLACE_QUERY_CHARS),
      /** BCP 47 language of the names. Default `en`. */
      lang: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).optional(),
    }).strict(),
    output: z.object({ items: z.array(zPlace) }).strict(),
    cacheControl: "private, max-age=3600",
    errors: problemErrors("server.unavailable"),
  }),
  placeZone: route({
    method: "GET",
    path: "/v1/map-places/zone",
    summary: "The IANA time zone at a point, for a new map's default",
    tags,
    policy: authorPolicy,
    input: z.object({
      lon: z.coerce.number().min(-180).max(180),
      lat: z.coerce.number().min(-90).max(90),
    }).strict(),
    output: z.object({ zone: z.string().nullable() }).strict(),
    cacheControl: "private, max-age=86400",
    errors: problemErrors("server.unavailable"),
  }),
  draft: {
    get: route({
      method: "GET",
      path: "/v1/maps/{mapId}/draft",
      summary: "The draft of a map",
      tags,
      policy: userPolicy,
      input: mapParam,
      output: zMapDraft,
      errors: problemErrors("map.not_found", "auth.forbidden"),
    }),
    edit: route({
      method: "POST",
      path: "/v1/maps/{mapId}/draft/edits",
      summary: "Apply a patch to the draft (autosave)",
      tags,
      policy: authorPolicy,
      input: zDraftEdit,
      output: zDraftEditResult,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_conflict",
        "map.draft_locked",
        "map.patch_invalid",
        "map.draft_invalid",
      ),
    }),
    undo: route({
      method: "POST",
      path: "/v1/maps/{mapId}/draft/undo",
      summary: "Undo the last edit",
      tags,
      policy: authorPolicy,
      input: zDraftStep,
      output: zDraftEditResult,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_conflict",
        "map.draft_locked",
        "map.nothing_to_undo",
      ),
    }),
    redo: route({
      method: "POST",
      path: "/v1/maps/{mapId}/draft/redo",
      summary: "Redo the last undone edit",
      tags,
      policy: authorPolicy,
      input: zDraftStep,
      output: zDraftEditResult,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_conflict",
        "map.draft_locked",
        "map.nothing_to_redo",
      ),
    }),
    lock: route({
      method: "POST",
      path: "/v1/maps/{mapId}/draft/lock",
      summary: "Take or renew the edit lock of the draft",
      tags,
      policy: authorPolicy,
      input: z.object({
        mapId: zMapId,
        /** Take the lock from another session. That session turns read-only. */
        takeOver: z.boolean().default(false),
      }).strict(),
      output: zDraftLock,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_locked",
      ),
    }),
    region: route({
      method: "GET",
      path: "/v1/maps/{mapId}/draft/region",
      summary:
        "The Geofabrik region the draft's border builds from, with its size",
      tags,
      policy: authorPolicy,
      input: mapParam,
      output: z.object({ region: zDraftRegion.nullable() }).strict(),
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "server.unavailable",
      ),
    }),
  },
  builds: {
    start: route({
      method: "POST",
      path: "/v1/maps/{mapId}/builds",
      summary: "Build the current draft (validation, preview, publish)",
      tags,
      policy: authorPolicy,
      input: mapParam,
      output: zMapBuild,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.draft_incomplete",
        "server.unavailable",
      ),
    }),
    get: route({
      method: "GET",
      path: "/v1/maps/{mapId}/builds/{buildId}",
      summary: "Progress and outcome of a build",
      tags,
      policy: authorPolicy,
      input: z.object({
        mapId: zMapId,
        buildId: z.string().min(1),
        /** Return only events after this sequence number. */
        after: z.coerce.number().int().min(0).default(0),
      }),
      output: zMapBuild,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.build_not_found",
        "server.unavailable",
      ),
    }),
    access: route({
      method: "GET",
      path: "/v1/maps/{mapId}/builds/{buildId}/access",
      summary:
        "Short-lived URLs for the files of a finished build, for the editor's map",
      tags,
      policy: authorPolicy,
      input: z.object({
        mapId: zMapId,
        buildId: z.string().min(1),
        part: z.enum(MAP_ACCESS_PARTS).optional(),
      }).strict(),
      output: zMapAccess,
      cacheControl: "private, max-age=300",
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.build_not_found",
        "map.build_not_ready",
        "server.unavailable",
      ),
    }),
  },
  publish: route({
    method: "POST",
    path: "/v1/maps/{mapId}/publish",
    summary: "Publish a successful build as the next version",
    tags,
    policy: authorPolicy,
    input: zPublish,
    output: zMapVersionDetail,
    errors: problemErrors(
      "map.not_found",
      "auth.forbidden",
      "map.build_not_found",
      "map.build_not_ready",
      "map.build_stale",
      "map.validation_blocked",
      "map.warnings_unacknowledged",
      "map.version_exists",
      "server.unavailable",
    ),
  }),
  versions: {
    list: route({
      method: "GET",
      path: "/v1/maps/{mapId}/versions",
      summary: "Published versions of a map, newest first",
      tags,
      policy: userPolicy,
      input: zPageQuery.extend({ mapId: zMapId }),
      output: zPage(zMapVersion),
      errors: problemErrors("map.not_found"),
    }),
    deprecate: route({
      method: "POST",
      path: "/v1/maps/{mapId}/versions/{versionId}/deprecate",
      summary: "Mark a version as wrong",
      tags,
      policy: authorPolicy,
      input: z.object({ mapId: zMapId, versionId: zMapVersionId }).strict(),
      output: zMapVersion,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.version_not_found",
      ),
    }),
  },
  sandbox: {
    create: route({
      method: "POST",
      path: "/v1/maps/{mapId}/sandbox",
      summary: "Open a sandbox room on the preview of a build, or refresh one",
      tags,
      policy: authorPolicy,
      input: z.object({
        mapId: zMapId,
        buildId: z.string().min(1),
        /** An existing sandbox room of this map: its preview is replaced. */
        roomId: z.string().min(1).optional(),
      }).strict(),
      output: zSandbox,
      errors: problemErrors(
        "map.not_found",
        "auth.forbidden",
        "map.build_not_found",
        "map.build_not_ready",
        "map.build_stale",
        "map.version_exists",
        "server.unavailable",
      ),
    }),
    list: route({
      method: "GET",
      path: "/v1/maps/{mapId}/sandbox",
      summary: "Open sandbox rooms of a map",
      tags,
      policy: authorPolicy,
      input: mapParam,
      output: z.object({ items: z.array(zSandbox) }).strict(),
      errors: problemErrors("map.not_found", "auth.forbidden"),
    }),
    delete: route({
      method: "DELETE",
      path: "/v1/maps/{mapId}/sandbox/{roomId}",
      summary: "Delete a sandbox room",
      tags,
      policy: authorPolicy,
      input: z.object({ mapId: zMapId, roomId: z.string().min(1) }).strict(),
      output: z.object({ roomId: z.string() }).strict(),
      errors: problemErrors("map.not_found", "auth.forbidden"),
    }),
  },
};

export const mapVersionRoutes = {
  get: route({
    method: "GET",
    path: "/v1/map-versions/{versionId}",
    summary: "A version with its report, for the rules page and room pinning",
    tags: ["maps"],
    policy: userPolicy,
    input: z.object({
      versionId: zMapVersionId,
      /** A room that pins the version: its members may read it whatever the map's sharing. */
      roomId: z.string().min(1).optional(),
    }).strict(),
    output: zMapVersionDetail,
    errors: problemErrors("map.version_not_found"),
  }),
  access: route({
    method: "GET",
    path: "/v1/map-versions/{versionId}/access",
    summary: "Short-lived URLs for the files of a version",
    tags: ["maps"],
    policy: userPolicy,
    input: z.object({
      versionId: zMapVersionId,
      /** A room that pins the version: its members may read it whatever the map's sharing. */
      roomId: z.string().min(1).optional(),
      /** Only the files of one pack part. */
      part: z.enum(MAP_ACCESS_PARTS).optional(),
    }).strict(),
    output: zMapAccess,
    cacheControl: "private, max-age=300",
    errors: problemErrors(
      "map.version_not_found",
      "map.version_unusable",
      "server.unavailable",
    ),
  }),
  fork: route({
    method: "POST",
    path: "/v1/map-versions/{versionId}/fork",
    summary: "Copy a version into a new map of the viewer",
    tags: ["maps"],
    policy: authorPolicy,
    input: z.object({
      versionId: zMapVersionId,
      title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
    }).strict(),
    output: zPlayerMap,
    errors: problemErrors("map.version_not_found"),
  }),
};

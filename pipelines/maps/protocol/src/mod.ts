// Job protocol between the api and the map-pipeline service (02 §2.4,
// 05 §10.6.1).
//
//   POST /v1/jobs                       submit a build (api -> pipeline), idempotent by input hash
//   GET  /v1/jobs/{inputHash}           status snapshot
//   GET  /v1/jobs/{inputHash}/events    NDJSON stream of `BuildEvent`, replayed from `?after=<seq>`
//
// The api holds the events stream open while a build runs. That keeps the
// service awake on Railway, and a restarted api re-attaches with `after`.
// The api relays the events to the author's editor as `map.build.progress`.
import { z } from "zod";
import {
  canonicalJson,
  InstantString,
  MapVersionId,
  PlainDateString,
  Sha256Hex,
  sha256Hex,
} from "@jetlag/geo/format";
import { AdminLevels, CategoryConfigs, SignalSources } from "./features.ts";
import { CurationInputs } from "./curation.ts";

export * from "./candidates.ts";
export * from "./curation.ts";
export * from "./osm-mirror.ts";
export * from "./features.ts";
import { TransitInputs } from "./transit.ts";

export * from "./transit.ts";

export const PROTOCOL_VERSION = 1;

/** Steps of a build in order (02 §2.4). Later tasks split `layers` into the spec's jobs. */
export const BUILD_STEPS = [
  "snapshot",
  "extract",
  "clip",
  "layers",
  "bundle",
  "basemap",
  "publish",
  "pack",
] as const;
export type BuildStep = (typeof BUILD_STEPS)[number];

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

/** `[minLon, minLat, maxLon, maxLat]` in degrees. */
export const BBoxDeg = z.tuple([lon, lat, lon, lat]).refine(
  ([minLon, minLat, maxLon, maxLat]) => minLon < maxLon && minLat < maxLat,
  { message: "bbox must have min < max" },
);
export type BBoxDeg = z.infer<typeof BBoxDeg>;

const Position = z.tuple([lon, lat]);
/** An open ring: the first corner is not repeated at the end. */
const OpenRing = z.array(Position).min(3).max(5_000);
const ShapeId = z.string().regex(/^[A-Za-z0-9_:-]{1,80}$/);

/**
 * One shape the author drew or imported for the border (02 §1.3): areas are
 * joined, cut-outs taken out.
 */
export const BorderShape = z.object({
  id: ShapeId,
  mode: z.enum(["add", "subtract"]),
  ring: OpenRing,
  /** An imported boundary's name (author content). */
  name: z.string().min(1).max(200).optional(),
});
export type BorderShape = z.infer<typeof BorderShape>;

/** A zone nobody should enter (02 §1.4), with an optional label. */
export const ExclusionZone = z.object({
  id: ShapeId,
  ring: OpenRing,
  /** "Construction site" (author content). */
  label: z.string().min(1).max(120).optional(),
});
export type ExclusionZone = z.infer<typeof ExclusionZone>;

/**
 * The part of the frozen map draft (02 §1.1) that a build reads: the border
 * and the transit selection with its author overrides. The editor keeps the
 * shapes of the border and the exclusion zones; `bbox` is the box around the
 * border. The pipeline clips stations, features and layers by the drawn
 * border (`border.shapes`) and marks or removes what lies in the exclusion
 * zones (02 §1.3, §1.4). Without shapes (builds from before the editor kept
 * them) the border is `bbox`. Exclusion zones have no time windows here: the
 * zone is always on, so the bundle's `windows` stay unset.
 */
export const BuildInputs = z.object({
  /** Geofabrik region path, for example `europe/monaco`. */
  region: z.string().regex(/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/),
  /** Pinned extract date. Omitted: the latest extract at build time (previews). */
  extractDate: PlainDateString.optional(),
  border: z.object({
    bbox: BBoxDeg,
    /** The shapes the author drew (02 §1.3). Omitted: the border is `bbox`. */
    shapes: z.array(BorderShape).max(200).optional(),
  }),
  /** Exclusion zones (02 §1.4). */
  exclusions: z.array(ExclusionZone).max(200).optional(),
  /**
   * `MapDraft.featuresInExclusionsCount` (02 §1.4): features inside exclusion
   * zones exist in the game. Omitted: true.
   */
  featuresInExclusionsCount: z.boolean().optional(),
  /** IANA zone id (`MapDraft.primaryTimeZone`). */
  primaryTimeZone: z.string().min(1),
  /**
   * Pinned Protomaps build, for example `20261222` (`MapDraft.basemapBuild`).
   * Omitted: the newest build at build time. A pinned build that Protomaps no
   * longer serves is replaced by the newest too. The build that was used is
   * recorded in the version's source snapshot.
   */
  basemapBuild: z.string().regex(/^\d{8}$/).optional(),
  /** Highest zoom of the basemap extract. */
  basemapMaxZoom: z.int().min(0).max(15).default(15),
  /** MAP-04a: game division levels 1 to 4 (02 §1.8). Missing levels get the country default. */
  adminLevels: AdminLevels.optional(),
  /** MAP-04a: per category overrides (02 §1.9). */
  categories: CategoryConfigs.optional(),
  /** MAP-04a: pinned Wikidata, Overture and OurAirports inputs (02 §2.2). */
  signals: SignalSources.optional(),
  /** MAP-06b: the author's decisions on features (02 §1.10), applied again on every build. */
  curation: CurationInputs.optional(),
  /** MAP-05: questions the author disabled, by question id, with their reason (02 §1.11). */
  questionOverrides: z.record(
    z.string().min(1),
    z.object({ disabled: z.literal(true), authorReason: z.string().min(1) }),
  ).optional(),
  transit: TransitInputs.prefault({}),
});
export type BuildInputs = z.infer<typeof BuildInputs>;

const INPUT_HASH_DOMAIN = "jetlag.map-build-inputs.v1\n";

/** Idempotency key of a build: SHA-256 of the canonical, parsed inputs. */
export function computeInputHash(inputs: BuildInputs): Promise<string> {
  return sha256Hex(
    INPUT_HASH_DOMAIN + canonicalJson(BuildInputs.parse(inputs)),
  );
}

export const BuildRequest = z.object({
  protocol: z.literal(PROTOCOL_VERSION),
  /** The api's id for this build (the map version row). Echoed in every event. */
  buildId: z.string().min(1).max(80),
  inputHash: Sha256Hex,
  inputs: BuildInputs,
  /**
   * The version this one replaces, if any (02 §7.4): the pack step then also
   * publishes the delta from its pack. A hint, not part of the input hash.
   */
  previousVersion: MapVersionId.optional(),
});
export type BuildRequest = z.infer<typeof BuildRequest>;

/** Builds the request for `inputs`, with the hash the pipeline will check. */
export async function makeBuildRequest(
  buildId: string,
  inputs: BuildInputs,
  previousVersion?: MapVersionId,
): Promise<BuildRequest> {
  const parsed = BuildInputs.parse(inputs);
  return {
    protocol: PROTOCOL_VERSION,
    buildId,
    inputHash: await computeInputHash(parsed),
    inputs: parsed,
    ...(previousVersion === undefined ? {} : { previousVersion }),
  };
}

// ---- Events ----

/** Stable failure codes. The editor renders `map.build.failure.<code>` (V2-6). */
export const FAILURE_CODES = [
  "input.invalid",
  "map.too_large",
  "source.unavailable",
  "tool.failed",
  "store.failed",
  "internal",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

/**
 * Failures the same inputs fail with again: the input is wrong, the map is
 * over a size cap, or a source does not have it. A job that failed so is
 * never run again for the same inputs; the others (a tool, the store, an
 * internal error) run again only when submitted again (the Try again button).
 */
export const PERMANENT_FAILURES: ReadonlySet<string> = new Set<FailureCode>([
  "input.invalid",
  "map.too_large",
  "source.unavailable",
]);

const Base = {
  /** 1, 2, 3 ... per job, across attempts. */
  seq: z.int().min(1),
  at: InstantString,
  buildId: z.string().min(1),
  inputHash: Sha256Hex,
  attempt: z.int().min(1),
};

const Step = z.enum(BUILD_STEPS);

/** A published pack file: `maps/pm/{mapVersionId}/{sha256}.{pack,delta}.json`. */
const PackFileRef = z.object({
  path: z.string().min(1),
  sha256: Sha256Hex,
});

export const BuildSummary = z.object({
  mapVersionId: MapVersionId,
  /** `maps/pm/{mapVersionId}/{sha256}.manifest.json`: bucket `maps`, key without the first segment. */
  manifestPath: z.string().min(1),
  manifestSha256: Sha256Hex,
  /** True when the version had been built before and nothing was rebuilt. */
  cached: z.boolean(),
  stationCount: z.int().min(0),
  gameDataBytes: z.int().min(0),
  basemapBytes: z.int().min(0),
  /** The offline pack manifest and its size estimate (02 §7.4). */
  pack: PackFileRef.extend({
    gameDataBytes: z.int().min(0),
    totalBytes: z.int().min(0),
  }).optional(),
  /** The candidates file for the curation tools (not in the manifest). */
  candidates: PackFileRef.optional(),
  /** Delta from the previous version's pack, when one was requested and found. */
  delta: PackFileRef.extend({
    from: MapVersionId,
    downloadBytes: z.int().min(0),
  }).optional(),
});
export type BuildSummary = z.infer<typeof BuildSummary>;

export const BuildEvent = z.discriminatedUnion("type", [
  z.object({ ...Base, type: z.literal("job.queued") }),
  z.object({
    ...Base,
    type: z.literal("step.started"),
    step: Step,
    /** 1-based position of the step and the number of steps, for a progress bar. */
    index: z.int().min(1),
    count: z.int().min(1),
  }),
  z.object({
    ...Base,
    type: z.literal("step.progress"),
    step: Step,
    /** Machine code of what is happening; the editor renders it from the catalog. */
    code: z.string().min(1),
    bytes: z.int().min(0).optional(),
    totalBytes: z.int().min(0).optional(),
    count: z.int().min(0).optional(),
  }),
  z.object({
    ...Base,
    type: z.literal("step.finished"),
    step: Step,
    /** The step was skipped or served from a cache. */
    cached: z.boolean(),
    /** `Temporal.Duration` string. */
    duration: z.string().min(1),
  }),
  z.object({ ...Base, type: z.literal("job.succeeded"), result: BuildSummary }),
  z.object({
    ...Base,
    type: z.literal("job.failed"),
    step: Step,
    code: z.enum(FAILURE_CODES),
    params: z.record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean()]),
    ),
    /** Id of the log entry in the pipeline's logs. */
    logId: z.string().min(1),
  }),
]);
export type BuildEvent = z.infer<typeof BuildEvent>;

export type BuildEventBody = BuildEvent extends infer E
  ? E extends BuildEvent ? Omit<E, keyof typeof Base> : never
  : never;

export const TERMINAL_EVENT_TYPES = ["job.succeeded", "job.failed"] as const;

export function isTerminal(event: { type: string }): boolean {
  return (TERMINAL_EVENT_TYPES as readonly string[]).includes(event.type);
}

export const JOB_STATES = ["queued", "running", "succeeded", "failed"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const JobStatus = z.object({
  inputHash: Sha256Hex,
  buildId: z.string().min(1),
  state: z.enum(JOB_STATES),
  attempt: z.int().min(1),
  /** Seq of the last event; pass it as `after` to continue a stream. */
  lastSeq: z.int().min(0),
  result: BuildSummary.optional(),
});
export type JobStatus = z.infer<typeof JobStatus>;

export const SubmitResponse = z.object({
  status: JobStatus,
  /** False when the input hash matched a job that already exists. */
  created: z.boolean(),
});
export type SubmitResponse = z.infer<typeof SubmitResponse>;

/** Parses one line of an events stream. Returns `null` for keep-alive blanks. */
export function parseEventLine(line: string): BuildEvent | null {
  const text = line.trim();
  if (text === "") return null;
  return BuildEvent.parse(JSON.parse(text));
}

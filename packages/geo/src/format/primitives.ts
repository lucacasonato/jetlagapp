import { z } from "zod";
import { AVAILABILITY_REASONS } from "./keys.ts";

// TODO(RULES-01): switch the time strings to the Temporal codecs from
// `@jetlag/time` once they exist. Until then the wire shape is checked here.

/** `Temporal.Instant.toString()`, UTC, e.g. "2026-12-22T18:11:00Z". */
export const InstantString = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/,
  "expected an ISO 8601 UTC instant",
);

/** `Temporal.PlainDate.toString()`, e.g. "2026-12-22". */
export const PlainDateString = z.string().regex(
  /^\d{4}-\d{2}-\d{2}$/,
  "expected an ISO 8601 date",
);

export const Sha256Hex = z.string().regex(
  /^[0-9a-f]{64}$/,
  "expected a lowercase hex SHA-256",
);

/** `mv_` + SHA-256 of the version's inputs (see `computeMapVersionId`). */
export const MapVersionId = z.string().regex(
  /^mv_[0-9a-f]{64}$/,
  "expected a map version id",
).brand<"MapVersionId">();
export type MapVersionId = z.infer<typeof MapVersionId>;

/** Stable ids inside a map: stations, lines, features. Compared bytewise. */
export const StableId = z.string().min(1).max(80);

/** Index into the bundle's string table. */
export const StringRef = z.int().min(0);

/** A string-table index, or -1 for "none". */
export const OptionalStringRef = z.int().min(-1);

export const FeedVersionRef = z.object({
  catalog: z.enum(["transitous", "mdb", "transitland", "manual"]),
  feedId: z.string().min(1),
  sha256: Sha256Hex,
  fetchedAt: InstantString,
});
export type FeedVersionRef = z.infer<typeof FeedVersionRef>;

/** Everything outside the author's inputs that a build depends on (02 §1.1). */
export const SourceSnapshot = z.object({
  osmReplicationAt: InstantString,
  /**
   * Day replication sequence of our copy of the planet the OSM data came
   * from (02 §2.2.1). Absent for builds from a Geofabrik extract.
   */
  osmSequence: z.int().min(0).optional(),
  feeds: z.array(FeedVersionRef),
  dem: z.string().min(1),
  basemapBuild: z.string().min(1),
  overtureRelease: z.string().min(1).optional(),
  wikidataDumpAt: InstantString.optional(),
  pipelineVersion: z.string().min(1),
  geoAlgoVersion: z.string().min(1),
});
export type SourceSnapshot = z.infer<typeof SourceSnapshot>;

/**
 * What the map can answer for one question (02 §1.11). It holds for every
 * game size and unit set: the checks look at map data, not at size.
 */
export const QuestionAvailability = z.object({
  state: z.enum(["available", "alwaysNull", "disabled"]),
  /** Machine reason, rendered by the client from the message catalog. Required unless `available`. */
  reason: z.enum(AVAILABILITY_REASONS).optional(),
  /** Message arguments of the reason, such as `layer` or `coveragePct`. */
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
  /** The author's text for `author_disabled`. User content, stored as is. */
  authorReason: z.string().min(1).optional(),
}).refine((a) => (a.state === "available") === (a.reason === undefined), {
  message: "a reason is required unless the question is available",
  path: ["reason"],
});
export type QuestionAvailability = z.infer<typeof QuestionAvailability>;

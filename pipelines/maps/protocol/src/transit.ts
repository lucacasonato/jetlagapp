// What a build reads about transit (02 §1.5, §1.6, §2.9): the feeds and modes
// the author selected, and the author's corrections to the derived stations
// and lines. Both are part of the frozen draft, so they are part of the build's
// input hash and are re-applied on every rebuild.
import { z } from "zod";
import { Sha256Hex, TRANSIT_MODES } from "@jetlag/geo/format";
import { DecisionStamp } from "./stamp.ts";

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

/**
 * How a station, stop or line is named in decisions: the id of a source
 * object, stable across rebuilds.
 *
 * - `osm:n123`, `osm:w45`, `osm:r6` for OSM elements
 * - `gtfs:{feedId}:{stopId}` for a GTFS stop, `gtfs:{feedId}:route:{routeId}`
 *   for a GTFS route
 * - `manual:{id}` for a station the author added
 * - `st_...` for the station id of an earlier build, where a decision names a
 *   station as a whole
 */
export const SourceRef = z.string().min(1).max(200);
export type SourceRef = z.infer<typeof SourceRef>;

/** A station the author adds by hand (02 §1.6 "add a manual station"). */
export const ManualStation = z.object({
  /** Becomes `manual:{id}`. Must not change between builds. */
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  name: z.string().min(1).max(200),
  lon,
  lat,
  modes: z.array(z.enum(TRANSIT_MODES)).min(1),
  decision: DecisionStamp.optional(),
});
export type ManualStation = z.infer<typeof ManualStation>;

/**
 * Author decisions on the derived transit network. All of them are keyed by
 * source ids, never by array positions, so a rebuild with fresher data finds
 * the same objects. A decision whose objects are gone is reported as orphaned
 * (`ORPHANED_DECISIONS`) and has no effect.
 */
export const TransitOverrides = z.object({
  /** Per-station edits. `ref` is any member of the station, or its id. */
  stations: z.array(z.object({
    ref: SourceRef,
    /** The official name for this map. */
    rename: z.string().min(1).max(200).optional(),
    /** Moves the icon. The zone is drawn from here. */
    move: z.object({ lon, lat }).optional(),
    /** Takes the station out of the valid set. `reason` is a code, not prose. */
    remove: z.object({ reason: z.string().min(1).max(40) }).optional(),
    /** Who decided, and when (02 §1.10). Not read by the build. */
    decision: DecisionStamp.optional(),
  })).default([]),
  /** Forces these stops, or the stations containing them, into one station. */
  merges: z.array(z.object({
    refs: z.array(SourceRef).min(2),
    decision: DecisionStamp.optional(),
  })).default([]),
  /** Detaches one stop from the station it would be merged into. */
  splits: z.array(z.object({
    ref: SourceRef,
    decision: DecisionStamp.optional(),
  })).default([]),
  /**
   * Answers to the review queue: the author says two stops are not one
   * station. (The other answer is a `merges` entry.)
   */
  keepSeparate: z.array(z.object({
    refs: z.tuple([SourceRef, SourceRef]),
    decision: DecisionStamp.optional(),
  })).default([]),
  added: z.array(ManualStation).default([]),
  /** Per-line edits. `ref` is the line's route ref (see `SourceRef`). */
  lines: z.array(z.object({
    ref: SourceRef,
    rename: z.string().min(1).max(200).optional(),
    /** 0xRRGGBB. */
    color: z.int().min(0).max(0xffffff).optional(),
    remove: z.boolean().optional(),
    decision: DecisionStamp.optional(),
  })).default([]),
});
export type TransitOverrides = z.infer<typeof TransitOverrides>;

/** One selected GTFS feed. */
export const FeedSelection = z.object({
  /**
   * Where the feed is listed. `transitous`: `feedId` is `{region file}/{source
   * name}`, for example `lu/administration-des-transports-publics`. `mdb`:
   * the Mobility Database id. `manual`: `url` is the feed.
   */
  catalog: z.enum(["transitous", "mdb", "manual"]),
  feedId: z.string().max(120).regex(
    /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)?$/,
  ),
  /** `manual` only. A publisher URL. */
  url: z.string().regex(/^https?:\/\/\S+$/).max(2000).optional(),
  /** Pins the feed version. Omitted: the publisher's current file. */
  sha256: Sha256Hex.optional(),
  /** Only these agencies (ids from `agency.txt`). Omitted: all. */
  agencies: z.array(z.string().min(1)).optional(),
  /** Routes to leave out (`route_id`). */
  excludeRoutes: z.array(z.string().min(1)).default([]),
}).refine((f) => f.catalog !== "manual" || f.url !== undefined, {
  message: "a manual feed needs a url",
  path: ["url"],
});
export type FeedSelection = z.infer<typeof FeedSelection>;

export const TransitInputs = z.object({
  /** The mode filter (02 §1.5). Applies to every source. */
  modes: z.array(z.enum(TRANSIT_MODES)).min(1).default([...TRANSIT_MODES]),
  /** Pinned Transitous catalog commit. Omitted: the newest synced one. */
  catalogCommit: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  feeds: z.array(FeedSelection).max(40).default([]),
  /** OSM stops and route relations as a source (02 §1.5). */
  osm: z.object({ enabled: z.boolean().default(true) }).prefault({}),
  overrides: TransitOverrides.prefault({}),
});
export type TransitInputs = z.infer<typeof TransitInputs>;

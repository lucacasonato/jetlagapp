import type { TransitMode } from "@jetlag/geo/format";
import type { LonLat } from "./geo.ts";

/**
 * A stop-like object from one source, before stops are merged into stations
 * (02 §1.6). Its `ref` is the stable source id that author decisions use.
 */
export interface Candidate {
  ref: string;
  source: "osm" | "gtfs" | "manual";
  /**
   * Which candidate gives a station its icon and name: 3 an OSM station,
   * 2 a GTFS parent station, 1 any other stop or platform.
   */
  rank: 1 | 2 | 3;
  name: string;
  lon: number;
  lat: number;
  /** Bitmask over `TRANSIT_MODES`. */
  modes: number;
  /** A `railway=station` element: two of these with different names are never merged. */
  railStation: boolean;
  /** Ids other sources may use for the same stop (UIC, IFOPT, GTFS stop id). */
  xrefs: string[];
  /** IANA zone of the feed the stop comes from. */
  tz: string | null;
}

/** A PTv2 route relation or a GTFS route as the pattern builder sees it. */
export interface LineSource {
  /** `osm:r123` or `gtfs:{feed}:route:{id}`; what author decisions name. */
  ref: string;
  source: "osm" | "gtfs";
  mode: TransitMode;
  /** The label people use: `ref` or short name, else the long name. */
  name: string;
  /** Normalized `ref` / short name, for matching an OSM line with a GTFS one. */
  matchRef: string;
  color: number | null;
}

/** What one source (a GTFS feed, or the OSM extract) contributes. */
export interface SourceData {
  candidates: Candidate[];
  /** Candidates that the source itself says are one station (GTFS parent, OSM stop_area). */
  groups: string[][];
  lines: LineSource[];
  patterns: PatternSource[];
}

export interface PatternSource {
  line: string;
  /** Candidate refs in travel order, with "1" stops / "0" passes through. */
  stops: string[];
  flags: string;
  shape: LonLat[];
  source: "osm" | "gtfs";
  tripCount: number | null;
  weekdayMask: number | null;
  serviceStart: string | null;
  serviceEnd: string | null;
  headsign: string | null;
}

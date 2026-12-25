import type { CategoryKey } from "@jetlag/geo/format";
import type { CurationDecision } from "@jetlag/maps-protocol";
import type { Geometry } from "./geometry.ts";

export type Confidence = "high" | "medium" | "low";

/**
 * Signal codes (02 §1.10). The editor renders each through the message
 * catalog as `map.signal.<code>`.
 */
export const SIGNAL_CODES = [
  // Name and tags
  "primary_tag_named",
  "name_missing",
  "conflicting_tags",
  "lifecycle_prefix",
  "closed",
  // Sources
  "wikidata_link",
  "wikidata_class_match",
  "wikidata_sitelinks",
  "wikidata_only",
  "overture_corroborated",
  "overture_only",
  "ourairports_only",
  // Size and geometry
  "below_size_threshold",
  "area_unknown",
  // Duplicates and border
  "duplicate_cluster",
  "outside_border_near",
  // Category specific
  "opening_hours_unknown",
  "airport_unverified",
  "airport_not_in_ourairports",
  "no_scheduled_service",
  "military_or_private",
  "speed_upgraded",
  "peak_without_prominence",
  "volcano",
  "kind_garden",
  "kind_protected_area",
  "kind_water_park",
  "kind_petting_zoo",
  "kind_gallery",
  "kind_drive_in",
  "kind_clinic_named_hospital",
  "access_restricted",
  "kind_embassy",
  "country_missing",
  "kind_post_partner",
  "kind_tram_stop",
  "kind_funicular",
  "kind_heritage",
  "kind_pitch_and_putt",
  "indoor",
] as const;
export type SignalCode = (typeof SIGNAL_CODES)[number];

export type OsmType = "node" | "way" | "relation";

/** One object exported from OSM with its geometry. */
export type OsmFeature = {
  /** `osm:n123`, `osm:w123`, `osm:r123`. */
  ref: string;
  type: OsmType;
  id: number;
  tags: Readonly<Record<string, string>>;
  geometry: Geometry;
};

export type Verdict = {
  confidence: Confidence;
  signals: SignalCode[];
  /** The object looks closed or gone; the editor offers "reject" first. */
  suggestReject?: boolean;
};

export type CategoryOptions = Readonly<Record<string, boolean | number>>;

export type ClassifyContext = {
  options: CategoryOptions;
  /** Geodesic area in hectares for polygons. */
  areaHa?: number;
  airports?: AirportIndex;
};

/** OurAirports rows needed to judge an airport (02 §2.2). */
export type AirportRecord = {
  id: string;
  name: string;
  lon: number;
  lat: number;
  iata: string;
  scheduledService: boolean;
  type: string;
};

export type AirportIndex = {
  byIata: ReadonlyMap<string, AirportRecord>;
  all: readonly AirportRecord[];
};

/** One row of the prepared Wikidata subset (02 §2.2). */
export type WikidataRecord = {
  qid: string;
  /** Categories whose class tree the item's `P31` is in. */
  categories: CategoryKey[];
  sitelinks: number;
  name?: string;
  lon?: number;
  lat?: number;
};

/** One row of the prepared Overture Places subset (02 §2.2). */
export type OvertureRecord = {
  id: string;
  name: string;
  /** Overture category id, mapped to a map category on load. */
  category: string;
  confidence: number;
  /** Number of sources that agree. */
  sources: number;
  lon: number;
  lat: number;
};

export type Signals = {
  wikidata?: ReadonlyMap<string, WikidataRecord>;
  overture?: readonly OvertureRecord[];
  airports?: AirportIndex;
};

export type SourceRef = {
  kind: "osm" | "wikidata" | "overture" | "ourairports" | "manual";
  ref: string;
};

/** Where a candidate stands (02 §1.10 tabs). */
export type CandidateStatus =
  | "included"
  | "queue"
  | "suggestion"
  /** The author excluded it. */
  | "rejected"
  | "outside_border";

export type Candidate = {
  /** Stable id: the primary source ref. */
  id: string;
  category: CategoryKey;
  name?: string;
  lonE6: number;
  latE6: number;
  confidence: Confidence;
  signals: SignalCode[];
  suggestReject: boolean;
  status: CandidateStatus;
  sources: SourceRef[];
  openingHours?: string;
  areaHa?: number;
  /** Other candidates this one is a duplicate of (merge suggestion). */
  mergeWith?: string[];
  wikidataSitelinks?: number;
  /** What the object is, as the first matching OSM `key=value`. */
  osmTag?: string;
  /** Stations within the impact radius (queue and suggestions only). */
  impact?: number;
  /** Why an included feature is in the game (02 §1.10). */
  selectedBy?: { ruleId: string } | { decisionId: string };
  /** Author decisions applied to it, oldest first. */
  decisions?: CurationDecision[];
  /** Candidates an author merge absorbed. */
  mergedFrom?: string[];
};

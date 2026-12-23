// Types of the answer engine (02 §4.2, §4.8; 05 §2.5.3).
//
// GEO-03 covers radar, thermometer, measuring and the admin-division
// matching questions. GEO-04 adds the other matching variants (nearest
// point feature, landmass, street, station name length, transit line) and
// tentacles.

import type { Length, UnitSystem } from "@jetlag/rules";
import type {
  LayerFileKey,
  MapBundle,
  PointCategoryKey,
} from "../format/index.ts";
import type { FixUnusableReason } from "../fix.ts";
import type { Fix } from "../fix.ts";

/** `[lon, lat]` in degrees. */
export type LonLatTuple = readonly [lon: number, lat: number];

/** One feature of a layer file (`LAYER_FILE_SPECS` in the format package). */
export type LayerFeature = {
  readonly id: string;
  readonly name?: string;
  /** Division layers: 1..4. */
  readonly level?: number;
  readonly geometry:
    | {
      readonly type: "MultiLineString";
      readonly coordinates: readonly (readonly LonLatTuple[])[];
    }
    | {
      readonly type: "MultiPolygon";
      /** GeoJSON winding and closed rings (first point repeated last). */
      readonly coordinates: readonly (readonly (readonly LonLatTuple[])[])[];
    };
};

/**
 * Ground elevation of the map's DEM. The implementation owns the raster
 * (canonical zoom, 02 §4.2.2) and the bilinear interpolation; the engine
 * rounds to 0.1 m. It must cover the whole border.
 */
export type Dem = {
  /** Ground elevation in metres at a position in degrees. */
  elevationM(lon: number, lat: number): number;
};

/** One way of the street file (`streets.fgb`, 02 §2.5). */
export type StreetWay = {
  readonly id: string;
  /** Curated name; unnamed ways have none. */
  readonly name?: string;
  readonly line: readonly LonLatTuple[];
};

/**
 * Everything one map version provides to the answer engine. The bundle holds
 * the stations and point categories; the line and area layers come from the
 * layer files, the ways from the street file and the elevation from the DEM,
 * which the bundle does not carry.
 */
export type AnswerMap = {
  readonly bundle: MapBundle;
  readonly layers: Partial<Record<LayerFileKey, readonly LayerFeature[]>>;
  /** The street graph. Absent or empty: street matching answers null. */
  readonly streets?: readonly StreetWay[];
  readonly dem: Dem;
};

/** A seeker's fix recorded in the question (anchor, thermometer pins). */
export type SeekerPoint = {
  readonly lat: number;
  readonly lon: number;
  /** Horizontal accuracy in metres. */
  readonly accuracyM: number;
};

export const RADAR_FIXED_IDS = [
  "radar.r1",
  "radar.r2",
  "radar.r3",
  "radar.r4",
  "radar.r5",
  "radar.r6",
  "radar.r7",
  "radar.r8",
  "radar.r9",
] as const;
export type RadarFixedId = (typeof RADAR_FIXED_IDS)[number];

export const THERMOMETER_IDS = [
  "thermometer.t1",
  "thermometer.t2",
  "thermometer.t3",
  "thermometer.t4",
] as const;
export type ThermometerId = (typeof THERMOMETER_IDS)[number];

export const ADMIN_MATCHING_IDS = [
  "matching.admin_1",
  "matching.admin_2",
  "matching.admin_3",
  "matching.admin_4",
] as const;
export type AdminMatchingId = (typeof ADMIN_MATCHING_IDS)[number];

/** Measuring questions that measure to the nearest point feature of a category. */
export const MEASURING_POINT_CATEGORY = {
  "measuring.commercial_airport": "commercial_airport",
  "measuring.rail_station": "rail_station",
  "measuring.mountain": "mountain",
  "measuring.park": "park",
  "measuring.amusement_park": "amusement_park",
  "measuring.zoo": "zoo",
  "measuring.aquarium": "aquarium",
  "measuring.golf_course": "golf_course",
  "measuring.museum": "museum",
  "measuring.movie_theater": "movie_theater",
  "measuring.hospital": "hospital",
  "measuring.library": "library",
  "measuring.foreign_consulate": "foreign_consulate",
} as const satisfies Record<string, PointCategoryKey>;

/** Measuring questions that measure to a line layer. */
export const MEASURING_LINE_LAYER = {
  "measuring.high_speed_line": "high_speed_line",
  "measuring.international_border": "international_border",
  "measuring.admin_1_border": "admin_border_1",
  "measuring.admin_2_border": "admin_border_2",
  "measuring.coastline": "coastline",
} as const satisfies Record<string, LayerFileKey>;

/** Measuring questions that measure to an area layer (0 inside). */
export const MEASURING_AREA_LAYER = {
  "measuring.body_of_water": "body_of_water",
} as const satisfies Record<string, LayerFileKey>;

/** Matching questions that compare the nearest point feature of a category. */
export const MATCHING_POINT_CATEGORY = {
  "matching.commercial_airport": "commercial_airport",
  "matching.mountain": "mountain",
  "matching.park": "park",
  "matching.amusement_park": "amusement_park",
  "matching.zoo": "zoo",
  "matching.aquarium": "aquarium",
  "matching.golf_course": "golf_course",
  "matching.museum": "museum",
  "matching.movie_theater": "movie_theater",
  "matching.hospital": "hospital",
  "matching.library": "library",
  "matching.foreign_consulate": "foreign_consulate",
} as const satisfies Record<string, PointCategoryKey>;
export type MatchingPointId = keyof typeof MATCHING_POINT_CATEGORY;

/** Tentacle questions over a point category. */
export const TENTACLE_POINT_CATEGORY = {
  "tentacle.museums": "museum",
  "tentacle.libraries": "library",
  "tentacle.movie_theaters": "movie_theater",
  "tentacle.hospitals": "hospital",
  "tentacle.zoos": "zoo",
  "tentacle.aquariums": "aquarium",
  "tentacle.amusement_parks": "amusement_park",
} as const satisfies Record<string, PointCategoryKey>;
export type TentaclePointId = keyof typeof TENTACLE_POINT_CATEGORY;

/** The metro line layer: a feature is one line, its id is the line id. */
export const TENTACLE_METRO_ID = "tentacle.metro_lines";
export const TENTACLE_METRO_LAYER =
  "metro_line" as const satisfies LayerFileKey;
export type TentacleId = TentaclePointId | typeof TENTACLE_METRO_ID;
export const TENTACLE_IDS: readonly TentacleId[] = [
  ...Object.keys(TENTACLE_POINT_CATEGORY) as TentaclePointId[],
  TENTACLE_METRO_ID,
];

export type MeasuringPointId = keyof typeof MEASURING_POINT_CATEGORY;
export type MeasuringLineId = keyof typeof MEASURING_LINE_LAYER;
export type MeasuringAreaId = keyof typeof MEASURING_AREA_LAYER;
export type MeasuringId =
  | MeasuringPointId
  | MeasuringLineId
  | MeasuringAreaId
  | "measuring.sea_level";

type Common = {
  /** Selects the catalog value set. It is never converted (V2-2). */
  readonly units: UnitSystem;
  /** The Send instant. Fix ages are relative to it (02 §4.2.1). */
  readonly now: Temporal.Instant;
  /** The hider anchor's fix. `null`: no fix at all. */
  readonly hider: Fix | null;
};

export type AnswerInput =
  | Common & {
    readonly question: RadarFixedId;
    readonly anchor: SeekerPoint;
  }
  | Common & {
    readonly question: "radar.choose";
    readonly anchor: SeekerPoint;
    /** In the room's unit system; any `D > 0`. */
    readonly distance: Length;
  }
  | Common & {
    readonly question: ThermometerId;
    readonly start: SeekerPoint;
    readonly end: SeekerPoint;
  }
  | Common & {
    readonly question: AdminMatchingId;
    readonly anchor: SeekerPoint;
  }
  | Common & {
    readonly question: MeasuringId;
    readonly anchor: SeekerPoint;
  }
  | Common & {
    readonly question:
      | MatchingPointId
      | "matching.landmass"
      | "matching.street_or_path";
    readonly anchor: SeekerPoint;
  }
  /**
   * Station-based questions need no hider fix: they depend on the locked
   * station (02 §4.1), so `hider` is not read.
   */
  | Common & {
    readonly question: "matching.station_name_length";
    /** The hider's locked station (station id). */
    readonly hiderStation: string;
    /** The seekers' station (station id). */
    readonly seekerStation: string;
  }
  | Common & {
    readonly question: "matching.transit_line";
    readonly hiderStation: string;
    /** The stop pattern the seekers ride: index into the bundle's patterns. */
    readonly pattern: number;
  }
  | Common & {
    readonly question: TentacleId;
    readonly anchor: SeekerPoint;
  };

export type AnswerValue =
  | "yes"
  | "no"
  | "hotter"
  | "colder"
  | "closer"
  | "further"
  | "null"
  | "not_within_reach"
  /** Tentacles: the nearest feature of the candidate set (its id). */
  | { readonly place: string };

/** A feature named in an explanation. */
export type FeatureRef = {
  readonly id: string;
  readonly name: string | null;
};

/** The nearest feature of a measuring question, from one side. */
export type NearestFact = FeatureRef & {
  /** Rounded to whole centimetres; 0 inside an area. */
  readonly distanceCm: number;
  /** The nearest point on the feature, or null inside an area. */
  readonly at: { readonly lon: number; readonly lat: number } | null;
};

/** The division a point belongs to. */
export type DivisionFact = FeatureRef & {
  /**
   * Other divisions that shared the point within the boundary tolerance
   * (02 §4.2.1). The lowest id was taken. Empty away from boundaries.
   */
  readonly tiedWith: readonly string[];
};

/** The landmass a point is on, or the nearest one when it is on water. */
export type LandmassFact = DivisionFact & {
  /** Rounded to whole centimetres; 0 on land. */
  readonly distanceCm: number;
};

/** A street entity (02 §4.2.2) and the nearest point on it. */
export type StreetFact = NearestFact & {
  /** Ids of the ways that make up the street. */
  readonly wayIds: readonly string[];
};

/** A station in a station-based explanation. */
export type StationFact = FeatureRef & {
  /** Grapheme count of the curated name. */
  readonly nameLength: number;
};

/** One entry of a stop pattern. */
export type PatternStopFact = FeatureRef & {
  /** False for pass-through entries. */
  readonly stops: boolean;
};

/** What the hider sees next to the locked answer (02 §4.8). Distances in cm. */
export type AnswerExplanation =
  | {
    readonly kind: "radar";
    /** `dist(A, H)`, whole centimetres. */
    readonly distanceCm: number;
    /** The radius, exact (¼ mi is 40233.6). */
    readonly radiusCm: number;
  }
  | {
    readonly kind: "thermometer";
    /** `dist(S, H)` and `dist(E, H)`, whole centimetres. */
    readonly startDistanceCm: number;
    readonly endDistanceCm: number;
    /**
     * `dist(S, E)`, whole centimetres. The rules side checks it against the
     * chosen distance before the question is sent (01 §4.4.4).
     */
    readonly startEndDistanceCm: number;
  }
  | {
    readonly kind: "matching_division";
    readonly level: 1 | 2 | 3 | 4;
    readonly seeker: DivisionFact | null;
    readonly hider: DivisionFact | null;
  }
  | {
    readonly kind: "matching_nearest";
    /** The point category. */
    readonly layer: string;
    /** Null when the category is empty inside the border. */
    readonly seeker: NearestFact | null;
    readonly hider: NearestFact | null;
  }
  | {
    readonly kind: "matching_landmass";
    readonly seeker: LandmassFact | null;
    readonly hider: LandmassFact | null;
  }
  | {
    readonly kind: "matching_street";
    /** Null when the street layer is empty. */
    readonly seeker: StreetFact | null;
    readonly hider: StreetFact | null;
  }
  | {
    readonly kind: "matching_station_name_length";
    readonly seeker: StationFact;
    readonly hider: StationFact;
  }
  | {
    readonly kind: "matching_transit_line";
    readonly line: FeatureRef;
    readonly headsign: string | null;
    readonly hider: FeatureRef;
    /** The whole pattern in order, with stop flags (02 open question 11). */
    readonly stops: readonly PatternStopFact[];
    /** The hider's station is a stop of the pattern. */
    readonly hiderStops: boolean;
  }
  | {
    readonly kind: "tentacle";
    /** The point category or line layer. */
    readonly layer: string;
    /** `R`, exact (1 mi is 160934.4). */
    readonly radiusCm: number;
    /** `dist(A, H)`, whole centimetres. */
    readonly distanceCm: number;
    /**
     * Every feature within `R` of the seekers, nearest first, with its
     * distance from the seekers. The seekers' side only.
     */
    readonly candidates: readonly NearestFact[];
    /**
     * The candidate nearest to the hider, with the hider's distance. Null
     * when out of reach or when there are no candidates.
     */
    readonly nearest: NearestFact | null;
  }
  | {
    readonly kind: "measuring_distance";
    /** The measured category or layer key. */
    readonly layer: string;
    /** Null when the layer is empty inside the border. */
    readonly seeker: NearestFact | null;
    readonly hider: NearestFact | null;
  }
  | {
    readonly kind: "measuring_elevation";
    /** Ground elevation in decimetres (rounded to 0.1 m), signed. */
    readonly seekerDm: number;
    readonly hiderDm: number;
  };

export type AnswerResult =
  | {
    readonly status: "answer";
    readonly answer: AnswerValue;
    /**
     * The decision margin is below the fix accuracy (01 §4.7, 05 §2.5.2). The
     * answer stays binding. Hider-private, never shown to seekers.
     */
    readonly borderline: boolean;
    /**
     * Decision margin in centimetres, or null when there is none (null
     * answers, sea level). Radar: `|d - r|`. Thermometer: distance from H to
     * the bisector of S and E. Measuring: `|dH - dA|`.
     */
    readonly marginCm: number | null;
    /**
     * The hider fix the answer is based on ("based on your location at ...").
     * Null for station-based questions, which use no fix.
     */
    readonly basis: {
      readonly fixAt: Temporal.Instant;
      readonly accuracyM: number;
    } | null;
    readonly explanation: AnswerExplanation;
  }
  /** No usable hider fix: the hider asserts the answer (02 §4.2.3). */
  | {
    readonly status: "location_unavailable";
    readonly reason: FixUnusableReason | "missing";
  };

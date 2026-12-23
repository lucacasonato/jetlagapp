// Types of the answer engine (02 §4.2, §4.8; 05 §2.5.3).
//
// GEO-03 covers radar, thermometer, measuring and the admin-division
// matching questions. GEO-04 extends `AnswerInput` and `AnswerExplanation`
// with the remaining matching variants and tentacles.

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

/**
 * Everything one map version provides to the answer engine. The bundle holds
 * the stations and point categories; the line and area layers come from the
 * layer files and the elevation from the DEM, which the bundle does not carry.
 */
export type AnswerMap = {
  readonly bundle: MapBundle;
  readonly layers: Partial<Record<LayerFileKey, readonly LayerFeature[]>>;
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
  };

export type AnswerValue =
  | "yes"
  | "no"
  | "hotter"
  | "colder"
  | "closer"
  | "further"
  | "null";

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
    /** The hider fix the answer is based on ("based on your location at ..."). */
    readonly basis: {
      readonly fixAt: Temporal.Instant;
      readonly accuracyM: number;
    };
    readonly explanation: AnswerExplanation;
  }
  /** No usable hider fix: the hider asserts the answer (02 §4.2.3). */
  | {
    readonly status: "location_unavailable";
    readonly reason: FixUnusableReason | "missing";
  };

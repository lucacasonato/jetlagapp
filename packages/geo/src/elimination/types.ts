// Types of the seeker elimination engine (02 §4.1, §4.3-4.5).
//
// The engine only takes what seekers know: the public question log with its
// answers, the seekers' own pins, public card events and manual annotations,
// and the map. There is no field for the hider's location, station, fix or
// computation, and nothing in this folder imports the answer engine or `Fix`
// (a test checks that). A hider value cannot be passed by accident because no
// input type has a place for it.

import type { Length } from "@jetlag/rules";
import type {
  AdminMatchingId,
  AnswerValue,
  LonLatTuple,
  MatchingPointId,
  MeasuringId,
  RadarFixedId,
  SeekerPoint,
  TentacleId,
  ThermometerId,
} from "../answer/types.ts";
import type { LonLat } from "../geodesic.ts";

export type { LonLat, SeekerPoint };

/**
 * A question as the seekers asked it: the catalog id and the seeker-side
 * inputs of the ask intent. The room's unit system picks the catalog value
 * (`EliminationInput.units`). Station-based questions carry the seekers'
 * station or pattern, never the hider's station.
 */
export type AskedQuestion =
  | { readonly question: RadarFixedId; readonly anchor: SeekerPoint }
  | {
    readonly question: "radar.choose";
    readonly anchor: SeekerPoint;
    /** In the room's unit system; any `D > 0`. */
    readonly distance: Length;
  }
  | {
    readonly question: ThermometerId;
    readonly start: SeekerPoint;
    readonly end: SeekerPoint;
  }
  | {
    readonly question:
      | AdminMatchingId
      | MatchingPointId
      | "matching.landmass"
      | "matching.street_or_path";
    readonly anchor: SeekerPoint;
  }
  | {
    readonly question: "matching.station_name_length";
    /** The seekers' station σA (station id). */
    readonly seekerStation: string;
  }
  | {
    readonly question: "matching.transit_line";
    /** Index into the bundle's patterns. */
    readonly pattern: number;
  }
  | {
    readonly question: MeasuringId;
    readonly anchor: SeekerPoint;
    /**
     * Sea level only: the seekers' ground elevation in decimetres, if the
     * client already has it. Else it comes from the DEM.
     */
    readonly seekerElevationDm?: number;
  }
  | { readonly question: TentacleId; readonly anchor: SeekerPoint };

/** A polygon as GeoJSON rings: outer ring, then holes. Closed or open. */
export type PolygonRings = readonly (readonly LonLatTuple[])[];

/** What a constraint says. Everything here is public or seeker-made. */
export type ConstraintSpec =
  /** A question with its public answer (02 §4.3). */
  | {
    readonly kind: "question";
    readonly asked: AskedQuestion;
    readonly answer: AnswerValue;
  }
  /**
   * The hider is outside every circle (02 §4.1: Bridge Troll, Landline,
   * Freewheeler, Blind Wanderer, Plagued Word casts; seekers were at least
   * `radius` from the hider).
   */
  | {
    readonly kind: "outside_circles";
    readonly centers: readonly LonLat[];
    readonly radius: Length;
  }
  /** The hider is inside every circle (Long Shot cast). */
  | {
    readonly kind: "inside_circles";
    readonly centers: readonly LonLat[];
    readonly radius: Length;
  }
  /**
   * The hider is at least as close to `near` as to `far` (U-Turn, Mediocre
   * Travel Agent): the thermometer-like bisector.
   */
  | {
    readonly kind: "closer_to";
    readonly near: LonLat;
    readonly far: LonLat;
  }
  /**
   * End game announced to the seekers: the stations whose zone holds one of
   * the seekers' positions at that moment.
   */
  | { readonly kind: "seekers_in_zone"; readonly positions: readonly LonLat[] }
  /** Station marks: Long Shot guesses, cleared zones, photo matches. */
  | {
    readonly kind: "stations";
    readonly ids: readonly string[];
    /** `only`: nothing else remains. `except`: these are eliminated. */
    readonly relation: "only" | "except";
  }
  /** A seeker-drawn "eliminate area" polygon (02 §4.6). */
  | {
    readonly kind: "eliminate_area";
    readonly polygons: readonly PolygonRings[];
  };

/** One constraint of the list the seekers see (`ConstraintList`). */
export type Constraint = {
  /** Stable id, used in reasons and as the cache key. */
  readonly id: string;
  /**
   * Zone epoch it was asked in (02 §4.1): a Move starts a new one. Called
   * `generation` here because the time lint reads `epoch` as a timestamp.
   */
  readonly generation: number;
  /** Seekers can switch any constraint off. */
  readonly enabled: boolean;
  /**
   * Trickster window or hider-asserted answer. The engine still applies it
   * (default view); the flag is for the UI, which draws it hatched.
   */
  readonly possiblyFalse: boolean;
  /**
   * Asked after the end game started, when the hider is fixed at the hiding
   * spot. Only used in strict mode.
   */
  readonly inEndGame: boolean;
  readonly spec: ConstraintSpec;
};

export type EliminationInput = {
  /** The room's unit system. It selects the catalog value of radar, tentacle. */
  readonly units: "metric" | "imperial";
  /** Current zone radius, Tiny Home and Prosperous Home applied. */
  readonly zoneRadius: Length;
  /** Current zone epoch. Constraints of other generations are ignored. */
  readonly generation: number;
  readonly constraints: readonly Constraint[];
  /**
   * Strict mode (02 §4.1, §4.5): the end game started and the seekers know
   * it (`announceEndGameToSeekers`). Constraints marked `inEndGame` must then
   * hold together at one point. Leave off under Untethered Spirit.
   */
  readonly strict: boolean;
  /** Clip zones to the border and exclusion zones (02 open question 2). Default true. */
  readonly clipZone?: boolean;
};

export type SkipReason =
  /** The constraint does not constrain anything (null answer, empty layer). */
  | "no_constraint"
  /** The answer cannot follow from the question inputs on this map. */
  | "inconsistent"
  /** Needs the DEM and the seekers' elevation was not given. */
  | "needs_dem";

/** Message id with parameters, shown in `StationDetailSheet`. */
export type EliminationReason = {
  readonly constraintId: string;
  /** Stable key, `elimination.<family>.<outcome>`. */
  readonly code: string;
  readonly params: Readonly<Record<string, string | number>>;
};

export type EliminatedStation = {
  readonly station: string;
  readonly reason: EliminationReason;
};

export type EliminationResult = {
  /** Number of stations in the map. */
  readonly total: number;
  /** Remaining station ids in bundle order. */
  readonly remaining: readonly string[];
  /** One entry per eliminated station: the first constraint that did it. */
  readonly eliminated: readonly EliminatedStation[];
  /** Constraints that were not applied, and why. */
  readonly skipped: readonly {
    readonly constraintId: string;
    readonly reason: SkipReason;
  }[];
  /** Ids of the constraints that were applied, in input order. */
  readonly applied: readonly string[];
  /** The joint end-game test ran (strict mode with end-game constraints). */
  readonly strictApplied: boolean;
};

/** A multipolygon in degrees: polygons of rings (outer first, then holes), closed. */
export type MultiPolygon = [number, number][][][];

export type MaskResult = {
  /** Border minus the union of the remaining zones (02 §4.5). */
  readonly mask: MultiPolygon;
  /** Union of the remaining zones, clipped to the border and exclusions. */
  readonly candidates: MultiPolygon;
  /**
   * Strict view: candidates intersected with the regions of the end-game
   * constraints. Null unless strict mode applies.
   */
  readonly strict: MultiPolygon | null;
  /** End-game constraints without a polygon form (the strict view ignores them). */
  readonly strictSkipped: readonly string[];
};

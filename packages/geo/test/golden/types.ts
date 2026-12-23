import type { GoldenMap } from "./map.ts";

// Shapes of the golden expectations (GEO-02) and of the `computeAnswer`
// function they will run against (GEO-03, GEO-04).
//
// Sources: 02 §4.2.1 (inputs, fix usability, ties, boundaries, null), §4.2.2
// (per-question computation), 01 §4.4 (catalog ids and answer kinds), 01 §4.7
// (borderline) and 05 §2.5.2 (borderline for measuring).

/** `[lonE7, latE7]`: degrees in units of 1e-7. This is the quantisation the geo engine uses (02 §4.2.1). */
export type PointE7 = readonly [lonE7: number, latE7: number];

export type UnitSystem = "metric" | "imperial";

// TODO(GEO-01): import these from the geo package once the usability check
// exists there. Canonical values: 02 §4.2.1.
/** A fix is usable when its age is at most this (`Temporal.Duration` string). */
export const FIX_MAX_AGE = "PT60S";
/** A fix is usable when its accuracy is at most this many metres. */
export const FIX_MAX_ACCURACY_M = 50;

/** The hider anchor's fix, as sent with the answer intent. */
export type HiderFix = {
  at: PointE7;
  accuracyM: number;
  /** How long before `now` the fix was taken (`Temporal.Duration` string). */
  age: string;
};

/** A seeker fix recorded in the question (anchor, thermometer pins). */
export type SeekerFix = { at: PointE7; accuracyM: number };

export type RadarId =
  | "radar.r1"
  | "radar.r2"
  | "radar.r3"
  | "radar.r4"
  | "radar.r5"
  | "radar.r6"
  | "radar.r7"
  | "radar.r8"
  | "radar.r9"
  | "radar.choose";

export type ThermometerId =
  | "thermometer.t1"
  | "thermometer.t2"
  | "thermometer.t3"
  | "thermometer.t4";

export type MatchingId =
  | "matching.admin_1"
  | "matching.admin_2"
  | "matching.admin_3"
  | "matching.admin_4"
  | "matching.amusement_park"
  | "matching.aquarium"
  | "matching.commercial_airport"
  | "matching.foreign_consulate"
  | "matching.golf_course"
  | "matching.hospital"
  | "matching.landmass"
  | "matching.library"
  | "matching.mountain"
  | "matching.movie_theater"
  | "matching.museum"
  | "matching.park"
  | "matching.station_name_length"
  | "matching.street_or_path"
  | "matching.transit_line"
  | "matching.zoo";

export type MeasuringId =
  | "measuring.admin_1_border"
  | "measuring.admin_2_border"
  | "measuring.amusement_park"
  | "measuring.aquarium"
  | "measuring.body_of_water"
  | "measuring.coastline"
  | "measuring.commercial_airport"
  | "measuring.foreign_consulate"
  | "measuring.golf_course"
  | "measuring.high_speed_line"
  | "measuring.hospital"
  | "measuring.international_border"
  | "measuring.library"
  | "measuring.mountain"
  | "measuring.movie_theater"
  | "measuring.museum"
  | "measuring.park"
  | "measuring.rail_station"
  | "measuring.sea_level"
  | "measuring.zoo";

export type TentacleId =
  | "tentacle.amusement_parks"
  | "tentacle.aquariums"
  | "tentacle.hospitals"
  | "tentacle.libraries"
  | "tentacle.metro_lines"
  | "tentacle.movie_theaters"
  | "tentacle.museums"
  | "tentacle.zoos";

export type QuestionId =
  | RadarId
  | ThermometerId
  | MatchingId
  | MeasuringId
  | TentacleId;

/** Every computed question variant (photo questions are human, 01 §4.4.5). */
export const ALL_QUESTION_IDS: readonly QuestionId[] = [
  "radar.r1",
  "radar.r2",
  "radar.r3",
  "radar.r4",
  "radar.r5",
  "radar.r6",
  "radar.r7",
  "radar.r8",
  "radar.r9",
  "radar.choose",
  "thermometer.t1",
  "thermometer.t2",
  "thermometer.t3",
  "thermometer.t4",
  "matching.admin_1",
  "matching.admin_2",
  "matching.admin_3",
  "matching.admin_4",
  "matching.amusement_park",
  "matching.aquarium",
  "matching.commercial_airport",
  "matching.foreign_consulate",
  "matching.golf_course",
  "matching.hospital",
  "matching.landmass",
  "matching.library",
  "matching.mountain",
  "matching.movie_theater",
  "matching.museum",
  "matching.park",
  "matching.station_name_length",
  "matching.street_or_path",
  "matching.transit_line",
  "matching.zoo",
  "measuring.admin_1_border",
  "measuring.admin_2_border",
  "measuring.amusement_park",
  "measuring.aquarium",
  "measuring.body_of_water",
  "measuring.coastline",
  "measuring.commercial_airport",
  "measuring.foreign_consulate",
  "measuring.golf_course",
  "measuring.high_speed_line",
  "measuring.hospital",
  "measuring.international_border",
  "measuring.library",
  "measuring.mountain",
  "measuring.movie_theater",
  "measuring.museum",
  "measuring.park",
  "measuring.rail_station",
  "measuring.sea_level",
  "measuring.zoo",
  "tentacle.amusement_parks",
  "tentacle.aquariums",
  "tentacle.hospitals",
  "tentacle.libraries",
  "tentacle.metro_lines",
  "tentacle.movie_theaters",
  "tentacle.museums",
  "tentacle.zoos",
];

type Common = {
  /** Room unit system. It selects the catalog value set and is never converted (V2-2). */
  units: UnitSystem;
  /** The Send instant (`Temporal.Instant` string). Fix ages are relative to it. */
  now: string;
  /** The hider anchor's fix. `null` = no fix at all. */
  hider: HiderFix | null;
};

/** A length in the unit it was typed in, for `radar.choose`. */
export type ChosenDistance = { value: number; unit: "m" | "km" | "ft" | "mi" };

export type AnswerInput =
  | Common & {
    question: Exclude<RadarId, "radar.choose">;
    anchor: SeekerFix;
  }
  | Common & {
    question: "radar.choose";
    anchor: SeekerFix;
    distance: ChosenDistance;
  }
  | Common & {
    question: ThermometerId;
    start: SeekerFix;
    end: SeekerFix;
  }
  | Common & {
    question: Exclude<
      MatchingId,
      "matching.station_name_length" | "matching.transit_line"
    >;
    anchor: SeekerFix;
  }
  | Common & {
    question: "matching.station_name_length";
    /** The hider's locked station σ (station id). */
    hiderStation: string;
    /** The seekers' station σA (station id). */
    seekerStation: string;
  }
  | Common & {
    question: "matching.transit_line";
    hiderStation: string;
    /** The stop pattern the seekers ride (index into the bundle's pattern table). */
    pattern: number;
  }
  | Common & {
    question: MeasuringId;
    anchor: SeekerFix;
  }
  | Common & {
    question: TentacleId;
    anchor: SeekerFix;
  };

/** What a tentacle names: a point feature id, or a metro line id. */
export type Place = { place: string };

export type Answer =
  | "yes"
  | "no"
  | "hotter"
  | "colder"
  | "closer"
  | "further"
  | "null"
  | "not_within_reach"
  | Place;

export type AnswerResult =
  | {
    status: "answer";
    answer: Answer;
    /**
     * Whether the decision margin is below the fix accuracy (01 §4.7,
     * 05 §2.5.2). Only checked when the expectation sets it.
     */
    borderline?: boolean;
  }
  /** No usable hider fix (`FIX_MAX_AGE` / `FIX_MAX_ACCURACY`): the hider asserts (02 §4.2.3). */
  | { status: "location_unavailable" };

/**
 * The shape GEO-03/04 are expected to provide. The golden harness calls it
 * with the golden map and one input.
 */
export type ComputeAnswer = (
  map: GoldenMap,
  input: AnswerInput,
) => AnswerResult;

export type Tag =
  /** Plain case with a wide margin. */
  | "basic"
  /** Two features or two distances are equal; the tie rule decides. */
  | "tie"
  /** A point exactly on (or within tolerance of) a decision boundary. */
  | "boundary"
  | "null"
  /** Fix age or accuracy decides usability. */
  | "fix"
  /** Imperial and metric values differ for the same catalog entry (V2-2). */
  | "paired-units"
  | "borderline"
  /** The plan leaves the semantic open; the default is used (see `note`). */
  | "open-semantic"
  /** Follows from the plan text but is not stated as a rule there. */
  | "inferred";

/** A distance quoted in `why`, checked against the independent reference. */
export type DistanceCheck = {
  from: PointE7;
  to: PointE7;
  meters: number;
  /** Allowed error in metres. Default 0.5. */
  tolM?: number;
};

export type GoldenCase = {
  /** Unique, stable id. */
  id: string;
  /** Rule source, e.g. "02 §4.2.2 radar". */
  spec: string;
  tags: readonly Tag[];
  input: AnswerInput;
  expected: AnswerResult;
  /** One line: why this is the answer. Distances are metres. */
  why: string;
  /** Set on `open-semantic` and `inferred` cases. */
  note?: string;
  /** Point-to-point distances from `why`, verified by the self-check. */
  checks?: readonly DistanceCheck[];
};

// Types of the curse condition engine and the classifiers (02 §5.4-5.6).
//
// Inputs are plain data: fixes with instants, the map, the room's size and
// unit system. Nothing reads a clock or the network.

import type { PairedLength, Size, UnitSystem } from "@jetlag/rules";
import type { Fix } from "../fix.ts";
import type { AnswerMap, LonLatTuple } from "../answer/index.ts";

/** What the seeker device's activity recognition reports (native only). */
export type Activity =
  | "still"
  | "walking"
  | "running"
  | "cycling"
  | "automotive"
  | "unknown";

/** A location sample of one member's trail. */
export type TrailSample = Fix & {
  /** Device speed over ground in m/s, when the device reports one. */
  readonly speedMps?: number | null;
  readonly activity?: Activity | null;
};

/** One seeker's samples. Empty means the seeker has no fix at all. */
export type SeekerTrack = {
  readonly id: string;
  readonly samples: readonly TrailSample[];
};

/** One way of the street layer. Only named ways matter for Grass-Toucher. */
export type StreetWay = {
  readonly id: string;
  /** Curated name; unnamed ways have none. */
  readonly name?: string;
  readonly line: readonly LonLatTuple[];
};

/**
 * The map version for the condition engine. The street layer is not part of
 * `AnswerMap` yet, so it is an optional extra.
 * TODO(GEO-04): take the street graph from `AnswerMap` once it is defined there.
 */
export type ConditionMap = AnswerMap & {
  readonly streets?: readonly StreetWay[];
};

/** A hiding zone. Structurally the rules' `ZoneVersion` (01 §1.4). */
export type ZoneSpec = {
  readonly center: { readonly lat: number; readonly lon: number };
  readonly baseRadius: PairedLength;
  /** Product of the Tiny Home and Prosperous Home effects. */
  readonly radiusFactor: number;
};

// ---- Transit classifier ----------------------------------------------------

export type TransitState = "off_transit" | "on_transit" | "unknown";

/** Why the classifier decided as it did. */
export type TransitBasis =
  /** The device's activity recognition says walking or still. */
  | "activity"
  /** Median speed over the window is below the walking limit. */
  | "slow"
  /** Slow median, but at line speed on a transit line right now. */
  | "on_line"
  /** Median speed is above the walking limit. */
  | "fast"
  /** No usable samples, or no speed could be determined. */
  | "insufficient";

export type TransitClassification = {
  readonly state: TransitState;
  readonly basis: TransitBasis;
  /** Median speed over the window in m/s; null when unknown. */
  readonly medianSpeedMps: number | null;
  /** Latest speed in the window; null when unknown. */
  readonly latestSpeedMps: number | null;
  /**
   * Whether the latest position is within `TRANSIT_LINE_NEAR_M` of a pattern
   * shape. Only computed when it decides the outcome, else null.
   */
  readonly nearLine: boolean | null;
};

// ---- Zone ------------------------------------------------------------------

/** `near_edge` is the yellow banner of 02 §5.3. */
export type ZoneState = "inside" | "near_edge" | "outside";

export type ZoneClassification = {
  readonly state: ZoneState;
  /** `dist(point, center)` in whole centimetres. */
  readonly distanceCm: number;
  /** The current radius, exact (¼ mi is 40233.6 cm). */
  readonly radiusCm: number;
  /** `distanceCm <= radiusCm`. */
  readonly inside: boolean;
};

// ---- Curse conditions ------------------------------------------------------

export type CurseContext = {
  readonly units: UnitSystem;
  readonly size: Size;
  /** The cast instant. Fix ages are relative to it (02 §4.2.1). */
  readonly now: Temporal.Instant;
  /** The hider anchor's fix. `null`: none. */
  readonly hider: Fix | null;
  /** Every seeker on the seeker side (human seekers only). */
  readonly seekers: readonly SeekerTrack[];
  /** Current zone, for Tiny Home. */
  readonly zone?: ZoneSpec;
  /** Mediocre Travel Agent: the destination the hider picked. */
  readonly destination?: { readonly lat: number; readonly lon: number };
  /** U-Turn: the confirmed pattern (index into `bundle.patterns`). */
  readonly pattern?: number;
};

/** Per seeker facts behind a distance condition. */
export type SeekerFact = {
  readonly id: string;
  /** Distance used by the condition in whole centimetres; null: none exists. */
  readonly distanceCm: number | null;
  /** The feature measured to, when the condition measures to one. */
  readonly featureId: string | null;
  readonly ok: boolean;
  /** Other values behind the decision, by name (distances in cm). */
  readonly detail?: Readonly<Record<string, number | boolean | null>>;
};

export type AssertedReason =
  /** The hider has no usable fix (missing, stale or inaccurate). */
  | "hider_fix_unusable"
  /** No seeker has a usable fix. */
  | "no_seeker_fix"
  /** The card's condition is honor system by design. */
  | "asserted_only"
  /** Depends on game state the rules package owns. */
  | "game_state"
  /** The map has no data for it (for example no street layer). */
  | "layer_unavailable"
  /** The cast flow has not supplied an input the condition needs. */
  | "missing_input"
  /** A computed condition id this engine does not know. */
  | "unsupported";

export type ConditionOutcome =
  /** C: a check mark or a cross from data. A cross blocks casting. */
  | {
    readonly check: "computed";
    readonly pass: boolean;
    readonly seekers: readonly SeekerFact[];
    /** Facts that are not per seeker, by name (distances in cm). */
    readonly facts: Readonly<Record<string, number | string | boolean | null>>;
  }
  /**
   * P: computed for the seekers that have a usable fix. `pass` false is
   * already a cross. `missing` names the seekers without one; they must be
   * asserted.
   */
  | {
    readonly check: "partial";
    readonly pass: boolean;
    readonly seekers: readonly SeekerFact[];
    readonly missing: readonly string[];
    readonly facts: Readonly<Record<string, number | string | boolean | null>>;
  }
  /** The heuristic hint for an off-transit condition. The hider asserts. */
  | {
    readonly check: "classifier";
    readonly hint: TransitState;
    readonly seekers: readonly {
      readonly id: string;
      readonly classification: TransitClassification;
    }[];
    readonly missing: readonly string[];
  }
  /** A: honor system, or the data to compute it is missing. */
  | {
    readonly check: "asserted";
    readonly reason: AssertedReason;
    /** U-Turn: patterns the trail fits, when none is confirmed yet. */
    readonly suggestedPatterns?: readonly number[];
  };

export type ConditionResult = {
  /** The catalog condition id, or `zone_radius` for the Tiny Home cost. */
  readonly id: string;
  readonly outcome: ConditionOutcome;
};

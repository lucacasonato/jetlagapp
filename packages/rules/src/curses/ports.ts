// What the curse machine needs from outside (01 §5.4, §8.1, 02 §5.5).
//
// `CurseConditionPort` is implemented on the server (SRV-10) over the geo
// package's `evaluateCurseConditions`. This package does not import
// `@jetlag/geo`; the result types below are structurally the geo ones, so its
// output is assignable. Tests use `FakeConditions`.
import type { CardDef } from "../catalog/card-schema.ts";
import type { Rng } from "../rng.ts";
import type { PairedLength, Size, UnitSystem } from "../units.ts";
import type { GeoPoint } from "../run/state.ts";
import type { GeoFix } from "../questions/state.ts";

/** A hiding zone as the geo package reads it (Tiny Home). */
export interface CurseZone {
  readonly center: GeoPoint;
  readonly baseRadius: PairedLength;
  readonly radiusFactor: number;
}

/**
 * One evaluation of a curse's casting conditions. The fixes of the hider
 * anchor and of the seekers are not part of the request: the adapter reads
 * them from the location store as of `now`, the server receipt time.
 */
export interface CurseConditionRequest {
  readonly card: CardDef;
  readonly size: Size;
  readonly units: UnitSystem;
  /** The cast instant. Fix ages are judged against it (02 §4.2.1). */
  readonly now: Temporal.Instant;
  /** The current zone, for Tiny Home. */
  readonly zone?: CurseZone;
  /** Mediocre Travel Agent: the destination the hider picked. */
  readonly destination?: GeoPoint;
  /** U-Turn: the route pattern the hider confirmed. */
  readonly pattern?: number;
}

/** Per seeker facts behind a distance condition. */
export interface CurseSeekerFact {
  readonly id: string;
  readonly distanceCm: number | null;
  readonly featureId: string | null;
  readonly ok: boolean;
  readonly detail?: Readonly<Record<string, number | boolean | null>>;
}

type Facts = Readonly<Record<string, number | string | boolean | null>>;

/** C, P, K or A, as in the 02 §5.5 table. */
export type CurseConditionOutcome =
  /** C: a check mark or a cross from data. A cross blocks casting. */
  | {
    readonly check: "computed";
    readonly pass: boolean;
    readonly seekers: readonly CurseSeekerFact[];
    readonly facts: Facts;
  }
  /** P: computed for the seekers that have a usable fix. `missing` is asserted. */
  | {
    readonly check: "partial";
    readonly pass: boolean;
    readonly seekers: readonly CurseSeekerFact[];
    readonly missing: readonly string[];
    readonly facts: Facts;
  }
  /** K: a hint for an off-transit condition. The hider asserts. */
  | {
    readonly check: "classifier";
    readonly hint: "off_transit" | "on_transit" | "unknown";
    readonly seekers: readonly {
      readonly id: string;
      readonly classification: unknown;
    }[];
    readonly missing: readonly string[];
  }
  /** A: honor system, or the data to compute it is missing. */
  | {
    readonly check: "asserted";
    /**
     * Why. `hider_fix_unusable` blocks the cast (the hider's own location
     * never falls back). `missing_input` means the cast did not supply an
     * input the condition needs. `no_seeker_fix` is the stale-seeker case.
     */
    readonly reason: string;
    readonly suggestedPatterns?: readonly number[];
  };

export interface CurseConditionResult {
  /** The catalog condition id, or `zone_radius` for the Tiny Home cost. */
  readonly id: string;
  readonly outcome: CurseConditionOutcome;
}

/**
 * One computed next-question constraint, judged when the seekers ask (01 §5.5.2
 * Rewind, Grass-Toucher, Blind Wanderer, Freewheeler). The adapter reads the
 * distances and the street layer from the card and the referee map.
 */
export interface AskConstraintRequest {
  readonly card: CardDef;
  /** The catalog constraint id, e.g. `rewind_ask_from_last_place`. */
  readonly constraint: string;
  readonly size: Size;
  readonly units: UnitSystem;
  readonly now: Temporal.Instant;
  /** The ask fix. A manual pin has `manual` set and is judged as it is. */
  readonly askFix: GeoFix;
  readonly manual: boolean;
  /**
   * The point to compare with: the previous ask location (Rewind) or the
   * seekers' position at the cast (Blind Wanderer). `null` for the others.
   */
  readonly reference: GeoPoint | null;
}

export type AskConstraintOutcome =
  /** The data decides. A cross rejects the ask. */
  | {
    readonly check: "computed";
    readonly pass: boolean;
    readonly facts: Readonly<Record<string, number | string | boolean | null>>;
  }
  /** The transit classifier (Freewheeler). Anything but `on_transit` needs the seekers' declaration. */
  | {
    readonly check: "classifier";
    readonly hint: "off_transit" | "on_transit" | "unknown";
  }
  /** No data to judge with (a missing layer): the seekers' declaration stands. */
  | { readonly check: "asserted"; readonly reason: string };

export interface CurseConditionPort {
  /** Every condition cost of `request.card`, in card order. */
  evaluate(request: CurseConditionRequest): readonly CurseConditionResult[];
  /** One computed next-question constraint against an ask fix. */
  constraint(request: AskConstraintRequest): AskConstraintOutcome;
  /** The centroid of the seekers' usable fixes at `now`, or `null` (Blind Wanderer). */
  seekerCentroid(now: Temporal.Instant): GeoPoint | null;
}

/** What the curse machine needs besides the deck and scoring ports. */
export interface CursePorts {
  readonly conditions: CurseConditionPort;
  /** The game's seeded RNG: cost dice derive from it (01 §8.4). */
  readonly rng: Rng;
  /** Long Shot: the id is a station of the referee map. Absent: any id counts. */
  readonly stationKnown?: (stationId: string) => boolean;
}

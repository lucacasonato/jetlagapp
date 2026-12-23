// What the questions engine needs from outside (01 §4.7, 05 §2.5).
//
// `GeoPort` is implemented by the geo engine on the server (SRV-10) and by
// the hider client on its offline pack. Rules tests use a fake. This package
// does not import `@jetlag/geo`; the shapes follow its `computeAnswer`.
import type { Rejection } from "../harness.ts";
import type { QuestionDef, QuestionDefId } from "../catalog/questions.ts";
import type { MapLayerId } from "../catalog/map-layers.ts";
import type { Length, UnitSystem } from "../units.ts";
import type { GeoPoint, PlayState } from "../run/state.ts";
import type {
  ComputedAnswer,
  GeoFix,
  SeekerSideFacts,
  TransitState,
} from "./state.ts";

export interface GeoAnswerInput {
  readonly question: QuestionDefId;
  readonly units: UnitSystem;
  /** The instant fix ages are judged at: the Send tap, or the ask. */
  readonly now: Temporal.Instant;
  /** The hider anchor's fix. `null`: none at all. */
  readonly hider: GeoFix | null;
  /** The ask location: radar centre, matching and measuring point, or the thermometer end pin. */
  readonly anchor: GeoFix;
  readonly thermometer?: { readonly start: GeoFix; readonly end: GeoFix };
  readonly customRadius?: Length;
  /** Transit Line: the route pattern the seekers ride. */
  readonly routePattern?: string;
}

export type GeoAnswerResult =
  | {
    readonly status: "answer";
    readonly answer: ComputedAnswer;
    /** The fix's accuracy circle crosses the decision boundary. Hider-only. */
    readonly borderline: boolean;
    /** The explanation for the hider, rendered from content keys. Opaque here. */
    readonly trace: unknown;
    readonly basis: {
      readonly fixAt: Temporal.Instant;
      readonly accuracyM: number;
    };
  }
  /** No usable hider fix: the hider may assert the answer (§4.7). */
  | {
    readonly status: "location_unavailable";
    readonly reason: "missing" | "stale" | "inaccurate" | "invalid";
  };

export interface GeoPort {
  /** The layer is curated on the pinned map version (curated-but-empty counts, §4.1). */
  layerAvailable(layer: MapLayerId): boolean;
  /** `featureId` is a feature of the layer (tentacle places, Trickster). */
  hasFeature(layer: MapLayerId, featureId: string): boolean;
  /** Geodesic distance of the two points is at least `distance` (thermometer, §4.4.4). */
  pinsFarEnough(start: GeoPoint, end: GeoPoint, distance: Length): boolean;
  /** Public facts derived from the seekers' inputs only (§4.7). */
  seekerSideFacts(input: {
    readonly question: QuestionDefId;
    readonly units: UnitSystem;
    readonly anchor: GeoFix;
    readonly customRadius?: Length;
    readonly routePattern?: string;
  }): SeekerSideFacts;
  /** The transit classifier on the seekers' tracks, now (§8.1 K). */
  seekersTransit(): TransitState;
  /** Authoritative answer on the referee map. Pure and deterministic. */
  computeAnswer(input: GeoAnswerInput): GeoAnswerResult;
}

/** What the curses see of a question the seekers are about to ask (RULES-09). */
export interface AskGateInput {
  readonly state: PlayState;
  readonly def: QuestionDef;
  readonly now: Temporal.Instant;
  /**
   * The ask fix, or `null` when the composer asks which questions are
   * disabled before any fix exists.
   */
  readonly askFix: GeoFix | null;
  readonly askFixManual: boolean;
  /** The transit classifier now (Urban Explorer, 01 §8.1 K). */
  readonly transit: TransitState;
  /** The seekers override the classifier for this ask (flagged). */
  readonly transitOverride: boolean;
}

export type AutoOutcomeHook =
  | { readonly kind: "gilded_veto" | "void_veto" }
  | {
    readonly kind: "chasm_randomized";
    /** The replacement, drawn by the server's seeded RNG. */
    readonly pick: QuestionDefId;
    readonly customRadius?: Length;
  };

export interface AskedHookResult {
  readonly autoOutcome?: AutoOutcomeHook;
  /** The Trickster instance whose "next three questions" window this is in. */
  readonly tricksterWindow?: string;
}

export interface QuestionRewardModifiers {
  /** Gilded Inquiry or Impressionable Consumer: the next question is free. */
  readonly forfeited?: boolean;
  /** Soothsayer: 3 on a hit, 0 on a miss. Default 1. */
  readonly soothsayerFactor?: number;
  /** Overflowing Chalice: 0 or 1. */
  readonly chaliceBonusDraw?: number;
}

/**
 * Curses and powerups reach the questions engine through these hooks
 * (RULES-08, RULES-09, RULES-10). All are optional; without them no curse is
 * active.
 */
export interface QuestionHooks {
  /** Drained Brain bans and the Gilded-removed question: not askable, not in a Randomize pool. */
  banned?(state: PlayState, def: QuestionDef): boolean;
  /** Spotty Memory, gating curses and next-question constraints. Ask only. */
  askGate?(input: AskGateInput): Rejection | null;
  /**
   * The ask passes only because of `transitOverride`; the question is then
   * flagged like any classifier override.
   */
  askOverridden?(input: AskGateInput): boolean;
  /** Called for every new question, replacements included (E-25). */
  onAsked?(input: {
    readonly state: PlayState;
    readonly def: QuestionDef;
    readonly replacedQuestionId: string | null;
    /** How the original was replaced: the hider's card or the Chasm curse. */
    readonly replacedVia: "card" | "chasm" | null;
    readonly now: Temporal.Instant;
    /** The questions a Randomize of this one can pick (§4.6), in catalog order. */
    readonly randomPool: () => readonly QuestionDefId[];
  }): AskedHookResult;
  /** The Trickster instance with an unused lie for this question, or `null` (§4.8). */
  tricksterAllowance?(state: PlayState, questionId: string): string | null;
  /** Reward modifiers that apply to an on-time answer. */
  rewardModifiers?(
    state: PlayState,
    questionId: string,
  ): QuestionRewardModifiers;
}

export interface QuestionPorts {
  readonly geo: GeoPort;
  readonly hooks?: QuestionHooks;
}

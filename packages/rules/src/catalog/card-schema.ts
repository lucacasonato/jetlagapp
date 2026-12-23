// Card catalog schema (01 §5.1). Data only: ids, numbers, enums, durations,
// paired lengths and message-key references. No display text (01 §0.6, V2-6).
// Content for a card lives in `content/<locale>/cards.json` under
// `card.<id>.*`.
import type {
  BySize,
  DurationBySize,
  Length,
  PairedLength,
  PairedLengthBySize,
} from "../units.ts";
import type { MapLayerId } from "./map-layers.ts";

/** Stable snake_case id, also the content key prefix (`card.<id>.name`). */
export type CardDefId = string;
export type CardSet = "base" | "expansion1" | "custom";
export type CardKind =
  | "time_bonus"
  | "time_bonus_pct"
  | "powerup"
  | "curse"
  | "neutral";

/** Ids below are keys into content files. They are plain strings. */
export type ConditionId = string;
export type ConstraintId = string;
export type EffectRuleId = string;
export type ClearRequirementId = string;
export type WatchFailureId = string;

export type RemovalAdviceId =
  | "no_bridges"
  | "limited_street_view"
  | "spends_money"
  | "ethics_purchase"
  | "privacy_home_address"
  | "single_seeker"
  | "no_airports"
  | "no_post_offices"
  | "no_museums"
  | "no_water"
  | "car_mode"
  | "google_dependent";

export type EvidenceKind =
  | "photo"
  | "video"
  | "link"
  | "text"
  | "number"
  | "gps_track";

/** How a rule is checked (01 §8.1). */
export type CheckKind = "computed" | "classifier" | "asserted";

export type PlayRule =
  | { readonly kind: "never" }
  | { readonly kind: "payment_only" }
  | { readonly kind: "response_to_pending_question" }
  | { readonly kind: "any_time" }
  | { readonly kind: "immediately_on_keep" };

export type ConditionParams = {
  readonly subject?: "all_seekers" | "any_seeker" | "hider";
  readonly minDistance?: PairedLengthBySize | PairedLength;
  readonly maxDistance?: PairedLengthBySize | PairedLength;
  readonly layer?: MapLayerId;
};

export type CastingCost =
  | { readonly type: "none" }
  | { readonly type: "discard_any"; readonly count: number }
  | {
    readonly type: "discard_kind";
    readonly kind: "curse" | "powerup" | "time_bonus";
    readonly count: number;
  }
  | {
    readonly type: "discard_def";
    readonly defIds: readonly CardDefId[];
    readonly count: number;
  }
  | { readonly type: "discard_hand" }
  | {
    readonly type: "discard_time_minutes";
    readonly atLeast: DurationBySize;
  }
  | {
    readonly type: "dice";
    readonly sides: 6;
    readonly noEffectOn: readonly number[];
  }
  | {
    readonly type: "physical";
    readonly evidence: readonly EvidenceKind[];
    readonly timer?: DurationBySize | Temporal.Duration;
    readonly record?:
      | "count"
      | "duration"
      | "distance"
      | "category"
      | "percent"
      | "century"
      | "attributes";
    readonly mustCastImmediately?: boolean;
    readonly cannotStartIfLocked?: boolean;
    readonly canFail?: boolean;
  }
  | {
    readonly type: "condition";
    readonly id: ConditionId;
    readonly check: CheckKind;
    readonly params?: ConditionParams;
  }
  | { readonly type: "forfeit_next_reward" }
  | {
    readonly type: "zone_radius";
    readonly factor: number;
    readonly mustBeInsideNewZone: boolean;
  }
  | { readonly type: "tracker_reversed" }
  | { readonly type: "no_more_draws" }
  | { readonly type: "share_home_address" };

export type ClearSpec = {
  readonly by: "seekers_claim_hider_confirms" | "auto" | "subgame";
  readonly requirementId: ClearRequirementId;
  readonly evidence: readonly EvidenceKind[];
  readonly dwell?: DurationBySize | Temporal.Duration;
  readonly attemptCooldown?: DurationBySize;
  readonly check: CheckKind;
};

export type EffectSpec =
  | {
    readonly type: "gate";
    readonly blocks: readonly ("questions" | "transit")[];
    readonly clear: ClearSpec;
    readonly then?: EffectSpec;
  }
  | {
    readonly type: "next_question_constraint";
    readonly count: number;
    readonly constraint: ConstraintId;
    readonly check: CheckKind;
  }
  | {
    readonly type: "timed_restriction";
    readonly duration: DurationBySize | Temporal.Duration;
    readonly ruleId: EffectRuleId;
    readonly cooldown?: DurationBySize;
    readonly check: "asserted";
  }
  | { readonly type: "persistent_restriction"; readonly ruleId: EffectRuleId }
  | { readonly type: "forced_action"; readonly ruleId: EffectRuleId }
  | {
    readonly type: "question_ban";
    readonly count: 3;
    readonly distinctCategories: true;
  }
  | {
    readonly type: "category_disable_random";
    readonly reroll: "on_each_question";
  }
  | {
    readonly type: "question_area_ban";
    readonly radius: PairedLengthBySize;
    readonly duration: DurationBySize;
  }
  | {
    readonly type: "auto_veto_dice";
    readonly questions: 3;
    readonly vetoOn: readonly number[];
  }
  | {
    readonly type: "auto_randomize_dice";
    readonly questions: 3;
    readonly randomizeOn: readonly number[];
  }
  | {
    readonly type: "secret_question_trap";
    readonly reward: { readonly drawKeep: 3 };
  }
  | {
    readonly type: "reward_modifier";
    readonly mod: "extra_draw" | "keep_all" | "prediction";
    readonly questions?: number;
  }
  | {
    readonly type: "hand_limit";
    readonly delta?: number;
    readonly unlimited?: boolean;
  }
  | {
    readonly type: "draw";
    readonly draw: number;
    readonly keep: number | "all";
    readonly discardFirst?: number;
  }
  | {
    readonly type: "deck_modifier";
    readonly op: "remove_def" | "reorder_top" | "search_pick";
    readonly n?: number;
    /** The cards a `remove_def` takes out of the deck. */
    readonly defIds?: readonly CardDefId[];
  }
  | { readonly type: "zone_radius"; readonly factor: number }
  | {
    readonly type: "score";
    readonly op: "bonus_cards_multiplier" | "double_current_hiding_time";
    readonly value?: number;
  }
  | {
    readonly type: "watch";
    readonly failure: WatchFailureId;
    readonly award: DurationBySize;
    readonly once: boolean;
  }
  | { readonly type: "freeze"; readonly duration: DurationBySize }
  | { readonly type: "lie_allowance"; readonly questions: 3 }
  | { readonly type: "endgame_free_movement" }
  | {
    readonly type: "subgame";
    readonly kind:
      | "hangman"
      | "oracle"
      | "mind_meld"
      | "pong"
      | "long_shot"
      | "sniper";
  }
  | {
    readonly type: "role_assignment";
    readonly role: "passenger_princess";
    readonly duration: DurationBySize;
  }
  | { readonly type: "auto_clear_after"; readonly after: DurationBySize }
  | { readonly type: "move"; readonly window: DurationBySize }
  | {
    readonly type: "time_trap";
    readonly interval: DurationBySize;
    readonly step: DurationBySize;
  }
  | { readonly type: "duplicate" }
  | { readonly type: "veto" }
  | { readonly type: "randomize" };

/** A value a message can take as an MF2 argument. */
export type CatalogValue =
  | number
  | Temporal.Duration
  | Length
  | PairedLength
  | BySize<number>
  | DurationBySize
  | PairedLengthBySize;

/**
 * Path into the card def that holds the value for one message variable,
 * e.g. `costs[0].params.minDistance` or `params.radius`.
 */
export type CatalogValueRef = string;

export interface CardDef {
  readonly id: CardDefId;
  readonly set: CardSet;
  readonly kind: CardKind;
  /** Copies in the default deck. */
  readonly count: number;
  /** CI: requires `card.<id>.clarification` in the source locale. */
  readonly hasClarification: boolean;
  /** MF2 variable name to the catalog value that fills it. */
  readonly messageArgs: Readonly<Record<string, CatalogValueRef>>;
  /**
   * Card-level numbers that no cost or effect field holds, such as a
   * printed distance inside a clarification. Referenced by `params.<name>`.
   */
  readonly params?: Readonly<Record<string, CatalogValue>>;
  /** "Discard a power-up" costs may use this card (01 §5.3). */
  readonly countsAsPowerupForCosts: boolean;
  readonly value?: DurationBySize | { readonly percent: number };
  readonly play: PlayRule;
  readonly costs: readonly CastingCost[];
  readonly effects: readonly EffectSpec[];
  /** Counts for the curse lock while its gate is open (01 §5.4). */
  readonly lock: "gating" | "none";
  readonly notInEndGame: boolean;
  readonly minSeekers?: number;
  readonly twoSideCompatible: boolean;
  readonly removalAdvice?: readonly RemovalAdviceId[];
  /** Layers whose emptiness makes the card unplayable on a map (01 §5.6). */
  readonly mapDependencies?: readonly MapLayerId[];
  readonly privacyFlag?: "home_address";
}

/**
 * Resolves a `CatalogValueRef` against a card def. Supports dotted keys and
 * `[n]` indexes. Returns `undefined` when the path does not exist.
 */
export function resolveCatalogRef(
  card: CardDef,
  ref: CatalogValueRef,
): unknown {
  const parts = ref.match(/[^.[\]]+/g);
  if (parts === null) return undefined;
  let node: unknown = card;
  for (const part of parts) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

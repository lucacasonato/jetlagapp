// Base hider deck catalog (01 §5.2-5.5, rules/deck.md). 100 cards:
// 55 time bonuses, 21 powerups, 24 curses. Data only: no display text.
// Content lives in `content/<locale>/cards.json` under `card.<id>.*`.
// Durations are built at import time, so Temporal must exist first.
import { hours, minutes, seconds } from "@jetlag/time";
import { MOVE_WINDOW } from "../constants.ts";
import {
  type BySize,
  type DurationBySize,
  ft,
  km,
  m,
  mi,
  type PairedLength,
} from "../units.ts";
import type { CardDef, CardDefId, ClearSpec } from "./card-schema.ts";
import type { MapLayerId } from "./map-layers.ts";

/** Referee-map layer ids that base cards depend on (01 §5.6). */
export const MAP_LAYER = {
  bridge: "bridge",
  bodyOfWater: "body_of_water",
} as const satisfies Record<string, MapLayerId>;

export type CardInit =
  & Pick<CardDef, "id" | "kind" | "count">
  & Partial<Omit<CardDef, "id" | "kind" | "count">>;

export function def(init: CardInit): CardDef {
  return {
    set: "base",
    hasClarification: false,
    messageArgs: {},
    countsAsPowerupForCosts: false,
    play: { kind: "any_time" },
    costs: [],
    effects: [],
    lock: "none",
    notInEndGame: false,
    twoSideCompatible: true,
    ...init,
  };
}

export const bySize = <T>(S: T, M: T, L: T): BySize<T> => ({ S, M, L });
export const mins = (s: number, mm: number, l: number): DurationBySize =>
  bySize(minutes(s), minutes(mm), minutes(l));
export const pair = (
  imperial: PairedLength["imperial"],
  metric: PairedLength["metric"],
): PairedLength => ({ imperial, metric });

// --- Time bonuses (55) ---------------------------------------------------

function timeBonus(s: number, mm: number, l: number, count: number): CardDef {
  return def({
    id: `tb_${s}_${mm}_${l}`,
    kind: "time_bonus",
    count,
    messageArgs: { value: "value" },
    value: mins(s, mm, l),
    play: { kind: "never" },
  });
}

const TIME_BONUSES: readonly CardDef[] = [
  timeBonus(2, 3, 5, 25),
  timeBonus(4, 6, 10, 15),
  timeBonus(6, 9, 15, 10),
  timeBonus(8, 12, 20, 3),
  timeBonus(12, 18, 30, 2),
];

// --- Powerups (21) -------------------------------------------------------

const POWERUPS: readonly CardDef[] = [
  def({
    id: "veto",
    kind: "powerup",
    count: 4,
    countsAsPowerupForCosts: true,
    play: { kind: "response_to_pending_question" },
    effects: [{ type: "veto" }],
  }),
  def({
    id: "randomize",
    kind: "powerup",
    count: 4,
    countsAsPowerupForCosts: true,
    play: { kind: "response_to_pending_question" },
    effects: [{ type: "randomize" }],
  }),
  def({
    id: "draw1_expand1",
    kind: "powerup",
    count: 2,
    countsAsPowerupForCosts: true,
    effects: [
      { type: "draw", draw: 1, keep: 1 },
      { type: "hand_limit", delta: 1 },
    ],
  }),
  def({
    id: "discard2_draw3",
    kind: "powerup",
    count: 4,
    countsAsPowerupForCosts: true,
    effects: [{ type: "draw", draw: 3, keep: "all", discardFirst: 2 }],
  }),
  def({
    id: "discard1_draw2",
    kind: "powerup",
    count: 4,
    countsAsPowerupForCosts: true,
    effects: [{ type: "draw", draw: 2, keep: "all", discardFirst: 1 }],
  }),
  def({
    id: "duplicate",
    kind: "powerup",
    count: 2,
    countsAsPowerupForCosts: true,
    effects: [{ type: "duplicate" }],
  }),
  def({
    id: "move",
    kind: "powerup",
    count: 1,
    // The base rules call Move a powerup (01 §5.3, Q-RULE-17).
    countsAsPowerupForCosts: true,
    messageArgs: { window: "effects[0].window" },
    notInEndGame: true,
    effects: [{ type: "move", window: MOVE_WINDOW }],
  }),
];

// --- Curses (24) ---------------------------------------------------------

/** A gate that the seekers clear by claiming it and the hider confirming. */
export function claimGate(
  requirementId: string,
  evidence: ClearSpec["evidence"],
  blocks: ("questions" | "transit")[] = ["questions"],
  extra: Partial<ClearSpec> = {},
) {
  return {
    type: "gate",
    blocks,
    clear: {
      by: "seekers_claim_hider_confirms",
      requirementId,
      evidence,
      check: "asserted",
      ...extra,
    },
  } as const;
}

const CURSES: readonly CardDef[] = [
  def({
    id: "curse_zoologist",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{ type: "physical", evidence: ["photo"], record: "category" }],
    effects: [claimGate("zoologist_same_category_photo", ["photo"])],
  }),
  def({
    id: "curse_unguided_tourist",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { distance: "params.streetRadius" },
    // The Street View image must be from a street within this distance of
    // the seekers.
    params: { streetRadius: pair(ft(500), m(150)) },
    costs: [{ type: "condition", id: "seekers_outside", check: "asserted" }],
    effects: [
      claimGate("unguided_tourist_find_location", ["photo"], [
        "questions",
        "transit",
      ]),
    ],
    removalAdvice: ["limited_street_view"],
  }),
  def({
    id: "curse_endless_tumble",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      distance: "params.rollDistance",
      award: "effects[1].award",
    },
    params: { rollDistance: pair(ft(100), m(30)) },
    // The card is consumed when the cast roll fizzles.
    costs: [{ type: "dice", sides: 6, noEffectOn: [5, 6] }],
    effects: [
      claimGate("endless_tumble_roll", ["video"]),
      {
        type: "watch",
        failure: "tumble_hit",
        award: mins(10, 20, 30),
        once: false,
      },
    ],
  }),
  def({
    id: "curse_hidden_hangman",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      losses: "params.lossesToClear",
      cooldown: "effects[0].clear.attemptCooldown",
      replyWindow: "params.replyWindow",
      finalWait: "params.finalWait",
    },
    params: {
      lossesToClear: bySize(1, 2, 3),
      replyWindow: seconds(30),
      finalWait: minutes(10),
    },
    costs: [{ type: "discard_any", count: 2 }],
    effects: [
      {
        type: "gate",
        blocks: ["questions", "transit"],
        clear: {
          by: "subgame",
          requirementId: "hangman_beaten",
          evidence: [],
          attemptCooldown: mins(10, 10, 10),
          check: "asserted",
        },
      },
      { type: "subgame", kind: "hangman" },
    ],
  }),
  def({
    id: "curse_overflowing_chalice",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_any", count: 1 }],
    effects: [{ type: "reward_modifier", mod: "extra_draw", questions: 3 }],
  }),
  def({
    id: "curse_mediocre_travel_agent",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      radius: "params.radius",
      dwell: "effects[0].clear.dwell",
      award: "effects[1].award",
    },
    params: {
      radius: bySize(
        pair(mi(0.25), km(0.5)),
        pair(mi(0.25), km(0.5)),
        pair(mi(0.5), km(1)),
      ),
    },
    costs: [
      {
        type: "condition",
        id: "destination_farther_than_seekers",
        check: "computed",
      },
      { type: "condition", id: "seekers_not_on_transit", check: "classifier" },
    ],
    effects: [
      claimGate("travel_agent_vacation", ["photo"], ["questions"], {
        dwell: mins(5, 5, 10),
      }),
      {
        type: "watch",
        failure: "souvenir_lost",
        award: mins(30, 45, 60),
        once: true,
      },
    ],
  }),
  def({
    id: "curse_luxury_car",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    // The recorded attributes are the model and year of the car.
    costs: [{ type: "physical", evidence: ["photo"], record: "attributes" }],
    effects: [claimGate("luxury_car_pricier_photo", ["photo"])],
  }),
  def({
    id: "curse_u_turn",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { window: "params.connectionWindow" },
    params: { connectionWindow: mins(30, 30, 60) },
    costs: [
      {
        type: "condition",
        id: "seekers_heading_wrong_way",
        check: "computed",
      },
    ],
    effects: [{ type: "forced_action", ruleId: "u_turn_disembark" }],
    removalAdvice: ["car_mode"],
  }),
  def({
    id: "curse_bridge_troll",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { distance: "costs[0].params.minDistance" },
    costs: [
      {
        type: "condition",
        id: "seekers_far_from_hider",
        check: "computed",
        params: {
          subject: "all_seekers",
          minDistance: bySize(
            pair(mi(1), km(2)),
            pair(mi(5), km(10)),
            pair(mi(30), km(50)),
          ),
        },
      },
    ],
    effects: [
      {
        type: "next_question_constraint",
        count: 1,
        constraint: "under_bridge",
        check: "asserted",
      },
    ],
    mapDependencies: [MAP_LAYER.bridge],
    removalAdvice: ["no_bridges"],
  }),
  def({
    id: "curse_water_weight",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      distance: "costs[0].params.maxDistance",
      award: "effects[1].award",
      liters: "params.litersPerSeeker",
      abandonDistance: "params.abandonDistance",
    },
    params: {
      // Printed in liters only (Q-CAT-1).
      litersPerSeeker: 2,
      abandonDistance: pair(ft(10), m(3)),
    },
    costs: [
      {
        type: "condition",
        id: "seekers_near_water",
        check: "computed",
        params: {
          subject: "all_seekers",
          maxDistance: pair(ft(1000), m(300)),
          layer: MAP_LAYER.bodyOfWater,
        },
      },
    ],
    effects: [
      claimGate("water_weight_acquired", ["photo"]),
      {
        type: "watch",
        failure: "liquid_lost",
        award: mins(30, 30, 60),
        once: true,
      },
    ],
    mapDependencies: [MAP_LAYER.bodyOfWater],
    removalAdvice: ["no_water"],
  }),
  def({
    id: "curse_jammed_door",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: {
      duration: "effects[0].duration",
      cooldown: "effects[0].cooldown",
    },
    costs: [{ type: "discard_any", count: 2 }],
    effects: [
      {
        type: "timed_restriction",
        duration: bySize(minutes(30), hours(1), hours(3)),
        ruleId: "jammed_door_dice",
        cooldown: mins(5, 10, 15),
        check: "asserted",
      },
    ],
  }),
  def({
    id: "curse_cairn",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { standTime: "params.standTime" },
    // How long the tower must stand before the next rock is added.
    params: { standTime: seconds(5) },
    costs: [
      {
        type: "physical",
        evidence: ["photo", "video"],
        record: "count",
        mustCastImmediately: true,
        cannotStartIfLocked: true,
      },
    ],
    effects: [claimGate("cairn_same_height", ["photo", "video"])],
  }),
  def({
    id: "curse_urban_explorer",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_any", count: 2 }],
    effects: [
      {
        type: "persistent_restriction",
        ruleId: "urban_explorer_no_transit_asking",
      },
    ],
  }),
  def({
    id: "curse_impressionable_consumer",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { distance: "params.adDistance" },
    params: { adDistance: pair(ft(100), m(30)) },
    costs: [{ type: "forfeit_next_reward" }],
    effects: [claimGate("impressionable_visit_advertised", ["photo"])],
    removalAdvice: ["spends_money"],
  }),
  def({
    id: "curse_egg_partner",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    notInEndGame: true,
    messageArgs: { award: "effects[1].award" },
    costs: [{ type: "discard_any", count: 2 }],
    effects: [
      claimGate("egg_acquired", ["photo"]),
      {
        type: "watch",
        failure: "member_abandoned_or_killed",
        award: mins(30, 45, 60),
        once: true,
      },
    ],
    removalAdvice: ["ethics_purchase"],
  }),
  def({
    id: "curse_distant_cuisine",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [
      {
        type: "condition",
        id: "hider_at_foreign_restaurant",
        check: "asserted",
      },
    ],
    // Asserted by default. A map with the world countries layer may compute
    // the distance comparison (01 §5.5 #16).
    effects: [claimGate("distant_cuisine_restaurant", ["photo", "text"])],
  }),
  def({
    id: "curse_right_turn",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: {
      duration: "effects[0].duration",
      distance: "params.deadEndDistance",
    },
    params: { deadEndDistance: pair(ft(1000), m(300)) },
    costs: [{ type: "discard_any", count: 1 }],
    effects: [
      {
        type: "timed_restriction",
        duration: mins(20, 40, 60),
        ruleId: "right_turn_only",
        check: "asserted",
      },
    ],
  }),
  def({
    id: "curse_labyrinth",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { timer: "costs[0].timer" },
    costs: [{ type: "physical", evidence: ["photo"], timer: mins(10, 20, 30) }],
    effects: [claimGate("labyrinth_solved", ["photo"])],
  }),
  def({
    id: "curse_bird_guide",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { timer: "costs[0].timer" },
    costs: [
      {
        type: "physical",
        evidence: ["video"],
        record: "duration",
        timer: mins(5, 10, 15),
      },
    ],
    effects: [claimGate("bird_guide_same_duration", ["video"])],
  }),
  def({
    id: "curse_spotty_memory",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_kind", kind: "time_bonus", count: 1 }],
    effects: [{ type: "category_disable_random", reroll: "on_each_question" }],
  }),
  def({
    id: "curse_lemon_phylactery",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    notInEndGame: true,
    messageArgs: { award: "effects[1].award" },
    costs: [{ type: "discard_kind", kind: "powerup", count: 1 }],
    effects: [
      claimGate("lemon_attached", ["photo"]),
      {
        type: "watch",
        failure: "lemon_detached",
        award: mins(30, 45, 60),
        once: true,
      },
    ],
  }),
  def({
    id: "curse_drained_brain",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_hand" }],
    effects: [{ type: "question_ban", count: 3, distinctCategories: true }],
  }),
  def({
    id: "curse_ransom_note",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [
      {
        type: "physical",
        evidence: ["photo"],
        mustCastImmediately: true,
        cannotStartIfLocked: true,
      },
    ],
    effects: [
      {
        type: "next_question_constraint",
        count: 1,
        constraint: "ransom_note_photo_attached",
        check: "asserted",
      },
    ],
  }),
  def({
    id: "curse_gamblers_feet",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { duration: "effects[0].duration" },
    costs: [{ type: "dice", sides: 6, noEffectOn: [2, 4, 6] }],
    effects: [
      {
        type: "timed_restriction",
        duration: mins(20, 40, 60),
        ruleId: "gamblers_feet_roll_steps",
        check: "asserted",
      },
    ],
  }),
];

/** Every base card, in catalog order: time bonuses, powerups, curses. */
export const BASE_CARDS: readonly CardDef[] = [
  ...TIME_BONUSES,
  ...POWERUPS,
  ...CURSES,
];

/** Number of cards in the default base deck. */
export const BASE_DECK_SIZE = 100;

const BASE_CARD_INDEX: ReadonlyMap<CardDefId, CardDef> = new Map(
  BASE_CARDS.map((c) => [c.id, c]),
);

/** The base card with this id, or `undefined`. */
export function baseCard(id: CardDefId): CardDef | undefined {
  return BASE_CARD_INDEX.get(id);
}

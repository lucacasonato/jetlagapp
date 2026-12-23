// Expansion 1 hider deck catalog (01 §5.3, §5.5.2, rules/expansion_deck.md,
// rules/07_expansion_pack_1). 80 cards: 12 time bonuses, 18 powerups and
// neutral cards, 50 curses. Same schema as the base catalog. Data only: no
// display text. Content lives in `content/<locale>/cards.json` under
// `card.<id>.*`. Durations are built at import time, so Temporal must exist
// first.
import { hours, minutes, seconds } from "@jetlag/time";
import { cm, ft, inch, km, m, mi } from "../units.ts";
import type { CardDef } from "./card-schema.ts";
import { bySize, claimGate, def, mins, pair } from "./cards.ts";
import type { CardInit } from "./cards.ts";

/** Layers that expansion cards read, in addition to the base ones. */
export const EXPANSION_MAP_LAYER = {
  commercialAirport: "commercial_airport",
  museum: "museum",
  postOffice: "post_office",
  bodyOfWater: "body_of_water",
  street: "street",
  anyTransitStop: "any_transit_stop",
} as const;

const L = EXPANSION_MAP_LAYER;

function xdef(init: CardInit): CardDef {
  return def({ set: "expansion1", ...init });
}

// Distances that are printed per size, imperial and metric.
const distBySize = (
  s: [number, number],
  mm: [number, number],
  l: [number, number],
) => ({
  S: pair(mi(s[0]), km(s[1])),
  M: pair(mi(mm[0]), km(mm[1])),
  L: pair(mi(l[0]), km(l[1])),
});

// --- Time bonuses (12) ---------------------------------------------------

const TIME_BONUSES: readonly CardDef[] = [
  xdef({
    id: "x_tb_20_36_60",
    kind: "time_bonus",
    count: 4,
    messageArgs: { value: "value" },
    // The printed M value is 36 minutes (Q-CAT-2).
    value: mins(20, 36, 60),
    play: { kind: "never" },
  }),
  xdef({
    id: "x_tb_pct_5",
    kind: "time_bonus_pct",
    count: 4,
    hasClarification: true,
    messageArgs: { percent: "value.percent" },
    value: { percent: 5 },
    play: { kind: "never" },
  }),
  xdef({
    id: "x_tb_pct_10",
    kind: "time_bonus_pct",
    count: 4,
    hasClarification: true,
    messageArgs: { percent: "value.percent" },
    value: { percent: 10 },
    play: { kind: "never" },
  }),
];

// --- Powerups and neutral cards (18) -------------------------------------

const POWERUPS: readonly CardDef[] = [
  xdef({
    id: "x_discard3_draw4",
    kind: "powerup",
    count: 4,
    countsAsPowerupForCosts: true,
    effects: [{ type: "draw", draw: 4, keep: "all", discardFirst: 3 }],
  }),
  xdef({
    id: "x_draw2_expand2",
    kind: "powerup",
    count: 2,
    countsAsPowerupForCosts: true,
    effects: [
      { type: "draw", draw: 2, keep: "all" },
      { type: "hand_limit", delta: 2 },
    ],
  }),
  xdef({
    id: "x_discard_me",
    kind: "neutral",
    count: 2,
    // Pays a whole discard-based casting cost. No effect of its own.
    play: { kind: "payment_only" },
  }),
  xdef({
    id: "x_nothing",
    kind: "neutral",
    count: 5,
    play: { kind: "never" },
  }),
  xdef({
    id: "x_time_trap",
    kind: "powerup",
    count: 5,
    hasClarification: true,
    messageArgs: {
      interval: "effects[0].interval",
      step: "effects[0].step",
    },
    effects: [{
      type: "time_trap",
      interval: mins(15, 30, 60),
      step: mins(4, 6, 10),
    }],
  }),
];

// --- Curses (50) ---------------------------------------------------------

const CURSES: readonly CardDef[] = [
  xdef({
    id: "x_curse_five_minute_king",
    kind: "curse",
    count: 1,
    messageArgs: { bonus: "params.bonus" },
    // The bonus card that the curse removes and that pays for it.
    params: { bonus: mins(2, 3, 5) },
    costs: [{ type: "discard_def", defIds: ["tb_2_3_5"], count: 2 }],
    effects: [{
      type: "deck_modifier",
      op: "remove_def",
      defIds: ["tb_2_3_5"],
    }],
  }),
  xdef({
    id: "x_curse_tiny_home",
    kind: "curse",
    count: 1,
    hasClarification: true,
    notInEndGame: true,
    messageArgs: { bonus: "params.bonus" },
    // The extra value of held time bonuses, as a ratio. One plus this is the
    // `score` multiplier below.
    params: { bonus: 0.5 },
    costs: [{ type: "zone_radius", factor: 0.5, mustBeInsideNewZone: true }],
    effects: [
      { type: "zone_radius", factor: 0.5 },
      { type: "score", op: "bonus_cards_multiplier", value: 1.5 },
    ],
  }),
  xdef({
    id: "x_curse_mind_meld",
    kind: "curse",
    count: 1,
    lock: "gating",
    minSeekers: 2,
    messageArgs: { wait: "effects[0].clear.attemptCooldown" },
    removalAdvice: ["single_seeker"],
    costs: [{ type: "discard_any", count: 1 }],
    effects: [
      {
        type: "gate",
        blocks: ["questions"],
        clear: {
          by: "subgame",
          requirementId: "mind_meld_same_word",
          evidence: [],
          attemptCooldown: mins(1, 3, 5),
          check: "asserted",
        },
      },
      { type: "subgame", kind: "mind_meld" },
    ],
  }),
  xdef({
    id: "x_curse_soothsayer",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_kind", kind: "curse", count: 1 }],
    effects: [{ type: "reward_modifier", mod: "prediction" }],
  }),
  xdef({
    id: "x_curse_express_route",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: {
      duration: "effects[0].duration",
      minutes: "costs[0].atLeast",
    },
    removalAdvice: ["car_mode"],
    costs: [{ type: "discard_time_minutes", atLeast: mins(10, 20, 30) }],
    effects: [{
      type: "timed_restriction",
      duration: mins(10, 20, 30),
      ruleId: "express_route_no_disembark",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_archaeologist",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{
      type: "physical",
      evidence: ["photo", "link"],
      record: "century",
    }],
    effects: [
      claimGate("archaeologist_same_century_or_earlier", ["photo", "link"]),
    ],
  }),
  xdef({
    id: "x_curse_void",
    kind: "curse",
    count: 1,
    costs: [{ type: "discard_def", defIds: ["veto"], count: 1 }],
    effects: [{ type: "auto_veto_dice", questions: 3, vetoOn: [1, 2, 3, 4] }],
  }),
  xdef({
    id: "x_curse_impenetrable_fog",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { duration: "effects[0].duration" },
    costs: [{ type: "dice", sides: 6, noEffectOn: [1, 3, 5] }],
    effects: [{
      type: "timed_restriction",
      duration: hours(1),
      ruleId: "impenetrable_fog_roll_direction",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_gilded_inquiry",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "forfeit_next_reward" }],
    effects: [{ type: "secret_question_trap", reward: { drawKeep: 3 } }],
  }),
  xdef({
    id: "x_curse_rewind",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{
      type: "condition",
      id: "last_question_asked_in_end_game",
      check: "computed",
    }],
    effects: [{
      type: "next_question_constraint",
      count: 1,
      constraint: "rewind_ask_from_last_place",
      check: "computed",
    }],
  }),
  xdef({
    id: "x_curse_non_dominant_hand",
    kind: "curse",
    count: 1,
    messageArgs: { duration: "effects[0].duration" },
    costs: [{ type: "discard_any", count: 1 }],
    effects: [{
      type: "timed_restriction",
      duration: mins(30, 45, 60),
      ruleId: "non_dominant_hand",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_oracle",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { wait: "effects[0].clear.attemptCooldown" },
    costs: [{ type: "discard_any", count: 2 }],
    effects: [
      {
        type: "gate",
        blocks: ["questions"],
        clear: {
          by: "subgame",
          requirementId: "oracle_three_correct",
          evidence: [],
          attemptCooldown: mins(1, 3, 5),
          check: "asserted",
        },
      },
      { type: "subgame", kind: "oracle" },
    ],
  }),
  xdef({
    id: "x_curse_shark",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { duration: "effects[0].duration" },
    costs: [{ type: "discard_kind", kind: "powerup", count: 1 }],
    effects: [{
      type: "timed_restriction",
      duration: mins(30, 45, 60),
      ruleId: "shark_keep_walking",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_runner",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: {
      duration: "effects[0].duration",
      minutes: "costs[0].atLeast",
      stillTime: "params.stillTime",
    },
    // How long both feet must stay on the ground to count as being still.
    params: { stillTime: seconds(5) },
    costs: [{ type: "discard_time_minutes", atLeast: mins(4, 6, 10) }],
    effects: [{
      type: "timed_restriction",
      duration: mins(30, 45, 60),
      ruleId: "runner_run_or_still",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_bargain_hunter",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    removalAdvice: ["spends_money"],
    costs: [{ type: "physical", evidence: ["photo"], record: "percent" }],
    effects: [claimGate("bargain_hunter_equal_discount", ["photo"])],
  }),
  xdef({
    id: "x_curse_trickster",
    kind: "curse",
    count: 1,
    hasClarification: true,
    costs: [{ type: "discard_kind", kind: "curse", count: 1 }],
    effects: [{ type: "lie_allowance", questions: 3 }],
  }),
  xdef({
    id: "x_curse_untethered_spirit",
    kind: "curse",
    count: 1,
    costs: [{ type: "tracker_reversed" }],
    effects: [{ type: "endgame_free_movement" }],
  }),
  xdef({
    id: "x_curse_strider",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { timer: "costs[0].timer" },
    costs: [{
      type: "physical",
      evidence: ["gps_track"],
      record: "distance",
      timer: minutes(30),
    }],
    // Cleared by computation when every seeker's track reaches the target.
    // Claim and confirm is the fallback when tracks are incomplete.
    effects: [{
      type: "gate",
      blocks: ["questions"],
      clear: {
        by: "auto",
        requirementId: "strider_same_distance_on_foot",
        evidence: ["gps_track"],
        check: "computed",
      },
    }],
  }),
  xdef({
    id: "x_curse_strongman",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { timer: "costs[0].timer" },
    costs: [{
      type: "physical",
      evidence: ["video"],
      record: "count",
      timer: minutes(15),
    }],
    effects: [claimGate("strongman_same_pushups", ["video"])],
  }),
  xdef({
    id: "x_curse_empty_mind",
    kind: "curse",
    count: 1,
    hasClarification: true,
    play: { kind: "immediately_on_keep" },
    costs: [{ type: "no_more_draws" }],
    effects: [{ type: "deck_modifier", op: "search_pick", n: 3 }],
  }),
  xdef({
    id: "x_curse_pomologist",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{ type: "physical", evidence: ["photo", "link"] }],
    effects: [claimGate("pomologist_same_fruit", ["photo"])],
  }),
  xdef({
    id: "x_curse_divine_blessing",
    kind: "curse",
    count: 1,
    costs: [{ type: "discard_kind", kind: "curse", count: 3 }],
    effects: [{ type: "reward_modifier", mod: "keep_all" }],
  }),
  xdef({
    id: "x_curse_chasm",
    kind: "curse",
    count: 1,
    costs: [{ type: "discard_def", defIds: ["randomize"], count: 1 }],
    effects: [{
      type: "auto_randomize_dice",
      questions: 3,
      randomizeOn: [1, 2, 3, 4],
    }],
  }),
  xdef({
    id: "x_curse_clone",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    // No photo of strangers, for privacy. The attributes are recorded.
    costs: [{ type: "physical", evidence: ["text"], record: "attributes" }],
    effects: [claimGate("clone_same_attributes", [])],
  }),
  xdef({
    id: "x_curse_featherless_flight",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{ type: "physical", evidence: ["number"], record: "distance" }],
    effects: [claimGate("featherless_flight_same_distance", ["number"])],
  }),
  xdef({
    id: "x_curse_anonymous_benefactor",
    kind: "curse",
    count: 1,
    lock: "gating",
    removalAdvice: ["spends_money"],
    costs: [{ type: "physical", evidence: [] }],
    effects: [claimGate("anonymous_benefactor_money_taken", [])],
  }),
  xdef({
    id: "x_curse_prophet",
    kind: "curse",
    count: 1,
    costs: [{ type: "discard_any", count: 2 }],
    effects: [{ type: "deck_modifier", op: "reorder_top", n: 10 }],
  }),
  xdef({
    id: "x_curse_open_mind",
    kind: "curse",
    count: 1,
    costs: [{ type: "discard_hand" }],
    effects: [{ type: "hand_limit", unlimited: true }],
  }),
  xdef({
    id: "x_curse_seventh_seal",
    kind: "curse",
    count: 1,
    // No casting cost is printed (Q-CAT-4).
    costs: [{ type: "none" }],
    effects: [{ type: "score", op: "double_current_hiding_time" }],
  }),
  xdef({
    id: "x_curse_sniper",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { window: "params.window" },
    params: { window: seconds(60) },
    costs: [{ type: "physical", evidence: ["photo"] }],
    // The draw and the unlimited hand apply only when the seekers fail the
    // sniper subgame. If they succeed, the run ends.
    effects: [
      { type: "subgame", kind: "sniper" },
      { type: "draw", draw: 5, keep: "all" },
      { type: "hand_limit", unlimited: true },
    ],
  }),
  xdef({
    id: "x_curse_okaihau_express",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    costs: [{ type: "discard_kind", kind: "time_bonus", count: 3 }],
    effects: [claimGate("okaihau_sing_lyrics", ["video"])],
  }),
  xdef({
    id: "x_curse_data_leak",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { minutes: "costs[0].atLeast" },
    removalAdvice: ["car_mode"],
    costs: [{ type: "discard_time_minutes", atLeast: mins(4, 6, 10) }],
    effects: [{
      type: "persistent_restriction",
      ruleId: "data_leak_declare_route",
    }],
  }),
  xdef({
    id: "x_curse_prosperous_home",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: {
      minutes: "costs[0].atLeast",
      expansion: "params.expansion",
    },
    // The growth of the hiding zone radius, as a ratio. One plus this is the
    // `zone_radius` factor below.
    params: { expansion: 0.5 },
    costs: [{ type: "discard_time_minutes", atLeast: mins(10, 15, 20) }],
    effects: [{ type: "zone_radius", factor: 1.5 }],
  }),
  xdef({
    id: "x_curse_queue",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { dwell: "effects[0].clear.dwell" },
    costs: [{ type: "condition", id: "hider_in_line", check: "asserted" }],
    effects: [claimGate("queue_waited_in_line", [], ["questions"], {
      dwell: minutes(5),
    })],
  }),
  xdef({
    id: "x_curse_zipped_lip",
    kind: "curse",
    count: 1,
    hasClarification: true,
    messageArgs: { duration: "effects[0].duration" },
    costs: [{ type: "discard_kind", kind: "powerup", count: 1 }],
    effects: [{
      type: "timed_restriction",
      duration: mins(10, 20, 30),
      ruleId: "zipped_lip_no_speech",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_passenger_princess",
    kind: "curse",
    count: 1,
    hasClarification: true,
    minSeekers: 2,
    messageArgs: { duration: "effects[0].duration" },
    removalAdvice: ["single_seeker"],
    costs: [{ type: "discard_any", count: 2 }],
    effects: [{
      type: "role_assignment",
      role: "passenger_princess",
      duration: mins(30, 45, 60),
    }],
  }),
  xdef({
    id: "x_curse_pong_champion",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      diameter: "params.cupDiameter",
      wait: "effects[0].clear.attemptCooldown",
    },
    params: { cupDiameter: pair(inch(6), cm(15)) },
    // Failing all three attempts leaves the card in hand.
    costs: [{
      type: "physical",
      evidence: ["number"],
      record: "distance",
      canFail: true,
    }],
    effects: [
      {
        type: "gate",
        blocks: ["questions"],
        clear: {
          by: "subgame",
          requirementId: "pong_same_distance_landed",
          evidence: [],
          attemptCooldown: mins(1, 3, 5),
          check: "asserted",
        },
      },
      { type: "subgame", kind: "pong" },
    ],
  }),
  xdef({
    id: "x_curse_long_shot",
    kind: "curse",
    count: 1,
    hasClarification: true,
    // Gating during the freeze only (01 §5.5.2 #62).
    lock: "gating",
    messageArgs: {
      distance: "costs[0].params.maxDistance",
      guessWindow: "params.guessWindow",
      freeze: "effects[1].duration",
    },
    params: { guessWindow: minutes(5) },
    costs: [{
      type: "condition",
      id: "seekers_near_hider",
      check: "computed",
      params: {
        subject: "all_seekers",
        maxDistance: distBySize([2, 3], [5, 8], [50, 80]),
      },
    }],
    effects: [
      { type: "subgame", kind: "long_shot" },
      { type: "freeze", duration: mins(18, 27, 45) },
    ],
  }),
  xdef({
    id: "x_curse_planespotter",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { distance: "costs[0].params.maxDistance" },
    costs: [{
      type: "condition",
      id: "seekers_near_airport",
      check: "computed",
      params: {
        subject: "all_seekers",
        maxDistance: pair(mi(10), km(15)),
        layer: L.commercialAirport,
      },
    }],
    effects: [claimGate("planespotter_airplane_photo", ["photo"])],
    mapDependencies: [L.commercialAirport],
    removalAdvice: ["no_airports"],
  }),
  xdef({
    id: "x_curse_post_office",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    privacyFlag: "home_address",
    messageArgs: {
      distance: "costs[0].params.maxDistance",
      openFor: "params.openFor",
    },
    params: { openFor: hours(1) },
    costs: [
      {
        type: "condition",
        id: "seekers_near_post_office",
        check: "computed",
        params: {
          subject: "all_seekers",
          maxDistance: pair(mi(0.5), km(1)),
          layer: L.postOffice,
        },
      },
      {
        type: "condition",
        id: "post_office_open_next_hour",
        check: "asserted",
      },
      { type: "share_home_address" },
    ],
    effects: [{
      type: "next_question_constraint",
      count: 1,
      constraint: "post_office_letter_mailed",
      check: "asserted",
    }],
    mapDependencies: [L.postOffice],
    removalAdvice: ["no_post_offices", "privacy_home_address"],
  }),
  xdef({
    id: "x_curse_landline",
    kind: "curse",
    count: 1,
    messageArgs: {
      distance: "costs[0].params.minDistance",
      duration: "effects[0].duration",
    },
    costs: [{
      type: "condition",
      id: "seekers_far_from_hider",
      check: "computed",
      params: {
        subject: "all_seekers",
        minDistance: distBySize([2, 4], [5, 8], [50, 80]),
      },
    }],
    effects: [{
      type: "timed_restriction",
      duration: hours(2),
      ruleId: "landline_charging_only",
      check: "asserted",
    }],
  }),
  xdef({
    id: "x_curse_grass_toucher",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { distance: "costs[0].params.minDistance" },
    costs: [{
      type: "condition",
      id: "hider_far_from_named_street",
      check: "computed",
      params: {
        subject: "hider",
        minDistance: pair(ft(250), m(75)),
        layer: L.street,
      },
    }],
    effects: [{
      type: "next_question_constraint",
      count: 1,
      constraint: "grass_toucher_far_from_named_street",
      check: "computed",
    }],
  }),
  xdef({
    id: "x_curse_freewheeler",
    kind: "curse",
    count: 1,
    lock: "gating",
    messageArgs: { distance: "costs[0].params.minDistance" },
    removalAdvice: ["car_mode"],
    costs: [{
      type: "condition",
      id: "seekers_far_from_hider",
      check: "computed",
      params: {
        subject: "all_seekers",
        minDistance: distBySize([2, 4], [5, 8], [50, 80]),
      },
    }],
    effects: [{
      type: "next_question_constraint",
      count: 3,
      constraint: "ask_on_moving_transit",
      check: "classifier",
    }],
  }),
  xdef({
    id: "x_curse_seabird",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      distance: "costs[1].params.maxDistance",
      birdDistance: "params.birdDistance",
      duration: "effects[1].after",
    },
    params: { birdDistance: pair(ft(10), m(3)) },
    costs: [
      { type: "condition", id: "seekers_off_transit", check: "classifier" },
      {
        type: "condition",
        id: "seekers_near_natural_water",
        check: "computed",
        params: {
          subject: "all_seekers",
          maxDistance: pair(mi(0.5), km(1)),
          layer: L.bodyOfWater,
        },
      },
    ],
    effects: [
      claimGate("seabird_bird_photo", ["photo"]),
      { type: "auto_clear_after", after: mins(30, 45, 60) },
    ],
    mapDependencies: [L.bodyOfWater],
    removalAdvice: ["no_water"],
  }),
  xdef({
    id: "x_curse_curious_explorer",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      distance: "costs[1].params.maxDistance",
      dwell: "effects[0].clear.dwell",
      openFor: "params.openFor",
    },
    params: { openFor: hours(1) },
    costs: [
      { type: "condition", id: "seekers_off_transit", check: "classifier" },
      {
        type: "condition",
        id: "seekers_near_museum",
        check: "computed",
        params: {
          subject: "all_seekers",
          maxDistance: pair(mi(0.5), km(1)),
          layer: L.museum,
        },
      },
      { type: "condition", id: "museum_open_next_hour", check: "asserted" },
    ],
    effects: [
      claimGate("curious_explorer_museum_visit", [], ["questions"], {
        dwell: mins(10, 20, 30),
      }),
    ],
    mapDependencies: [L.museum],
    removalAdvice: ["no_museums"],
  }),
  xdef({
    id: "x_curse_quill",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: { distance: "costs[0].params.minDistance" },
    costs: [{
      type: "condition",
      id: "seekers_far_from_station",
      check: "computed",
      params: {
        subject: "all_seekers",
        minDistance: pair(ft(500), m(150)),
        layer: L.anyTransitStop,
      },
    }],
    effects: [{
      type: "next_question_constraint",
      count: 1,
      constraint: "quill_category_matches_spelled",
      check: "computed",
    }],
  }),
  xdef({
    id: "x_curse_blind_wanderer",
    kind: "curse",
    count: 1,
    lock: "gating",
    // `distance` is the casting condition's, as in every condition label
    // (`condition.seekers_far_from_hider.label`). The distance the seekers
    // must keep when they ask is `askDistance`.
    messageArgs: {
      distance: "costs[0].params.minDistance",
      askDistance: "params.askDistance",
    },
    params: { askDistance: distBySize([1, 2], [3, 5], [10, 15]) },
    costs: [{
      type: "condition",
      id: "seekers_far_from_hider",
      check: "computed",
      params: {
        subject: "all_seekers",
        minDistance: distBySize([2, 4], [6, 12], [20, 30]),
      },
    }],
    effects: [{
      type: "next_question_constraint",
      count: 1,
      constraint: "ask_far_from_cast_location",
      check: "computed",
    }],
  }),
  xdef({
    id: "x_curse_plagued_word",
    kind: "curse",
    count: 1,
    messageArgs: {
      distance: "costs[0].params.minDistance",
      radius: "effects[0].radius",
      duration: "effects[0].duration",
    },
    costs: [{
      type: "condition",
      id: "seekers_far_from_hider",
      check: "computed",
      params: {
        subject: "all_seekers",
        minDistance: {
          S: pair(mi(1), km(2)),
          M: pair(mi(3), km(6)),
          L: pair(mi(25), km(40)),
        },
      },
    }],
    effects: [{
      type: "question_area_ban",
      radius: {
        S: pair(mi(0.25), km(0.5)),
        M: pair(mi(1), km(2)),
        L: pair(mi(5), km(8)),
      },
      duration: bySize(hours(1), hours(1), hours(2)),
    }],
  }),
  xdef({
    id: "x_curse_hide_and_seek_ception",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    minSeekers: 2,
    messageArgs: { distance: "costs[1].params.minDistance" },
    removalAdvice: ["single_seeker"],
    costs: [
      { type: "condition", id: "seekers_off_transit", check: "classifier" },
      {
        type: "condition",
        id: "seekers_far_from_station",
        check: "computed",
        params: {
          subject: "all_seekers",
          minDistance: pair(ft(1000), m(300)),
          layer: L.anyTransitStop,
        },
      },
    ],
    effects: [claimGate("hide_and_seek_ception_found", [])],
  }),
  xdef({
    id: "x_curse_shrewd_critic",
    kind: "curse",
    count: 1,
    hasClarification: true,
    lock: "gating",
    messageArgs: {
      distance: "costs[1].params.maxDistance",
      rating: "params.minRating",
      wait: "effects[0].clear.attemptCooldown",
    },
    params: { minRating: 4.3 },
    removalAdvice: ["google_dependent"],
    // The referee map holds no ratings, so this stays asserted (Q-RULE-29).
    costs: [
      { type: "condition", id: "seekers_off_transit", check: "classifier" },
      {
        type: "condition",
        id: "seekers_near_rated_place",
        check: "asserted",
        params: {
          subject: "all_seekers",
          maxDistance: pair(ft(500), m(150)),
        },
      },
    ],
    effects: [
      claimGate("shrewd_critic_rated_place", [], ["questions"], {
        attemptCooldown: mins(2, 5, 10),
      }),
    ],
  }),
];

/** Every expansion card: time bonuses, powerups and neutrals, curses. */
export const EXPANSION_CARDS: readonly CardDef[] = [
  ...TIME_BONUSES,
  ...POWERUPS,
  ...CURSES,
];

/** Number of cards in the expansion 1 deck. */
export const EXPANSION_DECK_SIZE = 80;

const EXPANSION_INDEX: ReadonlyMap<string, CardDef> = new Map(
  EXPANSION_CARDS.map((c) => [c.id, c]),
);

/** The expansion card with this id, or `undefined`. */
export function expansionCard(id: string): CardDef | undefined {
  return EXPANSION_INDEX.get(id);
}

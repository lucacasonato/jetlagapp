import { describe, expect, test } from "vitest";
import { isExactDuration } from "@jetlag/time";
import { lengthIn, SIZES } from "../units.ts";
import type { BySize, DurationBySize, PairedLength } from "../units.ts";
import { resolveCatalogRef } from "./card-schema.ts";
import type { CardDef } from "./card-schema.ts";
import { ALL_CARDS } from "./all-cards.ts";
import { BASE_CARDS } from "./cards.ts";
import {
  EXPANSION_CARDS,
  EXPANSION_DECK_SIZE,
  expansionCard,
} from "./expansion-cards.ts";

const byKind = (...kinds: CardDef["kind"][]) =>
  EXPANSION_CARDS.filter((c) => kinds.includes(c.kind));
const total = (cards: readonly CardDef[]) =>
  cards.reduce((n, c) => n + c.count, 0);
const card = (id: string): CardDef => {
  const c = expansionCard(id);
  if (c === undefined) throw new Error(`missing card ${id}`);
  return c;
};
const iso = (t: DurationBySize) => SIZES.map((s) => t[s].toString());
const curses = byKind("curse");

describe("expansion deck composition (rules/expansion_deck.md)", () => {
  test("80 cards: 12 time bonuses, 18 powerups and neutrals, 50 curses", () => {
    expect(total(EXPANSION_CARDS)).toBe(EXPANSION_DECK_SIZE);
    expect(total(byKind("time_bonus", "time_bonus_pct"))).toBe(12);
    expect(total(byKind("powerup", "neutral"))).toBe(18);
    expect(total(curses)).toBe(50);
    expect(curses).toHaveLength(50);
    expect(EXPANSION_CARDS.every((c) => c.set === "expansion1")).toBe(true);
  });

  test("ids are unique, snake_case and prefixed x_", () => {
    const ids = EXPANSION_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^x_[a-z][a-z0-9_]*$/);
    const all = ALL_CARDS.map((c) => c.id);
    expect(new Set(all).size).toBe(all.length);
  });

  test("counts per card", () => {
    const counts = Object.fromEntries(
      byKind("time_bonus", "time_bonus_pct", "powerup", "neutral").map((
        c,
      ) => [c.id, c.count]),
    );
    expect(counts).toEqual({
      x_tb_20_36_60: 4,
      x_tb_pct_5: 4,
      x_tb_pct_10: 4,
      x_discard3_draw4: 4,
      x_draw2_expand2: 2,
      x_discard_me: 2,
      x_nothing: 5,
      x_time_trap: 5,
    });
    for (const c of curses) expect(c.count).toBe(1);
  });
});

describe("time bonuses, powerups and neutral cards", () => {
  test("the fixed bonus keeps the printed M value", () => {
    const c = card("x_tb_20_36_60");
    expect(iso(c.value as DurationBySize)).toEqual(["PT20M", "PT36M", "PT1H"]);
    expect(c.play).toEqual({ kind: "never" });
  });

  test("percentage bonuses", () => {
    expect(card("x_tb_pct_5").value).toEqual({ percent: 5 });
    expect(card("x_tb_pct_10").value).toEqual({ percent: 10 });
    for (const id of ["x_tb_pct_5", "x_tb_pct_10"]) {
      expect(card(id).kind).toBe("time_bonus_pct");
      expect(card(id).play).toEqual({ kind: "never" });
      expect(card(id).effects).toEqual([]);
    }
  });

  test("draw powerups", () => {
    expect(card("x_discard3_draw4").effects).toEqual([
      { type: "draw", draw: 4, keep: "all", discardFirst: 3 },
    ]);
    expect(card("x_draw2_expand2").effects).toEqual([
      { type: "draw", draw: 2, keep: "all" },
      { type: "hand_limit", delta: 2 },
    ]);
  });

  test("Discard Me pays and Nothing does nothing", () => {
    expect(card("x_discard_me").kind).toBe("neutral");
    expect(card("x_discard_me").play).toEqual({ kind: "payment_only" });
    expect(card("x_nothing").kind).toBe("neutral");
    expect(card("x_nothing").play).toEqual({ kind: "never" });
    for (const id of ["x_discard_me", "x_nothing"]) {
      expect(card(id).effects).toEqual([]);
      expect(card(id).costs).toEqual([]);
    }
  });

  test("time trap", () => {
    const e = card("x_time_trap").effects[0];
    if (e?.type !== "time_trap") throw new Error("time trap");
    expect(iso(e.interval)).toEqual(["PT15M", "PT30M", "PT1H"]);
    expect(iso(e.step)).toEqual(["PT4M", "PT6M", "PT10M"]);
    expect(card("x_time_trap").play).toEqual({ kind: "any_time" });
  });

  test("powerups for 'discard a powerup' costs (01 §5.3)", () => {
    const ids = EXPANSION_CARDS.filter((c) => c.countsAsPowerupForCosts).map(
      (c) => c.id,
    );
    expect(ids.sort()).toEqual(["x_discard3_draw4", "x_draw2_expand2"]);
  });
});

describe("curse lock classification (01 §5.4)", () => {
  const GATING = [
    "x_curse_mind_meld",
    "x_curse_archaeologist",
    "x_curse_rewind",
    "x_curse_oracle",
    "x_curse_bargain_hunter",
    "x_curse_strider",
    "x_curse_strongman",
    "x_curse_pomologist",
    "x_curse_clone",
    "x_curse_featherless_flight",
    "x_curse_anonymous_benefactor",
    "x_curse_okaihau_express",
    "x_curse_queue",
    "x_curse_pong_champion",
    "x_curse_long_shot",
    "x_curse_planespotter",
    "x_curse_post_office",
    "x_curse_grass_toucher",
    "x_curse_freewheeler",
    "x_curse_seabird",
    "x_curse_curious_explorer",
    "x_curse_quill",
    "x_curse_blind_wanderer",
    "x_curse_hide_and_seek_ception",
    "x_curse_shrewd_critic",
  ];

  test("gating curses", () => {
    const ids = curses.filter((c) => c.lock === "gating").map((c) => c.id);
    expect(ids.sort()).toEqual([...GATING].sort());
  });

  test("lock follows the effects, except Long Shot", () => {
    for (const c of EXPANSION_CARDS) {
      const blocks = c.effects.some((e) =>
        e.type === "gate" || e.type === "next_question_constraint"
      );
      // Long Shot gates only during its freeze (01 §5.5.2 #62).
      const expected = blocks || c.id === "x_curse_long_shot";
      expect(c.lock === "gating", c.id).toBe(expected);
    }
  });

  test("non-curses never take the lock", () => {
    for (const c of EXPANSION_CARDS.filter((c) => c.kind !== "curse")) {
      expect(c.lock).toBe("none");
    }
  });

  test("no expansion curse blocks transit", () => {
    const transit = curses.filter((c) =>
      c.effects.some((e) => e.type === "gate" && e.blocks.includes("transit"))
    );
    expect(transit).toEqual([]);
  });

  test("not playable in the end game, and immediate play", () => {
    const ids = EXPANSION_CARDS.filter((c) => c.notInEndGame).map((c) => c.id);
    expect(ids).toEqual(["x_curse_tiny_home"]);
    const now = EXPANSION_CARDS.filter((c) =>
      c.play.kind === "immediately_on_keep"
    ).map((c) => c.id);
    expect(now).toEqual(["x_curse_empty_mind"]);
  });

  test("minimum seekers", () => {
    const ids = EXPANSION_CARDS.filter((c) => c.minSeekers !== undefined).map(
      (c) => [c.id, c.minSeekers],
    );
    expect(ids).toEqual([
      ["x_curse_mind_meld", 2],
      ["x_curse_passenger_princess", 2],
      ["x_curse_hide_and_seek_ception", 2],
    ]);
  });
});

describe("casting costs", () => {
  test("discard costs", () => {
    expect(card("x_curse_five_minute_king").costs).toEqual([
      { type: "discard_def", defIds: ["tb_2_3_5"], count: 2 },
    ]);
    expect(card("x_curse_void").costs).toEqual([
      { type: "discard_def", defIds: ["veto"], count: 1 },
    ]);
    expect(card("x_curse_chasm").costs).toEqual([
      { type: "discard_def", defIds: ["randomize"], count: 1 },
    ]);
    expect(card("x_curse_mind_meld").costs).toEqual([
      { type: "discard_any", count: 1 },
    ]);
    expect(card("x_curse_non_dominant_hand").costs).toEqual([
      { type: "discard_any", count: 1 },
    ]);
    for (
      const id of [
        "x_curse_oracle",
        "x_curse_prophet",
        "x_curse_passenger_princess",
      ]
    ) {
      expect(card(id).costs).toEqual([{ type: "discard_any", count: 2 }]);
    }
    expect(card("x_curse_soothsayer").costs).toEqual([
      { type: "discard_kind", kind: "curse", count: 1 },
    ]);
    expect(card("x_curse_trickster").costs).toEqual([
      { type: "discard_kind", kind: "curse", count: 1 },
    ]);
    expect(card("x_curse_divine_blessing").costs).toEqual([
      { type: "discard_kind", kind: "curse", count: 3 },
    ]);
    for (const id of ["x_curse_shark", "x_curse_zipped_lip"]) {
      expect(card(id).costs).toEqual([
        { type: "discard_kind", kind: "powerup", count: 1 },
      ]);
    }
    expect(card("x_curse_okaihau_express").costs).toEqual([
      { type: "discard_kind", kind: "time_bonus", count: 3 },
    ]);
    expect(card("x_curse_open_mind").costs).toEqual([{ type: "discard_hand" }]);
  });

  test("time minute discards", () => {
    const at = (id: string) => {
      const cost = card(id).costs[0];
      if (cost?.type !== "discard_time_minutes") throw new Error(id);
      return iso(cost.atLeast);
    };
    expect(at("x_curse_express_route")).toEqual(["PT10M", "PT20M", "PT30M"]);
    expect(at("x_curse_runner")).toEqual(["PT4M", "PT6M", "PT10M"]);
    expect(at("x_curse_data_leak")).toEqual(["PT4M", "PT6M", "PT10M"]);
    expect(at("x_curse_prosperous_home")).toEqual(["PT10M", "PT15M", "PT20M"]);
  });

  test("dice, forfeits and special costs", () => {
    expect(card("x_curse_impenetrable_fog").costs).toEqual([
      { type: "dice", sides: 6, noEffectOn: [1, 3, 5] },
    ]);
    expect(card("x_curse_gilded_inquiry").costs).toEqual([
      { type: "forfeit_next_reward" },
    ]);
    expect(card("x_curse_tiny_home").costs).toEqual([
      { type: "zone_radius", factor: 0.5, mustBeInsideNewZone: true },
    ]);
    expect(card("x_curse_untethered_spirit").costs).toEqual([
      { type: "tracker_reversed" },
    ]);
    expect(card("x_curse_empty_mind").costs).toEqual([
      { type: "no_more_draws" },
    ]);
    expect(card("x_curse_seventh_seal").costs).toEqual([{ type: "none" }]);
  });

  test("physical costs", () => {
    const phys = (id: string) => {
      const cost = card(id).costs[0];
      if (cost?.type !== "physical") throw new Error(id);
      return cost;
    };
    expect(phys("x_curse_archaeologist").record).toBe("century");
    expect(phys("x_curse_bargain_hunter").record).toBe("percent");
    expect(phys("x_curse_clone").record).toBe("attributes");
    expect(phys("x_curse_featherless_flight").record).toBe("distance");
    expect(phys("x_curse_strongman").record).toBe("count");
    expect(phys("x_curse_pong_champion").canFail).toBe(true);
    expect(phys("x_curse_strider").evidence).toEqual(["gps_track"]);
    expect(phys("x_curse_strider").timer?.toString()).toBe("PT30M");
    expect(phys("x_curse_strongman").timer?.toString()).toBe("PT15M");
  });

  test("Post Office shares the home address", () => {
    const c = card("x_curse_post_office");
    expect(c.costs.map((x) => x.type)).toEqual([
      "condition",
      "condition",
      "share_home_address",
    ]);
    expect(c.privacyFlag).toBe("home_address");
    expect(ALL_CARDS.filter((x) => x.privacyFlag !== undefined)).toEqual([c]);
  });
});

describe("curse values by size and unit", () => {
  const cond = (id: string, i = 0) => {
    const cost = card(id).costs[i];
    if (cost?.type !== "condition") throw new Error(id);
    return cost;
  };
  const dist = (
    d: BySize<PairedLength> | PairedLength | undefined,
    units: "imperial" | "metric",
  ) => SIZES.map((s) => lengthIn((d as BySize<PairedLength>)[s], units).value);
  const timed = (id: string) => {
    const e = card(id).effects[0];
    if (e?.type !== "timed_restriction") throw new Error(id);
    return e;
  };

  test("minimum distances from the hider", () => {
    const table: [string, number[], number[]][] = [
      ["x_curse_landline", [2, 5, 50], [4, 8, 80]],
      ["x_curse_freewheeler", [2, 5, 50], [4, 8, 80]],
      ["x_curse_blind_wanderer", [2, 6, 20], [4, 12, 30]],
      ["x_curse_plagued_word", [1, 3, 25], [2, 6, 40]],
    ];
    for (const [id, imperial, metric] of table) {
      const min = cond(id).params?.minDistance;
      expect(dist(min, "imperial"), id).toEqual(imperial);
      expect(dist(min, "metric"), id).toEqual(metric);
    }
  });

  test("Long Shot", () => {
    const max = cond("x_curse_long_shot").params?.maxDistance;
    expect(dist(max, "imperial")).toEqual([2, 5, 50]);
    expect(dist(max, "metric")).toEqual([3, 8, 80]);
    const c = card("x_curse_long_shot");
    const freeze = c.effects[1];
    if (freeze?.type !== "freeze") throw new Error("freeze");
    expect(iso(freeze.duration)).toEqual(["PT18M", "PT27M", "PT45M"]);
    expect((c.params?.["guessWindow"] as Temporal.Duration).toString()).toBe(
      "PT5M",
    );
  });

  test("Blind Wanderer ask distance", () => {
    const ask = card("x_curse_blind_wanderer").params?.[
      "askDistance"
    ] as BySize<PairedLength>;
    expect(dist(ask, "imperial")).toEqual([1, 3, 10]);
    expect(dist(ask, "metric")).toEqual([2, 5, 15]);
  });

  test("Blind Wanderer: $distance is the casting condition's distance", () => {
    const c = card("x_curse_blind_wanderer");
    expect(c.messageArgs).toEqual({
      distance: "costs[0].params.minDistance",
      askDistance: "params.askDistance",
    });
    expect(resolveCatalogRef(c, c.messageArgs["distance"]!)).not.toBe(
      resolveCatalogRef(c, c.messageArgs["askDistance"]!),
    );
  });

  test("Runner stillness, Fog duration, Tiny and Prosperous Home percentages", () => {
    const runner = card("x_curse_runner");
    expect(runner.messageArgs["stillTime"]).toBe("params.stillTime");
    expect((runner.params?.["stillTime"] as Temporal.Duration).toString())
      .toBe("PT5S");
    const fog = card("x_curse_impenetrable_fog");
    expect(
      (resolveCatalogRef(
        fog,
        fog.messageArgs["duration"]!,
      ) as Temporal.Duration)
        .toString(),
    ).toBe("PT1H");
    // The ratios the messages show agree with the numbers the rules use.
    const tiny = card("x_curse_tiny_home");
    const score = tiny.effects.find((e) => e.type === "score");
    expect(1 + (tiny.params?.["bonus"] as number)).toBe(
      score?.type === "score" ? score.value : undefined,
    );
    const prosperous = card("x_curse_prosperous_home");
    const radius = prosperous.effects.find((e) => e.type === "zone_radius");
    expect(1 + (prosperous.params?.["expansion"] as number)).toBe(
      radius?.type === "zone_radius" ? radius.factor : undefined,
    );
  });

  test("Plagued Word", () => {
    const e = card("x_curse_plagued_word").effects[0];
    if (e?.type !== "question_area_ban") throw new Error("area ban");
    expect(dist(e.radius, "imperial")).toEqual([0.25, 1, 5]);
    expect(dist(e.radius, "metric")).toEqual([0.5, 2, 8]);
    expect(iso(e.duration)).toEqual(["PT1H", "PT1H", "PT2H"]);
  });

  test("fixed distances are paired, not converted", () => {
    const max = (id: string, i = 0) =>
      cond(id, i).params?.maxDistance as PairedLength;
    const min = (id: string, i = 0) =>
      cond(id, i).params?.minDistance as PairedLength;
    const pair = (a: PairedLength) => [a.imperial, a.metric];
    expect(pair(max("x_curse_planespotter"))).toEqual([
      { unit: "mi", value: 10 },
      { unit: "km", value: 15 },
    ]);
    expect(pair(max("x_curse_post_office"))).toEqual([
      { unit: "mi", value: 0.5 },
      { unit: "km", value: 1 },
    ]);
    expect(pair(min("x_curse_grass_toucher"))).toEqual([
      { unit: "ft", value: 250 },
      { unit: "m", value: 75 },
    ]);
    expect(pair(min("x_curse_quill"))).toEqual([
      { unit: "ft", value: 500 },
      { unit: "m", value: 150 },
    ]);
    expect(pair(min("x_curse_hide_and_seek_ception", 1))).toEqual([
      { unit: "ft", value: 1000 },
      { unit: "m", value: 300 },
    ]);
    expect(pair(max("x_curse_shrewd_critic", 1))).toEqual([
      { unit: "ft", value: 500 },
      { unit: "m", value: 150 },
    ]);
    const cup = card("x_curse_pong_champion").params?.[
      "cupDiameter"
    ] as PairedLength;
    expect(pair(cup)).toEqual([
      { unit: "in", value: 6 },
      { unit: "cm", value: 15 },
    ]);
    const bird = card("x_curse_seabird").params
      ?.["birdDistance"] as PairedLength;
    expect(pair(bird)).toEqual([
      { unit: "ft", value: 10 },
      { unit: "m", value: 3 },
    ]);
  });

  test("timed restrictions", () => {
    for (
      const id of [
        "x_curse_non_dominant_hand",
        "x_curse_shark",
        "x_curse_runner",
      ]
    ) {
      expect(iso(timed(id).duration as DurationBySize), id).toEqual([
        "PT30M",
        "PT45M",
        "PT1H",
      ]);
    }
    expect(iso(timed("x_curse_express_route").duration as DurationBySize))
      .toEqual(["PT10M", "PT20M", "PT30M"]);
    expect(iso(timed("x_curse_zipped_lip").duration as DurationBySize))
      .toEqual(["PT10M", "PT20M", "PT30M"]);
    expect((timed("x_curse_impenetrable_fog").duration as Temporal.Duration)
      .toString()).toBe("PT1H");
    expect((timed("x_curse_landline").duration as Temporal.Duration).toString())
      .toBe("PT2H");
  });

  test("subgame cooldowns and gate timing", () => {
    for (
      const id of [
        "x_curse_mind_meld",
        "x_curse_oracle",
        "x_curse_pong_champion",
      ]
    ) {
      const g = card(id).effects[0];
      if (g?.type !== "gate") throw new Error(id);
      expect(g.clear.by).toBe("subgame");
      expect(iso(g.clear.attemptCooldown as DurationBySize)).toEqual([
        "PT1M",
        "PT3M",
        "PT5M",
      ]);
    }
    const g = card("x_curse_curious_explorer").effects[0];
    if (g?.type !== "gate") throw new Error("gate");
    expect(iso(g.clear.dwell as DurationBySize)).toEqual([
      "PT10M",
      "PT20M",
      "PT30M",
    ]);
    const q = card("x_curse_queue").effects[0];
    if (q?.type !== "gate") throw new Error("gate");
    expect((q.clear.dwell as Temporal.Duration).toString()).toBe("PT5M");
    const s = card("x_curse_shrewd_critic").effects[0];
    if (s?.type !== "gate") throw new Error("gate");
    expect(iso(s.clear.attemptCooldown as DurationBySize)).toEqual([
      "PT2M",
      "PT5M",
      "PT10M",
    ]);
    const seabird = card("x_curse_seabird").effects[1];
    if (seabird?.type !== "auto_clear_after") throw new Error("auto clear");
    expect(iso(seabird.after)).toEqual(["PT30M", "PT45M", "PT1H"]);
  });
});

describe("effects", () => {
  const effects = (id: string) => card(id).effects;

  test("deck, hand and reward effects", () => {
    expect(effects("x_curse_five_minute_king")).toEqual([
      { type: "deck_modifier", op: "remove_def", defIds: ["tb_2_3_5"] },
    ]);
    expect(effects("x_curse_empty_mind")).toEqual([
      { type: "deck_modifier", op: "search_pick", n: 3 },
    ]);
    expect(effects("x_curse_prophet")).toEqual([
      { type: "deck_modifier", op: "reorder_top", n: 10 },
    ]);
    expect(effects("x_curse_open_mind")).toEqual([
      { type: "hand_limit", unlimited: true },
    ]);
    expect(effects("x_curse_soothsayer")).toEqual([
      { type: "reward_modifier", mod: "prediction" },
    ]);
    expect(effects("x_curse_divine_blessing")).toEqual([
      { type: "reward_modifier", mod: "keep_all" },
    ]);
  });

  test("dice and trap effects", () => {
    expect(effects("x_curse_void")).toEqual([
      { type: "auto_veto_dice", questions: 3, vetoOn: [1, 2, 3, 4] },
    ]);
    expect(effects("x_curse_chasm")).toEqual([
      { type: "auto_randomize_dice", questions: 3, randomizeOn: [1, 2, 3, 4] },
    ]);
    expect(effects("x_curse_gilded_inquiry")).toEqual([
      { type: "secret_question_trap", reward: { drawKeep: 3 } },
    ]);
    expect(effects("x_curse_trickster")).toEqual([
      { type: "lie_allowance", questions: 3 },
    ]);
  });

  test("score and zone effects", () => {
    expect(effects("x_curse_tiny_home")).toEqual([
      { type: "zone_radius", factor: 0.5 },
      { type: "score", op: "bonus_cards_multiplier", value: 1.5 },
    ]);
    expect(effects("x_curse_prosperous_home")).toEqual([
      { type: "zone_radius", factor: 1.5 },
    ]);
    expect(effects("x_curse_seventh_seal")).toEqual([
      { type: "score", op: "double_current_hiding_time" },
    ]);
    expect(effects("x_curse_untethered_spirit")).toEqual([
      { type: "endgame_free_movement" },
    ]);
  });

  test("subgames", () => {
    const kinds = EXPANSION_CARDS.flatMap((c) =>
      c.effects.flatMap((e) => e.type === "subgame" ? [[c.id, e.kind]] : [])
    );
    expect(kinds).toEqual([
      ["x_curse_mind_meld", "mind_meld"],
      ["x_curse_oracle", "oracle"],
      ["x_curse_sniper", "sniper"],
      ["x_curse_pong_champion", "pong"],
      ["x_curse_long_shot", "long_shot"],
    ]);
  });

  test("Sniper window and failure reward", () => {
    const c = card("x_curse_sniper");
    expect((c.params?.["window"] as Temporal.Duration).toString()).toBe(
      "PT1M",
    );
    expect(c.effects).toEqual([
      { type: "subgame", kind: "sniper" },
      { type: "draw", draw: 5, keep: "all" },
      { type: "hand_limit", unlimited: true },
    ]);
  });

  test("next question constraints", () => {
    const rows = EXPANSION_CARDS.flatMap((c) =>
      c.effects.flatMap((e) =>
        e.type === "next_question_constraint" ? [[c.id, e.count, e.check]] : []
      )
    );
    expect(rows).toEqual([
      ["x_curse_rewind", 1, "computed"],
      ["x_curse_post_office", 1, "asserted"],
      ["x_curse_grass_toucher", 1, "computed"],
      ["x_curse_freewheeler", 3, "classifier"],
      ["x_curse_quill", 1, "computed"],
      ["x_curse_blind_wanderer", 1, "computed"],
    ]);
  });

  test("Passenger Princess", () => {
    const e = card("x_curse_passenger_princess").effects[0];
    if (e?.type !== "role_assignment") throw new Error("role");
    expect(e.role).toBe("passenger_princess");
    expect(iso(e.duration)).toEqual(["PT30M", "PT45M", "PT1H"]);
  });
});

describe("advice and map dependencies", () => {
  test("removal advice", () => {
    const advice = Object.fromEntries(
      EXPANSION_CARDS.filter((c) => c.removalAdvice !== undefined).map((
        c,
      ) => [c.id, c.removalAdvice]),
    );
    expect(advice).toEqual({
      x_curse_mind_meld: ["single_seeker"],
      x_curse_express_route: ["car_mode"],
      x_curse_bargain_hunter: ["spends_money"],
      x_curse_anonymous_benefactor: ["spends_money"],
      x_curse_data_leak: ["car_mode"],
      x_curse_passenger_princess: ["single_seeker"],
      x_curse_planespotter: ["no_airports"],
      x_curse_post_office: ["no_post_offices", "privacy_home_address"],
      x_curse_freewheeler: ["car_mode"],
      x_curse_seabird: ["no_water"],
      x_curse_curious_explorer: ["no_museums"],
      x_curse_hide_and_seek_ception: ["single_seeker"],
      x_curse_shrewd_critic: ["google_dependent"],
    });
  });

  test("map dependencies", () => {
    const deps = Object.fromEntries(
      EXPANSION_CARDS.filter((c) => c.mapDependencies !== undefined).map((
        c,
      ) => [c.id, c.mapDependencies]),
    );
    expect(deps).toEqual({
      x_curse_planespotter: ["commercial_airport"],
      x_curse_post_office: ["post_office"],
      x_curse_seabird: ["body_of_water"],
      x_curse_curious_explorer: ["museum"],
    });
  });

  test("a map dependency is also the layer of a computed condition", () => {
    for (const c of EXPANSION_CARDS) {
      for (const layer of c.mapDependencies ?? []) {
        const used = c.costs.some((x) =>
          x.type === "condition" && x.params?.layer === layer
        );
        expect(used, `${c.id} ${layer}`).toBe(true);
      }
    }
  });
});

describe("catalog hygiene (01 §0.6)", () => {
  test("every message arg resolves to a catalog value", () => {
    for (const c of EXPANSION_CARDS) {
      for (const [name, ref] of Object.entries(c.messageArgs)) {
        expect(resolveCatalogRef(c, ref), `${c.id}.${name} -> ${ref}`)
          .toBeDefined();
      }
    }
  });

  test("size-dependent values are message args", () => {
    expect(Object.keys(card("x_tb_20_36_60").messageArgs)).toEqual(["value"]);
    expect(Object.keys(card("x_tb_pct_5").messageArgs)).toEqual(["percent"]);
    expect(Object.keys(card("x_time_trap").messageArgs)).toEqual([
      "interval",
      "step",
    ]);
    expect(Object.keys(card("x_curse_landline").messageArgs)).toEqual([
      "distance",
      "duration",
    ]);
  });

  test("clarifications follow rules/07_expansion_pack_1", () => {
    const ids = EXPANSION_CARDS.filter((c) => c.hasClarification).map((c) =>
      c.id
    );
    expect(ids.sort()).toEqual([
      "x_curse_archaeologist",
      "x_curse_bargain_hunter",
      "x_curse_clone",
      "x_curse_curious_explorer",
      "x_curse_data_leak",
      "x_curse_empty_mind",
      "x_curse_express_route",
      "x_curse_featherless_flight",
      "x_curse_gilded_inquiry",
      "x_curse_hide_and_seek_ception",
      "x_curse_impenetrable_fog",
      "x_curse_long_shot",
      "x_curse_okaihau_express",
      "x_curse_passenger_princess",
      "x_curse_pomologist",
      "x_curse_pong_champion",
      "x_curse_post_office",
      "x_curse_prosperous_home",
      "x_curse_queue",
      "x_curse_quill",
      "x_curse_rewind",
      "x_curse_runner",
      "x_curse_seabird",
      "x_curse_shark",
      "x_curse_shrewd_critic",
      "x_curse_sniper",
      "x_curse_soothsayer",
      "x_curse_tiny_home",
      "x_curse_trickster",
      "x_curse_zipped_lip",
      "x_tb_pct_10",
      "x_tb_pct_5",
      "x_time_trap",
    ].sort());
  });

  test("only ids, enums and numbers, and no calendar durations", () => {
    const ID = /^[a-z0-9_.]+$/;
    const walk = (v: unknown, path: string): void => {
      if (typeof v === "string") {
        if (!path.includes(".messageArgs.")) expect(v, path).toMatch(ID);
      } else if (v instanceof Temporal.Duration) {
        expect(isExactDuration(v), path).toBe(true);
      } else if (Array.isArray(v)) {
        v.forEach((x, i) => walk(x, `${path}[${i}]`));
      } else if (v !== null && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      }
    };
    for (const c of EXPANSION_CARDS) walk(c, c.id);
  });

  test("def ids named in costs and effects exist", () => {
    const ids = new Set(ALL_CARDS.map((c) => c.id));
    for (const c of EXPANSION_CARDS) {
      for (const cost of c.costs) {
        if (cost.type === "discard_def") {
          for (const id of cost.defIds) expect(ids.has(id), c.id).toBe(true);
        }
      }
      for (const e of c.effects) {
        if (e.type === "deck_modifier") {
          for (const id of e.defIds ?? []) expect(ids.has(id), c.id).toBe(true);
        }
      }
    }
  });

  test("base catalog is unchanged by the expansion", () => {
    expect(BASE_CARDS.every((c) => c.set === "base")).toBe(true);
    expect(ALL_CARDS).toHaveLength(BASE_CARDS.length + EXPANSION_CARDS.length);
  });
});

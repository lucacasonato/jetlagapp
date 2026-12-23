import { describe, expect, test } from "vitest";
import { isExactDuration } from "@jetlag/time";
import { lengthIn, SIZES } from "../units.ts";
import type { BySize, DurationBySize, PairedLength, Size } from "../units.ts";
import { resolveCatalogRef } from "./card-schema.ts";
import type { CardDef } from "./card-schema.ts";
import { BASE_CARDS, BASE_DECK_SIZE, baseCard } from "./cards.ts";

const byKind = (kind: CardDef["kind"]) =>
  BASE_CARDS.filter((c) => c.kind === kind);
const total = (cards: readonly CardDef[]) =>
  cards.reduce((n, c) => n + c.count, 0);
const card = (id: string): CardDef => {
  const c = baseCard(id);
  if (c === undefined) throw new Error(`missing card ${id}`);
  return c;
};
const iso = (t: DurationBySize) => SIZES.map((s) => t[s].toString());

describe("base deck composition (rules/deck.md)", () => {
  test("100 cards: 55 time bonuses, 21 powerups, 24 curses", () => {
    expect(total(BASE_CARDS)).toBe(BASE_DECK_SIZE);
    expect(total(byKind("time_bonus"))).toBe(55);
    expect(total(byKind("powerup"))).toBe(21);
    expect(total(byKind("curse"))).toBe(24);
    expect(byKind("curse")).toHaveLength(24);
    expect(BASE_CARDS.every((c) => c.set === "base")).toBe(true);
  });

  test("ids are unique snake_case", () => {
    const ids = BASE_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  test("time bonus table", () => {
    const rows = byKind("time_bonus").map((c) => [
      ...iso(c.value as DurationBySize),
      c.count,
    ]);
    expect(rows).toEqual([
      ["PT2M", "PT3M", "PT5M", 25],
      ["PT4M", "PT6M", "PT10M", 15],
      ["PT6M", "PT9M", "PT15M", 10],
      ["PT8M", "PT12M", "PT20M", 3],
      ["PT12M", "PT18M", "PT30M", 2],
    ]);
    for (const c of byKind("time_bonus")) {
      expect(c.play).toEqual({ kind: "never" });
      expect(c.costs).toEqual([]);
      expect(c.effects).toEqual([]);
    }
  });

  test("powerup counts", () => {
    const counts = Object.fromEntries(
      byKind("powerup").map((c) => [c.id, c.count]),
    );
    expect(counts).toEqual({
      veto: 4,
      randomize: 4,
      draw1_expand1: 2,
      discard2_draw3: 4,
      discard1_draw2: 4,
      duplicate: 2,
      move: 1,
    });
  });

  test("curses are one copy each", () => {
    for (const c of byKind("curse")) expect(c.count).toBe(1);
  });
});

describe("powerups", () => {
  test("veto and randomize answer a pending question", () => {
    expect(card("veto").play).toEqual({ kind: "response_to_pending_question" });
    expect(card("randomize").play).toEqual({
      kind: "response_to_pending_question",
    });
  });

  test("draw powerups", () => {
    expect(card("discard2_draw3").effects).toEqual([
      { type: "draw", draw: 3, keep: "all", discardFirst: 2 },
    ]);
    expect(card("discard1_draw2").effects).toEqual([
      { type: "draw", draw: 2, keep: "all", discardFirst: 1 },
    ]);
    expect(card("draw1_expand1").effects).toEqual([
      { type: "draw", draw: 1, keep: 1 },
      { type: "hand_limit", delta: 1 },
    ]);
  });

  test("move uses the size table and is barred in the end game", () => {
    const move = card("move");
    expect(move.notInEndGame).toBe(true);
    const effect = move.effects[0];
    if (effect?.type !== "move") throw new Error("move effect");
    expect(iso(effect.window)).toEqual(["PT10M", "PT20M", "PT1H"]);
  });

  test("powerups for 'discard a powerup' costs", () => {
    const ids = BASE_CARDS.filter((c) => c.countsAsPowerupForCosts).map((c) =>
      c.id
    );
    expect(ids.sort()).toEqual([
      "discard1_draw2",
      "discard2_draw3",
      "draw1_expand1",
      "duplicate",
      "move",
      "randomize",
      "veto",
    ]);
  });
});

describe("curse lock classification (01 §5.4)", () => {
  const GATING = [
    "curse_zoologist",
    "curse_unguided_tourist",
    "curse_endless_tumble",
    "curse_hidden_hangman",
    "curse_mediocre_travel_agent",
    "curse_luxury_car",
    "curse_bridge_troll",
    "curse_water_weight",
    "curse_cairn",
    "curse_impressionable_consumer",
    "curse_egg_partner",
    "curse_distant_cuisine",
    "curse_labyrinth",
    "curse_bird_guide",
    "curse_lemon_phylactery",
    "curse_ransom_note",
  ];

  test("gating curses", () => {
    const ids = byKind("curse").filter((c) => c.lock === "gating").map((c) =>
      c.id
    );
    expect(ids.sort()).toEqual([...GATING].sort());
  });

  test("lock follows the effects", () => {
    for (const c of BASE_CARDS) {
      const blocks = c.effects.some((e) =>
        e.type === "gate" || e.type === "next_question_constraint"
      );
      expect(c.lock === "gating", c.id).toBe(blocks);
    }
  });

  test("non-curses never take the lock", () => {
    for (const c of BASE_CARDS.filter((c) => c.kind !== "curse")) {
      expect(c.lock).toBe("none");
    }
  });

  test("transit gates", () => {
    const transit = byKind("curse").filter((c) =>
      c.effects.some((e) => e.type === "gate" && e.blocks.includes("transit"))
    ).map((c) => c.id);
    expect(transit.sort()).toEqual([
      "curse_hidden_hangman",
      "curse_unguided_tourist",
    ]);
  });

  test("not playable in the end game", () => {
    const ids = BASE_CARDS.filter((c) => c.notInEndGame).map((c) => c.id);
    expect(ids.sort()).toEqual([
      "curse_egg_partner",
      "curse_lemon_phylactery",
      "move",
    ]);
  });
});

describe("curse values by size and unit", () => {
  const timed = (id: string) => {
    const e = card(id).effects[0];
    if (e?.type !== "timed_restriction") throw new Error(id);
    return e;
  };
  const watchAward = (id: string, i: number) => {
    const e = card(id).effects[i];
    if (e?.type !== "watch") throw new Error(id);
    return iso(e.award);
  };
  const timer = (id: string) => {
    const cost = card(id).costs[0];
    if (cost?.type !== "physical") throw new Error(id);
    return iso(cost.timer as DurationBySize);
  };

  test("Bridge Troll distance per size and unit system", () => {
    const cost = card("curse_bridge_troll").costs[0];
    if (cost?.type !== "condition") throw new Error("condition cost");
    const min = cost.params?.minDistance as BySize<PairedLength>;
    const at = (s: Size, units: "imperial" | "metric") =>
      lengthIn(min[s], units);
    expect(SIZES.map((s) => at(s, "imperial"))).toEqual([
      { unit: "mi", value: 1 },
      { unit: "mi", value: 5 },
      { unit: "mi", value: 30 },
    ]);
    expect(SIZES.map((s) => at(s, "metric"))).toEqual([
      { unit: "km", value: 2 },
      { unit: "km", value: 10 },
      { unit: "km", value: 50 },
    ]);
  });

  test("Mediocre Travel Agent", () => {
    const c = card("curse_mediocre_travel_agent");
    const radius = c.params?.["radius"] as BySize<PairedLength>;
    expect(SIZES.map((s) => radius[s].imperial.value)).toEqual([
      0.25,
      0.25,
      0.5,
    ]);
    expect(SIZES.map((s) => radius[s].metric.value)).toEqual([0.5, 0.5, 1]);
    const gate = c.effects[0];
    if (gate?.type !== "gate") throw new Error("gate");
    expect(iso(gate.clear.dwell as DurationBySize)).toEqual([
      "PT5M",
      "PT5M",
      "PT10M",
    ]);
    expect(watchAward("curse_mediocre_travel_agent", 1)).toEqual([
      "PT30M",
      "PT45M",
      "PT1H",
    ]);
  });

  test("fixed distances are paired, not converted", () => {
    const pair = (id: string, key: string) =>
      card(id).params?.[key] as PairedLength;
    expect(pair("curse_unguided_tourist", "streetRadius")).toEqual({
      imperial: { unit: "ft", value: 500 },
      metric: { unit: "m", value: 150 },
    });
    expect(pair("curse_endless_tumble", "rollDistance")).toEqual({
      imperial: { unit: "ft", value: 100 },
      metric: { unit: "m", value: 30 },
    });
    expect(pair("curse_right_turn", "deadEndDistance")).toEqual({
      imperial: { unit: "ft", value: 1000 },
      metric: { unit: "m", value: 300 },
    });
    expect(pair("curse_water_weight", "abandonDistance")).toEqual({
      imperial: { unit: "ft", value: 10 },
      metric: { unit: "m", value: 3 },
    });
  });

  test("timed restrictions", () => {
    expect(iso(timed("curse_jammed_door").duration as DurationBySize))
      .toEqual(["PT30M", "PT1H", "PT3H"]);
    expect(iso(timed("curse_jammed_door").cooldown as DurationBySize))
      .toEqual(["PT5M", "PT10M", "PT15M"]);
    expect(iso(timed("curse_right_turn").duration as DurationBySize))
      .toEqual(["PT20M", "PT40M", "PT1H"]);
    expect(iso(timed("curse_gamblers_feet").duration as DurationBySize))
      .toEqual(["PT20M", "PT40M", "PT1H"]);
  });

  test("watch awards", () => {
    expect(watchAward("curse_endless_tumble", 1)).toEqual([
      "PT10M",
      "PT20M",
      "PT30M",
    ]);
    expect(watchAward("curse_water_weight", 1)).toEqual([
      "PT30M",
      "PT30M",
      "PT1H",
    ]);
    expect(watchAward("curse_egg_partner", 1)).toEqual([
      "PT30M",
      "PT45M",
      "PT1H",
    ]);
    expect(watchAward("curse_lemon_phylactery", 1)).toEqual([
      "PT30M",
      "PT45M",
      "PT1H",
    ]);
  });

  test("hangman", () => {
    const c = card("curse_hidden_hangman");
    expect(c.params?.["lossesToClear"]).toEqual({ S: 1, M: 2, L: 3 });
    expect((c.params?.["replyWindow"] as Temporal.Duration).toString()).toBe(
      "PT30S",
    );
    expect(c.costs).toEqual([{ type: "discard_any", count: 2 }]);
  });

  test("physical cost timers", () => {
    expect(timer("curse_labyrinth")).toEqual(["PT10M", "PT20M", "PT30M"]);
    expect(timer("curse_bird_guide")).toEqual(["PT5M", "PT10M", "PT15M"]);
  });

  test("dice and discard costs", () => {
    expect(card("curse_endless_tumble").costs).toEqual([
      { type: "dice", sides: 6, noEffectOn: [5, 6] },
    ]);
    expect(card("curse_gamblers_feet").costs).toEqual([
      { type: "dice", sides: 6, noEffectOn: [2, 4, 6] },
    ]);
    expect(card("curse_overflowing_chalice").costs).toEqual([
      { type: "discard_any", count: 1 },
    ]);
    expect(card("curse_right_turn").costs).toEqual([
      { type: "discard_any", count: 1 },
    ]);
    expect(card("curse_spotty_memory").costs).toEqual([
      { type: "discard_kind", kind: "time_bonus", count: 1 },
    ]);
    expect(card("curse_lemon_phylactery").costs).toEqual([
      { type: "discard_kind", kind: "powerup", count: 1 },
    ]);
    expect(card("curse_drained_brain").costs).toEqual([
      { type: "discard_hand" },
    ]);
    expect(card("curse_impressionable_consumer").costs).toEqual([
      { type: "forfeit_next_reward" },
    ]);
  });

  test("two-card discards", () => {
    for (
      const id of [
        "curse_hidden_hangman",
        "curse_jammed_door",
        "curse_urban_explorer",
        "curse_egg_partner",
      ]
    ) {
      expect(card(id).costs).toEqual([{ type: "discard_any", count: 2 }]);
    }
  });

  test("Cairn and Ransom Note must be cast at once", () => {
    for (const id of ["curse_cairn", "curse_ransom_note"]) {
      const cost = card(id).costs[0];
      if (cost?.type !== "physical") throw new Error(id);
      expect(cost.mustCastImmediately).toBe(true);
      expect(cost.cannotStartIfLocked).toBe(true);
    }
  });
});

describe("advice and map dependencies", () => {
  test("removal advice", () => {
    const advice = Object.fromEntries(
      BASE_CARDS.filter((c) => c.removalAdvice !== undefined).map((
        c,
      ) => [c.id, c.removalAdvice]),
    );
    expect(advice).toEqual({
      curse_unguided_tourist: ["limited_street_view"],
      curse_u_turn: ["car_mode"],
      curse_bridge_troll: ["no_bridges"],
      curse_water_weight: ["no_water"],
      curse_impressionable_consumer: ["spends_money"],
      curse_egg_partner: ["ethics_purchase"],
    });
  });

  test("map dependencies", () => {
    const deps = Object.fromEntries(
      BASE_CARDS.filter((c) => c.mapDependencies !== undefined).map((
        c,
      ) => [c.id, c.mapDependencies]),
    );
    expect(deps).toEqual({
      curse_bridge_troll: ["bridge"],
      curse_water_weight: ["body_of_water"],
    });
  });
});

describe("catalog hygiene (01 §0.6)", () => {
  test("every message arg resolves to a catalog value", () => {
    for (const c of BASE_CARDS) {
      for (const [name, ref] of Object.entries(c.messageArgs)) {
        expect(resolveCatalogRef(c, ref), `${c.id}.${name} -> ${ref}`)
          .toBeDefined();
      }
    }
  });

  test("size-dependent cards expose their values as message args", () => {
    expect(Object.keys(card("tb_2_3_5").messageArgs)).toEqual(["value"]);
    expect(Object.keys(card("curse_bridge_troll").messageArgs)).toEqual([
      "distance",
    ]);
    expect(Object.keys(card("move").messageArgs)).toEqual(["window"]);
  });

  test("Cairn: the tower stands 5 seconds between rocks", () => {
    const c = card("curse_cairn");
    expect(c.messageArgs).toEqual({ standTime: "params.standTime" });
    expect((c.params?.["standTime"] as Temporal.Duration).toString()).toBe(
      "PT5S",
    );
  });

  test("hasClarification covers every curse", () => {
    for (const c of byKind("curse")) expect(c.hasClarification).toBe(true);
  });

  test("only ids, enums and numbers, and no calendar durations", () => {
    const ID = /^[a-z0-9_.]+$/;
    const walk = (v: unknown, path: string): void => {
      if (typeof v === "string") {
        // Message arg refs are paths like `effects[0].award`.
        if (!path.includes(".messageArgs.")) expect(v, path).toMatch(ID);
      } else if (v instanceof Temporal.Duration) {
        expect(isExactDuration(v), path).toBe(true);
      } else if (Array.isArray(v)) {
        v.forEach((x, i) => walk(x, `${path}[${i}]`));
      } else if (v !== null && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      }
    };
    for (const c of BASE_CARDS) walk(c, c.id);
  });
});

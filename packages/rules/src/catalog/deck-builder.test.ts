import { describe, expect, test } from "vitest";
import type { CardDef } from "./card-schema.ts";
import type { MapLayerId } from "./map-layers.ts";
import { BASE_CARDS } from "./cards.ts";
import {
  composeDeck,
  deckAdvisories,
  deckRatio,
  deckSize,
  defaultDeckConfig,
  expandDeck,
  LAYER_REMOVAL_ADVICE,
  RATIO_TARGET,
  removeDefs,
  setCount,
  validateDeckConfig,
} from "./deck-builder.ts";
import type { DeckConfig, MapDeckInput } from "./deck-builder.ts";

const FULL_MAP: MapDeckInput = {
  layersWithFeatures: ["bridge", "body_of_water"],
  limitedStreetView: false,
};
const count = (config: DeckConfig, id: string) =>
  config.entries.find((e) => e.defId === id)?.count;
const first = BASE_CARDS[0] as CardDef;
const expansionCard: CardDef = { ...first, id: "x_card", set: "expansion1" };

describe("default deck", () => {
  test("has every base card at its default count", () => {
    const config = defaultDeckConfig();
    expect(config.entries).toHaveLength(BASE_CARDS.length);
    expect(deckSize(config)).toBe(100);
    expect(count(config, "tb_2_3_5")).toBe(25);
    expect(count(config, "veto")).toBe(4);
    expect(count(config, "curse_bridge_troll")).toBe(1);
    expect(validateDeckConfig(config)).toEqual([]);
  });

  test("only enabled sets contribute cards", () => {
    const catalog = [...BASE_CARDS, expansionCard];
    expect(defaultDeckConfig(["base"], catalog).entries).toHaveLength(
      BASE_CARDS.length,
    );
    expect(defaultDeckConfig(["base", "expansion1"], catalog).entries)
      .toHaveLength(BASE_CARDS.length + 1);
  });
});

describe("counts and removals", () => {
  test("setCount and removeDefs return new configs", () => {
    const base = defaultDeckConfig();
    const fewer = setCount(base, "tb_2_3_5", 20);
    expect(deckSize(fewer)).toBe(95);
    expect(deckSize(base)).toBe(100);
    const none = removeDefs(base, ["veto", "randomize"]);
    expect(deckSize(none)).toBe(92);
    expect(count(none, "veto")).toBe(0);
    expect(none.entries).toHaveLength(BASE_CARDS.length);
  });

  test("setCount rejects bad input", () => {
    const base = defaultDeckConfig();
    expect(() => setCount(base, "veto", -1)).toThrow(RangeError);
    expect(() => setCount(base, "veto", 1.5)).toThrow(RangeError);
    expect(() => setCount(base, "nope", 1)).toThrow(RangeError);
  });

  test("validation finds each problem", () => {
    const issues = validateDeckConfig({
      entries: [
        { defId: "veto", count: 5 },
        { defId: "veto", count: 1 },
        { defId: "randomize", count: -1 },
        { defId: "duplicate", count: 0.5 },
        { defId: "nope", count: 1 },
      ],
    });
    expect(issues.map((i) => i.code).sort()).toEqual([
      "above_default_count",
      "duplicate_entry",
      "invalid_count",
      "invalid_count",
      "unknown_def",
    ]);
  });

  test("empty deck and disabled set", () => {
    expect(validateDeckConfig({ entries: [] })).toEqual([
      { code: "empty_deck" },
    ]);
    const issues = validateDeckConfig(
      { entries: [{ defId: "x_card", count: 1 }] },
      ["base"],
      [...BASE_CARDS, expansionCard],
    );
    expect(issues).toEqual([{ code: "set_not_enabled", defId: "x_card" }]);
  });
});

describe("ratio", () => {
  test("base deck is 55 / 21 / 24", () => {
    const r = deckRatio(defaultDeckConfig());
    expect(r.total).toBe(100);
    expect(r.counts).toEqual({ timeBonus: 55, powerup: 21, curse: 24 });
    expect(r.share.timeBonus).toBeCloseTo(0.55);
    expect(r.delta.timeBonus).toBeCloseTo(0.05);
    expect(r.delta.powerup).toBeCloseTo(-0.04);
    expect(r.delta.curse).toBeCloseTo(-0.01);
    expect(RATIO_TARGET).toEqual({
      timeBonus: 0.5,
      powerup: 0.25,
      curse: 0.25,
    });
  });

  test("follows removals", () => {
    const config = removeDefs(
      defaultDeckConfig(),
      BASE_CARDS.filter((c) => c.kind === "curse").map((c) => c.id),
    );
    const r = deckRatio(config);
    expect(r.counts).toEqual({ timeBonus: 55, powerup: 21, curse: 0 });
    expect(r.share.curse).toBe(0);
  });

  test("empty deck has no shares", () => {
    const r = deckRatio({ entries: [] });
    expect(r.total).toBe(0);
    expect(r.share).toEqual({ timeBonus: 0, powerup: 0, curse: 0 });
  });

  test("neutral cards count as powerups, percentage bonuses as bonuses", () => {
    const mk = (id: string, kind: CardDef["kind"]): CardDef => ({
      ...first,
      id,
      kind,
      count: 2,
    });
    const catalog = [mk("a", "neutral"), mk("b", "time_bonus_pct")];
    const r = deckRatio(defaultDeckConfig(["base"], catalog), catalog);
    expect(r.counts).toEqual({ timeBonus: 2, powerup: 2, curse: 0 });
  });
});

describe("advisories", () => {
  const label = (a: { defId: string; adviceId: string }) =>
    `${a.defId}:${a.adviceId}`;

  test("no map: static advice only", () => {
    const adv = deckAdvisories(["base"]);
    expect(adv.every((a) => a.source === "static" && !a.removeByDefault))
      .toBe(true);
    expect(adv.map(label).sort()).toEqual([
      "curse_egg_partner:ethics_purchase",
      "curse_impressionable_consumer:spends_money",
      "curse_u_turn:car_mode",
    ]);
  });

  test("a map with everything has no map advisories", () => {
    const adv = deckAdvisories(["base"], FULL_MAP);
    expect(adv.filter((a) => a.source === "map")).toEqual([]);
  });

  test("no bridges removes Bridge Troll by default", () => {
    const adv = deckAdvisories(["base"], {
      layersWithFeatures: ["body_of_water"],
      limitedStreetView: false,
    });
    expect(adv.filter((a) => a.source === "map")).toEqual([
      {
        defId: "curse_bridge_troll",
        adviceId: "no_bridges",
        source: "map",
        removeByDefault: true,
        layer: "bridge",
      },
    ]);
  });

  test("no water, limited street view", () => {
    const adv = deckAdvisories(["base"], {
      layersWithFeatures: ["bridge"],
      limitedStreetView: true,
    }).filter((a) => a.source === "map");
    expect(adv.map(label).sort()).toEqual([
      "curse_unguided_tourist:limited_street_view",
      "curse_water_weight:no_water",
    ]);
  });

  test("a map advisory is not repeated as a static one", () => {
    const adv = deckAdvisories(["base"], {
      layersWithFeatures: [],
      limitedStreetView: true,
    });
    expect(adv.filter((a) => a.defId === "curse_bridge_troll")).toHaveLength(1);
  });

  test("compose: map advisories start unchecked and can be undone", () => {
    const { config, advisories } = composeDeck(["base"], {
      layersWithFeatures: [],
      limitedStreetView: true,
    });
    expect(count(config, "curse_bridge_troll")).toBe(0);
    expect(count(config, "curse_water_weight")).toBe(0);
    expect(count(config, "curse_unguided_tourist")).toBe(0);
    expect(count(config, "curse_egg_partner")).toBe(1);
    expect(deckSize(config)).toBe(97);
    expect(advisories.filter((a) => a.removeByDefault)).toHaveLength(3);
    const back = setCount(config, "curse_bridge_troll", 1);
    expect(deckSize(back)).toBe(98);
    expect(validateDeckConfig(back)).toEqual([]);
  });

  test("compose re-runs for a new map version", () => {
    const a = composeDeck(["base"], {
      layersWithFeatures: [],
      limitedStreetView: false,
    });
    const b = composeDeck(["base"], FULL_MAP);
    expect(deckSize(a.config)).toBe(98);
    expect(deckSize(b.config)).toBe(100);
  });

  test("compose without a map is the plain default", () => {
    expect(composeDeck().config).toEqual(defaultDeckConfig());
  });

  test("every map dependency in the catalog has advice", () => {
    for (const c of BASE_CARDS) {
      for (const layer of c.mapDependencies ?? []) {
        const advice = LAYER_REMOVAL_ADVICE[layer];
        expect(advice, `${c.id} ${layer}`).toBeDefined();
        expect(c.removalAdvice).toContain(advice);
      }
    }
  });

  test("an unknown dependency layer is an error", () => {
    const odd: CardDef = {
      ...first,
      id: "odd",
      mapDependencies: ["zzz" as MapLayerId],
    };
    expect(() => deckAdvisories(["base"], FULL_MAP, [odd])).toThrow(
      RangeError,
    );
  });
});

describe("expandDeck", () => {
  test("one id per copy in catalog order", () => {
    const flat = expandDeck(defaultDeckConfig());
    expect(flat).toHaveLength(100);
    expect(flat.filter((id) => id === "tb_2_3_5")).toHaveLength(25);
    expect(flat[0]).toBe("tb_2_3_5");
    expect(flat.at(-1)).toBe("curse_gamblers_feet");
  });

  test("respects counts", () => {
    const config = removeDefs(setCount(defaultDeckConfig(), "veto", 1), [
      "move",
    ]);
    const flat = expandDeck(config);
    expect(flat).toHaveLength(96);
    expect(flat.filter((id) => id === "veto")).toHaveLength(1);
    expect(flat).not.toContain("move");
  });
});

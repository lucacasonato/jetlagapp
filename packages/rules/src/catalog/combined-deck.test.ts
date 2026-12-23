import { describe, expect, test } from "vitest";
import { ALL_CARDS } from "./all-cards.ts";
import { BASE_CARDS } from "./cards.ts";
import { EXPANSION_CARDS } from "./expansion-cards.ts";
import {
  composeDeck,
  deckAdvisories,
  deckRatio,
  deckSize,
  defaultDeckConfig,
  expandDeck,
  validateDeckConfig,
} from "./deck-builder.ts";
import type { DeckConfig, MapDeckInput } from "./deck-builder.ts";
import {
  BALANCED_BASE_CURSES,
  BALANCED_EXPANSION_CURSES,
  DECK_PRESET_IDS,
  presetDeck,
} from "./deck-presets.ts";
import type { MapLayerId } from "./map-layers.ts";

const BOTH = ["base", "expansion1"] as const;
const ALL_LAYERS: MapLayerId[] = [
  "bridge",
  "body_of_water",
  "commercial_airport",
  "museum",
  "post_office",
];
const FULL_MAP: MapDeckInput = {
  layersWithFeatures: ALL_LAYERS,
  limitedStreetView: false,
};
const count = (config: DeckConfig, id: string) =>
  config.entries.find((e) => e.defId === id)?.count;
const removed = (config: DeckConfig) =>
  config.entries.filter((e) => e.count === 0).map((e) => e.defId);

describe("combined deck", () => {
  test("base and expansion default counts add up to 180", () => {
    const config = defaultDeckConfig(BOTH);
    expect(config.entries).toHaveLength(
      BASE_CARDS.length + EXPANSION_CARDS.length,
    );
    expect(deckSize(config)).toBe(180);
    expect(validateDeckConfig(config, BOTH)).toEqual([]);
    expect(expandDeck(config)).toHaveLength(180);
  });

  test("the default sets still give the base deck", () => {
    expect(deckSize(defaultDeckConfig())).toBe(100);
    expect(deckSize(defaultDeckConfig(["expansion1"]))).toBe(80);
  });

  test("an expansion card needs its set", () => {
    const config = defaultDeckConfig(BOTH);
    expect(validateDeckConfig(config).map((i) => i.code)).toContain(
      "set_not_enabled",
    );
    expect(
      validateDeckConfig(config).every((i) =>
        i.code === "set_not_enabled" &&
        ALL_CARDS.find((c) => c.id === i.defId)?.set === "expansion1"
      ),
    ).toBe(true);
  });

  test("ratio of the full deck (01 §5.6)", () => {
    const r = deckRatio(defaultDeckConfig(BOTH));
    expect(r.counts).toEqual({ timeBonus: 67, powerup: 39, curse: 74 });
    expect(Math.round(r.share.timeBonus * 100)).toBe(37);
    expect(Math.round(r.share.powerup * 100)).toBe(22);
    expect(Math.round(r.share.curse * 100)).toBe(41);
  });

  test("expansion alone", () => {
    const r = deckRatio(defaultDeckConfig(["expansion1"]));
    expect(r.counts).toEqual({ timeBonus: 12, powerup: 18, curse: 50 });
  });

  test("expansion cards sit after base cards in the flat list", () => {
    const flat = expandDeck(defaultDeckConfig(BOTH));
    expect(flat.indexOf("x_tb_20_36_60")).toBe(100);
    expect(flat.at(-1)).toBe("x_curse_shrewd_critic");
  });
});

describe("map-driven removal with the expansion", () => {
  const advised = (map: MapDeckInput) =>
    composeDeck(BOTH, map).advisories.filter((a) => a.source === "map").map(
      (a) => [a.defId, a.adviceId],
    );

  test("a full map removes nothing", () => {
    const { config, advisories } = composeDeck(BOTH, FULL_MAP);
    expect(removed(config)).toEqual([]);
    expect(advisories.filter((a) => a.source === "map")).toEqual([]);
  });

  test("each empty layer removes its curse", () => {
    const without = (layer: MapLayerId): MapDeckInput => ({
      layersWithFeatures: ALL_LAYERS.filter((l) => l !== layer),
      limitedStreetView: false,
    });
    expect(advised(without("commercial_airport"))).toEqual([
      ["x_curse_planespotter", "no_airports"],
    ]);
    expect(advised(without("post_office"))).toEqual([
      ["x_curse_post_office", "no_post_offices"],
    ]);
    expect(advised(without("museum"))).toEqual([
      ["x_curse_curious_explorer", "no_museums"],
    ]);
    expect(advised(without("body_of_water"))).toEqual([
      ["curse_water_weight", "no_water"],
      ["x_curse_seabird", "no_water"],
    ]);
    const { config } = composeDeck(BOTH, without("post_office"));
    expect(count(config, "x_curse_post_office")).toBe(0);
    expect(count(config, "x_curse_planespotter")).toBe(1);
  });

  test("Post Office keeps its privacy advice as a static advisory", () => {
    const list = deckAdvisories(BOTH).filter((a) =>
      a.defId === "x_curse_post_office"
    );
    expect(list).toEqual([{
      defId: "x_curse_post_office",
      adviceId: "privacy_home_address",
      source: "static",
      removeByDefault: false,
    }]);
    // With a map that lacks post offices, both show and only the map one
    // removes the card by default.
    const withMap = deckAdvisories(BOTH, {
      layersWithFeatures: [],
      limitedStreetView: false,
    }).filter((a) => a.defId === "x_curse_post_office");
    expect(withMap.map((a) => [a.adviceId, a.source, a.removeByDefault]))
      .toEqual([
        ["no_post_offices", "map", true],
        ["privacy_home_address", "static", false],
      ]);
  });

  test("static advisories for the expansion without a map", () => {
    const ids = deckAdvisories(["expansion1"]).map((a) =>
      `${a.defId}:${a.adviceId}`
    );
    expect(ids).toContain("x_curse_mind_meld:single_seeker");
    expect(ids).toContain("x_curse_shrewd_critic:google_dependent");
    expect(ids).toContain("x_curse_freewheeler:car_mode");
    expect(ids).not.toContain("x_curse_planespotter:no_airports");
  });
});

describe("presets", () => {
  test("preset ids", () => {
    expect(DECK_PRESET_IDS).toEqual([
      "base",
      "base_expansion_balanced",
      "everything",
    ]);
  });

  test("base", () => {
    const { sets, config } = presetDeck("base");
    expect(sets).toEqual(["base"]);
    expect(deckSize(config)).toBe(100);
    expect(validateDeckConfig(config, sets)).toEqual([]);
  });

  test("everything", () => {
    const { sets, config } = presetDeck("everything");
    expect(sets).toEqual(BOTH);
    expect(deckSize(config)).toBe(180);
    expect(validateDeckConfig(config, sets)).toEqual([]);
  });

  test("everything honours the map", () => {
    const { config } = presetDeck("everything", {
      layersWithFeatures: [],
      limitedStreetView: false,
    });
    expect(count(config, "x_curse_planespotter")).toBe(0);
    expect(count(config, "curse_bridge_troll")).toBe(0);
    expect(deckSize(config)).toBe(180 - 6);
  });

  test("balanced keeps all expansion bonuses, powerups and neutrals", () => {
    const { sets, config } = presetDeck("base_expansion_balanced");
    expect(validateDeckConfig(config, sets)).toEqual([]);
    for (const c of EXPANSION_CARDS.filter((c) => c.kind !== "curse")) {
      expect(count(config, c.id), c.id).toBe(c.count);
    }
    for (const c of BASE_CARDS.filter((c) => c.kind !== "curse")) {
      expect(count(config, c.id), c.id).toBe(c.count);
    }
  });

  test("balanced curated curse list is 24 valid expansion curses", () => {
    expect(BALANCED_EXPANSION_CURSES).toHaveLength(24);
    expect(new Set(BALANCED_EXPANSION_CURSES).size).toBe(24);
    const curses = new Set(
      EXPANSION_CARDS.filter((c) => c.kind === "curse").map((c) => c.id),
    );
    for (const id of BALANCED_EXPANSION_CURSES) {
      expect(curses.has(id), id).toBe(true);
    }
  });

  test("balanced curated base curse list is 12 valid base curses", () => {
    expect(BALANCED_BASE_CURSES).toHaveLength(12);
    expect(new Set(BALANCED_BASE_CURSES).size).toBe(12);
    const curses = new Set(
      BASE_CARDS.filter((c) => c.kind === "curse").map((c) => c.id),
    );
    for (const id of BALANCED_BASE_CURSES) {
      expect(curses.has(id), id).toBe(true);
    }
  });

  test("balanced curated curses need no map layer, seeker count or advice", () => {
    for (const id of [...BALANCED_BASE_CURSES, ...BALANCED_EXPANSION_CURSES]) {
      const c = ALL_CARDS.find((x) => x.id === id);
      expect(c, id).toBeDefined();
      expect(c?.mapDependencies, id).toBeUndefined();
      expect(c?.minSeekers, id).toBeUndefined();
      expect(c?.removalAdvice, id).toBeUndefined();
      expect(c?.privacyFlag, id).toBeUndefined();
    }
  });

  test("balanced keeps 12 base and 24 expansion curses", () => {
    const { config } = presetDeck("base_expansion_balanced");
    const curses = (set: string) =>
      ALL_CARDS.filter((c) => c.set === set && c.kind === "curse").reduce(
        (n, c) => n + (count(config, c.id) ?? 0),
        0,
      );
    expect(curses("base")).toBe(12);
    expect(curses("expansion1")).toBe(24);
  });

  test("balanced ratio has 25% curses, give or take one point", () => {
    const { config } = presetDeck("base_expansion_balanced");
    const r = deckRatio(config);
    expect(r.counts.curse).toBe(36);
    expect(r.share.curse).toBeGreaterThanOrEqual(0.24);
    expect(r.share.curse).toBeLessThanOrEqual(0.26);
    expect(r.total).toBe(r.counts.timeBonus + r.counts.powerup + 36);
  });

  test("balanced stays valid under a map without optional layers", () => {
    const { sets, config } = presetDeck("base_expansion_balanced", {
      layersWithFeatures: [],
      limitedStreetView: true,
    });
    expect(validateDeckConfig(config, sets)).toEqual([]);
    expect(count(config, "x_curse_post_office")).toBe(0);
  });
});

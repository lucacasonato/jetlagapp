import { validateDeckConfig } from "@jetlag/rules";
import { expect, test } from "vitest";
import {
  builderModel,
  deckConfigOf,
  type DeckInputs,
  deckSettingsOf,
  deckTotal,
  mapDeckInputOf,
  STANDARD_DECK,
  withCount,
  withMapFacts,
  withPreset,
  withShown,
} from "./room-deck.ts";

const base = (map?: DeckInputs["map"]): DeckInputs => ({
  expansion: false,
  deck: STANDARD_DECK,
  map,
});
const both = (map?: DeckInputs["map"]): DeckInputs => ({
  ...base(map),
  expansion: true,
});

// A map with every layer the cards ask for, but no bridges and no airports.
const SPARSE = {
  layersWithFeatures: ["body_of_water", "museum", "post_office"],
  limitedStreetView: false,
} as const;

const counts = (inputs: DeckInputs) =>
  new Map(deckConfigOf(inputs).entries.map((e) => [e.defId, e.count]));

test("the standard deck is the base cards at their counts and sends null", () => {
  expect(deckTotal(base())).toBe(100);
  expect(deckTotal(both())).toBe(180);
  expect(deckSettingsOf(base())).toBeNull();
  expect(deckSettingsOf(both())).toBeNull();
});

test("a count the host sets is sent, with every card of the room's sets", () => {
  const deck = withCount(base(), "veto", 1);
  const inputs = { ...base(), deck };
  expect(counts(inputs).get("veto")).toBe(1);
  expect(deckTotal(inputs)).toBe(97);
  const settings = deckSettingsOf(inputs)!;
  expect(settings.entries).toHaveLength(counts(inputs).size);
  expect(validateDeckConfig(deckConfigOf(inputs), ["base"])).toEqual([]);
});

test("a count is held between zero and the card's own count", () => {
  expect(withCount(base(), "veto", 9).overrides).toEqual({});
  expect(withCount(base(), "veto", -3).overrides).toEqual({ veto: 0 });
});

test("a count that goes back to the preset's is no change", () => {
  const out = { ...base(), deck: withCount(base(), "veto", 2) };
  const back = withCount(out, "veto", 4);
  expect(back.overrides).toEqual({});
  expect(deckSettingsOf({ ...base(), deck: back })).toBeNull();
});

test("the map takes out the curses it has no use for, and sends a deck", () => {
  const inputs = both(SPARSE);
  const found = counts(inputs);
  expect(found.get("curse_bridge_troll")).toBe(0);
  expect(found.get("x_curse_planespotter")).toBe(0);
  expect(found.get("x_curse_post_office")).toBe(1);
  expect(found.get("curse_water_weight")).toBe(1);
  expect(deckTotal(inputs)).toBe(178);
  const settings = deckSettingsOf(inputs)!;
  expect(settings).not.toBeNull();
  expect(
    validateDeckConfig(
      { entries: settings.entries as never },
      ["base", "expansion1"],
    ),
  ).toEqual([]);
});

test("limited Street View takes out the Unguided Tourist", () => {
  const inputs = base({ layersWithFeatures: [], limitedStreetView: true });
  expect(counts(inputs).get("curse_unguided_tourist")).toBe(0);
  const unknown = counts(base()).get("curse_unguided_tourist");
  expect(unknown).toBe(1);
});

test("the host can put a card back that the map took out", () => {
  const start = both(SPARSE);
  const deck = withCount(start, "curse_bridge_troll", 1);
  expect(counts({ ...start, deck }).get("curse_bridge_troll")).toBe(1);
});

test("new facts about the map run the check again over the host's changes", () => {
  const start = both(SPARSE);
  const kept = withCount(start, "curse_bridge_troll", 1);
  const other = { ...start, deck: kept };
  // The new version has bridges: the old change is dropped, and the card is in.
  const next = withMapFacts(other, {
    layersWithFeatures: [...SPARSE.layersWithFeatures, "bridge"],
    limitedStreetView: false,
  });
  expect(next.overrides).toEqual({});
  // A change to a card the map says nothing about stays.
  const veto = withCount(start, "veto", 1);
  expect(withMapFacts({ ...start, deck: veto }, undefined).overrides).toEqual({
    veto: 1,
  });
});

test("the balanced preset lands near 50, 25, 25", () => {
  const inputs = both();
  const deck = withPreset(inputs, "base_expansion_balanced");
  const model = builderModel({ ...inputs, deck }, []);
  const share = Object.fromEntries(model.buckets.map((b) => [b.id, b.percent]));
  expect(share["curse"]).toBeLessThan(30);
  expect(share["timeBonus"]).toBeGreaterThan(45);
  expect(model.customised).toBe(true);
});

test("the default preset is not a customisation", () => {
  const inputs = both();
  expect(withPreset(inputs, "everything").preset).toBeUndefined();
  expect(builderModel(inputs, []).customised).toBe(false);
  expect(builderModel(base(), []).presets).toEqual([]);
  expect(builderModel(inputs, []).presets).toHaveLength(3);
});

test("a preset that needs the expansion falls back to the base deck without it", () => {
  const picked = { ...both(), deck: withPreset(both(), "base") };
  expect(deckTotal(picked)).toBe(100);
  const balanced = {
    ...both(),
    deck: withPreset(both(), "base_expansion_balanced"),
  };
  expect(deckTotal({ ...balanced, expansion: false })).toBe(100);
});

test("the ratio is counts and whole percents against the targets", () => {
  const { buckets } = builderModel(base(), []);
  expect(buckets.map((b) => [b.id, b.count, b.percent, b.target])).toEqual([
    ["timeBonus", 55, 55, 50],
    ["powerup", 21, 21, 25],
    ["curse", 24, 24, 25],
  ]);
});

test("a filter shows only the cards it names, and acts on them together", () => {
  const inputs = both(SPARSE);
  const model = builderModel(inputs, ["money"]);
  const ids = model.groups.flatMap((g) => g.cards.map((c) => c.id));
  expect(ids.sort()).toEqual([
    "curse_egg_partner",
    "curse_impressionable_consumer",
    "x_curse_anonymous_benefactor",
    "x_curse_bargain_hunter",
  ]);
  expect(model.match).toEqual({ shown: 4, inDeck: 4, full: 4 });
  const gone = { ...inputs, deck: withShown(inputs, ["money"], false) };
  expect(builderModel(gone, ["money"]).match).toEqual({
    shown: 4,
    inDeck: 0,
    full: 0,
  });
  expect(deckTotal(gone)).toBe(deckTotal(inputs) - 4);
  const back = { ...gone, deck: withShown(gone, ["money"], true) };
  expect(deckTotal(back)).toBe(deckTotal(inputs));
});

test("filters add up, and the map filter is offered only when the map is known", () => {
  const known = builderModel(both(SPARSE), []);
  expect(known.filters.map((f) => f.id)).toEqual([
    "money",
    "streetView",
    "bridges",
    "map",
  ]);
  expect(builderModel(both(), []).filters.map((f) => f.id)).toEqual([
    "money",
    "streetView",
    "bridges",
  ]);
  const model = builderModel(both(SPARSE), ["map"]);
  const ids = model.groups.flatMap((g) => g.cards.map((c) => c.id));
  expect(ids).toContain("curse_bridge_troll");
  expect(ids).toContain("x_curse_planespotter");
  expect(ids).not.toContain("veto");
});

test("what the map said is text under the card, in the card's own words otherwise", () => {
  const card = (inputs: DeckInputs, id: string) =>
    builderModel(inputs, []).groups.flatMap((g) => g.cards).find((c) =>
      c.id === id
    )!;
  expect(card(both(SPARSE), "curse_bridge_troll").advice).toEqual([
    {
      id: "no_bridges",
      text: { key: "rooms.deck.mapAdvice.no_bridges" },
      source: "map",
    },
  ]);
  // The map is unknown: the card's own advice, and the card stays in.
  const unknown = card(base(), "curse_bridge_troll");
  expect(unknown.count).toBe(1);
  expect(unknown.advice).toEqual([
    {
      id: "no_bridges",
      text: { key: "card.curse_bridge_troll.removalAdvice.no_bridges" },
      source: "static",
    },
  ]);
  expect(builderModel(both(SPARSE), []).mapNote).toEqual({
    key: "rooms.deck.mapNote",
    params: { count: 2 },
  });
});

test("time bonuses are named by their values, since they share a title", () => {
  const bonuses = builderModel(base(), []).groups[0]!.cards;
  const names = bonuses.map((c) => JSON.stringify(c.name));
  expect(new Set(names).size).toBe(bonuses.length);
});

test("an empty deck is a problem", () => {
  let inputs = base();
  for (const card of deckConfigOf(inputs).entries) {
    inputs = { ...inputs, deck: withCount(inputs, card.defId, 0) };
  }
  expect(deckTotal(inputs)).toBe(0);
  expect(builderModel(inputs, []).problem).toBeDefined();
});

test("a version's facts become the deck's map input", () => {
  expect(mapDeckInputOf({ stats: { featureCounts: {} } })).toBeUndefined();
  expect(mapDeckInputOf({})).toBeUndefined();
  const input = mapDeckInputOf({
    stats: { featureCounts: { bridge: 3, museum: 0, post_office: 1 } },
    report: { entries: [{ code: "NO_STREET_VIEW" }] },
  })!;
  expect(new Set(input.layersWithFeatures)).toEqual(
    new Set(["bridge", "post_office"]),
  );
  expect(input.layersWithFeatures).not.toContain("museum");
  expect(input.limitedStreetView).toBe(true);
});

test("a known map gives a verdict on what it decides, not the card's rule", () => {
  const water = (inputs: DeckInputs) =>
    builderModel(inputs, []).groups.flatMap((g) => g.cards).find((c) =>
      c.id === "curse_water_weight"
    )!.advice;
  expect(water(base(SPARSE))).toEqual([
    {
      id: "no_water",
      text: { key: "rooms.deck.mapOk.no_water" },
      source: "ok",
    },
  ]);
  const dry = base({ layersWithFeatures: [], limitedStreetView: false });
  expect(water(dry)).toEqual([
    {
      id: "no_water",
      text: { key: "rooms.deck.mapAdvice.no_water" },
      source: "map",
    },
  ]);
  expect(water(base())[0]?.source).toBe("static");
});

test("long names are short in the list and whole for assistive technology", () => {
  const bonus = builderModel(base(), []).groups[0]!.cards[0]!;
  expect(bonus.label).toMatchObject({ key: "rooms.deck.card.bonusShort" });
  expect(bonus.name).toMatchObject({ key: "rooms.deck.card.bonusName" });
  const veto = builderModel(base(), []).groups[1]!.cards[0]!;
  expect(veto.label).toBeUndefined();
});

test("filters count the cards that are all in, for the bulk actions", () => {
  const inputs = both(SPARSE);
  const part = {
    ...inputs,
    deck: withCount(inputs, "curse_egg_partner", 0),
  };
  expect(builderModel(part, ["money"]).match).toEqual({
    shown: 4,
    inDeck: 3,
    full: 3,
  });
});

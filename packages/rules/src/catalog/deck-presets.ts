// Deck presets (01 §5.6). Each preset is a set selection plus removals on
// top of `composeDeck`. Map-driven removals still apply.
import type { CardDef, CardDefId, CardSet } from "./card-schema.ts";
import { ALL_CARDS } from "./all-cards.ts";
import { composeDeck, removeDefs } from "./deck-builder.ts";
import type { DeckAdvisory, DeckConfig, MapDeckInput } from "./deck-builder.ts";

export const DECK_PRESET_IDS = [
  "base",
  "base_expansion_balanced",
  "everything",
] as const;
export type DeckPresetId = (typeof DECK_PRESET_IDS)[number];

/** The sets a preset enables. */
export const PRESET_SETS: Readonly<Record<DeckPresetId, readonly CardSet[]>> = {
  base: ["base"],
  base_expansion_balanced: ["base", "expansion1"],
  everything: ["base", "expansion1"],
};

/**
 * The base curses that the balanced preset keeps: 12 of 24. Both curated
 * lists leave out curses that need a map layer (bridge troll, water weight),
 * Street View or car mode (unguided tourist, u-turn), money (impressionable
 * consumer, egg partner, mediocre travel agent, distant cuisine), props
 * (lemon phylactery, cairn rocks, labyrinth paper, ransom note print), two
 * seekers or the hider's home address (none in base). Dice are rolled in the
 * app, so dice curses stay.
 */
export const BALANCED_BASE_CURSES: readonly CardDefId[] = [
  "curse_zoologist",
  "curse_endless_tumble",
  "curse_hidden_hangman",
  "curse_overflowing_chalice",
  "curse_luxury_car",
  "curse_jammed_door",
  "curse_urban_explorer",
  "curse_right_turn",
  "curse_bird_guide",
  "curse_spotty_memory",
  "curse_drained_brain",
  "curse_gamblers_feet",
];

/**
 * The expansion curses that the balanced preset keeps: 24 of 48. Chosen
 * with the same filter as the base list, plus car-mode rewrites and Google
 * ratings.
 */
export const BALANCED_EXPANSION_CURSES: readonly CardDefId[] = [
  "x_curse_five_minute_king",
  "x_curse_tiny_home",
  "x_curse_soothsayer",
  "x_curse_archaeologist",
  "x_curse_void",
  "x_curse_impenetrable_fog",
  "x_curse_gilded_inquiry",
  "x_curse_non_dominant_hand",
  "x_curse_shark",
  "x_curse_runner",
  "x_curse_trickster",
  "x_curse_untethered_spirit",
  "x_curse_strider",
  "x_curse_empty_mind",
  "x_curse_pomologist",
  "x_curse_divine_blessing",
  "x_curse_chasm",
  "x_curse_prophet",
  "x_curse_open_mind",
  "x_curse_seventh_seal",
  "x_curse_prosperous_home",
  "x_curse_zipped_lip",
  "x_curse_long_shot",
  "x_curse_blind_wanderer",
];

export type PresetDeck = {
  readonly sets: readonly CardSet[];
  readonly config: DeckConfig;
  readonly advisories: DeckAdvisory[];
};

const isCurse = (c: CardDef) => c.kind === "curse";

/**
 * The deck a preset gives for a pinned map. Balanced keeps every time bonus,
 * powerup and neutral card of both sets and only the curated curses: 12 base
 * and 24 expansion, about 25% of the deck (rules/04_hiding/08).
 */
export function presetDeck(
  id: DeckPresetId,
  map?: MapDeckInput,
  catalog: readonly CardDef[] = ALL_CARDS,
): PresetDeck {
  const sets = PRESET_SETS[id];
  const { config, advisories } = composeDeck(sets, map, catalog);
  if (id !== "base_expansion_balanced") return { sets, config, advisories };
  const kept = new Set([...BALANCED_BASE_CURSES, ...BALANCED_EXPANSION_CURSES]);
  const out = catalog.filter((c) => isCurse(c) && !kept.has(c.id));
  return {
    sets,
    config: removeDefs(config, out.map((c) => c.id)),
    advisories,
  };
}

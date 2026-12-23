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
 * The expansion curses that the balanced preset keeps. Chosen to avoid
 * cards that need a particular map layer, a second seeker, money, the
 * home address, a car-mode rewrite, Google ratings or props.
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
 * The deck a preset gives for a pinned map. Balanced keeps every expansion
 * time bonus, powerup and neutral card and the curated curses, and removes
 * as many base curses as it adds expansion curses, in catalog order.
 */
export function presetDeck(
  id: DeckPresetId,
  map?: MapDeckInput,
  catalog: readonly CardDef[] = ALL_CARDS,
): PresetDeck {
  const sets = PRESET_SETS[id];
  const { config, advisories } = composeDeck(sets, map, catalog);
  if (id !== "base_expansion_balanced") return { sets, config, advisories };
  const kept = new Set(BALANCED_EXPANSION_CURSES);
  const expansionOut = catalog.filter((c) =>
    c.set === "expansion1" && isCurse(c) && !kept.has(c.id)
  );
  const baseOut = catalog.filter((c) => c.set === "base" && isCurse(c)).slice(
    0,
    kept.size,
  );
  return {
    sets,
    config: removeDefs(config, [...expansionOut, ...baseOut].map((c) => c.id)),
    advisories,
  };
}

// Deck composition (01 §5.6, rules/04_hiding/08). Counts, removals, the
// time bonus / powerup / curse ratio and map-driven removal advisories.
// Pure functions over a card catalog. No shuffling here (RULES-07).
import type {
  CardDef,
  CardDefId,
  CardKind,
  CardSet,
  RemovalAdviceId,
} from "./card-schema.ts";
import type { MapLayerId } from "./map-layers.ts";
import { BASE_CARDS } from "./cards.ts";

export type DeckEntry = { readonly defId: CardDefId; readonly count: number };

/**
 * A room's deck: one entry per card def of the enabled sets.
 * A count of zero keeps the card out of the deck but visible in the builder,
 * so the host can put it back.
 * Custom blank cards are v2 (03 §4.2) and are not modelled.
 */
export type DeckConfig = { readonly entries: readonly DeckEntry[] };

/**
 * What the deck builder needs to know about the pinned map version.
 * MAP-05 produces it.
 */
export type MapDeckInput = {
  /** Layers that exist on the map version and hold at least one feature. */
  readonly layersWithFeatures: readonly MapLayerId[];
  /** The map's area has limited Street View coverage (map warning). */
  readonly limitedStreetView: boolean;
};

export type DeckAdvisory = {
  readonly defId: CardDefId;
  readonly adviceId: RemovalAdviceId;
  /** `map` advisories come from the map input, `static` ones from the card. */
  readonly source: "map" | "static";
  /** Map advisories start unchecked; static ones are only shown. */
  readonly removeByDefault: boolean;
  /** The empty layer behind a `map` advisory, when there is one. */
  readonly layer?: MapLayerId;
};

export type DeckIssue =
  | { readonly code: "unknown_def"; readonly defId: CardDefId }
  | { readonly code: "duplicate_entry"; readonly defId: CardDefId }
  | { readonly code: "set_not_enabled"; readonly defId: CardDefId }
  | { readonly code: "invalid_count"; readonly defId: CardDefId }
  | { readonly code: "above_default_count"; readonly defId: CardDefId }
  | { readonly code: "empty_deck" };

export type RatioBucket = "timeBonus" | "powerup" | "curse";

export type DeckRatio = {
  readonly total: number;
  readonly counts: Readonly<Record<RatioBucket, number>>;
  /** Fraction of the deck per bucket. All zero for an empty deck. */
  readonly share: Readonly<Record<RatioBucket, number>>;
  /** `share` minus `RATIO_TARGET`. */
  readonly delta: Readonly<Record<RatioBucket, number>>;
};

/** The recommended ratio (rules/04_hiding/08): 50% / 25% / 25%. */
export const RATIO_TARGET: Readonly<Record<RatioBucket, number>> = {
  timeBonus: 0.5,
  powerup: 0.25,
  curse: 0.25,
};

/** Advice ids that depend on the map. Every other advice is static. */
export const MAP_DRIVEN_ADVICE: ReadonlySet<RemovalAdviceId> = new Set([
  "no_bridges",
  "limited_street_view",
  "no_airports",
  "no_post_offices",
  "no_museums",
  "no_water",
]);

/** The advice for a card whose map dependency layer is empty. */
export const LAYER_REMOVAL_ADVICE: Readonly<
  Partial<Record<MapLayerId, RemovalAdviceId>>
> = {
  bridge: "no_bridges",
  body_of_water: "no_water",
  commercial_airport: "no_airports",
  museum: "no_museums",
  // TODO(RULES-03b): post_office -> no_post_offices once the id is shared.
};

export function ratioBucket(kind: CardKind): RatioBucket {
  switch (kind) {
    case "time_bonus":
    case "time_bonus_pct":
      return "timeBonus";
    case "powerup":
    case "neutral":
      return "powerup";
    case "curse":
      return "curse";
  }
}

function cardsInSets(
  catalog: readonly CardDef[],
  sets: readonly CardSet[],
): CardDef[] {
  return catalog.filter((c) => sets.includes(c.set));
}

function index(catalog: readonly CardDef[]): Map<CardDefId, CardDef> {
  return new Map(catalog.map((c) => [c.id, c]));
}

/** Every card of the enabled sets at its default count. */
export function defaultDeckConfig(
  sets: readonly CardSet[] = ["base"],
  catalog: readonly CardDef[] = BASE_CARDS,
): DeckConfig {
  return {
    entries: cardsInSets(catalog, sets).map((c) => ({
      defId: c.id,
      count: c.count,
    })),
  };
}

/** Number of cards in the deck. */
export function deckSize(config: DeckConfig): number {
  return config.entries.reduce((n, e) => n + e.count, 0);
}

/** Checks a config against the catalog and the enabled sets. */
export function validateDeckConfig(
  config: DeckConfig,
  sets: readonly CardSet[] = ["base"],
  catalog: readonly CardDef[] = BASE_CARDS,
): DeckIssue[] {
  const cards = index(catalog);
  const seen = new Set<CardDefId>();
  const issues: DeckIssue[] = [];
  for (const { defId, count } of config.entries) {
    const card = cards.get(defId);
    if (card === undefined) {
      issues.push({ code: "unknown_def", defId });
      continue;
    }
    if (seen.has(defId)) issues.push({ code: "duplicate_entry", defId });
    seen.add(defId);
    if (!sets.includes(card.set)) {
      issues.push({ code: "set_not_enabled", defId });
    }
    if (!Number.isInteger(count) || count < 0) {
      issues.push({ code: "invalid_count", defId });
    } else if (count > card.count) {
      issues.push({ code: "above_default_count", defId });
    }
  }
  if (deckSize(config) === 0) issues.push({ code: "empty_deck" });
  return issues;
}

/** A copy of the config with one card's count changed. */
export function setCount(
  config: DeckConfig,
  defId: CardDefId,
  count: number,
): DeckConfig {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative integer");
  }
  if (!config.entries.some((e) => e.defId === defId)) {
    throw new RangeError(`card not in deck config: ${defId}`);
  }
  return {
    entries: config.entries.map((e) =>
      e.defId === defId ? { defId, count } : e
    ),
  };
}

/** A copy of the config with these cards at count zero. */
export function removeDefs(
  config: DeckConfig,
  defIds: Iterable<CardDefId>,
): DeckConfig {
  const removed = new Set(defIds);
  return {
    entries: config.entries.map((e) =>
      removed.has(e.defId) ? { defId: e.defId, count: 0 } : e
    ),
  };
}

/** Card counts per bucket, shares, and the distance from 50/25/25. */
export function deckRatio(
  config: DeckConfig,
  catalog: readonly CardDef[] = BASE_CARDS,
): DeckRatio {
  const cards = index(catalog);
  const counts: Record<RatioBucket, number> = {
    timeBonus: 0,
    powerup: 0,
    curse: 0,
  };
  for (const { defId, count } of config.entries) {
    const card = cards.get(defId);
    if (card === undefined) throw new RangeError(`unknown card: ${defId}`);
    counts[ratioBucket(card.kind)] += count;
  }
  const total = counts.timeBonus + counts.powerup + counts.curse;
  const share = {
    timeBonus: total === 0 ? 0 : counts.timeBonus / total,
    powerup: total === 0 ? 0 : counts.powerup / total,
    curse: total === 0 ? 0 : counts.curse / total,
  };
  const delta = {
    timeBonus: share.timeBonus - RATIO_TARGET.timeBonus,
    powerup: share.powerup - RATIO_TARGET.powerup,
    curse: share.curse - RATIO_TARGET.curse,
  };
  return { total, counts, share, delta };
}

/**
 * Advisories for the cards of the enabled sets.
 * Static advisories come from each card's `removalAdvice`. Map advisories
 * need `map`: a card whose `mapDependencies` layer has no features, or the
 * street view flag. Without `map` only static advisories are returned.
 */
export function deckAdvisories(
  sets: readonly CardSet[] = ["base"],
  map?: MapDeckInput,
  catalog: readonly CardDef[] = BASE_CARDS,
): DeckAdvisory[] {
  const out: DeckAdvisory[] = [];
  for (const card of cardsInSets(catalog, sets)) {
    const seen = new Set<RemovalAdviceId>();
    if (map !== undefined) {
      for (const layer of card.mapDependencies ?? []) {
        if (map.layersWithFeatures.includes(layer)) continue;
        const adviceId = LAYER_REMOVAL_ADVICE[layer];
        if (adviceId === undefined) {
          throw new RangeError(`no removal advice for map layer: ${layer}`);
        }
        seen.add(adviceId);
        out.push({
          defId: card.id,
          adviceId,
          source: "map",
          removeByDefault: true,
          layer,
        });
      }
      if (
        map.limitedStreetView &&
        card.removalAdvice?.includes("limited_street_view") === true
      ) {
        seen.add("limited_street_view");
        out.push({
          defId: card.id,
          adviceId: "limited_street_view",
          source: "map",
          removeByDefault: true,
        });
      }
    }
    for (const adviceId of card.removalAdvice ?? []) {
      if (MAP_DRIVEN_ADVICE.has(adviceId) || seen.has(adviceId)) continue;
      out.push({
        defId: card.id,
        adviceId,
        source: "static",
        removeByDefault: false,
      });
    }
  }
  return out;
}

/**
 * The default deck for a room: the enabled sets at default counts, with
 * map-advised cards removed (unchecked). The host can put them back with
 * `setCount`. Call again when the pinned map version changes.
 */
export function composeDeck(
  sets: readonly CardSet[] = ["base"],
  map?: MapDeckInput,
  catalog: readonly CardDef[] = BASE_CARDS,
): { config: DeckConfig; advisories: DeckAdvisory[] } {
  const advisories = deckAdvisories(sets, map, catalog);
  const removed = advisories.filter((a) => a.removeByDefault).map((a) =>
    a.defId
  );
  return {
    config: removeDefs(defaultDeckConfig(sets, catalog), removed),
    advisories,
  };
}

/**
 * The flat list of card def ids in the deck, one per copy, in catalog order.
 * RULES-07 turns it into instances and shuffles it.
 */
export function expandDeck(
  config: DeckConfig,
  catalog: readonly CardDef[] = BASE_CARDS,
): CardDefId[] {
  const counts = new Map(config.entries.map((e) => [e.defId, e.count]));
  const out: CardDefId[] = [];
  for (const card of catalog) {
    for (let i = 0; i < (counts.get(card.id) ?? 0); i++) out.push(card.id);
  }
  return out;
}

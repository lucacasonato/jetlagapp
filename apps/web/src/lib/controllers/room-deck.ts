// The deck of the room being made (03 §4.2 step 3, 01 §5.6): what the host
// changed from a preset, the deck that comes out, the request field for it and
// the model of the builder. Plain data and pure functions over the card
// catalog; the room-creation controller owns the changes over time.
import type { DeckSettings } from "@jetlag/api";
import {
  ALL_CARDS,
  type CardDef,
  type CardSet,
  deckAdvisories,
  type DeckAdvisory,
  type DeckConfig,
  type DeckPresetId,
  deckRatio,
  deckSize,
  defaultDeckConfig,
  MAP_DRIVEN_ADVICE,
  MAP_LAYER_IDS,
  type MapDeckInput,
  presetDeck,
  RATIO_TARGET,
  ratioBucket,
} from "@jetlag/rules";
import type {
  DeckAdviceModel,
  DeckBucket,
  DeckBuilderModel,
  DeckCardModel,
  DeckGroupModel,
} from "@jetlag/ui";
import { ref } from "../screens.ts";

/** What the host changed. The deck itself is worked out from it. */
export interface DeckDraft {
  /** A preset the host picked. Absent: the room's default for its sets. */
  readonly preset: DeckPresetId | undefined;
  /** Copies per card the host set, where they differ from the preset. */
  readonly overrides: Readonly<Record<string, number>>;
}

export const STANDARD_DECK: DeckDraft = { preset: undefined, overrides: {} };

export type FilterId = "money" | "streetView" | "bridges" | "map";

/** Quick filters (03 §4.2): the removal advice that puts a card under each. */
const FILTER_ADVICE: Readonly<
  Record<Exclude<FilterId, "map">, readonly string[]>
> = {
  money: ["spends_money", "ethics_purchase"],
  streetView: ["limited_street_view"],
  bridges: ["no_bridges"],
};

const BUCKETS: readonly DeckBucket[] = ["timeBonus", "powerup", "curse"];
const PRESETS: readonly DeckPresetId[] = [
  "base",
  "base_expansion_balanced",
  "everything",
];
const PRESET_NAME: Readonly<Record<DeckPresetId, string>> = {
  base: "base",
  base_expansion_balanced: "balanced",
  everything: "everything",
};

/** What `deckOf` needs from the room being made. */
export interface DeckInputs {
  readonly expansion: boolean;
  readonly deck: DeckDraft;
  /** The pinned map's facts. Absent: not read, or the version has none. */
  readonly map: MapDeckInput | undefined;
}

export const deckSets = (expansion: boolean): readonly CardSet[] =>
  expansion ? ["base", "expansion1"] : ["base"];

const defaultPreset = (expansion: boolean): DeckPresetId =>
  expansion ? "everything" : "base";

/** The preset in force: the host's pick, if the room's sets allow it. */
export function presetOf(inputs: DeckInputs): DeckPresetId {
  const picked = inputs.deck.preset;
  if (picked === undefined) return defaultPreset(inputs.expansion);
  return !inputs.expansion && picked !== "base"
    ? defaultPreset(inputs.expansion)
    : picked;
}

function cardsOf(expansion: boolean): CardDef[] {
  const sets = deckSets(expansion);
  return ALL_CARDS.filter((card) => sets.includes(card.set));
}

/** Copies of each card of the room's sets, with the host's changes on top. */
function countsOf(inputs: DeckInputs): Map<string, number> {
  const preset = presetDeck(presetOf(inputs), inputs.map).config;
  const fromPreset = new Map(preset.entries.map((e) => [e.defId, e.count]));
  return new Map(
    cardsOf(inputs.expansion).map((card) => [
      card.id,
      inputs.deck.overrides[card.id] ?? fromPreset.get(card.id) ?? 0,
    ]),
  );
}

/** The deck as the rules read it: one entry per card of the room's sets. */
export function deckConfigOf(inputs: DeckInputs): DeckConfig {
  const counts = countsOf(inputs);
  return {
    entries: [...counts].map(([defId, count]) => ({ defId, count })),
  };
}

export const deckTotal = (inputs: DeckInputs): number =>
  deckSize(deckConfigOf(inputs));

/**
 * The room's deck setting: `null` for the standard deck, which the server
 * composes itself, else every card of the sets with its count.
 */
export function deckSettingsOf(inputs: DeckInputs): DeckSettings | null {
  const config = deckConfigOf(inputs);
  const standard = new Map(
    defaultDeckConfig(deckSets(inputs.expansion)).entries.map((
      e,
    ) => [e.defId, e.count]),
  );
  const same = config.entries.every((e) => standard.get(e.defId) === e.count);
  return same ? null : { entries: [...config.entries] };
}

/** The host changed the deck from the default one. */
export function isCustomised(inputs: DeckInputs): boolean {
  return inputs.deck.preset !== undefined ||
    Object.keys(inputs.deck.overrides).length > 0;
}

// -- changes ------------------------------------------------------------------

/** Sets the copies of one card. A count equal to the preset's is no change. */
export function withCount(
  inputs: DeckInputs,
  defId: string,
  count: number,
): DeckDraft {
  const card = ALL_CARDS.find((c) => c.id === defId);
  if (card === undefined) return inputs.deck;
  const value = Math.min(card.count, Math.max(0, Math.trunc(count)));
  const preset = presetDeck(presetOf(inputs), inputs.map).config;
  const base = preset.entries.find((e) => e.defId === defId)?.count ?? 0;
  const { [defId]: _gone, ...rest } = inputs.deck.overrides;
  return {
    ...inputs.deck,
    overrides: value === base ? rest : { ...rest, [defId]: value },
  };
}

export function withPreset(
  inputs: DeckInputs,
  preset: DeckPresetId,
): DeckDraft {
  return {
    preset: preset === defaultPreset(inputs.expansion) ? undefined : preset,
    overrides: {},
  };
}

/**
 * Drops the host's changes to cards that a map's facts speak about, when the
 * facts change: the check runs again, and its answer wins (01 §5.6).
 */
export function withMapFacts(
  inputs: DeckInputs,
  next: MapDeckInput | undefined,
): DeckDraft {
  const touched = new Set(
    [
      ...mapAdvisories(inputs.expansion, inputs.map),
      ...mapAdvisories(inputs.expansion, next),
    ].map((a) => a.defId),
  );
  return {
    ...inputs.deck,
    overrides: Object.fromEntries(
      Object.entries(inputs.deck.overrides).filter(([id]) => !touched.has(id)),
    ),
  };
}

// -- the map ------------------------------------------------------------------

function mapAdvisories(
  expansion: boolean,
  map: MapDeckInput | undefined,
): DeckAdvisory[] {
  return map === undefined
    ? []
    : deckAdvisories(deckSets(expansion), map).filter((a) =>
      a.source === "map"
    );
}

/** What the version's facts say that the deck needs (02 §1.7). */
export function mapDeckInputOf(facts: {
  stats?: { featureCounts?: Readonly<Record<string, number>> | undefined };
  report?: { entries?: readonly { code: string }[] | undefined };
}): MapDeckInput | undefined {
  const counts = facts.stats?.featureCounts;
  // A version without facts says nothing: unknown, not an empty map.
  if (counts === undefined || Object.keys(counts).length === 0) {
    return undefined;
  }
  return {
    layersWithFeatures: MAP_LAYER_IDS.filter((layer) =>
      (counts[layer] ?? 0) > 0
    ),
    limitedStreetView:
      facts.report?.entries?.some((entry) => entry.code === "NO_STREET_VIEW") ??
        false,
  };
}

// -- what the views draw -------------------------------------------------------

function filtersOf(inputs: DeckInputs): FilterId[] {
  const found: FilterId[] = ["money", "streetView", "bridges"];
  if (inputs.map !== undefined) found.push("map");
  return found;
}

/** What is drawn for a card whose name is long: the values of a time bonus. */
export function labelOf(card: CardDef) {
  const value = card.value;
  if (value !== undefined && "S" in value) {
    return ref("rooms.deck.card.bonusShort", {
      small: value.S,
      medium: value.M,
      large: value.L,
    });
  }
  if (value !== undefined && "percent" in value) {
    return ref("rooms.deck.card.percentShort", { percent: value.percent });
  }
  return undefined;
}

/** A card's name. Time bonuses share one, so they are told apart by value. */
export function nameOf(card: CardDef) {
  const value = card.value;
  if (value !== undefined && "S" in value) {
    return ref("rooms.deck.card.bonusName", {
      small: value.S,
      medium: value.M,
      large: value.L,
    });
  }
  if (value !== undefined && "percent" in value) {
    return ref("rooms.deck.card.percentName", { percent: value.percent });
  }
  return ref(`card.${card.id}.name`);
}

function advice(
  card: CardDef,
  map: readonly DeckAdvisory[],
  mapKnown: boolean,
): DeckAdviceModel[] {
  const own = map.filter((a) => a.defId === card.id).map((a) => ({
    id: a.adviceId,
    text: ref(`rooms.deck.mapAdvice.${a.adviceId}`),
    source: "map" as const,
  }));
  // A map that is known gives a verdict on what it decides: "has water", not
  // the card's rule. The rest is what the card says, whatever the map is.
  const rest = (card.removalAdvice ?? [])
    .filter((id) => !own.some((o) => o.id === id))
    .map((id): DeckAdviceModel =>
      mapKnown && MAP_DRIVEN_ADVICE.has(id)
        ? { id, text: ref(`rooms.deck.mapOk.${id}`), source: "ok" }
        : {
          id,
          text: ref(`card.${card.id}.removalAdvice.${id}`),
          source: "static",
        }
    );
  return [...own, ...rest];
}

function matches(
  card: CardDef,
  active: readonly FilterId[],
  map: readonly DeckAdvisory[],
): boolean {
  if (active.length === 0) return true;
  return active.some((id) =>
    id === "map"
      ? map.some((a) => a.defId === card.id)
      : FILTER_ADVICE[id].some((a) =>
        (card.removalAdvice as readonly string[] | undefined)?.includes(a) ===
          true
      )
  );
}

/** The card types the active filters show, in catalog order. */
export function shownCards(
  inputs: DeckInputs,
  active: readonly FilterId[],
): CardDef[] {
  const map = mapAdvisories(inputs.expansion, inputs.map);
  return cardsOf(inputs.expansion).filter((card) => matches(card, active, map));
}

/** Puts every card the filters show out of the deck, or back at full count. */
export function withShown(
  inputs: DeckInputs,
  active: readonly FilterId[],
  put: boolean,
): DeckDraft {
  let deck = inputs.deck;
  for (const card of shownCards(inputs, active)) {
    deck = withCount({ ...inputs, deck }, card.id, put ? card.count : 0);
  }
  return deck;
}

export function ratioOf(inputs: DeckInputs): DeckBuilderModel["buckets"] {
  const ratio = deckRatio(deckConfigOf(inputs));
  return BUCKETS.map((id) => ({
    id,
    label: ref(`rooms.deck.bucket.${id}`),
    count: ratio.counts[id],
    percent: Math.round(ratio.share[id] * 100),
    target: Math.round(RATIO_TARGET[id] * 100),
  }));
}

export const deckProblem = (inputs: DeckInputs) =>
  deckTotal(inputs) === 0 ? ref("rooms.deck.problem.empty") : undefined;

/** The deck in a line: "Standard, 98 cards". */
export function deckLine(inputs: DeckInputs) {
  return ref(
    isCustomised(inputs)
      ? "rooms.deck.summary.custom"
      : "rooms.deck.summary.standard",
    { count: deckTotal(inputs) },
  );
}

export function builderModel(
  inputs: DeckInputs,
  active: readonly FilterId[],
): DeckBuilderModel {
  const counts = countsOf(inputs);
  const map = mapAdvisories(inputs.expansion, inputs.map);
  const shown = new Set(shownCards(inputs, active).map((card) => card.id));
  const groups: DeckGroupModel[] = BUCKETS.map((bucket) => {
    const all = cardsOf(inputs.expansion).filter((card) =>
      ratioBucket(card.kind) === bucket
    );
    return {
      id: bucket,
      title: ref(`rooms.deck.bucket.${bucket}`),
      note: bucket === "timeBonus"
        ? ref("rooms.deck.group.bonusNote")
        : undefined,
      inDeck: all.reduce((n, card) => n + (counts.get(card.id) ?? 0), 0),
      cards: all.filter((card) => shown.has(card.id)).map((
        card,
      ): DeckCardModel => ({
        id: card.id,
        name: nameOf(card),
        label: labelOf(card),
        expansion: card.set === "expansion1",
        count: counts.get(card.id) ?? 0,
        max: card.count,
        advice: advice(card, map, inputs.map !== undefined),
      })),
    };
  }).filter((group) => group.cards.length > 0);
  const listed = groups.flatMap((group) => group.cards);
  // What the map took out and the host has not put back.
  const leftOut = new Set(
    map.filter((a) => a.removeByDefault && counts.get(a.defId) === 0).map((
      a,
    ) => a.defId),
  ).size;
  return {
    total: deckTotal(inputs),
    customised: isCustomised(inputs),
    buckets: ratioOf(inputs),
    presets: inputs.expansion
      ? PRESETS.map((id) => ({
        id,
        label: ref(`rooms.deck.preset.${PRESET_NAME[id]}`),
        description: ref(`rooms.deck.preset.${PRESET_NAME[id]}Help`),
      }))
      : [],
    preset: presetOf(inputs),
    filters: filtersOf(inputs).map((id) => ({
      id,
      label: ref(`rooms.deck.filter.${id}`),
      active: active.includes(id),
    })),
    match: active.length === 0 ? undefined : {
      shown: listed.length,
      inDeck: listed.filter((card) => card.count > 0).length,
      full: listed.filter((card) => card.count === card.max).length,
    },
    groups,
    mapNote: leftOut === 0
      ? undefined
      : ref("rooms.deck.mapNote", { count: leftOut }),
    problem: deckProblem(inputs),
  };
}

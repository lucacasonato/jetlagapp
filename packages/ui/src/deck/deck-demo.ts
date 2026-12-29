// A pretend room-creation controller for the deck builder stories: the real
// catalog and the rules' deck functions behind the `DeckBuilderModel` the
// component draws. The real one is in the web app; this is only enough to
// click through.

import {
  ALL_CARDS,
  type CardDef,
  type CardSet,
  deckAdvisories,
  type DeckConfig,
  type DeckPresetId,
  deckRatio,
  deckSize,
  MAP_DRIVEN_ADVICE,
  type MapDeckInput,
  presetDeck,
  RATIO_TARGET,
  ratioBucket,
  setCount,
} from "@jetlag/rules";
import type { MsgRef } from "../msg.ts";
import type {
  DeckAdviceModel,
  DeckBucket,
  DeckBuilderModel,
  DeckCardModel,
  DeckFilterModel,
  DeckGroupModel,
} from "./deck.ts";

export interface DemoState {
  readonly sets: readonly CardSet[];
  readonly map: MapDeckInput | undefined;
  readonly preset: DeckPresetId;
  readonly config: DeckConfig;
  readonly filters: readonly string[];
}

const BUCKETS: readonly DeckBucket[] = ["timeBonus", "powerup", "curse"];

const FILTERS: readonly {
  id: string;
  advice: readonly string[];
}[] = [
  { id: "money", advice: ["spends_money", "ethics_purchase"] },
  { id: "streetView", advice: ["limited_street_view"] },
  { id: "bridges", advice: ["no_bridges"] },
];

const MAP_DRIVEN: ReadonlySet<string> = new Set(MAP_DRIVEN_ADVICE);

const ref = (key: string, params?: MsgRef["params"]): MsgRef =>
  params === undefined ? { key } : { key, params };

/** A card's name. Time bonuses share one, so they are told apart by value. */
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

export function initialDemo(
  sets: readonly CardSet[],
  map: MapDeckInput | undefined,
): DemoState {
  const preset: DeckPresetId = sets.length > 1 ? "everything" : "base";
  return {
    sets,
    map,
    preset,
    config: presetDeck(preset, map).config,
    filters: [],
  };
}

function inSets(state: DemoState): CardDef[] {
  return ALL_CARDS.filter((card) => state.sets.includes(card.set));
}

export function modelOf(state: DemoState): DeckBuilderModel {
  const counts = new Map(state.config.entries.map((e) => [e.defId, e.count]));
  const advisories = deckAdvisories(state.sets, state.map);
  const preset = presetDeck(state.preset, state.map).config;
  const presetCounts = new Map(preset.entries.map((e) => [e.defId, e.count]));
  const customised = inSets(state).some((card) =>
    (counts.get(card.id) ?? 0) !== (presetCounts.get(card.id) ?? 0)
  );
  const matches = (card: CardDef): boolean => {
    if (state.filters.length === 0) return true;
    return state.filters.some((id) => {
      if (id === "map") {
        return advisories.some((a) =>
          a.defId === card.id && a.source === "map"
        );
      }
      const filter = FILTERS.find((f) => f.id === id);
      return filter?.advice.some((a) =>
        card.removalAdvice?.includes(a as never)
      ) ===
        true;
    });
  };
  const adviceOf = (card: CardDef): DeckAdviceModel[] => {
    const found = advisories.filter((a) => a.defId === card.id);
    const own = found.filter((a) => a.source === "map").map((a) => ({
      id: a.adviceId,
      text: ref(`rooms.deck.mapAdvice.${a.adviceId}`),
      source: "map" as const,
    }));
    const rest = (card.removalAdvice ?? []).filter((id) =>
      !own.some((o) => o.id === id)
    ).map((id) =>
      state.map !== undefined && MAP_DRIVEN.has(id)
        ? {
          id,
          text: ref(`rooms.deck.mapOk.${id}`),
          source: "ok" as const,
        }
        : {
          id,
          text: ref(`card.${card.id}.removalAdvice.${id}`),
          source: "static" as const,
        }
    );
    return [...own, ...rest];
  };
  const groups: DeckGroupModel[] = BUCKETS.map((bucket) => {
    const all = inSets(state).filter((card) =>
      ratioBucket(card.kind) === bucket
    );
    return {
      id: bucket,
      title: ref(`rooms.deck.bucket.${bucket}`),
      note: bucket === "timeBonus"
        ? ref("rooms.deck.group.bonusNote")
        : undefined,
      inDeck: all.reduce((n, card) => n + (counts.get(card.id) ?? 0), 0),
      cards: all.filter(matches).map((card): DeckCardModel => ({
        id: card.id,
        name: nameOf(card),
        label: labelOf(card),
        expansion: card.set === "expansion1",
        count: counts.get(card.id) ?? 0,
        max: card.count,
        advice: adviceOf(card),
      })),
    };
  }).filter((group) => group.cards.length > 0);
  const ratio = deckRatio(state.config);
  const shown = groups.flatMap((group) => group.cards);
  const filters: DeckFilterModel[] = [
    ...FILTERS.map((filter) => filter.id),
    ...(state.map === undefined ? [] : ["map"]),
  ].map((id) => ({
    id,
    label: ref(`rooms.deck.filter.${id}`),
    active: state.filters.includes(id),
  }));
  const expansion = state.sets.length > 1;
  const mapLeftOut = new Set(
    advisories.filter((a) => a.removeByDefault && counts.get(a.defId) === 0)
      .map((a) => a.defId),
  ).size;
  return {
    total: deckSize(state.config),
    customised,
    buckets: BUCKETS.map((id) => ({
      id,
      label: ref(`rooms.deck.bucket.${id}`),
      count: ratio.counts[id],
      percent: Math.round(ratio.share[id] * 100),
      target: Math.round(RATIO_TARGET[id] * 100),
    })),
    presets: expansion
      ? (["base", "base_expansion_balanced", "everything"] as const).map((
        id,
      ) => {
        const name = id === "base_expansion_balanced" ? "balanced" : id;
        return {
          id,
          label: ref(`rooms.deck.preset.${name}`),
          description: ref(`rooms.deck.preset.${name}Help`),
        };
      })
      : [],
    preset: state.preset,
    filters,
    match: state.filters.length === 0 ? undefined : {
      shown: shown.length,
      inDeck: shown.filter((card) => card.count > 0).length,
      full: shown.filter((card) => card.count === card.max).length,
    },
    groups,
    mapNote: mapLeftOut === 0
      ? undefined
      : ref("rooms.deck.mapNote", { count: mapLeftOut }),
    problem: deckSize(state.config) === 0
      ? ref("rooms.deck.problem.empty")
      : undefined,
  };
}

export function withCount(
  state: DemoState,
  id: string,
  count: number,
): DemoState {
  return { ...state, config: setCount(state.config, id, count) };
}

export function withPreset(state: DemoState, id: string): DemoState {
  const preset = id as DeckPresetId;
  const config = presetDeck(preset, state.map).config;
  // A preset covers the sets it names; the rest of the room's cards are out.
  return {
    ...state,
    preset,
    config: {
      entries: inSets(state).map((card) => ({
        defId: card.id,
        count: config.entries.find((e) => e.defId === card.id)?.count ?? 0,
      })),
    },
  };
}

export function withFilter(state: DemoState, id: string): DemoState {
  return {
    ...state,
    filters: state.filters.includes(id)
      ? state.filters.filter((f) => f !== id)
      : [...state.filters, id],
  };
}

/** Takes every card the filters show out, or puts it back at full count. */
export function withShown(state: DemoState, put: boolean): DemoState {
  const shown = new Set(
    modelOf(state).groups.flatMap((g) => g.cards.map((c) => c.id)),
  );
  const max = new Map(ALL_CARDS.map((c) => [c.id, c.count]));
  return {
    ...state,
    config: {
      entries: state.config.entries.map((e) =>
        shown.has(e.defId)
          ? { defId: e.defId, count: put ? max.get(e.defId) ?? 0 : 0 }
          : e
      ),
    },
  };
}

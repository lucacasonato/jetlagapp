// Every card of every shipped set, base first.
import type { CardDef, CardDefId } from "./card-schema.ts";
import { BASE_CARDS } from "./cards.ts";
import { EXPANSION_CARDS } from "./expansion-cards.ts";

export const ALL_CARDS: readonly CardDef[] = [
  ...BASE_CARDS,
  ...EXPANSION_CARDS,
];

const INDEX: ReadonlyMap<CardDefId, CardDef> = new Map(
  ALL_CARDS.map((c) => [c.id, c]),
);

/** The card with this id from any shipped set, or `undefined`. */
export function cardDef(id: CardDefId): CardDef | undefined {
  return INDEX.get(id);
}

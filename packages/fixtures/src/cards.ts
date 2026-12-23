// Card fixtures, generated from the base card catalog in @jetlag/rules.
// Only data and message keys. Text comes from content files (V2-6).
import {
  BASE_CARDS,
  type CardDef,
  type CardKind,
  type CatalogValue,
  type Length,
  lengthIn,
  resolveCatalogRef,
  type Size,
  SIZES,
  type UnitSystem,
} from "@jetlag/rules";

/** A value a message takes as an argument, once size and units are known. */
export type MessageArg = number | Temporal.Duration | Length;

/** Content keys for a card (01 §0.6). */
export type CardKeys = {
  readonly name: string;
  readonly text: string;
  readonly cost: string;
  /** Present when the catalog says the card has a clarification. */
  readonly clarification: string | null;
  readonly removalAdvice: Readonly<Record<string, string>>;
};

export type CardFixture = {
  readonly def: CardDef;
  readonly keys: CardKeys;
};

/** A card as it applies in one room. */
export type CardInRoom = CardFixture & {
  readonly size: Size;
  readonly units: UnitSystem;
  /** Message arguments in the room's size and units. */
  readonly args: Readonly<Record<string, MessageArg>>;
  /** Time bonus value in this size, or null. */
  readonly bonus: Temporal.Duration | null;
};

export function cardKeys(def: CardDef): CardKeys {
  return {
    name: `card.${def.id}.name`,
    text: `card.${def.id}.text`,
    cost: `card.${def.id}.cost`,
    clarification: def.hasClarification ? `card.${def.id}.clarification` : null,
    removalAdvice: Object.fromEntries(
      (def.removalAdvice ?? []).map((
        id,
      ) => [id, `card.${def.id}.removalAdvice.${id}`]),
    ),
  };
}

function fixtureOf(def: CardDef): CardFixture {
  return { def, keys: cardKeys(def) };
}

/** The whole base catalog, in catalog order. */
export function allCards(): readonly CardFixture[] {
  return BASE_CARDS.map(fixtureOf);
}

export function cardFixture(id: string): CardFixture {
  const def = BASE_CARDS.find((c) => c.id === id);
  if (def === undefined) throw new RangeError(`unknown card: ${id}`);
  return fixtureOf(def);
}

export function cardsOfKind(kind: CardKind): readonly CardFixture[] {
  return allCards().filter((c) => c.def.kind === kind);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

function isLength(v: unknown): v is Length {
  return isRecord(v) && typeof v["unit"] === "string" &&
    typeof v["value"] === "number";
}

/**
 * Picks the member of a catalog value for a size and a unit system.
 * Paired lengths are never converted (V2-2).
 */
function resolveValue(
  value: CatalogValue | undefined,
  size: Size,
  units: UnitSystem,
): MessageArg {
  if (value === undefined) throw new RangeError("unresolved catalog value");
  if (typeof value === "number" || value instanceof Temporal.Duration) {
    return value;
  }
  if (isLength(value)) return value;
  const record = value as unknown as Record<string, unknown>;
  if ("imperial" in record && "metric" in record) {
    return lengthIn(value as Parameters<typeof lengthIn>[0], units);
  }
  // A per-size table: S, M, L.
  return resolveValue(record[size] as CatalogValue, size, units);
}

/** A card with its message arguments resolved for a size and unit system. */
export function cardInRoom(
  fixture: CardFixture,
  size: Size,
  units: UnitSystem,
): CardInRoom {
  const args: Record<string, MessageArg> = {};
  for (const [name, ref] of Object.entries(fixture.def.messageArgs)) {
    args[name] = resolveValue(
      resolveCatalogRef(fixture.def, ref) as CatalogValue | undefined,
      size,
      units,
    );
  }
  const value = fixture.def.value;
  const bonus = value !== undefined && "S" in value ? value[size] : null;
  return { ...fixture, size, units, args, bonus };
}

/** Every card for every size and unit system. */
export function allCardsInRooms(): readonly CardInRoom[] {
  const units: UnitSystem[] = ["imperial", "metric"];
  return SIZES.flatMap((size) =>
    allCards().flatMap((c) => units.map((u) => cardInRoom(c, size, u)))
  );
}

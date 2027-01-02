// Cards as the views show them (04 §5.6): a card of the catalog and the
// game's size become a `CardView` whose text is a catalog key with the card's
// numbers as arguments. Nothing here holds a number the rules own.
import {
  type CardDef,
  cardDef,
  type CardInstance,
  resolveCatalogRef,
  type Size,
} from "@jetlag/rules";
// Types only from the UI package: its values load Svelte, which the
// controllers' unit tests do not run.
import type { CardView, PowerupEffect, SizeName } from "@jetlag/ui";

const SIZE_NAMES: readonly SizeName[] = ["small", "medium", "large"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/** A per-size table (`S`, `M`, `L`) collapsed to the member of one size. */
function forSize(value: unknown, size: Size): unknown {
  if (isRecord(value) && "S" in value && "M" in value && "L" in value) {
    return forSize(value[size], size);
  }
  return value;
}

/**
 * The message arguments of a card for a size. Paired lengths stay paired, so
 * the game's units pick the member and nothing is converted (V2-2).
 */
export function cardArgs(
  def: CardDef,
  size: Size,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(def.messageArgs).map((
      [name, ref],
    ) => [name, forSize(resolveCatalogRef(def, ref), size)]),
  );
}

/**
 * The message arguments of a cast condition's label: its limit for a size
 * (`maxDistance` and `minDistance` are the label's `distance`).
 */
export function conditionArgs(
  params: Readonly<Record<string, unknown>> | undefined,
  size: Size,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(params ?? {}).map((
      [name, value],
    ) => [
      name === "maxDistance" || name === "minDistance" ? "distance" : name,
      forSize(value, size),
    ]),
  );
}

const SIZE_LETTER: Readonly<Record<SizeName, Size>> = {
  small: "S",
  medium: "M",
  large: "L",
};

function bonusOf(
  def: CardDef,
): Readonly<Record<SizeName, Temporal.Duration>> | undefined {
  const value = def.value;
  if (value === undefined || !("S" in value)) return undefined;
  return Object.fromEntries(
    SIZE_NAMES.map((name) => [name, value[SIZE_LETTER[name]]]),
  ) as Record<SizeName, Temporal.Duration>;
}

/** A card in this run's deck, or `undefined` for one the catalog lacks. */
export function cardViewOf(
  instance: CardInstance,
  size: Size,
): CardView | undefined {
  const def = cardDef(instance.defId);
  if (def === undefined) return undefined;
  const params = cardArgs(def, size);
  const effect = def.kind === "powerup" ? powerupEffectOf(def) : undefined;
  const percent = def.value !== undefined && "percent" in def.value
    ? def.value.percent
    : undefined;
  return {
    id: instance.id,
    kind: def.kind,
    name: { key: `card.${def.id}.name` },
    text: { key: `card.${def.id}.text`, params },
    cost: def.kind === "curse"
      ? { key: `card.${def.id}.cost`, params }
      : undefined,
    bonus: bonusOf(def),
    percent,
    expansion: def.set === "expansion1",
    // The powerup's own line icon. Time Trap has none yet.
    glyph: effect === undefined || effect === "timeTrap" ? undefined : effect,
  };
}

/** What a powerup does when played, by its catalog effects. */
export function powerupEffectOf(def: CardDef): PowerupEffect | undefined {
  for (const effect of def.effects) {
    let found: PowerupEffect | undefined;
    switch (effect.type) {
      case "veto":
        found = "veto";
        break;
      case "randomize":
        found = "randomize";
        break;
      case "draw":
        found = (effect.discardFirst ?? 0) > 0 ? "discardDraw" : "draw";
        break;
      case "duplicate":
        found = "duplicate";
        break;
      case "move":
        found = "move";
        break;
      case "time_trap":
        found = "timeTrap";
        break;
      default:
        break;
    }
    if (found !== undefined) return found;
  }
  return undefined;
}

/** How many other cards a draw powerup discards first. */
export function discardFirstOf(def: CardDef): number {
  for (const effect of def.effects) {
    if (effect.type === "draw") return effect.discardFirst ?? 0;
  }
  return 0;
}

/** The Move window in a size, from the card. */
export function moveWindowOf(
  def: CardDef,
  size: Size,
): Temporal.Duration | undefined {
  for (const effect of def.effects) {
    if (effect.type === "move") return effect.window[size];
  }
  return undefined;
}

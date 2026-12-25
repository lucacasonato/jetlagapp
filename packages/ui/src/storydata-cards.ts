// Shared data for the DS-09 stories (cards, curses, pauses), from the card
// catalog and the game fixtures. Card text is the real content: a key per
// card (`card.<id>.name`), with the catalog's values as the arguments, so
// nothing in a story types a number the rules own. Call these from a story's
// render, not at module load, because the fixtures use Temporal.

import { cardKeys, fixturePictures, gameState } from "@jetlag/fixtures";
import { clearRequirementKey, value } from "@jetlag/fixtures/messages";
import {
  type CardDef,
  cardDef,
  type PauseReason,
  resolveCatalogRef,
  type Size,
} from "@jetlag/rules";
import { type CardView, glyphOfDef } from "./cards/cards.ts";
import { SIZE_NAMES, type SizeName } from "./game/game.ts";
import type { MsgRef, UserText } from "./msg.ts";
import { storyBoard, storyPlayers } from "./storydata-game.ts";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/** A per-size table (`S`, `M`, `L`) collapsed to the member of a size. */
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

let counter = 0;

/** A card of the base or expansion catalog, as the hider sees it in a game of `size`. */
export function storyCard(
  id: string,
  size: Size = "M",
  instance?: string,
): CardView {
  const def = cardDef(id);
  if (def === undefined) throw new RangeError(`unknown card: ${id}`);
  const keys = cardKeys(def);
  const params = cardArgs(def, size);
  const text: MsgRef = { key: keys.text, params };
  const percent = def.value !== undefined && "percent" in def.value
    ? def.value.percent
    : undefined;
  counter += 1;
  return {
    id: instance ?? `${id}#${counter}`,
    kind: def.kind,
    name: { key: keys.name },
    text,
    cost: def.kind === "curse" ? { key: keys.cost, params } : undefined,
    bonus: bonusOf(def),
    percent,
    expansion: def.set === "expansion1",
    glyph: glyphOfDef(id),
  };
}

/** Card ids the stories draw from, by what they show. */
export const STORY_CARDS = {
  bonusSmall: "tb_2_3_5",
  bonusBig: "tb_12_18_30",
  bonusPercent: "x_tb_pct_10",
  veto: "veto",
  randomize: "randomize",
  drawExpand: "draw1_expand1",
  discardDraw: "discard2_draw3",
  duplicate: "duplicate",
  move: "move",
  timeTrap: "x_time_trap",
  nothing: "x_nothing",
  discardMe: "x_discard_me",
  zoologist: "curse_zoologist",
  jammedDoor: "curse_jammed_door",
  tumble: "curse_endless_tumble",
  luxuryCar: "curse_luxury_car",
  hangman: "curse_hidden_hangman",
  bridgeTroll: "curse_bridge_troll",
  oracle: "x_curse_oracle",
} as const;

/** A hand of cards: a mix of every kind. */
export function storyHand(size: Size = "M", count = 5): CardView[] {
  const ids = [
    STORY_CARDS.bonusBig,
    STORY_CARDS.veto,
    STORY_CARDS.zoologist,
    STORY_CARDS.bonusSmall,
    STORY_CARDS.drawExpand,
    STORY_CARDS.jammedDoor,
    STORY_CARDS.discardMe,
    STORY_CARDS.bonusPercent,
  ];
  return ids.slice(0, count).map((id, index) =>
    storyCard(id, size, `hand-${index}`)
  );
}

/** Names for the people and teams in the pause and rest stories, from the lobby fixture. */
export function storyNames(): {
  readonly first: UserText;
  readonly second: UserText;
  readonly third: UserText;
  readonly teamA: UserText;
  readonly teamB: UserText;
} {
  const [first, second, third] = storyPlayers(3);
  const { teams } = storyBoard();
  return {
    first: first!.name,
    second: second!.name,
    third: third!.name,
    teamA: teams[0]!.team.name,
    teamB: teams[1]!.team.name,
  };
}

/**
 * Cards with German text, for the phone-width stories. The catalogs have no
 * German yet, so the words are written out: the point is their length, with
 * compounds that cannot break.
 */
export function storyGermanHand(): CardView[] {
  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
  return [
    {
      id: "de-veto",
      kind: "powerup",
      glyph: "veto",
      name: value("Frage ablehnen"),
      text: value(
        "Spiele diese Karte, statt eine Frage zu beantworten. Es wird keine Antwort gegeben und keine Belohnung verdient.",
      ),
    },
    {
      id: "de-curse",
      kind: "curse",
      name: value("Fluch des Brückentrolls"),
      text: value(
        "Die Suchenden müssen ihre nächste Frage von unter einer Brücke aus stellen.",
      ),
      cost: value(
        "Die Suchenden müssen mindestens 1,6 Kilometer von dir entfernt sein.",
      ),
    },
    {
      id: "de-bonus",
      kind: "time_bonus",
      name: value("Zeitbonus"),
      text: value("18 Min."),
      bonus: { small: minutes(12), medium: minutes(18), large: minutes(30) },
    },
    {
      id: "de-long",
      kind: "curse",
      name: value("Fluch der Hochgeschwindigkeitsstrecke"),
      text: value(
        "Die Suchenden dürfen sich nur mit Verkehrsmitteln bewegen, die schneller als hundert Stundenkilometer fahren.",
      ),
      cost: value("Verwirf zwei andere Karten aus deiner Hand."),
    },
  ];
}

/** The texts of a curse, for the tracker and the cast flow: name, effect, clarification and how it is cleared. */
export function storyCurse(id: string, size: Size = "M"): {
  readonly name: MsgRef;
  readonly text: MsgRef;
  readonly clarification: MsgRef | undefined;
  readonly requirement: MsgRef | undefined;
} {
  const def = cardDef(id);
  if (def === undefined) throw new RangeError(`unknown card: ${id}`);
  const keys = cardKeys(def);
  const params = cardArgs(def, size);
  const requirement = clearRequirementKey(def);
  return {
    name: { key: keys.name },
    text: { key: keys.text, params },
    clarification: keys.clarification === null
      ? undefined
      : { key: keys.clarification, params },
    requirement: requirement === null
      ? undefined
      : { key: requirement, params },
  };
}

/** Two pictures for the evidence stories, as data addresses. */
export function storyPictures(): {
  readonly first: string;
  readonly second: string;
} {
  const { platform, tram } = fixturePictures();
  return { first: platform, second: tram };
}

/** The open pause of the fixture game "paused": why, when, and the server time at the end of the script. */
export function storyPause(): {
  readonly reason: PauseReason;
  readonly pausedAt: Temporal.Instant;
  readonly now: Temporal.Instant;
} {
  const game = gameState("paused");
  const pause = game.state.game.pauses.at(-1)!;
  return { reason: pause.reason, pausedAt: pause.pausedAt, now: game.now };
}

/** The rest of the fixture game "resting": the day that ended, when, and when the next day starts. */
export function storyRest(): {
  readonly day: number;
  readonly startedAt: Temporal.Instant;
  readonly nextStart: Temporal.ZonedDateTime;
  readonly now: Temporal.Instant;
} {
  const game = gameState("resting");
  const rest = game.state.game.rests.at(-1)!;
  const next = game.config.schedule[rest.afterDay]!;
  return {
    day: rest.afterDay,
    startedAt: rest.startedAt,
    nextStart: next.startsAt,
    now: game.now,
  };
}

/** A game day of the fixture schedule: its number and when it ends. */
export function storyDay(): {
  readonly day: number;
  readonly endsAt: Temporal.ZonedDateTime;
  readonly start: Temporal.Instant;
} {
  const game = gameState("resting");
  const day = game.config.schedule[0]!;
  return {
    day: day.index,
    endsAt: day.endsAt,
    start: day.endsAt.toInstant().subtract({ minutes: 28 }),
  };
}

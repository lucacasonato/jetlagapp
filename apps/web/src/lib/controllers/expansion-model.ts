// What the screens show of the expansion curses that need the hider or the
// seekers to do something (03 §5.9, §5.10): the Soothsayer's prediction, the
// Gilded Inquiry's secret and the Trickster's allowance for the hider, the
// Prophet's order and the Empty Mind's picks for the cards of the deck, and the
// Long Shot's guess for the seekers. Pure: the viewer's folded state goes in,
// plain view data comes out. A seeker's state has none of the hider's secrets,
// so nothing here can show them.
import type { StreamItem } from "@jetlag/api/realtime";
import {
  activeRun,
  type CardInstance,
  exclusionsOf,
  type PlayState,
  remaining,
  type Size,
  withRun,
} from "@jetlag/rules";
import type { CardView, CurseTimer } from "@jetlag/ui";
import { ref } from "../screens.ts";
import { cardViewOf } from "./cards.ts";
import { timerOf } from "./curse-model.ts";

export interface PredictionView {
  readonly curseId: string;
  /** The question predicted for the next ask, by catalog id. */
  readonly predicted: string | undefined;
  readonly hits: number;
  readonly misses: number;
}

export interface GildedView {
  readonly curseId: string;
  /** The secret question, by catalog id. */
  readonly secret: string | undefined;
  /** The seekers asked it: the trap went off. */
  readonly triggered: boolean;
}

export interface TricksterView {
  readonly curseId: string;
  /** Questions of the window still to come. */
  readonly remaining: number;
  readonly used: boolean;
}

/** What the hider alone knows or owes because of an expansion curse. */
export interface SecretsModel {
  readonly predictions: readonly PredictionView[];
  readonly gilded: readonly GildedView[];
  readonly tricksters: readonly TricksterView[];
}

export function deriveSecrets(state: PlayState): SecretsModel {
  const run = activeRun(state);
  const out: {
    predictions: PredictionView[];
    gilded: GildedView[];
    tricksters: TricksterView[];
  } = { predictions: [], gilded: [], tricksters: [] };
  if (run === undefined) return out;
  for (const c of run.curses.instances) {
    const s = c.special;
    if (c.status !== "active" || s === null) continue;
    if (s.kind === "prediction") {
      out.predictions.push({
        curseId: c.id,
        predicted: s.predicted ?? undefined,
        hits: s.records.filter((r) => r.hit).length,
        misses: s.records.filter((r) => !r.hit).length,
      });
    } else if (s.kind === "secret_trap") {
      out.gilded.push({
        curseId: c.id,
        secret: s.secret ?? undefined,
        triggered: s.removed !== null,
      });
    } else if (s.kind === "lie_allowance") {
      out.tricksters.push({
        curseId: c.id,
        remaining: s.remaining,
        used: s.used,
      });
    }
  }
  return out;
}

/** A deck operation the hider owes, with the cards it is about. */
export type DeckObligation =
  | {
    readonly kind: "reorder";
    /** The top of the draw pile, first to be drawn first. */
    readonly cards: readonly CardView[];
  }
  | {
    readonly kind: "search";
    readonly picks: number;
    /** The draw pile, to pick from. */
    readonly cards: readonly CardView[];
  };

/** The cards an open deck event revealed to the hider. */
function revealed(
  items: readonly StreamItem[],
  runId: string,
  type: string,
  size: Size,
): CardView[] | undefined {
  const item = items.findLast((candidate) =>
    candidate.type === type && candidate.runId === runId &&
    candidate.view === "full"
  );
  const cards = (item?.data as { cards?: CardInstance[] } | undefined)?.cards;
  if (cards === undefined) return undefined;
  return cards.flatMap((card) => {
    const view = cardViewOf(card, size);
    return view === undefined ? [] : [view];
  });
}

/**
 * The Prophet's or the Empty Mind's open operation, once the hider's stream
 * has the cards it showed. Only the hider team's state has one.
 */
export function deriveObligation(
  state: PlayState,
  size: Size,
  items: readonly StreamItem[],
): DeckObligation | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const deck = run.deck;
  if (deck.reorder !== null) {
    const cards = revealed(items, run.id, "DeckReorderOpened", size);
    return cards === undefined ? undefined : { kind: "reorder", cards };
  }
  if (deck.search !== null) {
    const cards = revealed(items, run.id, "DeckSearchOpened", size);
    return cards === undefined
      ? undefined
      : { kind: "search", picks: deck.search.picks, cards };
  }
  return undefined;
}

/** The guess the seekers owe on a Long Shot. */
export interface LongShotView {
  readonly curseId: string;
  readonly timer: CurseTimer;
}

/**
 * The Long Shot whose guess window is open: it is for the seekers to guess in
 * time. A window that ran out, or a guess that was judged, closes it.
 */
export function deriveLongShot(
  state: PlayState,
  now: Temporal.Instant,
): LongShotView | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  for (const c of run.curses.instances) {
    const s = c.special;
    if (
      c.status !== "active" || s?.kind !== "long_shot" || s.outcome !== null
    ) {
      continue;
    }
    const duration = s.window.duration.add(s.extension);
    const left = remaining(
      "long_shot_window",
      { startedAt: s.window.startedAt, duration },
      now,
      withRun(exclusionsOf(state.game), {
        moveWindows: [],
        overdueQuestions: [],
      }),
    );
    if (left.total("second") <= 0) return undefined;
    return {
      curseId: c.id,
      timer: timerOf(
        state,
        `${c.id}-guess`,
        "curse",
        ref("game.longShot.timer"),
        { startedAt: s.window.startedAt, duration },
        "long_shot_window",
        now,
      ),
    };
  }
  return undefined;
}

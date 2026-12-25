// Folding redacted stream items (05 §4.5, 01 §9).
//
// A viewer outside an event's audience gets a redacted copy of it: the fields
// the visibility rule picks, and nothing else. The rules' `evolve` is written
// for the full payload, so a redacted item cannot go through it as it is (the
// shuffle has no `order`, a correction no `targetSeqs`). This file says, for
// each event type that can arrive redacted, what the viewer's state learns
// from the redacted copy. The state never holds more than the viewer was sent:
//
//   - A deck whose cards the viewer cannot see is a list of hidden cards
//     (`HIDDEN_CARD_DEF`). Only the length means anything: the draw pile's
//     size at the shuffle, a hand's size after an event that states it.
//   - Fields that are not sent are never invented. An event whose redacted
//     copy cannot make a complete record (a zone without its center, a score
//     without the hand bonus) leaves that record out.
//
// An item whose type has no entry here is skipped, not folded. A test checks
// that every rule with a redaction has an entry.
import type {
  CardId,
  CardInstance,
  PlayEvent,
  PlayState,
  RunRecord,
} from "@jetlag/rules";

/** The def id of a card the viewer is not allowed to see. Not in the catalog. */
export const HIDDEN_CARD_DEF = "hidden";

export const isHiddenCard = (card: CardInstance): boolean =>
  card.defId === HIDDEN_CARD_DEF;

/** A redacted item as a rules event: the payload is what the viewer was sent. */
type Evolve = (state: PlayState, event: PlayEvent) => PlayState;
type Folder = (state: PlayState, event: PlayEvent, evolve: Evolve) => PlayState;

/** `count` hidden cards, numbered from `from` so the ids stay unique in a list. */
function hiddenCards(count: number, tag: string, from = 0): CardInstance[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({
    id: `hidden:${tag}:${from + i + 1}` as CardId,
    defId: HIDDEN_CARD_DEF,
  }));
}

const payloadOf = (event: PlayEvent): Record<string, unknown> => {
  const p: unknown = event.payload;
  return typeof p === "object" && p !== null
    ? p as Record<string, unknown>
    : {};
};

/** A count the redacted copy states, or `undefined` if it is not there. */
function countOf(event: PlayEvent, key: string): number | undefined {
  const n = payloadOf(event)[key];
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : undefined;
}

const withPayload = (event: PlayEvent, extra: object): PlayEvent =>
  ({ ...event, payload: { ...payloadOf(event), ...extra } }) as PlayEvent;

function updateRun(
  state: PlayState,
  event: PlayEvent,
  f: (run: RunRecord) => RunRecord,
): PlayState {
  if (event.runId === undefined) return state;
  return {
    ...state,
    runs: state.runs.map((r) => r.id === event.runId ? f(r) : r),
  };
}

/** Runs an update on the run's deck. */
function updateDeck(
  state: PlayState,
  event: PlayEvent,
  f: (deck: RunRecord["deck"]) => RunRecord["deck"],
): PlayState {
  return updateRun(state, event, (r) => ({ ...r, deck: f(r.deck) }));
}

/** A redacted copy that still has everything `evolve` reads. */
const asSent: Folder = (state, event, evolve) => evolve(state, event);

/** A redacted copy that states the hand's size after the event. */
const handSize: Folder = (state, event) => {
  const n = countOf(event, "handSize");
  if (n === undefined) return state;
  return updateDeck(
    state,
    event,
    (d) => ({ ...d, hand: hiddenCards(n, "hand") }),
  );
};

const FOLDERS: Readonly<Record<string, Folder>> = {
  // -- deck: sizes only ------------------------------------------------------
  DeckShuffled: (state, event) => {
    const n = countOf(event, "drawPileSize");
    if (n === undefined) return state;
    return updateDeck(state, event, (d) => ({
      ...d,
      drawPile: hiddenCards(n, "draw"),
    }));
  },
  // The discard pile joins the draw pile in an order nobody here knows. What
  // the viewer knows of the discarded cards, it keeps knowing.
  DiscardPileReshuffled: (state, event) =>
    updateDeck(state, event, (d) => ({
      ...d,
      drawPile: [...d.drawPile, ...d.discardPile],
      discardPile: [],
      reshuffles: d.reshuffles + 1,
    })),
  // The cards stay the same, the order is unknown. A pile only has an order
  // for the rules, so the list is left as it is and `evolveHeld` fixes the top.
  DrawPileReshuffled: (state, event) =>
    updateDeck(state, event, (d) => ({ ...d, reshuffles: d.reshuffles + 1 })),
  CardsRemovedFromRun: (state, event) => {
    const n = countOf(event, "count");
    if (n === undefined) return state;
    return updateDeck(state, event, (d) => ({
      ...d,
      removedFromRun: [
        ...d.removedFromRun,
        ...hiddenCards(n, "removed", d.removedFromRun.length),
      ],
    }));
  },
  DeckSearched: handSize,
  DrawOfferResolved: handSize,
  CardsDrawnDirect: handSize,
  CardsDiscarded: handSize,

  // -- questions and curses: the copy has what `evolve` reads ----------------
  QuestionVetoed: asSent,
  QuestionRandomized: asSent,
  QuestionRewardEarned: asSent,
  CurseRewardForfeitUsed: asSent,
  LongShotResolved: asSent,

  // The card and the fix are the hider team's: the viewer has neither.
  RandomizeRollRequested: (state, event, evolve) =>
    evolve(state, withPayload(event, { cardId: "hidden", hiderFix: null })),
  RandomizeRadiusRequested: (state, event, evolve) =>
    evolve(state, withPayload(event, { cardId: "hidden", hiderFix: null })),

  // -- run ------------------------------------------------------------------
  // The zone itself (station, center, radius) is not sent. A zone record
  // without them would not be a zone, so only the effect on the run stays.
  ZoneChanged: (state, event) =>
    payloadOf(event)["cause"] === "move"
      ? updateRun(state, event, (r) => ({ ...r, moveStationDue: false }))
      : state,
  // The score is not complete without the hand bonus, so the run is scored
  // and its score stays unknown here until a full or revealed copy arrives.
  RunScored: (state, event) => {
    const version = countOf(event, "version");
    return updateRun(state, event, (r) => ({
      ...r,
      phase: "scored",
      scoring: {
        ...r.scoring,
        scoreVersion: version ?? r.scoring.scoreVersion,
      },
    }));
  },

  // -- corrections ----------------------------------------------------------
  // A hider-team correction is a bare notice for everyone else: no kind, no
  // proposer, nothing to make a ledger record from. A public one has them all
  // but the target seqs.
  CorrectionProposed: (state, event, evolve) =>
    typeof payloadOf(event)["proposedBy"] === "string"
      ? evolve(state, withPayload(event, { targetSeqs: [] }))
      : state,
  // The targets are not sent, so nothing is marked superseded here.
  CorrectionApplied: (state, event, evolve) =>
    evolve(state, withPayload(event, { targetSeqs: [] })),
};

/** The event types whose redacted copies this file knows how to fold. */
export const REDACTED_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(FOLDERS),
);

/** `cards` without its first `count` hidden cards. */
function withoutHidden(
  cards: readonly CardInstance[],
  count: number,
): CardInstance[] {
  let left = count;
  return cards.filter((c) => {
    if (left > 0 && isHiddenCard(c)) {
      left--;
      return false;
    }
    return true;
  });
}

/**
 * Puts `cards` on top of the run's draw pile in the given order. A card the
 * pile already holds moves up; a card it does not (the pile is hidden cards)
 * takes the place of one hidden card, so the pile's size stays right.
 */
function putOnTop(
  deck: RunRecord["deck"],
  cards: readonly CardInstance[],
): RunRecord["deck"] {
  const ids = new Set(cards.map((c) => c.id));
  const rest = deck.drawPile.filter((c) => !ids.has(c.id));
  const unplaced = cards.length - (deck.drawPile.length - rest.length);
  return { ...deck, drawPile: [...cards, ...withoutHidden(rest, unplaced)] };
}

/** The cards a full event states about the draw pile. */
const PILE_EVENTS: Readonly<Record<string, string>> = {
  DrawOfferCreated: "revealed",
  CardsDrawnDirect: "cards",
  DeckReorderOpened: "cards",
  // Empty Mind: the hider sees the whole pile, sorted by id.
  DeckSearchOpened: "cards",
};

/**
 * Cards leave the run. The ones the viewer does not hold anywhere came out of
 * the hidden part of the draw pile: the pile shrinks by as many hidden cards,
 * and the removed cards are known by id only.
 */
function evolveRemoved(
  state: PlayState,
  event: PlayEvent,
  evolve: Evolve,
): PlayState {
  const sent = payloadOf(event)["cardIds"];
  const asked = Array.isArray(sent) ? sent as CardId[] : [];
  let unknown: CardInstance[] = [];
  const next = updateDeck(state, event, (d) => {
    if (!d.drawPile.some(isHiddenCard)) return d;
    const held = new Set([...d.drawPile, ...d.discardPile].map((c) => c.id));
    unknown = asked.filter((id) => !held.has(id)).map((id) => ({
      id,
      defId: HIDDEN_CARD_DEF,
    }));
    return { ...d, drawPile: withoutHidden(d.drawPile, unknown.length) };
  });
  return updateDeck(evolve(next, event), event, (d) => ({
    ...d,
    removedFromRun: [...d.removedFromRun, ...unknown],
  }));
}

/**
 * Folds a full or revealed item. A viewer whose draw pile has hidden cards (a
 * redacted shuffle) learns cards when an event shows them: the ones drawn or
 * reordered, or the whole pile of a search. Those are put where the rules'
 * `evolve` will look for them, so it removes or picks the right ones. A pile
 * that is fully known goes through `evolve` untouched.
 */
export function evolveHeld(
  state: PlayState,
  event: PlayEvent,
  evolve: Evolve,
): PlayState {
  if (event.type === "CardsRemovedFromRun") {
    return evolveRemoved(state, event, evolve);
  }
  const key = Object.hasOwn(PILE_EVENTS, event.type)
    ? PILE_EVENTS[event.type]!
    : undefined;
  const cards = key === undefined ? undefined : payloadOf(event)[key];
  if (!Array.isArray(cards)) return evolve(state, event);
  const learned = updateDeck(
    state,
    event,
    (d) => d.drawPile.some(isHiddenCard) ? putOnTop(d, cards) : d,
  );
  return evolve(learned, event);
}

/**
 * Folds a redacted copy of `event` into `state`. `evolve` is the rules'
 * `evolve`. A type without an entry changes nothing.
 */
export function evolveRedacted(
  state: PlayState,
  event: PlayEvent,
  evolve: Evolve,
): PlayState {
  return Object.hasOwn(FOLDERS, event.type)
    ? FOLDERS[event.type]!(state, event, evolve)
    : state;
}

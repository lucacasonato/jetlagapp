// Glue between the play machine and the deck and scoring modules (RULES-07).
//
// The play machine routes the deck and settlement intents and events here. It
// also asks for the shuffle at the start of each run, and for the score when
// a run is scored. Keeping it in one file keeps `machine.ts` small.
import { cardDef } from "../catalog/all-cards.ts";
import { type DeckConfig, expandDeck } from "../catalog/deck-builder.ts";
import {
  decideDeck,
  decideDeckTick,
  deckDeadline,
  deckDraft,
  type DeckEnv,
  evolveDeck,
  settleDeck,
} from "../deck/machine.ts";
import {
  type CardId,
  type CardInstance,
  DECK_INTENT_TYPES,
  DECK_SYSTEM_INTENTS,
  type DeckEvent,
  type DeckIntent,
  deckVisibility,
  handOverflow,
} from "../deck/state.ts";
import {
  accept,
  type ClockTick,
  type Deadline,
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  reject,
  type Rejection,
} from "../harness.ts";
import { gateGameIntent } from "../game/machine.ts";
import { member, type RosterMember, sideOf } from "../game/state.ts";
import type { Rng } from "../rng.ts";
import {
  type BonusAward,
  bonusValue,
  computeRunScore,
  isDuplicate,
  resolveDuplicates,
  type RunScore,
  seventhSealTotal,
} from "../score/score.ts";
import {
  evolveScoring,
  SCORE_DISPUTE_WINDOW,
  SCORING_INTENT_TYPES,
  type ScoringEvent,
  type ScoringIntent,
  scoringVisibility,
  SETTLEMENT_RESOLVE_WINDOW,
} from "../score/settlement.ts";
import {
  rankTeams,
  type RunResult,
  type Standings,
} from "../score/standings.ts";
import { createVisibility } from "../visibility.ts";
import {
  activeRun,
  type PlayEvent,
  type PlayState,
  type RunId,
  type RunRecord,
} from "./state.ts";

type Draft = EventDraft<PlayEvent>;

/** What the deck needs from the server and the map. */
export interface CardsPort {
  /** The game's seeded RNG; every shuffle derives from it (01 §8.4). */
  rng: Rng;
  /** The deck config, frozen when the game started (01 §5.6). */
  deck: DeckConfig;
  /** A curse cannot be cast now (curse lock, 01 §5.4). */
  curseLocked(state: PlayState): boolean;
  /**
   * Local and test stacks only: the deck is not shuffled, so the first card of
   * the config is on top. A browser suite then knows what a draw shows.
   */
  listedOrder?: boolean;
}

export const CARD_EVENT_TYPES: ReadonlySet<string> = new Set([
  ...Object.keys(deckVisibility),
  ...Object.keys(scoringVisibility),
]);

export const CARD_INTENT_TYPES: ReadonlySet<string> = new Set([
  ...DECK_INTENT_TYPES,
  ...SCORING_INTENT_TYPES,
]);

const cmp = Temporal.Instant.compare;
const scoringVis = createVisibility<ScoringEvent>(scoringVisibility);

const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);

// ---------------------------------------------------------------------------
// Evolve

export function evolveCards(state: PlayState, event: PlayEvent): PlayState {
  const id = event.runId;
  const isDeck = Object.hasOwn(deckVisibility, event.type);
  return {
    ...state,
    runs: state.runs.map((r) =>
      r.id !== id
        ? r
        : isDeck
        ? { ...r, deck: evolveDeck(r.deck, event as DeckEvent) }
        : { ...r, scoring: evolveScoring(r.scoring, event as ScoringEvent) }
    ),
  };
}

// ---------------------------------------------------------------------------
// Run start

/** A fresh shuffled deck for a run (01 §5.6). Shuffle `deck/<run>`, counter 0. */
export function shuffleDraft(port: CardsPort, runId: RunId): Draft {
  const cards: CardInstance[] = expandDeck(port.deck).map((defId, i) => ({
    id: `${runId}:card-${i + 1}` as CardId,
    defId,
  }));
  const order = port.listedOrder === true
    ? cards
    : port.rng.stream(`deck/${runId}`, 0).shuffle(cards);
  return deckDraft(runId, "DeckShuffled", { order }) as Draft;
}

// ---------------------------------------------------------------------------
// Intents

const IN_PLAY: ReadonlySet<RunRecord["phase"]> = new Set([
  "seeking",
  "found_pending",
  "settlement",
]);

const isCardsRejection = (v: RosterMember | Rejection): v is Rejection =>
  "code" in v;

function hiderPlayer(
  state: PlayState,
  run: RunRecord,
  actor: DecideContext["actor"],
): RosterMember | Rejection {
  const who = member(state.game, actor);
  if (
    who === undefined || who.role !== "player" || who.teamId === null ||
    state.game.leftMembers.includes(who.id)
  ) {
    return { code: "error.not_a_player" };
  }
  if (who.teamId !== run.hiderTeamId) return { code: "error.not_hider_team" };
  return who;
}

export function decideCards(
  state: PlayState,
  intent: DeckIntent | ScoringIntent,
  ctx: DecideContext,
  port: CardsPort | undefined,
): Decision<PlayEvent> {
  const system = ctx.actor === "system";
  const systemOnly = DECK_SYSTEM_INTENTS.has(intent.type) ||
    intent.type === "RegisterWatch" || intent.type === "AwardBonus";
  if (systemOnly && !system) return no("error.system_only");
  // Where a discarded card goes is for the curse machine to say.
  if (
    !system && intent.type === "DiscardCards" &&
    (intent.payload.reason !== undefined || intent.payload.to !== undefined)
  ) {
    return no("error.system_only");
  }
  if (!system) {
    const gate = gateGameIntent(state.game);
    if (gate !== null) return no(gate.code, gate.params);
  }
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");

  if (intent.type === "OutageGrace") {
    return decideOutage(state, run, intent, ctx, port);
  }

  if (DECK_INTENT_TYPES.has(intent.type)) {
    if (port === undefined) return no("error.cards_unavailable");
    if (!IN_PLAY.has(run.phase)) {
      return no("error.run_not_in_progress");
    }
    if (!system) {
      const who = hiderPlayer(state, run, ctx.actor);
      if (isCardsRejection(who)) return no(who.code);
    }
    const env = envOf(state, run, port);
    const d = decideDeck(run.deck, intent as DeckIntent, ctx.now, env);
    return d.ok ? accept<PlayEvent>(...(d.events as Draft[])) : d;
  }
  return decideScoring(state, run, intent as ScoringIntent, ctx);
}

function envOf(
  state: PlayState,
  run: RunRecord,
  port: CardsPort,
): DeckEnv {
  return {
    runId: run.id,
    rng: port.rng,
    castBlocked: () => port.curseLocked(state),
  };
}

/**
 * Outage grace (PLAN R15): the open pick window and the settlement window
 * grow by the outage. A settlement that began during the outage only gets
 * the part after it began.
 */
function decideOutage(
  state: PlayState,
  run: RunRecord,
  intent: Extract<DeckIntent, { type: "OutageGrace" }>,
  ctx: DecideContext,
  port: CardsPort | undefined,
): Decision<PlayEvent> {
  const out: Draft[] = [];
  if (port !== undefined) {
    const d = decideDeck(run.deck, intent, ctx.now, envOf(state, run, port));
    if (!d.ok) return d;
    out.push(...(d.events as Draft[]));
  }
  const { from, to } = intent.payload;
  if (run.phase === "settlement" && run.endedAt !== null) {
    const since = cmp(from, run.endedAt) > 0 ? from : run.endedAt;
    if (cmp(to, since) > 0) {
      out.push(sdraft(run.id, "SettlementWindowExtended", {
        from,
        to,
        extendBy: since.until(to),
      }));
    }
  }
  return accept<PlayEvent>(...out);
}

const sdraft = <T extends ScoringEvent["type"]>(
  runId: RunId,
  type: T,
  payload: Extract<ScoringEvent, { type: T }>["payload"],
): Draft =>
  ({
    type,
    runId,
    payload,
    visibility: scoringVis.visibilityOf(type, payload as never),
  }) as unknown as Draft;

function decideScoring(
  state: PlayState,
  run: RunRecord,
  intent: ScoringIntent,
  ctx: DecideContext,
): Decision<PlayEvent> {
  const sc = run.scoring;
  switch (intent.type) {
    case "RegisterWatch": {
      if (!IN_PLAY.has(run.phase)) return no("error.run_not_in_progress");
      if (sc.watches.some((w) => w.id === intent.payload.watchId)) {
        return no("error.watch_exists");
      }
      return accept<PlayEvent>(
        sdraft(run.id, "WatchRegistered", intent.payload),
      );
    }

    case "AwardBonus": {
      if (!IN_PLAY.has(run.phase)) return no("error.run_not_in_progress");
      return accept<PlayEvent>(sdraft(run.id, "BonusAwarded", {
        awardId: `award-${sc.awards.length + 1}` as Id<"BonusAward">,
        source: intent.payload.source,
        amount: intent.payload.amount,
      }));
    }

    case "AnswerSettlementPrompt": {
      // The curse machine answers a watch mid-run when a failure is reported.
      if (run.phase !== "settlement" && ctx.actor !== "system") {
        return no("error.run_not_in_settlement");
      }
      const watch = sc.watches.find((w) => w.id === intent.payload.watchId);
      if (watch === undefined) return no("error.unknown_watch");
      if (watch.answer !== null) return no("error.watch_answered");
      if (ctx.actor !== "system") {
        const who = member(state.game, ctx.actor);
        if (
          who === undefined || who.role !== "player" || who.teamId === null ||
          state.game.leftMembers.includes(who.id)
        ) {
          return no("error.not_a_player");
        }
        // The hider side may only report a failure (01 §7.2).
        if (
          sideOf(state.game, who) === "hider_team" && !intent.payload.failed
        ) {
          return no("error.hider_cannot_confirm");
        }
      }
      const out: Draft[] = [sdraft(run.id, "SettlementPromptAnswered", {
        watchId: watch.id,
        failed: intent.payload.failed,
        answeredBy: ctx.actor,
      })];
      if (intent.payload.failed) {
        out.push(sdraft(run.id, "BonusAwarded", {
          awardId: `award-${sc.awards.length + 1}` as Id<"BonusAward">,
          source: {
            kind: "curse_penalty",
            defId: watch.defId,
            failure: watch.failure,
          },
          amount: watch.award,
        }));
      }
      return accept<PlayEvent>(...out);
    }

    case "AssignDuplicate": {
      if (run.phase !== "settlement") return no("error.run_not_in_settlement");
      const who = hiderPlayer(state, run, ctx.actor);
      if (isCardsRejection(who)) return no(who.code);
      const { duplicateCardId, copiesCardId } = intent.payload;
      const dup = run.deck.hand.find((c) => c.id === duplicateCardId);
      if (dup === undefined || !isDuplicate(cardDef(dup.defId))) {
        return no("error.not_a_duplicate");
      }
      const target = run.deck.hand.find((c) => c.id === copiesCardId);
      const kind = target === undefined
        ? undefined
        : cardDef(target.defId)?.kind;
      if (kind !== "time_bonus" && kind !== "time_bonus_pct") {
        return no("error.not_a_time_bonus");
      }
      return accept<PlayEvent>(
        sdraft(run.id, "DuplicateAssigned", intent.payload),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Timers

/** A pick window ran out. Ticks for other deadlines do nothing here. */
export function tickCards(
  state: PlayState,
  tick: ClockTick,
  ctx: DecideContext,
  port: CardsPort | undefined,
): Draft[] {
  const out: Draft[] = [];
  const run = activeRun(state);
  if (run !== undefined && port !== undefined) {
    const env = envOf(state, run, port);
    out.push(
      ...(decideDeckTick(run.deck, tick.at, ctx.now, env) as Draft[]),
    );
  }
  for (const r of state.runs) {
    const at = finalizeAt(r);
    if (at !== null && Temporal.Instant.compare(at, tick.at) <= 0) {
      out.push(
        sdraft(r.id, "RunScoreFinalized", { version: r.scoring.scoreVersion }),
      );
    }
  }
  return out;
}

function finalizeAt(run: RunRecord): Temporal.Instant | null {
  const score = run.scoring.score;
  return score === null || score.finalizedAt !== null
    ? null
    : score.computedAt.add(SCORE_DISPUTE_WINDOW);
}

export function cardsDeadlines(state: PlayState): Deadline[] {
  const out: Deadline[] = [];
  const run = activeRun(state);
  const pick = run === undefined ? undefined : deckDeadline(run.deck);
  if (pick !== undefined) out.push(pick);
  for (const r of state.runs) {
    const at = finalizeAt(r);
    if (at !== null) out.push({ at, kind: "score_finalize" });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scoring

/** Why the run cannot be scored yet, or `null` (01 §6.2, §7.2). */
export function settlementBlock(run: RunRecord): Rejection | null {
  const open = run.scoring.watches.filter((w) => w.answer === null).length;
  if (open > 0) {
    return { code: "error.settlement_watches_open", params: { open } };
  }
  if (run.deck.offer !== null) {
    return { code: "error.settlement_draw_offer_open" };
  }
  if (handOverflow(run.deck) > 0) {
    return { code: "error.settlement_hand_over_limit" };
  }
  return null;
}

/** The score of a run in settlement, from `hiderClock` at its end. */
export function scoreOfRun(
  state: PlayState,
  run: RunRecord,
  hiderClock: Temporal.Duration,
  now: Temporal.Instant,
): RunScore {
  return computeRunScore({
    size: state.settings.size,
    hiderClock,
    awards: run.scoring.awards as readonly BonusAward[],
    hand: run.deck.hand,
    assignments: run.scoring.assignments,
    tinyHomeCasts: run.zones.filter((z) => z.cause === "tiny_home").length,
    computedAt: now,
  });
}

/**
 * What each run is worth to the team that hid (01 §7.3). A run that never
 * reached seeking counts as `PT0S`; a void run is left out.
 */
export function runResults(state: PlayState): RunResult[] {
  const out: RunResult[] = [];
  for (const run of state.runs) {
    if (run.scoring.score !== null) {
      out.push({ teamId: run.hiderTeamId, total: run.scoring.score.total });
    } else if (run.abortReason === "did_not_hide") {
      out.push({
        teamId: run.hiderTeamId,
        total: Temporal.Duration.from("PT0S"),
      });
    }
  }
  return out;
}

/** Standings of the hiding teams so far (01 §7.3). */
export function standingsOf(state: PlayState): Standings {
  return rankTeams(state.game.hidingOrder, runResults(state));
}

// ---------------------------------------------------------------------------
// Settlement timeout

/** The settlement timer: game clock from the start of settlement. */
export function settlementTimer(
  run: RunRecord,
): { startedAt: Temporal.Instant; duration: Temporal.Duration } {
  return {
    startedAt: run.endedAt!,
    duration: SETTLEMENT_RESOLVE_WINDOW.add(run.scoring.settlementExtra),
  };
}

/** A Duplicate in hand has no choice yet and a time bonus is there to copy. */
function unassignedDuplicate(run: RunRecord): boolean {
  const hand = run.deck.hand;
  const hasBonus = hand.some((c) => {
    const kind = cardDef(c.defId)?.kind;
    return kind === "time_bonus" || kind === "time_bonus_pct";
  });
  return hasBonus && hand.some((c) =>
    isDuplicate(cardDef(c.defId)) &&
    !run.scoring.assignments.some((a) => a.duplicateCardId === c.id)
  );
}

/**
 * Something is still open that the hider has to resolve in settlement: a
 * draw offer, a hand over the limit or a Duplicate without a choice.
 */
export function settlementPending(run: RunRecord): boolean {
  return run.phase === "settlement" &&
    (run.deck.offer !== null || handOverflow(run.deck) > 0 ||
      unassignedDuplicate(run));
}

/**
 * The hider's settlement time ran out: resolve the offer, the overflow and the
 * Duplicates. Every event is by the system.
 */
export function settlementAutoDrafts(
  state: PlayState,
  run: RunRecord,
  hiderClock: Temporal.Duration,
  now: Temporal.Instant,
  port: CardsPort | undefined,
): Draft[] {
  const size = state.settings.size;
  const base = hiderClock.add(seventhSealTotal(run.scoring.awards));
  let deck = run.deck;
  const out: Draft[] = [];
  if (port !== undefined) {
    const settled = settleDeck(
      deck,
      now,
      envOf(state, run, port),
      (card) => {
        const def = cardDef(card.defId);
        return def === undefined ? null : bonusValue(def, size, base);
      },
    );
    out.push(...(settled.drafts as Draft[]));
    deck = settled.state;
  }
  for (
    const c of resolveDuplicates(deck.hand, size, base, run.scoring.assignments)
  ) {
    if (
      c.copiesCardId === null ||
      run.scoring.assignments.some((a) =>
        a.duplicateCardId === c.duplicateCardId
      )
    ) continue;
    out.push({
      ...sdraft(run.id, "DuplicateAssigned", {
        duplicateCardId: c.duplicateCardId,
        copiesCardId: c.copiesCardId,
      }),
      actor: "system",
    } as Draft);
  }
  return out;
}

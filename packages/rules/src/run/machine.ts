// The play machine: the game lifecycle (RULES-04) plus the runs (01 §2.4,
// §3.3, §3.9). It wraps `gameMachine` and adds the run events and intents.
//
// Rotation is driven from here: when a run ends, the machine asks the game
// machine for `AssignHiderTeam` and the next planning phase, or for
// `CompleteGame` after the last run.
import {
  BETWEEN_RUN_PLANNING_MAX,
  HIDING_PERIOD,
  HIDING_ZONE_RADIUS,
} from "../constants.ts";
import { clampNonNegative, ZERO } from "@jetlag/time";
import { cardDef } from "../catalog/all-cards.ts";
import { forSize, type Length, lengthIn } from "../units.ts";
import {
  accept,
  type ClockTick,
  type Deadline,
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  type Machine,
  reject,
  type Rejection,
} from "../harness.ts";
import { createVisibility } from "../visibility.ts";
import { emptyDeck } from "../deck/state.ts";
import {
  curseAfterQuestion,
  curseDeadlines,
  type CurseEnv,
  curseOutageGrace,
  decideCurse,
  decideDuplicateCurse,
  tickCurses,
} from "../curses/machine.ts";
import { composeHooks, curseHooks } from "../curses/hooks.ts";
import type { CursePorts } from "../curses/ports.ts";
import { curseLocked } from "../curses/rules.ts";
import {
  CURSE_EVENT_TYPES,
  CURSE_INTENT_TYPES,
  type CurseEvent,
  type CurseIntent,
  emptyCurses,
  evolveCurses,
} from "../curses/state.ts";
import {
  clockAdjustmentOf,
  CORRECTION_EVENT_TYPES,
  CORRECTION_INTENT_TYPES,
  type CorrectionEvent,
  type CorrectionIntent,
  evolveCorrections,
} from "../corrections/state.ts";
import {
  type CorrectionEnv,
  decideCorrection,
  disputeFollowUps,
} from "../corrections/machine.ts";
import { emptyScoring } from "../score/settlement.ts";
import { decideFeed } from "../feed/engine.ts";
import {
  evolveFeedState,
  FEED_EVENT_TYPES,
  FEED_INTENT_TYPES,
  type FeedEvent,
  type FeedIntent,
} from "../feed/state.ts";
import {
  CARD_EVENT_TYPES,
  CARD_INTENT_TYPES,
  cardsDeadlines,
  type CardsPort,
  decideCards,
  evolveCards,
  scoreOfRun,
  settlementAutoDrafts,
  settlementBlock,
  settlementPending,
  settlementTimer,
  shuffleDraft,
  tickCards,
} from "./cards.ts";
import {
  type ClockTimer,
  elapsed,
  hiderClock,
  projectedEndAt,
  type TimerKind,
  withRun,
} from "../game/clocks.ts";
import { gameMachine, gateGameIntent } from "../game/machine.ts";
import {
  clockStateOf,
  exclusionsOf,
  type GameIntent,
  type GameLifecycleEvent,
  gameLifecycleVisibility,
  type GameState,
  member,
  type RosterMember,
  sideOf,
} from "../game/state.ts";
import {
  CLAIM_AUTO_CONFIRM,
  DECLARE_STATION_GRACE,
  END_GAME_DEBOUNCE,
  HIDING_SPOT_CORRECTION_METERS,
  STATION_AUDIT_DISTANCE_METERS,
  STATION_WARN_DISTANCE_METERS,
} from "./constants.ts";
import {
  activeRun,
  currentRun,
  currentZone,
  type GeoPoint,
  openMoveWindow,
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  RUN_INTENT_TYPES,
  type RunEvent,
  type RunEventType,
  type RunId,
  type RunIntent,
  type RunRecord,
  runVisibility,
  type StationId,
  stationObligation,
  type ZoneVersion,
} from "./state.ts";
import {
  cancelOpenQuestions,
  decideQuestionIntent,
  dueQuestionDrafts,
  evolveQuestionEvent,
  questionDeadlines,
  questionOutageGrace,
} from "../questions/engine.ts";
import type { QuestionPorts } from "../questions/ports.ts";
import {
  decidePowerupIntent,
  declareMoveStation,
  endRunPowerups,
  evolvePowerupEvent,
  moveEndsAt,
  powerupDraft,
} from "../powerups/engine.ts";
import type { TimeTrapPort } from "../powerups/ports.ts";
import {
  POWERUP_EVENT_TYPES,
  POWERUP_INTENT_TYPES,
  type PowerupEvent,
  type PowerupIntent,
} from "../powerups/state.ts";
import {
  QUESTION_INTENT_TYPES,
  type QuestionEvent,
  type QuestionIntent,
  questionVisibility,
} from "../questions/state.ts";

const cmp = Temporal.Instant.compare;

export type PlayMachine = Machine<PlayState, PlayIntent, PlayEvent>;

/** What the run lifecycle needs from the referee map. */
export interface StationPort {
  /**
   * The icon point of an official hiding station, or `null` when the id is
   * not one (01 §8.2 DeclareStation).
   */
  center(id: StationId): GeoPoint | null;
  distanceMeters(a: GeoPoint, b: GeoPoint): number;
}

const GAME_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(gameLifecycleVisibility),
);

const QUESTION_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(questionVisibility),
);

const runVis = createVisibility<RunEvent>(runVisibility);

type Draft = EventDraft<PlayEvent>;

function rdraft<T extends RunEventType>(
  runId: RunId,
  type: T,
  payload: Extract<RunEvent, { type: T }>["payload"],
): Draft {
  return {
    type,
    runId,
    payload,
    visibility: runVis.visibilityOf(type, payload as never),
  } as unknown as Draft;
}

const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);

/** Events the machine causes itself, not the intent's actor. */
const bySystem = (d: Draft): Draft => ({ ...d, actor: "system" }) as Draft;

// ---------------------------------------------------------------------------
// Time

/**
 * The deadline of a game-clock timer, or `null` while the game clock is
 * stopped. The deadline is when the timer would end if nothing changed after
 * the last pause or rest ended.
 */
function gameClockDeadline(
  kind: TimerKind,
  timer: ClockTimer,
  game: GameState,
): Temporal.Instant | null {
  if (game.status !== "in_progress" || clockStateOf(game) !== "active") {
    return null;
  }
  const ex = exclusionsOf(game);
  let from = timer.startedAt;
  for (const i of [...ex.game_pause, ...ex.rest_period]) {
    if (i.end !== null && cmp(i.end, from) > 0) from = i.end;
  }
  return projectedEndAt(kind, timer, from, ex);
}

const METERS_PER_UNIT: Record<Length["unit"], number> = {
  in: 0.0254,
  ft: 0.3048,
  mi: 1609.344,
  cm: 0.01,
  m: 1,
  km: 1000,
};

/** A printed length in meters. */
function lengthMeters(l: Length): number {
  return l.value * METERS_PER_UNIT[l.unit];
}

function planningTimer(run: RunRecord): ClockTimer {
  return {
    startedAt: run.planningStartedAt,
    duration: BETWEEN_RUN_PLANNING_MAX,
  };
}

function hidingTimer(run: RunRecord): ClockTimer {
  return {
    startedAt: run.hidingPeriodStartedAt!,
    duration: run.hidingPeriod!,
  };
}

function claimTimer(run: RunRecord): ClockTimer {
  return {
    startedAt: run.claim!.at,
    duration: CLAIM_AUTO_CONFIRM.add(run.claim!.graceExtension),
  };
}

interface RunDeadline extends Deadline {
  kind:
    | "planning_end"
    | "hiding_period_end"
    | "claim_auto_confirm"
    | "settlement_auto"
    | "move_end";
}

function runDeadline(state: PlayState): RunDeadline | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  let at: Temporal.Instant | null = null;
  let kind: RunDeadline["kind"];
  switch (run.phase) {
    case "planning":
      kind = "planning_end";
      if (state.settings.planningAutoStart) {
        at = gameClockDeadline("planning", planningTimer(run), state.game);
      }
      break;
    case "hiding_period":
      kind = "hiding_period_end";
      at = gameClockDeadline("hiding_period", hidingTimer(run), state.game);
      break;
    case "seeking":
      // The only run timer while seeking is the Move window (01 §2.7).
      kind = "move_end";
      at = moveEndsAt(state, run) ?? null;
      break;
    case "found_pending":
      kind = "claim_auto_confirm";
      at = gameClockDeadline(
        "claim_auto_confirm",
        claimTimer(run),
        state.game,
      );
      break;
    case "settlement": {
      // The hider's time to resolve what is open runs out (01 §7.2).
      if (!settlementPending(run)) return undefined;
      kind = "settlement_auto";
      const timer = settlementTimer(run);
      at = state.game.status === "in_progress"
        ? gameClockDeadline("claim_auto_confirm", timer, state.game)
        // After the hard-out the game clock is over: wall time.
        : timer.startedAt.add(timer.duration);
      break;
    }
    default:
      return undefined;
  }
  return at === null ? undefined : { at, kind };
}

/** The hider clock of `run` at `now` (01 §3.1). `PT0S` before seeking. */
export function runHiderClock(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): Temporal.Duration {
  // An applied clock correction credits or debits the clock (01 §8.3).
  return clampNonNegative(
    hiderClock(
      { seekingStartedAt: run.seekingStartedAt, stoppedAt: run.stoppedAt },
      now,
      withRun(exclusionsOf(state.game), run.exclusions),
    ).add(clockAdjustmentOf(state, run.id)),
  );
}

/**
 * The gate every seeker question passes first (used by RULES-06): no
 * questions during planning or the hiding period (E-39), and none while the
 * hider has not declared a station, for at most `DECLARE_STATION_GRACE` of
 * game clock after seeking starts (E-1). Returns the rejection, or `null`.
 */
export function questionGate(
  state: PlayState,
  now: Temporal.Instant,
): Rejection | null {
  const game = gateGameIntent(state.game);
  if (game !== null) return game;
  const run = activeRun(state);
  if (run === undefined) return { code: "error.no_active_run" };
  if (run.phase !== "seeking") return { code: "error.run_not_seeking" };
  if (stationObligation(run)) {
    const waited = elapsed(
      "hiding_period", // the game clock: only pause and rest stop it
      run.seekingStartedAt!,
      now,
      exclusionsOf(state.game),
    );
    if (Temporal.Duration.compare(waited, DECLARE_STATION_GRACE) < 0) {
      return { code: "error.declare_station_pending" };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Evolve

function updateRun(
  state: PlayState,
  id: RunId | undefined,
  f: (r: RunRecord) => RunRecord,
): PlayState {
  return {
    ...state,
    runs: state.runs.map((r) => (r.id === id ? f(r) : r)),
  };
}

function evolveRun(state: PlayState, event: RunEvent): PlayState {
  const at = event.at;
  const id = event.runId;
  switch (event.type) {
    case "RunPlanningStarted":
      return {
        ...state,
        runs: [...state.runs, {
          id: id!,
          index: event.payload.runIndex,
          rotation: event.payload.rotation,
          hiderTeamId: event.payload.hiderTeamId,
          phase: "planning",
          startLocation: event.payload.startLocation,
          planningStartedAt: at,
          hidingPeriodStartedAt: null,
          hidingPeriod: null,
          seekingStartedAt: null,
          station: null,
          stationFarFromAnchor: null,
          stationAuditFlagged: null,
          anchor: null,
          zones: [],
          endGame: null,
          hidingSpotCorrection: null,
          claim: null,
          disputes: 0,
          stoppedAt: null,
          endedAt: null,
          endReason: null,
          abortReason: null,
          deck: emptyDeck(),
          scoring: emptyScoring(),
          // Move windows come from the powerup events (RULES-08), overdue
          // questions from the question events (RULES-06).
          exclusions: { moveWindows: [], overdueQuestions: [] },
          move: null,
          moveStationDue: false,
          randomizePending: null,
          timeTraps: [],
          questions: [],
          thermometer: null,
          curses: emptyCurses(),
        }],
      };

    case "HidingPeriodStarted":
      return updateRun(state, id, (r) => ({
        ...r,
        phase: "hiding_period",
        hidingPeriodStartedAt: at,
        hidingPeriod: event.payload.duration,
      }));

    case "HiderStationDeclared":
      return updateRun(state, id, (r) => ({
        ...r,
        station: event.payload.stationId,
        stationFarFromAnchor: event.payload.farFromAnchor,
        stationAuditFlagged: event.payload.auditFlagged,
      }));

    case "LocationAnchorChanged":
      return updateRun(state, id, (r) => ({
        ...r,
        anchor: event.payload.membershipId,
      }));

    case "HidingPeriodEnded":
      return updateRun(state, id, (r) => ({
        ...r,
        phase: "seeking",
        seekingStartedAt: at,
      }));

    case "TestHidingSkipped":
      // For the audit: the `HidingPeriodEnded` after it moves the run.
      return state;

    case "ZoneChanged":
      return updateRun(state, id, (r) => ({
        ...r,
        zones: [...r.zones, event.payload],
        moveStationDue: event.payload.cause === "move"
          ? false
          : r.moveStationDue,
      }));

    case "EndGameStarted":
      return updateRun(state, id, (r) => ({
        ...r,
        endGame: {
          startedAt: at,
          source: event.payload.source,
          hidingSpot: event.payload.hidingSpot,
        },
      }));

    case "HidingSpotCorrected":
      return updateRun(state, id, (r) => ({
        ...r,
        hidingSpotCorrection: {
          at,
          from: event.payload.from,
          to: event.payload.to,
        },
        endGame: r.endGame === null
          ? null
          : { ...r.endGame, hidingSpot: event.payload.to },
      }));

    case "ClaimDeadlineExtended":
      return updateRun(state, id, (r) => ({
        ...r,
        claim: r.claim === null ? null : {
          ...r.claim,
          graceExtension: r.claim.graceExtension.add(event.payload.extendBy),
        },
      }));

    case "EndGameDetected":
    case "EndGameAnnounced":
    case "RunRevealed":
      return state;

    case "HiderFoundClaimed":
      return updateRun(state, id, (r) => ({
        ...r,
        phase: "found_pending",
        claim: {
          claimantId: event.payload.claimantId,
          claimantSide: event.payload.claimantSide,
          at,
          graceExtension: ZERO,
        },
        stoppedAt: at,
      }));

    case "HiderFoundConfirmed":
      return updateRun(state, id, (r) =>
        cancelOpenQuestions(
          endRunPowerups({
            ...r,
            phase: "settlement",
            endedAt: at,
            endReason: event.payload.via === "hard_out" ? "hard_out" : "found",
          }, at),
          at,
        ));

    case "HiderFoundDisputed":
      // The claim is gone and the clock counts as never stopped (§2.4).
      return updateRun(state, id, (r) => ({
        ...r,
        phase: "seeking",
        claim: null,
        stoppedAt: null,
        disputes: r.disputes + 1,
      }));

    case "RunHardOutSettled":
      return updateRun(state, id, (r) =>
        cancelOpenQuestions(
          endRunPowerups({
            ...r,
            phase: "settlement",
            stoppedAt: event.payload.stoppedAt,
            endedAt: at,
            endReason: "hard_out",
          }, at),
          at,
        ));

    case "RunSniped":
      // Like a confirmed find, with the clock stopped at the photo.
      return updateRun(state, id, (r) =>
        cancelOpenQuestions(
          endRunPowerups({
            ...r,
            phase: "settlement",
            stoppedAt: event.payload.stoppedAt,
            endedAt: at,
            endReason: "sniped",
          }, at),
          at,
        ));

    case "RunScored":
      return updateRun(state, id, (r) => ({
        ...r,
        phase: "scored",
        scoring: {
          ...r.scoring,
          score: event.payload.score,
          scoreVersion: event.payload.version,
        },
      }));

    case "RunAborted":
      return updateRun(state, id, (r) =>
        cancelOpenQuestions(
          endRunPowerups({
            ...r,
            phase: "aborted",
            endedAt: at,
            endReason: "aborted",
            abortReason: event.payload.reason,
          }, at),
          at,
        ));
  }
}

function evolve(state: PlayState, event: PlayEvent): PlayState {
  if (FEED_EVENT_TYPES.has(event.type)) {
    return { ...state, feed: evolveFeedState(state.feed, event as FeedEvent) };
  }
  if (CARD_EVENT_TYPES.has(event.type)) return evolveCards(state, event);
  if (CURSE_EVENT_TYPES.has(event.type)) {
    return evolveCurses(state, event as CurseEvent);
  }
  if (CORRECTION_EVENT_TYPES.has(event.type)) {
    return evolveCorrections(state, event as CorrectionEvent);
  }
  if (GAME_EVENT_TYPES.has(event.type)) {
    return {
      ...state,
      game: gameMachine.evolve(state.game, event as GameLifecycleEvent),
    };
  }
  if (QUESTION_EVENT_TYPES.has(event.type)) {
    return evolveQuestionEvent(state, event as QuestionEvent);
  }
  if (POWERUP_EVENT_TYPES.has(event.type)) {
    return evolvePowerupEvent(state, event as PowerupEvent);
  }
  return evolveRun(state, event as RunEvent);
}

// ---------------------------------------------------------------------------
// Decide

/** Drafts so far, and the state after them, so later steps see earlier ones. */
class Acc {
  state: PlayState;
  readonly drafts: Draft[] = [];
  readonly #ctx: DecideContext;

  constructor(state: PlayState, ctx: DecideContext) {
    this.state = state;
    this.#ctx = ctx;
  }

  push(...drafts: readonly Draft[]): void {
    for (const d of drafts) {
      this.drafts.push(d);
      this.state = evolve(this.state, {
        ...d,
        seq: 0,
        gameId: "" as Id<"Game">,
        at: this.#ctx.now,
        actor: d.actor ?? this.#ctx.actor,
      } as unknown as PlayEvent);
    }
  }
}

function runIdOf(index: number): RunId {
  return `run-${index + 1}` as RunId;
}

function planningDraft(
  state: PlayState,
  index: number,
  startLocation: GeoPoint | null,
): Draft {
  const order = state.game.hidingOrder;
  return rdraft(runIdOf(index), "RunPlanningStarted", {
    runIndex: index,
    rotation: Math.floor(index / order.length),
    hiderTeamId: order[index % order.length]!,
    startLocation,
    planningLimit: state.settings.planningAutoStart
      ? BETWEEN_RUN_PLANNING_MAX
      : null,
  });
}

/** After a run ends: the next run's planning, or the end of the game. */
function rotate(
  acc: Acc,
  ctx: DecideContext,
  cards: CardsPort | undefined,
): void {
  const s = acc.state;
  if (s.game.status !== "in_progress") return;
  const total = s.game.hidingOrder.length * s.settings.rotations;
  const index = s.runs.length;
  const system = (type: "AssignHiderTeam" | "CompleteGame", payload: never) => {
    const d = gameMachine.decide(
      acc.state.game,
      { type, payload, intentId: "rotation" } as GameIntent,
      { ...ctx, actor: "system" },
    );
    if (d.ok) acc.push(...d.events.map(bySystem));
  };
  if (index >= total) {
    system("CompleteGame", {} as never);
    return;
  }
  const next = s.game.hidingOrder[index % s.game.hidingOrder.length]!;
  system("AssignHiderTeam", { teamId: next } as never);
  acc.push(
    ...planning(
      acc.state,
      index,
      currentRun(s)?.endGame?.hidingSpot ?? null,
      cards,
    ).map(bySystem),
  );
}

/** The planning event of a run and the shuffle of its deck (01 §5.6). */
function planning(
  state: PlayState,
  index: number,
  startLocation: GeoPoint | null,
  cards: CardsPort | undefined,
): Draft[] {
  return [
    planningDraft(state, index, startLocation),
    ...(cards === undefined ? [] : [shuffleDraft(cards, runIdOf(index))]),
  ];
}

function endRun(
  acc: Acc,
  runId: RunId,
  first: Draft,
): void {
  acc.push(first, rdraft(runId, "RunRevealed", {}));
}

function announce(runId: RunId, state: PlayState): Draft[] {
  return state.settings.announceEndGameToSeekers
    ? [rdraft(runId, "EndGameAnnounced", {})]
    : [];
}

const qvis = createVisibility<QuestionEvent>(questionVisibility);

/** Does the deck still owe or hold a draw for this question? */
function drawsOpen(run: RunRecord, questionId: string) {
  const open = (s: { questionId?: string }) => s.questionId === questionId;
  const { offer, queue } = run.deck;
  return (offer !== null && offer.source.kind === "question" &&
    open(offer.source)) ||
    queue.some((d) => d.source.kind === "question" && open(d.source));
}

/**
 * Rewards (01 §6.4). `fresh` are the events of this decision, already in
 * `acc.state`. An on-time answer's `QuestionRewardEarned` becomes the deck's
 * `EarnReward`; a question whose draws are all resolved (or that has none)
 * is closed.
 */
function settleRewards(
  acc: Acc,
  ctx: DecideContext,
  cards: CardsPort,
  fresh: readonly Draft[],
): void {
  const system = { ...ctx, actor: "system" } as DecideContext;
  for (const e of fresh) {
    if (e.type !== "QuestionRewardEarned") continue;
    const p = (e as unknown as QuestionEvent & { type: "QuestionRewardEarned" })
      .payload;
    const d = decideCards(
      acc.state,
      {
        type: "EarnReward",
        intentId: `reward-${p.questionId}`,
        payload: {
          questionId: p.questionId,
          category: p.category,
          repetition: p.repetition,
          answeredLate: false,
          vetoed: false,
          rewardForfeited: false,
          soothsayer: p.soothsayerFactor === 0
            ? "miss"
            : p.soothsayerFactor === 1
            ? null
            : "hit",
        },
      } as Parameters<typeof decideCards>[1],
      system,
      cards,
    );
    if (d.ok) acc.push(...(d.events as Draft[]).map(bySystem));
  }
  const run = activeRun(acc.state);
  if (run === undefined) return;
  for (const q of run.questions) {
    if (q.status !== "rewarding" || drawsOpen(run, q.id)) continue;
    const payload = { questionId: q.id };
    acc.push(bySystem({
      type: "QuestionClosed",
      runId: run.id,
      payload,
      visibility: qvis.visibilityOf("QuestionClosed", payload),
    } as unknown as Draft));
  }
}

/**
 * `ports.cards` is what the deck and scoring need (RULES-07). `ports.questions`
 * is what the questions engine needs from the geo engine and from the curses
 * (RULES-06). `ports.curses` is what casting needs: the condition port and
 * the RNG (RULES-09); with it, the curse hooks join the question hooks and
 * the curse lock joins `CardsPort.curseLocked`. Without a port, the intents
 * that need it are rejected.
 */
function createPlayMachine(
  stations: StationPort,
  ports: {
    cards?: CardsPort;
    questions?: QuestionPorts;
    curses?: CursePorts;
    timeTraps?: TimeTrapPort;
    /** The stored events, for the plans of guided corrections (RULES-13). */
    log?: () => readonly PlayEvent[];
    /**
     * Accept the testing intents (`TestSkipHiding`). On for a server that is
     * not in production (`APP_ENV`); off for everything else, so a machine
     * built without it refuses them.
     */
    testTools?: boolean;
  } = {},
): PlayMachine {
  const cards: CardsPort | undefined = ports.cards === undefined ||
      ports.curses === undefined
    ? ports.cards
    : {
      ...ports.cards,
      curseLocked: (s) => ports.cards!.curseLocked(s) || curseLocked(s),
    };
  const questions: QuestionPorts | undefined =
    ports.questions === undefined || ports.curses === undefined
      ? ports.questions
      : {
        ...ports.questions,
        hooks: composeHooks(curseHooks(ports.curses), ports.questions.hooks),
      };
  const curseEnv: CurseEnv | undefined = ports.curses === undefined
    ? undefined
    : { curses: ports.curses, cards };
  const zoneOf = (
    state: PlayState,
    run: RunRecord,
    at: Temporal.Instant,
    cause: "hiding_period_end" | "move" = "hiding_period_end",
  ): ZoneVersion | null => {
    const center = run.station === null ? null : stations.center(run.station);
    if (run.station === null || center === null) return null;
    return {
      validFrom: at,
      stationId: run.station,
      center,
      baseRadius: forSize(HIDING_ZONE_RADIUS, state.settings.size),
      // Run-scoped effects carry over to the new zone (E-29).
      radiusFactor: cause === "move" ? currentZone(run)?.radiusFactor ?? 1 : 1,
      cause,
    };
  };

  const correctionEnv: CorrectionEnv = {
    ...(ports.log === undefined ? {} : { log: ports.log }),
    centerOf: (id) => stations.center(id),
    rescore: (state, run, now) =>
      scoreOfRun(state, run, runHiderClock(state, run, now), now),
  };

  /** The found claim and curse clear disputes also open a dispute record. */
  function decide(
    state: PlayState,
    intent: PlayIntent | ClockTick,
    ctx: DecideContext,
  ): Decision<PlayEvent> {
    if (
      intent.type !== "ClockTick" && CORRECTION_INTENT_TYPES.has(intent.type)
    ) {
      return decideCorrection(
        state,
        intent as CorrectionIntent,
        ctx,
        correctionEnv,
      );
    }
    const d = decideInner(state, intent, ctx);
    if (!d.ok) return d;
    const disputes = disputeFollowUps(state, d.events as Draft[]);
    return disputes.length === 0
      ? d
      : accept<PlayEvent>(...d.events, ...disputes);
  }

  function decideInner(
    state: PlayState,
    intent: PlayIntent | ClockTick,
    ctx: DecideContext,
  ): Decision<PlayEvent> {
    if (intent.type === "ClockTick") return onTick(state, intent, ctx);
    if (intent.type === "StartGame") return startGame(state, intent, ctx);
    if (intent.type === "OutageGrace") {
      // One downtime window moves three things: the found-claim auto-confirm
      // (run machine), the open pick and settlement windows (cards) and the
      // answer deadlines (questions), all PLAN R15. They read the same state,
      // so their events combine.
      const runs = decideRun(state, intent as RunIntent, ctx);
      if (!runs.ok) return runs;
      const outage = intent.payload as {
        from: Temporal.Instant;
        to: Temporal.Instant;
      };
      const asked = questionOutageGrace(state, outage);
      const cardsDecision = decideCards(
        state,
        intent as Parameters<typeof decideCards>[1],
        ctx,
        cards,
      );
      const answers = asked.ok ? asked.events : [];
      const grace = curseOutageGrace(state, outage);
      if (!cardsDecision.ok) {
        return cardsDecision.error.code === "error.no_active_run"
          ? accept<PlayEvent>(...runs.events, ...answers)
          : cardsDecision;
      }
      return accept<PlayEvent>(
        ...runs.events,
        ...cardsDecision.events,
        ...answers,
        ...grace,
      );
    }
    if (FEED_INTENT_TYPES.has(intent.type)) {
      return decideFeed(state, intent as FeedIntent, ctx);
    }
    if (RUN_INTENT_TYPES.has(intent.type)) {
      return decideRun(state, intent as RunIntent, ctx);
    }
    if (intent.type === "PlayDuplicate" && curseEnv !== undefined) {
      // A Duplicate of a curse is a cast of that curse (E-35).
      const target = activeRun(state)?.deck.hand.find((c) =>
        c.id === intent.payload.targetCardId
      );
      if (target !== undefined && cardDef(target.defId)?.kind === "curse") {
        return decideDuplicateCurse(state, intent, ctx, curseEnv);
      }
    }
    if (POWERUP_INTENT_TYPES.has(intent.type)) {
      return decidePowerupIntent(state, intent as PowerupIntent, ctx, {
        evolve,
        stations,
        cards,
        questions,
        timeTraps: ports.timeTraps,
      });
    }
    if (CARD_INTENT_TYPES.has(intent.type)) {
      const d = decideCards(
        state,
        intent as Parameters<typeof decideCards>[1],
        ctx,
        cards,
      );
      if (!d.ok || cards === undefined) return d;
      // A resolved offer may finish the draws of a rewarded question.
      const acc = new Acc(state, ctx);
      acc.push(...(d.events as Draft[]));
      settleRewards(acc, ctx, cards, []);
      return accept<PlayEvent>(...acc.drafts);
    }
    if (CURSE_INTENT_TYPES.has(intent.type)) {
      return decideCurse(state, intent as CurseIntent, ctx, curseEnv);
    }
    if (QUESTION_INTENT_TYPES.has(intent.type)) {
      if (questions === undefined) return no("error.questions_unavailable");
      const d = decideQuestionIntent(
        state,
        intent as QuestionIntent,
        ctx,
        questions,
        questionGate(state, ctx.now),
      );
      if (!d.ok) return d;
      const followUps = curseAfterQuestion(
        state,
        intent as QuestionIntent,
        d.events as Draft[],
        ctx,
        curseEnv,
      );
      const events = [...d.events, ...followUps] as Draft[];
      if (cards === undefined || intent.type !== "SendAnswer") {
        return followUps.length === 0 ? d : accept<PlayEvent>(...events);
      }
      const acc = new Acc(state, ctx);
      acc.push(...events);
      settleRewards(acc, ctx, cards, events);
      return accept<PlayEvent>(...acc.drafts);
    }
    return gameMachine.decide(
      state.game,
      intent as GameIntent,
      ctx,
    ) as Decision<PlayEvent>;
  }

  function startGame(
    state: PlayState,
    intent: Extract<PlayIntent, { type: "StartGame" }>,
    ctx: DecideContext,
  ): Decision<PlayEvent> {
    const { startLocation, ...payload } = intent.payload;
    const d = gameMachine.decide(
      state.game,
      { type: "StartGame", payload, intentId: intent.intentId },
      ctx,
    );
    if (!d.ok) return d;
    const acc = new Acc(state, ctx);
    acc.push(...d.events);
    acc.push(...planning(acc.state, 0, startLocation, cards));
    return accept<PlayEvent>(...acc.drafts);
  }

  /**
   * The hiding period ends: seeking starts and the declared station is the
   * zone. The timeout and `TestSkipHiding` both come through here, so a
   * skipped period cannot end differently from one that ran out. Both are the
   * clock's doing, whoever sent the intent.
   */
  function endHidingPeriod(
    acc: Acc,
    run: RunRecord,
    ctx: DecideContext,
  ): void {
    const first = acc.drafts.length;
    acc.push(rdraft(run.id, "HidingPeriodEnded", {}));
    const zone = zoneOf(acc.state, run, ctx.now);
    if (zone !== null) {
      acc.push(rdraft(run.id, "ZoneChanged", { ...zone }));
    }
    if (ctx.actor !== "timer") {
      for (let i = first; i < acc.drafts.length; i++) {
        acc.drafts[i] = { ...acc.drafts[i]!, actor: "timer" } as Draft;
      }
    }
  }

  function decideRun(
    state: PlayState,
    intent: RunIntent,
    ctx: DecideContext,
  ): Decision<PlayEvent> {
    const actor = member(state.game, ctx.actor);
    const isSystem = ctx.actor === "system";
    const run = activeRun(state);

    if (
      intent.type === "DetectEndGame" || intent.type === "ScoreRun" ||
      intent.type === "OutageGrace"
    ) {
      if (!isSystem) return no("error.system_only");
    }

    if (intent.type === "OutageGrace") {
      // Only the found-claim auto-confirm moves (PLAN R15). The hiding period
      // and the planning break are real-world timers, and the hard-out is a
      // scheduled time, so none of them is touched. Not gated: downtime says
      // nothing about the game's state.
      const claimRun = activeRun(state);
      if (claimRun === undefined || claimRun.phase !== "found_pending") {
        return accept<PlayEvent>();
      }
      const { from, to } = intent.payload;
      const due = gameClockDeadline(
        "claim_auto_confirm",
        claimTimer(claimRun),
        state.game,
      );
      if (due === null || cmp(due, from) < 0 || cmp(due, to) > 0) {
        return accept<PlayEvent>();
      }
      return accept<PlayEvent>(bySystem(rdraft(
        claimRun.id,
        "ClaimDeadlineExtended",
        { from, to, extendBy: from.until(to) },
      )));
    }

    if (intent.type === "ScoreRun") {
      // Scoring may follow the hard-out, so it is not gated by the game clock.
      const settled = currentRun(state);
      if (settled === undefined || settled.phase !== "settlement") {
        return no("error.run_not_in_settlement");
      }
      const acc = new Acc(state, ctx);
      const block = settlementBlock(settled);
      if (block !== null) return no(block.code, block.params);
      const score = scoreOfRun(
        state,
        settled,
        runHiderClock(state, settled, ctx.now),
        ctx.now,
      );
      endRun(
        acc,
        settled.id,
        rdraft(settled.id, "RunScored", { score, version: 1 }),
      );
      rotate(acc, ctx, cards);
      return accept<PlayEvent>(...acc.drafts);
    }

    const gate = gateGameIntent(state.game);
    if (gate !== null) return no(gate.code, gate.params);
    if (run === undefined) return no("error.no_active_run");

    const player = (
      side?: "hider_team",
    ): RosterMember | Rejection => {
      if (
        actor === undefined || actor.role !== "player" ||
        actor.teamId === null || state.game.leftMembers.includes(actor.id)
      ) {
        return { code: "error.not_a_player" };
      }
      if (side === "hider_team" && actor.teamId !== run.hiderTeamId) {
        return { code: "error.not_hider_team" };
      }
      return actor;
    };
    const isRejection = (v: RosterMember | Rejection): v is Rejection =>
      "code" in v;

    switch (intent.type) {
      case "StartHidingPeriod": {
        const who = player("hider_team");
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "planning") return no("error.run_not_in_planning");
        return accept<PlayEvent>(rdraft(run.id, "HidingPeriodStarted", {
          duration: forSize(HIDING_PERIOD, state.settings.size),
          trigger: "hider",
        }));
      }

      case "TestSkipHiding": {
        if (ports.testTools !== true) return no("error.test_tools_disabled");
        const who = player();
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "hiding_period") {
          return no("error.hiding_period_not_running");
        }
        if (run.station === null) return no("error.station_not_declared");
        const acc = new Acc(state, ctx);
        acc.push(rdraft(run.id, "TestHidingSkipped", {
          scheduledEndAt: runDeadline(state)?.at ?? null,
        }));
        endHidingPeriod(acc, run, ctx);
        return accept<PlayEvent>(...acc.drafts);
      }

      case "DeclareStation": {
        const who = player("hider_team");
        if (isRejection(who)) return no(who.code);
        if (run.phase === "planning") {
          return no("error.hiding_period_not_started");
        }
        if (run.move !== null) {
          return declareMoveStation(run, who, intent.payload, stations);
        }
        const late = stationObligation(run);
        if (run.phase !== "hiding_period" && !late) {
          return no("error.station_locked");
        }
        const center = stations.center(intent.payload.stationId);
        if (center === null) return no("error.unknown_station");
        if (
          run.moveStationDue &&
          intent.payload.stationId === currentZone(run)?.stationId
        ) {
          return no("error.station_same_as_original");
        }
        const fix = intent.payload.anchorFix;
        const distance = fix === null
          ? null
          : stations.distanceMeters(fix, center);
        const acc = new Acc(state, ctx);
        acc.push(rdraft(run.id, "HiderStationDeclared", {
          stationId: intent.payload.stationId,
          declaredBy: who.id,
          farFromAnchor: distance === null
            ? null
            : distance > STATION_WARN_DISTANCE_METERS,
          auditFlagged: distance === null
            ? null
            : distance > STATION_AUDIT_DISTANCE_METERS,
          anchorDistanceMeters: distance === null ? null : Math.round(distance),
        }));
        if (run.anchor === null) {
          acc.push(
            rdraft(run.id, "LocationAnchorChanged", { membershipId: who.id }),
          );
        }
        if (late) {
          // A station declared after seeking began is the zone at once (E-1).
          const zone = zoneOf(
            acc.state,
            currentRun(acc.state)!,
            ctx.now,
            run.moveStationDue ? "move" : "hiding_period_end",
          )!;
          acc.push(rdraft(run.id, "ZoneChanged", zone));
        }
        return accept<PlayEvent>(...acc.drafts);
      }

      case "SetLocationAnchor": {
        const who = player("hider_team");
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "hiding_period" && run.phase !== "seeking") {
          return no("error.run_not_in_progress");
        }
        const target = member(state.game, intent.payload.membershipId);
        if (
          target === undefined || target.role !== "player" ||
          target.teamId !== run.hiderTeamId ||
          state.game.leftMembers.includes(target.id)
        ) {
          return no("error.not_hider_team");
        }
        if (run.anchor === target.id) return no("error.anchor_unchanged");
        return accept<PlayEvent>(
          rdraft(run.id, "LocationAnchorChanged", { membershipId: target.id }),
        );
      }

      case "DeclareEndGame": {
        const who = player("hider_team");
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "seeking") return no("error.run_not_seeking");
        if (run.endGame !== null) return no("error.end_game_already_started");
        if (openMoveWindow(run) !== undefined) {
          return no("error.move_window_active");
        }
        return accept<PlayEvent>(
          rdraft(run.id, "EndGameStarted", {
            source: "hider_declared",
            hidingSpot: intent.payload.hidingSpot,
          }),
          ...announce(run.id, state),
        );
      }

      case "CorrectHidingSpot": {
        const who = player("hider_team");
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "seeking") return no("error.run_not_seeking");
        if (run.endGame === null) return no("error.end_game_not_started");
        if (run.hidingSpotCorrection !== null) {
          return no("error.hiding_spot_already_corrected");
        }
        const original = run.endGame.hidingSpot;
        const zone = currentZone(run);
        if (original === null) return no("error.no_hiding_spot");
        if (zone === undefined) return no("error.no_zone");
        if (!intent.payload.publiclyAccessible) {
          return no("error.hiding_spot_not_accessible");
        }
        const spot = intent.payload.spot;
        const moved = stations.distanceMeters(original, spot);
        if (moved > HIDING_SPOT_CORRECTION_METERS) {
          return no("error.hiding_spot_too_far");
        }
        const radius = lengthMeters(
          lengthIn(zone.baseRadius, state.settings.units),
        ) * zone.radiusFactor;
        if (stations.distanceMeters(zone.center, spot) > radius) {
          return no("error.hiding_spot_outside_zone");
        }
        return accept<PlayEvent>(rdraft(run.id, "HidingSpotCorrected", {
          from: original,
          to: spot,
          distanceMeters: Math.round(moved),
        }));
      }

      case "DetectEndGame": {
        if (run.phase !== "seeking") return no("error.run_not_seeking");
        if (run.endGame !== null) return no("error.end_game_already_started");
        if (run.zones.length === 0) return no("error.no_zone");
        const seeker = member(state.game, intent.payload.seekerId);
        if (
          seeker === undefined || seeker.role !== "player" ||
          state.game.leftMembers.includes(seeker.id) ||
          sideOf(state.game, seeker) !== "seeker_side"
        ) {
          return no("error.not_a_seeker");
        }
        if (
          Temporal.Duration.compare(
            intent.payload.offTransitFor,
            END_GAME_DEBOUNCE,
          ) < 0
        ) {
          return no("error.end_game_debounce");
        }
        return accept<PlayEvent>(
          rdraft(run.id, "EndGameDetected", {
            seekerId: seeker.id,
            offTransitFor: intent.payload.offTransitFor,
          }),
          rdraft(run.id, "EndGameStarted", {
            source: "computed",
            hidingSpot: intent.payload.hidingSpot,
          }),
          ...announce(run.id, state),
        );
      }

      case "ClaimFound": {
        const who = player();
        if (isRejection(who)) return no(who.code);
        if (run.phase === "found_pending") return no("error.claim_open");
        if (run.phase !== "seeking") return no("error.run_not_seeking");
        return accept<PlayEvent>(rdraft(run.id, "HiderFoundClaimed", {
          claimantId: who.id,
          claimantSide: sideOf(state.game, who),
        }));
      }

      case "ConfirmFound":
      case "DisputeFound": {
        const who = player();
        if (isRejection(who)) return no(who.code);
        if (run.phase !== "found_pending" || run.claim === null) {
          return no("error.no_open_claim");
        }
        if (sideOf(state.game, who) === run.claim.claimantSide) {
          return no("error.own_claim");
        }
        return accept<PlayEvent>(
          intent.type === "ConfirmFound"
            ? rdraft(run.id, "HiderFoundConfirmed", {
              confirmedBy: who.id,
              via: "other_side",
            })
            : rdraft(run.id, "HiderFoundDisputed", { disputedBy: who.id }),
        );
      }

      case "AbortRun": {
        if (actor?.isHost !== true) return no("error.not_host");
        if (run.phase === "settlement") return no("error.run_settling");
        const acc = new Acc(state, ctx);
        endRun(acc, run.id, rdraft(run.id, "RunAborted", { reason: "host" }));
        rotate(acc, ctx, cards);
        return accept<PlayEvent>(...acc.drafts);
      }
    }
  }

  /** The hard-out reached while a run is open (§3.8, E-37). */
  function hardOutRun(
    acc: Acc,
    policy: GameState["config"]["hardOutRunPolicy"],
    ctx: DecideContext,
  ): void {
    const run = activeRun(acc.state);
    if (run === undefined || run.phase === "settlement") return;
    if (run.phase === "planning" || run.phase === "hiding_period") {
      // Never hid, so no hiding time under either policy.
      endRun(
        acc,
        run.id,
        rdraft(run.id, "RunAborted", { reason: "did_not_hide" }),
      );
      return;
    }
    if (policy === "void_run") {
      endRun(
        acc,
        run.id,
        rdraft(run.id, "RunAborted", { reason: "hard_out_void" }),
      );
    } else if (run.phase === "found_pending") {
      acc.push(rdraft(run.id, "HiderFoundConfirmed", {
        confirmedBy: null,
        via: "hard_out",
      }));
    } else {
      const hardOutAt = acc.state.game.config.hardOutAt!.toInstant();
      acc.push(rdraft(run.id, "RunHardOutSettled", {
        stoppedAt: cmp(hardOutAt, ctx.now) < 0 ? hardOutAt : ctx.now,
      }));
    }
  }

  /** One due run deadline. Returns whether it did something. */
  function runTick(
    acc: Acc,
    tick: ClockTick,
    ctx: DecideContext,
  ): boolean {
    const deadline = runDeadline(acc.state);
    if (deadline === undefined || cmp(deadline.at, tick.at) > 0) return false;
    const run = activeRun(acc.state)!;
    switch (deadline.kind) {
      case "planning_end":
        acc.push(rdraft(run.id, "HidingPeriodStarted", {
          duration: forSize(HIDING_PERIOD, acc.state.settings.size),
          trigger: "auto",
        }));
        break;
      case "hiding_period_end":
        endHidingPeriod(acc, run, ctx);
        break;
      case "claim_auto_confirm":
        acc.push(rdraft(run.id, "HiderFoundConfirmed", {
          confirmedBy: null,
          via: "auto",
        }));
        break;
      case "move_end": {
        // The window ran out at `deadline.at`; the new zone starts there.
        acc.push(powerupDraft(run.id, "MoveEnded", { endedAt: deadline.at }));
        const zone = run.move!.declared === null
          ? null
          : zoneOf(acc.state, currentRun(acc.state)!, deadline.at, "move");
        if (zone !== null) acc.push(rdraft(run.id, "ZoneChanged", zone));
        break;
      }
      case "settlement_auto":
        acc.push(
          ...settlementAutoDrafts(
            acc.state,
            run,
            runHiderClock(acc.state, run, ctx.now),
            ctx.now,
            cards,
          ),
        );
        break;
    }
    return true;
  }

  function onTick(
    state: PlayState,
    tick: ClockTick,
    ctx: DecideContext,
  ): Decision<PlayEvent> {
    const acc = new Acc(state, ctx);
    const g = gameMachine.decide(state.game, tick, ctx);
    if (!g.ok) return g;
    const hardOut = g.events.find((e) => e.type === "HardOutReached");
    if (hardOut === undefined) {
      acc.push(...g.events);
    } else {
      // Run events go between `HardOutReached` and `GameEnded`.
      const end = g.events.findIndex((e) => e.type === "GameEnded");
      acc.push(...g.events.slice(0, end));
      hardOutRun(
        acc,
        (hardOut.payload as { runPolicy: "score_as_found" | "void_run" })
          .runPolicy,
        ctx,
      );
      acc.push(...g.events.slice(end));
    }
    // A tick can make several deadlines due, e.g. after a rest.
    for (let i = 0; i < 16; i++) {
      if (runTick(acc, tick, ctx)) continue;
      const due = dueQuestionDrafts(acc.state, tick);
      if (due.length === 0) break;
      acc.push(...due);
    }
    acc.push(...tickCurses(acc.state, tick, ctx, curseEnv));
    acc.push(...tickCards(acc.state, tick, ctx, cards));
    if (cards !== undefined) settleRewards(acc, ctx, cards, []);
    return accept<PlayEvent>(...acc.drafts);
  }

  function nextDeadlines(state: PlayState): readonly Deadline[] {
    const out = [...gameMachine.nextDeadlines(state.game)];
    const d = runDeadline(state);
    if (d !== undefined) out.push(d);
    out.push(...cardsDeadlines(state));
    out.push(...curseDeadlines(state));
    out.push(...questionDeadlines(state));
    return out;
  }

  return { decide, evolve, nextDeadlines };
}

export { createPlayMachine };

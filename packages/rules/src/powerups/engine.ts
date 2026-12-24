// Powerup plays and the Move window (01 §2.7, §4.6, §5.3, §6.5, §8.2).
//
// Veto and Randomize check the card, then hand the question side to the
// system intents of RULES-06. The draw and expand powerups hand their cards
// to the deck (RULES-07). Duplicate plays as a copy of another card in the
// hand. A Time Trap is placed here and triggered by a pass-through (01 §3.6).
// Curses are cast by the curse machine (RULES-09).
//
// A play is one decision: if any part is refused, nothing is written and the
// card stays in the hand.
import type { CardDef } from "../catalog/card-schema.ts";
import { cardDef } from "../catalog/all-cards.ts";
import { scale, ZERO } from "@jetlag/time";
import { MOVE_WINDOW } from "../constants.ts";
import {
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  reject,
  type Rejection,
} from "../harness.ts";
import { forSize, type Length } from "../units.ts";
import { createVisibility } from "../visibility.ts";
import { gateGameIntent } from "../game/machine.ts";
import {
  clockStateOf,
  exclusionsOf,
  member,
  type MembershipId,
  type RosterMember,
  sideOf,
} from "../game/state.ts";
import { hiderClock, projectedEndAt, withRun } from "../game/clocks.ts";
import { decideDeck } from "../deck/machine.ts";
import type { CardId, CardInstance, DeckIntent } from "../deck/state.ts";
import { type CardsPort, decideCards } from "../run/cards.ts";
import {
  STATION_AUDIT_DISTANCE_METERS,
  STATION_WARN_DISTANCE_METERS,
} from "../run/constants.ts";
import type { StationPort } from "../run/machine.ts";
import {
  activeRun,
  currentZone,
  type GeoPoint,
  type PlayEvent,
  type PlayState,
  type RunId,
  type RunRecord,
  type StationId,
} from "../run/state.ts";
import { decideQuestionIntent } from "../questions/engine.ts";
import type { QuestionPorts } from "../questions/ports.ts";
import {
  isLate,
  isValidLength,
  questionOf,
  randomizePool,
} from "../questions/rules.ts";
import { type GeoFix, isOpen, type QuestionId } from "../questions/state.ts";
import type { QuestionDefId } from "../catalog/questions.ts";
import type { TimeTrapPort } from "./ports.ts";
import {
  type DuplicateArgs,
  type PowerupEvent,
  type PowerupEventType,
  type PowerupIntent,
  powerupVisibility,
  type TimeTrapId,
  type TimeTrapRecord,
} from "./state.ts";

type Draft = EventDraft<PlayEvent>;
type Payload<T extends PowerupEventType> = Extract<
  PowerupEvent,
  { type: T }
>["payload"];

const pvis = createVisibility<PowerupEvent>(powerupVisibility);

export function powerupDraft<T extends PowerupEventType>(
  runId: RunId,
  type: T,
  payload: Payload<T>,
): Draft {
  return {
    type,
    runId,
    payload,
    visibility: pvis.visibilityOf(type, payload as never),
  } as unknown as Draft;
}

const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);
const refuse = (r: Rejection) => no(r.code, r.params);

// ---------------------------------------------------------------------------
// Evolve

function updateRun(
  state: PlayState,
  id: RunId | undefined,
  f: (r: RunRecord) => RunRecord,
): PlayState {
  return { ...state, runs: state.runs.map((r) => (r.id === id ? f(r) : r)) };
}

/** Ends the open Move window at `at` and drops its record. */
export function closeMoveWindow(
  run: RunRecord,
  at: Temporal.Instant,
): RunRecord {
  const windows = run.exclusions.moveWindows;
  if (run.move === null && !windows.some((i) => i.end === null)) return run;
  return {
    ...run,
    move: null,
    exclusions: {
      ...run.exclusions,
      moveWindows: windows.map((i) =>
        i.end === null ? { start: i.start, end: at } : i
      ),
    },
  };
}

/** A run ended: the Move window and a Randomize still waiting are over. */
export function endRunPowerups(
  run: RunRecord,
  at: Temporal.Instant,
): RunRecord {
  return { ...closeMoveWindow(run, at), randomizePending: null };
}

export function evolvePowerupEvent(
  state: PlayState,
  event: PowerupEvent,
): PlayState {
  const id = event.runId;
  switch (event.type) {
    case "PowerupPlayed":
    case "DuplicatePlayed":
      return state;

    case "TimeTrapPlaced":
      return updateRun(state, id, (r) => ({
        ...r,
        timeTraps: [...r.timeTraps, {
          id: event.payload.trapId,
          stationId: event.payload.stationId,
          placedAt: event.at,
          placedAtHiderClock: event.payload.placedAtHiderClock,
          interval: event.payload.interval,
          step: event.payload.step,
          triggeredAt: null,
          triggeredBy: null,
          valueAtTrigger: null,
        }],
      }));

    case "TimeTrapTriggered":
      return updateRun(state, id, (r) => ({
        ...r,
        timeTraps: r.timeTraps.map((t) =>
          t.id === event.payload.trapId
            ? {
              ...t,
              triggeredAt: event.payload.passedAt,
              triggeredBy: event.payload.by,
              valueAtTrigger: event.payload.value,
            }
            : t
        ),
      }));

    case "MoveStarted":
      return updateRun(state, id, (r) => ({
        ...r,
        move: {
          startedAt: event.at,
          duration: event.payload.duration,
          originalStation: event.payload.originalStation,
          declared: null,
        },
        exclusions: {
          ...r.exclusions,
          moveWindows: [...r.exclusions.moveWindows, {
            start: event.at,
            end: null,
          }],
        },
      }));

    case "MoveStationDeclared":
      return updateRun(state, id, (r) => ({
        ...r,
        station: event.payload.stationId,
        stationFarFromAnchor: event.payload.farFromAnchor,
        stationAuditFlagged: event.payload.auditFlagged,
        move: r.move === null
          ? null
          : { ...r.move, declared: event.payload.stationId },
      }));

    case "MoveEnded":
      return updateRun(state, id, (r) => ({
        ...closeMoveWindow(r, event.payload.endedAt),
        moveStationDue: r.move !== null && r.move.declared === null,
      }));

    case "RandomizeRollRequested":
      return updateRun(state, id, (r) => ({
        ...r,
        randomizePending: {
          questionId: event.payload.questionId,
          stage: "roll",
          cardId: event.payload.cardId,
          hiderFix: event.payload.hiderFix,
          startedAt: event.at,
          pool: event.payload.pool,
          pick: null,
          roll: null,
        },
      }));

    case "RandomizeRadiusRequested":
      return updateRun(state, id, (r) => ({
        ...r,
        randomizePending: {
          questionId: event.payload.questionId,
          stage: "radius",
          cardId: event.payload.cardId,
          hiderFix: event.payload.hiderFix,
          startedAt: r.randomizePending?.startedAt ?? event.at,
          pool: r.randomizePending?.pool ?? [],
          pick: event.payload.pick,
          roll: event.payload.roll,
        },
      }));
  }
}

// ---------------------------------------------------------------------------
// The window's timer

/**
 * When the open Move window runs out, or `undefined` while the game clock is
 * stopped. It is a game-clock timer: pause and rest stop it, and an outage
 * does not extend it (01 §3.2, PLAN R15).
 */
export function moveEndsAt(
  state: PlayState,
  run: RunRecord,
): Temporal.Instant | undefined {
  const move = run.move;
  if (move === null) return undefined;
  const game = state.game;
  if (game.status !== "in_progress" || clockStateOf(game) !== "active") {
    return undefined;
  }
  const ex = exclusionsOf(game);
  let from = move.startedAt;
  for (const i of [...ex.game_pause, ...ex.rest_period]) {
    if (i.end !== null && Temporal.Instant.compare(i.end, from) > 0) {
      from = i.end;
    }
  }
  return projectedEndAt(
    "move_window",
    { startedAt: move.startedAt, duration: move.duration },
    from,
    ex,
  ) ?? undefined;
}

// ---------------------------------------------------------------------------
// Declaring the station of a Move

/**
 * The hider's declaration during the window (01 §8.2 DeclareStation). It may
 * change until the window ends and must differ from the original station.
 * The zone itself changes when the window ends.
 */
export function declareMoveStation(
  run: RunRecord,
  who: RosterMember,
  payload: {
    stationId: StationId;
    anchorFix: GeoPoint | null;
  },
  stations: StationPort,
): Decision<PlayEvent> {
  const move = run.move!;
  const center = stations.center(payload.stationId);
  if (center === null) return no("error.unknown_station");
  if (payload.stationId === move.originalStation) {
    return no("error.station_same_as_original");
  }
  const distance = payload.anchorFix === null
    ? null
    : stations.distanceMeters(payload.anchorFix, center);
  return {
    ok: true,
    events: [powerupDraft(run.id, "MoveStationDeclared", {
      stationId: payload.stationId,
      declaredBy: who.id,
      farFromAnchor: distance === null
        ? null
        : distance > STATION_WARN_DISTANCE_METERS,
      auditFlagged: distance === null
        ? null
        : distance > STATION_AUDIT_DISTANCE_METERS,
      anchorDistanceMeters: distance === null ? null : Math.round(distance),
    })],
  };
}

// ---------------------------------------------------------------------------
// Time Trap growth (01 §3.6)

/**
 * The value of a trap when the hider clock reads `clock`: `step` for every
 * whole `interval` since the trap was placed. It starts at `PT0S`. A trap that
 * was triggered keeps its value from then on.
 */
export function timeTrapValue(
  trap: Pick<
    TimeTrapRecord,
    "placedAtHiderClock" | "interval" | "step" | "valueAtTrigger"
  >,
  clock: Temporal.Duration,
): Temporal.Duration {
  if (trap.valueAtTrigger !== null) return trap.valueAtTrigger;
  const elapsed = clock.subtract(trap.placedAtHiderClock).total("second");
  const n = Math.floor(elapsed / trap.interval.total("second"));
  return n <= 0 ? ZERO : scale(trap.step, n);
}

/** The run's hider clock at `at`, with its Move windows and overdue questions. */
function hiderClockAt(
  state: PlayState,
  run: RunRecord,
  at: Temporal.Instant,
): Temporal.Duration {
  return hiderClock(
    { seekingStartedAt: run.seekingStartedAt, stoppedAt: run.stoppedAt },
    at,
    withRun(exclusionsOf(state.game), run.exclusions),
  );
}

// ---------------------------------------------------------------------------
// Randomize counter

/**
 * The RNG counter of the next Randomize pick: the number of randomizations
 * so far in the game, cards and Chasm alike (01 §8.4).
 */
export function randomizeCounter(state: PlayState): number {
  let n = 0;
  for (const run of state.runs) {
    for (const q of run.questions) {
      if (q.outcome === "randomized_away") n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Deciding a play

export interface PowerupEnv {
  /** The play machine's `evolve`, to fold drafts as they are made. */
  evolve(state: PlayState, event: PlayEvent): PlayState;
  stations: StationPort;
  cards: CardsPort | undefined;
  questions: QuestionPorts | undefined;
  /** Without it a Time Trap can only be triggered by a claim (an override). */
  timeTraps?: TimeTrapPort | undefined;
}

/** Drafts so far and the state after them, so later steps see earlier ones. */
class Acc {
  state: PlayState;
  readonly drafts: Draft[] = [];
  readonly #ctx: DecideContext;
  readonly #env: PowerupEnv;

  constructor(state: PlayState, ctx: DecideContext, env: PowerupEnv) {
    this.state = state;
    this.#ctx = ctx;
    this.#env = env;
  }

  push(...drafts: readonly Draft[]): void {
    for (const d of drafts) {
      this.drafts.push(d);
      this.state = this.#env.evolve(this.state, {
        ...d,
        seq: 0,
        gameId: "" as Id<"Game">,
        at: this.#ctx.now,
        actor: d.actor ?? this.#ctx.actor,
      } as unknown as PlayEvent);
    }
  }

  run(): RunRecord {
    return activeRun(this.state)!;
  }
}

type Kind = "veto" | "randomize" | "draw" | "move" | "time_trap";

const KIND_OF_INTENT: Record<
  Extract<
    PowerupIntent["type"],
    | "PlayVeto"
    | "PlayRandomize"
    | "PlayDrawPowerup"
    | "PlayMove"
    | "PlaceTimeTrap"
  >,
  Kind
> = {
  PlayVeto: "veto",
  PlayRandomize: "randomize",
  PlayDrawPowerup: "draw",
  PlayMove: "move",
  PlaceTimeTrap: "time_trap",
};

/** The effect that says what a card does when played. */
function kindOf(def: CardDef): Kind | "duplicate" | "other" {
  for (const e of def.effects) {
    if (
      e.type === "veto" || e.type === "randomize" || e.type === "draw" ||
      e.type === "move" || e.type === "time_trap" || e.type === "duplicate"
    ) {
      return e.type;
    }
  }
  return "other";
}

/** Veto, Randomize, Move and Time Trap change what the seekers can do. */
const isPublicKind = (kind: Kind): boolean => kind !== "draw";

/**
 * Decides a powerup play. The actor is checked here; the card must be in the
 * hand (01 §8.2). Plays are only open while the run is seeking: after the
 * claim only open draw offers may be resolved (E-33).
 */
export function decidePowerupIntent(
  state: PlayState,
  intent: PowerupIntent,
  ctx: DecideContext,
  env: PowerupEnv,
): Decision<PlayEvent> {
  const gate = gateGameIntent(state.game);
  if (gate !== null && !(ctx.actor === "system" && isTrigger(intent))) {
    return refuse(gate);
  }
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");
  if (intent.type === "TriggerTimeTrap") {
    return triggerTimeTrap(state, run, intent.payload.trapId, ctx, env);
  }
  const who = member(state.game, ctx.actor);
  if (
    who === undefined || who.role !== "player" || who.teamId === null ||
    state.game.leftMembers.includes(who.id)
  ) {
    return no("error.not_a_player");
  }
  if (
    intent.type === "EnterRandomizeRoll" ||
    intent.type === "SubmitRandomizeRadius"
  ) {
    if (sideOf(state.game, who) !== "seeker_side") {
      return no("error.not_a_seeker");
    }
    return randomizeStep(state, run, intent, ctx, env);
  }
  if (who.teamId !== run.hiderTeamId) return no("error.not_hider_team");
  if (run.phase !== "seeking") return no("error.run_not_seeking");

  const card = run.deck.hand.find((c) => c.id === intent.payload.cardId);
  if (card === undefined) return no("error.card_not_in_hand");
  const def = cardDef(card.defId);
  if (def === undefined) return no("error.card_not_in_hand");
  const acc = new Acc(state, ctx, env);

  if (intent.type !== "PlayDuplicate") {
    if (kindOf(def) !== KIND_OF_INTENT[intent.type]) {
      return no("error.wrong_card", { defId: def.id });
    }
    const args: DuplicateArgs = intent.type === "PlayVeto"
      ? { questionId: intent.payload.questionId }
      : intent.type === "PlayRandomize"
      ? {
        questionId: intent.payload.questionId,
        hiderFix: intent.payload.hiderFix,
        ...(intent.payload.physicalDice === undefined
          ? {}
          : { physicalDice: intent.payload.physicalDice }),
      }
      : intent.type === "PlayDrawPowerup"
      ? { discardIds: intent.payload.discardIds }
      : intent.type === "PlaceTimeTrap"
      ? { stationId: intent.payload.stationId }
      : {};
    const kind = KIND_OF_INTENT[intent.type];
    acc.push(powerupDraft(run.id, "PowerupPlayed", {
      cardId: card.id,
      defId: def.id,
      isPublic: isPublicKind(kind),
    }));
    return play(acc, ctx, env, kind, def, card, args);
  }

  // Duplicate (01 §5.3, §8.2): another card in the hand, then its own checks.
  if (kindOf(def) !== "duplicate") {
    return no("error.wrong_card", { defId: def.id });
  }
  const { targetCardId, cardId: _spent, ...args } = intent.payload;
  const target = run.deck.hand.find((c) => c.id === targetCardId);
  if (target === undefined || target.id === card.id) {
    return no("error.card_not_in_hand");
  }
  const targetDef = cardDef(target.defId);
  if (targetDef === undefined) return no("error.card_not_in_hand");
  const kind = kindOf(targetDef);
  if (kind === "duplicate" || kind === "other") {
    // Time bonuses and neutral cards cannot be copied while playing. A curse
    // is copied by the curse machine, which the run machine asks first.
    return no(
      targetDef.kind === "curse"
        ? "error.curses_unavailable"
        : "error.duplicate_target_invalid",
      { defId: targetDef.id },
    );
  }
  acc.push(powerupDraft(run.id, "DuplicatePlayed", {
    cardId: card.id,
    copiedCardId: target.id,
    copiedDefId: targetDef.id,
    isPublic: isPublicKind(kind),
  }));
  return play(acc, ctx, env, kind, targetDef, card, args);
}

function play(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  kind: Kind,
  def: CardDef,
  spent: CardInstance,
  args: DuplicateArgs,
): Decision<PlayEvent> {
  switch (kind) {
    case "veto":
      return playVeto(acc, ctx, env, spent, args);
    case "randomize":
      return playRandomize(acc, ctx, env, spent, args);
    case "draw":
      return playDraw(acc, ctx, env, def, spent, args);
    case "move":
      return playMove(acc, def);
    case "time_trap":
      return playTimeTrap(acc, ctx, env, def, spent, args);
  }
}

/** Moves cards out of the hand into the discard pile as one event. */
function discard(
  acc: Acc,
  cardIds: readonly CardId[],
  reason: "powerup" | "move",
  to: "discard" | "in_play" = "discard",
): void {
  const run = acc.run();
  acc.push(deckDiscardDraft(run, cardIds, reason, to));
}

function deckDiscardDraft(
  run: RunRecord,
  cardIds: readonly CardId[],
  reason: "powerup" | "move",
  to: "discard" | "in_play",
): Draft {
  return {
    type: "CardsDiscarded",
    runId: run.id,
    payload: {
      cardIds,
      reason,
      to,
      handSize: run.deck.hand.length - cardIds.length,
    },
    visibility: "hider_team",
  } as unknown as Draft;
}

const done = (acc: Acc): Decision<PlayEvent> => ({
  ok: true,
  events: acc.drafts,
});

// -- Veto and Randomize -----------------------------------------------------

/** The question the hider answers with a card: open and in time (E-12). */
function pendingQuestion(
  acc: Acc,
  args: DuplicateArgs,
  now: Temporal.Instant,
): Rejection | {
  run: RunRecord;
  q: NonNullable<ReturnType<typeof questionOf>>;
} {
  const run = acc.run();
  if (args.questionId === undefined) return { code: "error.unknown_question" };
  const q = questionOf(run, args.questionId);
  if (q === undefined) return { code: "error.unknown_question" };
  if (!isOpen(q)) return { code: "error.question_not_open" };
  if (run.randomizePending !== null) return { code: "error.randomize_pending" };
  if (isLate(acc.state, run, q, now)) {
    return { code: "error.response_window_closed" };
  }
  return { run, q };
}

function playVeto(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  spent: CardInstance,
  args: DuplicateArgs,
): Decision<PlayEvent> {
  if (env.questions === undefined) return no("error.questions_unavailable");
  const found = pendingQuestion(acc, args, ctx.now);
  if ("code" in found) return refuse(found);
  discard(acc, [spent.id], "powerup");
  const d = decideQuestionIntent(
    acc.state,
    {
      type: "ApplyVeto",
      payload: { questionId: found.q.id, cardId: spent.id },
      intentId: "powerup",
    },
    { ...ctx, actor: "system" },
    env.questions,
    null,
  );
  if (!d.ok) return d;
  acc.push(...d.events);
  return done(acc);
}

function playRandomize(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  spent: CardInstance,
  args: DuplicateArgs,
): Decision<PlayEvent> {
  if (env.questions === undefined) return no("error.questions_unavailable");
  if (env.cards === undefined) return no("error.cards_unavailable");
  const found = pendingQuestion(acc, args, ctx.now);
  if ("code" in found) return refuse(found);
  const { run, q } = found;
  const { diceMode } = acc.state.settings;
  const pool = randomizePool(acc.state, run, q, env.questions);
  if (pool.length === 0) return no("error.randomize_pool_empty");
  const hiderFix = args.hiderFix ?? null;

  // A physical die (01 §4.6): only for a pool of at most 6, and the seekers
  // roll it.
  let physical = false;
  if (args.physicalDice === true) {
    if (diceMode === "server") return no("error.dice_mode_server");
    if (pool.length > 6) {
      return no("error.dice_pool_too_large", { poolSize: pool.length });
    }
    physical = true;
  } else if (diceMode === "physical" && pool.length <= 6) {
    physical = true;
  }

  discard(acc, [spent.id], "powerup");
  if (physical) {
    acc.push(powerupDraft(run.id, "RandomizeRollRequested", {
      questionId: q.id,
      pool,
      cardId: spent.id,
      hiderFix,
    }));
    return done(acc);
  }
  const pick = env.cards.rng.stream("randomize", randomizeCounter(acc.state))
    .pick(pool);
  return applyPick(acc, ctx, env, {
    questionId: q.id,
    cardId: spent.id,
    hiderFix,
    pick,
    roll: null,
    customRadius: null,
  });
}

interface Picked {
  questionId: QuestionId;
  cardId: CardId;
  hiderFix: GeoFix | null;
  pick: QuestionDefId;
  roll: number | null;
  customRadius: Length | null;
}

/**
 * A pick is made. `radar.choose` waits for the seekers' distance (E-53);
 * anything else replaces the question now, with a full new deadline.
 */
function applyPick(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  p: Picked,
): Decision<PlayEvent> {
  const run = acc.run();
  if (p.pick === "radar.choose" && p.customRadius === null) {
    acc.push(powerupDraft(run.id, "RandomizeRadiusRequested", {
      questionId: p.questionId,
      pick: p.pick,
      roll: p.roll,
      cardId: p.cardId,
      hiderFix: p.hiderFix,
    }));
    return done(acc);
  }
  const d = decideQuestionIntent(
    acc.state,
    {
      type: "ApplyRandomize",
      payload: {
        questionId: p.questionId,
        via: "card",
        cardId: p.cardId,
        pick: p.pick,
        ...(p.roll === null ? {} : { roll: p.roll }),
        ...(p.customRadius === null ? {} : { customRadius: p.customRadius }),
        hiderFix: p.hiderFix,
      },
      intentId: "powerup",
    },
    { ...ctx, actor: "system" },
    env.questions!,
    null,
  );
  if (!d.ok) return d;
  acc.push(...d.events);
  return done(acc);
}

/**
 * The seekers' part of a Randomize: the roll of a physical die, or the
 * distance of a `radar.choose` pick. Nothing else moves while it waits: the
 * question's deadline is frozen, so there is no timer and nothing for an
 * outage to extend (01 §3.2; the spec is silent, so this is the default).
 */
function randomizeStep(
  state: PlayState,
  run: RunRecord,
  intent: Extract<
    PowerupIntent,
    { type: "EnterRandomizeRoll" | "SubmitRandomizeRadius" }
  >,
  ctx: DecideContext,
  env: PowerupEnv,
): Decision<PlayEvent> {
  if (env.questions === undefined) return no("error.questions_unavailable");
  const pending = run.randomizePending;
  if (run.phase !== "seeking" || pending === null) {
    return no("error.no_pending_randomize");
  }
  const acc = new Acc(state, ctx, env);
  const base = {
    questionId: pending.questionId,
    cardId: pending.cardId,
    hiderFix: pending.hiderFix,
  };
  if (intent.type === "EnterRandomizeRoll") {
    if (pending.stage !== "roll") return no("error.no_pending_roll");
    const roll = intent.payload.roll;
    if (!Number.isInteger(roll) || roll < 1 || roll > pending.pool.length) {
      return no("error.invalid_roll", { poolSize: pending.pool.length });
    }
    return applyPick(acc, ctx, env, {
      ...base,
      pick: pending.pool[roll - 1]!,
      roll,
      customRadius: null,
    });
  }
  if (pending.stage !== "radius" || pending.pick === null) {
    return no("error.no_pending_radius");
  }
  if (!isValidLength(intent.payload.customRadius, state.settings.units)) {
    return no("error.custom_radius_invalid");
  }
  return applyPick(acc, ctx, env, {
    ...base,
    pick: pending.pick,
    roll: pending.roll,
    customRadius: intent.payload.customRadius,
  });
}

// -- Discard X Draw Y and the Expand cards -----------------------------------

function playDraw(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  def: CardDef,
  spent: CardInstance,
  args: DuplicateArgs,
): Decision<PlayEvent> {
  const run = acc.run();
  if (env.cards === undefined) return no("error.cards_unavailable");
  if (run.deck.modifiers.noMoreDraws) return no("error.no_more_draws");
  const effect = def.effects.find((e) => e.type === "draw");
  if (effect === undefined || effect.type !== "draw") {
    return no("error.wrong_card", { defId: def.id });
  }

  // Exactly X other cards, from the hand, each once (§5.3).
  const need = effect.discardFirst ?? 0;
  const ids = args.discardIds ?? [];
  if (ids.length !== need) return no("error.discard_count", { expected: need });
  if (new Set(ids).size !== ids.length) return no("error.discard_invalid");
  if (
    ids.some((id) => id === spent.id || !run.deck.hand.some((c) => c.id === id))
  ) {
    return no("error.card_not_in_hand");
  }

  discard(acc, [spent.id, ...ids], "powerup");
  const port = env.cards;
  const deckEnv = {
    runId: run.id,
    rng: port.rng,
    castBlocked: () => port.curseLocked(acc.state),
  };
  const apply = (intent: DeckIntent): Decision<PlayEvent> | null => {
    const d = decideDeck(acc.run().deck, intent, ctx.now, deckEnv);
    if (!d.ok) return reject<PlayEvent>(d.error.code, d.error.params);
    acc.push(...(d.events as unknown as Draft[]));
    return null;
  };

  // The limit goes first, so the draw is not held back by a full hand.
  for (const e of def.effects) {
    if (e.type !== "hand_limit") continue;
    const failed = apply({
      type: "ChangeHandLimit",
      payload: {
        ...(e.delta === undefined ? {} : { delta: e.delta }),
        ...(e.unlimited === undefined ? {} : { unlimited: e.unlimited }),
        cause: def.id,
      },
      intentId: "powerup",
    });
    if (failed !== null) return failed;
  }
  const failed = apply({
    type: "GrantDraw",
    payload: {
      source: { kind: "powerup", cardId: spent.id },
      draw: effect.draw,
      keep: effect.keep,
    },
    intentId: "powerup",
  });
  if (failed !== null) return failed;
  return done(acc);
}

// -- Move -------------------------------------------------------------------

function playMove(
  acc: Acc,
  def: CardDef,
): Decision<PlayEvent> {
  const run = acc.run();
  const effect = def.effects.find((e) => e.type === "move");
  if (effect === undefined || effect.type !== "move") {
    return no("error.wrong_card", { defId: def.id });
  }
  if (def.notInEndGame && run.endGame !== null) {
    return no("error.move_in_end_game");
  }
  if (run.move !== null) return no("error.move_window_active");
  const zone = currentZone(run);
  if (zone === undefined) return no("error.no_zone");
  // A window that ended without a station leaves the old one as the zone.
  if (run.moveStationDue) return no("error.declare_station_pending");

  // The whole hand goes, the Move card and any Duplicate included (E-35).
  discard(acc, run.deck.hand.map((c) => c.id), "move");
  acc.push(powerupDraft(run.id, "MoveStarted", {
    originalStation: zone.stationId,
    duration: forSize(effect.window ?? MOVE_WINDOW, acc.state.settings.size),
  }));
  return done(acc);
}

// -- Time Trap --------------------------------------------------------------

const isTrigger = (intent: PowerupIntent): boolean =>
  intent.type === "TriggerTimeTrap";

/**
 * Places a trap on an official station (01 §8.2). The card leaves the hand and
 * stays in play. The hider clock at placement is where growth starts. Nothing
 * else limits it: the hider's own station is allowed (E-30).
 */
function playTimeTrap(
  acc: Acc,
  ctx: DecideContext,
  env: PowerupEnv,
  def: CardDef,
  spent: CardInstance,
  args: DuplicateArgs,
): Decision<PlayEvent> {
  const effect = def.effects.find((e) => e.type === "time_trap");
  if (effect === undefined || effect.type !== "time_trap") {
    return no("error.wrong_card", { defId: def.id });
  }
  if (args.stationId === undefined) return no("error.unknown_station");
  if (env.stations.center(args.stationId) === null) {
    return no("error.unknown_station");
  }
  const run = acc.run();
  const size = acc.state.settings.size;
  discard(acc, [spent.id], "powerup", "in_play");
  acc.push(powerupDraft(run.id, "TimeTrapPlaced", {
    trapId: `${run.id}:trap-${run.timeTraps.length + 1}` as TimeTrapId,
    stationId: args.stationId,
    placedAtHiderClock: hiderClockAt(acc.state, run, ctx.now),
    interval: forSize(effect.interval, size),
    step: forSize(effect.step, size),
  }));
  return done(acc);
}

/**
 * A seeker visited or passed through a trapped station (01 §3.6, §8.2).
 *
 * The system sends it for a classifier hit, and the port must agree. A player
 * of either side may claim it. If the classifier has a pass, the claim is
 * backed and valued at that pass. Otherwise it is an override, valued now, and
 * flagged. The value is frozen at the pass and awarded at once. A pass after
 * the run's hider clock stopped does not count.
 */
function triggerTimeTrap(
  state: PlayState,
  run: RunRecord,
  trapId: TimeTrapId,
  ctx: DecideContext,
  env: PowerupEnv,
): Decision<PlayEvent> {
  const system = ctx.actor === "system";
  let by: MembershipId | "classifier" = "classifier";
  if (!system) {
    const who = member(state.game, ctx.actor);
    if (
      who === undefined || who.role !== "player" || who.teamId === null ||
      state.game.leftMembers.includes(who.id)
    ) {
      return no("error.not_a_player");
    }
    by = who.id;
  }
  if (!["seeking", "found_pending", "settlement"].includes(run.phase)) {
    return no("error.run_not_in_progress");
  }
  const trap = run.timeTraps.find((t) => t.id === trapId);
  if (trap === undefined) return no("error.unknown_time_trap");
  if (trap.triggeredAt !== null) return no("error.time_trap_triggered");

  const found = env.timeTraps?.passThrough({
    stationId: trap.stationId,
    since: trap.placedAt,
  });
  const stopped = run.stoppedAt;
  const passedAt = found?.passed === true && found.passedAt !== null &&
      (stopped === null ||
        Temporal.Instant.compare(found.passedAt, stopped) <= 0)
    ? found.passedAt
    : null;
  if (system && passedAt === null) return no("error.time_trap_not_passed");

  const at = passedAt ?? ctx.now;
  const value = timeTrapValue(
    { ...trap, valueAtTrigger: null },
    hiderClockAt(state, run, at),
  );
  const events: Draft[] = [powerupDraft(run.id, "TimeTrapTriggered", {
    trapId,
    stationId: trap.stationId,
    value,
    passedAt: at,
    by,
    override: passedAt === null,
  })];
  if (Temporal.Duration.compare(value, ZERO) > 0) {
    const award = decideCards(
      state,
      {
        type: "AwardBonus",
        payload: { source: { kind: "time_trap", trapId }, amount: value },
        intentId: "time-trap",
      },
      { ...ctx, actor: "system" },
      env.cards,
    );
    if (!award.ok) return award;
    events.push(...award.events);
  }
  return { ok: true, events };
}

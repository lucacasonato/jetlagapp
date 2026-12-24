// The curse machine: intents, timers and follow-ups (01 §2.6, §3.5, §5.4).
//
// The play machine routes curse intents here (`run/machine.ts`). Curses talk
// to the deck and to scoring only through their system intents: `DiscardCards`
// moves the cost and the cast card, `SetRewardModifier`, `RegisterWatch`,
// `AwardBonus` and `AnswerSettlementPrompt` do the rest. One intent produces
// all its events together, and later steps see earlier ones (`Acc`).
import { forSize } from "../units.ts";
import type { DurationBySize } from "../units.ts";
import type { EffectSpec } from "../catalog/card-schema.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import { CLAIM_AUTO_CONFIRM } from "../run/constants.ts";
import {
  CARD_EVENT_TYPES,
  type CardsPort,
  decideCards,
  evolveCards,
} from "../run/cards.ts";
import {
  accept,
  type ClockTick,
  type Deadline,
  type DecideContext,
  type Decision,
  type EventDraft,
  reject,
  type Rejection,
} from "../harness.ts";
import { gateGameIntent } from "../game/machine.ts";
import { member, type RosterMember, sideOf } from "../game/state.ts";
import {
  activeRun,
  type GeoPoint,
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  type RunId,
  type RunRecord,
  runVisibility,
  type ZoneVersion,
} from "../run/state.ts";
import { createVisibility } from "../visibility.ts";
import { evolveQuestionEvent } from "../questions/engine.ts";
import {
  type QuestionEvent,
  type QuestionIntent,
  questionVisibility,
} from "../questions/state.ts";
import {
  FINAL_WAIT,
  finalWaitEnd,
  initialHangman,
  isHangman,
  planHangmanResult,
} from "./base/hangman.ts";
import { requirementSubjects } from "./base/subjects.ts";
import { castCard, type CastPlan, planCast } from "./cast.ts";
import {
  BLIND_WANDERER,
  CLAIMABLE_SUBGAMES,
  declarationCheck,
} from "./constraints.ts";
import {
  afterQuestion,
  castEffects,
  type Emit,
  guessLongShot,
  longShotGrace,
  longShotTimeout,
  precheckCast,
  predictQuestion,
  seekersFrozen,
  specialDeadlines,
  specialLive,
  specialParts,
} from "./expansion.ts";
import { CONSTRAINT_EVIDENCE } from "./hooks.ts";
import {
  judgeSniperPhoto,
  sniperAutoConfirm,
  sniperDeadlines,
  sniperGrace,
  sniperTimeout,
  submitSniperPhoto,
} from "./sniper.ts";
import {
  chaliceCharges,
  checkMapping,
  planSpottyRoll,
  rollsOwed,
} from "./restrictions.ts";
import type { CursePorts } from "./ports.ts";
import {
  cooldownRunning,
  curseOf,
  liveCurses,
  lockBlocks,
  ran,
  timerEnd,
} from "./rules.ts";
import {
  type CastId,
  CURSE_EVENT_TYPES,
  type CurseEndReason,
  type CurseEvent,
  type CurseEventType,
  type CurseId,
  type CurseInstance,
  type CurseIntent,
  curseVisibility,
  evolveCurses,
  type GateState,
} from "./state.ts";

type Draft = EventDraft<PlayEvent>;

export interface CurseEnv {
  readonly curses: CursePorts;
  readonly cards: CardsPort | undefined;
}

const cmp = Temporal.Instant.compare;
const vis = createVisibility<CurseEvent>(curseVisibility);
const runVis = createVisibility(runVisibility);

const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);

function cdraft<T extends CurseEventType>(
  runId: RunId,
  type: T,
  payload: Extract<CurseEvent, { type: T }>["payload"],
): Draft {
  return {
    type,
    runId,
    payload,
    visibility: vis.visibilityOf(type, payload as never),
  } as unknown as Draft;
}

const bySystem = (d: Draft): Draft => ({ ...d, actor: "system" }) as Draft;

// ---------------------------------------------------------------------------
// Accumulator

/** Drafts so far, and the state after them (curse and deck events only). */
class Acc implements Emit {
  state: PlayState;
  readonly drafts: Draft[] = [];
  readonly ctx: DecideContext;
  readonly env: CurseEnv;
  failure: Rejection | null = null;

  constructor(state: PlayState, ctx: DecideContext, env: CurseEnv) {
    this.state = state;
    this.ctx = ctx;
    this.env = env;
  }

  get run(): RunRecord {
    return activeRun(this.state)!;
  }

  push(...drafts: readonly Draft[]): void {
    for (const d of drafts) {
      this.drafts.push(d);
      const event = {
        ...d,
        seq: 0,
        gameId: "",
        at: this.ctx.now,
        actor: d.actor ?? this.ctx.actor,
      } as unknown as PlayEvent;
      if (CURSE_EVENT_TYPES.has(event.type)) {
        this.state = evolveCurses(this.state, event as CurseEvent);
      } else if (CARD_EVENT_TYPES.has(event.type)) {
        this.state = evolveCards(this.state, event);
      }
    }
  }

  curse(type: CurseEventType, payload: never): void {
    this.push(cdraft(this.run.id, type, payload));
  }

  /** A deck or scoring intent, as the system. */
  deck(
    type: string,
    payload: unknown,
    by: "system" | "actor" = "actor",
  ): void {
    const d = decideCards(
      this.state,
      { type, payload, intentId: "curse" } as never,
      { now: this.ctx.now, actor: "system" },
      this.env.cards,
    );
    if (!d.ok) {
      this.failure ??= d.error;
      return;
    }
    this.push(
      ...d.events.map((e) =>
        by === "system" ? bySystem(e as Draft) : e as Draft
      ),
    );
  }

  /** A zone change: a run event that the play machine folds. */
  zone(payload: ZoneVersion): void {
    this.drafts.push({
      type: "ZoneChanged",
      runId: this.run.id,
      payload,
      visibility: runVis.visibilityOf("ZoneChanged", payload),
    } as unknown as Draft);
  }

  /** A run event other than a zone change, folded by the play machine. */
  runEvent(type: string, payload: unknown): void {
    this.drafts.push({
      type,
      runId: this.run.id,
      payload,
      visibility: runVis.visibilityOf(type as never, payload as never),
    } as unknown as Draft);
  }

  /** Folds question events into the state without drafting them again. */
  fold(events: readonly Draft[]): void {
    for (const d of events) {
      if (!QUESTION_EVENT_NAMES.has(d.type)) continue;
      this.state = evolveQuestionEvent(this.state, {
        ...d,
        seq: 0,
        gameId: "",
        at: this.ctx.now,
        actor: d.actor ?? this.ctx.actor,
      } as unknown as QuestionEvent);
    }
  }

  /** Ends the curse when nothing of it is left to happen. */
  settle(id: CurseId, reason: CurseEndReason): void {
    const c = curseOf(this.run, id);
    if (c === undefined || c.status !== "active" || hasLiveParts(c, this.run)) {
      return;
    }
    this.curse("CurseEnded", { curseId: id, reason } as never);
  }
}

const QUESTION_EVENT_NAMES: ReadonlySet<string> = new Set(
  Object.keys(questionVisibility),
);

function hasLiveParts(c: CurseInstance, run: RunRecord): boolean {
  return specialLive(c, run) ||
    (c.gate !== null && c.gate.status !== "cleared") ||
    (c.constraint !== null && c.constraint.remaining > 0) ||
    (c.timed !== null && !c.timed.expired) ||
    (c.watch !== null && c.watch.status !== "triggered") ||
    c.forfeit === "pending" || c.persistent;
}

// ---------------------------------------------------------------------------
// Casting

function flatten(effects: readonly EffectSpec[]): EffectSpec[] {
  return effects.flatMap((e) =>
    e.type === "gate" && e.then !== undefined ? [e, ...flatten([e.then])] : [e]
  );
}

const durationOf = (
  v: DurationBySize | Temporal.Duration,
  size: PlayState["settings"]["size"],
): Temporal.Duration => ("S" in v ? v[size] : v);

/** The state a freshly cast curse starts with. Timers start at `now`. */
function initialParts(
  def: CardDef,
  size: PlayState["settings"]["size"],
  now: Temporal.Instant,
  curseId: CurseId,
  subjects: number,
) {
  const out = {
    gate: null as GateState | null,
    timed: null as CurseInstance["timed"],
    constraint: null as CurseInstance["constraint"],
    autoClear: null as CurseInstance["autoClear"],
    watch: null as CurseInstance["watch"],
    persistent: false,
    subgame: initialHangman(def, size),
    special: null as CurseInstance["special"],
  };
  const effects = flatten(def.effects);
  for (const e of effects) {
    switch (e.type) {
      case "gate":
        out.gate = {
          blocks: e.blocks,
          requirementId: e.clear.requirementId,
          by: e.clear.by,
          evidenceKinds: e.clear.evidence,
          dwell: e.clear.dwell === undefined
            ? null
            : durationOf(e.clear.dwell, size),
          attemptCooldown: e.clear.attemptCooldown === undefined
            ? null
            : forSize(e.clear.attemptCooldown, size),
          status: "open",
          dwellStartedAt: null,
          claim: null,
          clearedAt: null,
          clearedVia: null,
          subjects,
        };
        break;
      case "next_question_constraint":
        out.constraint = {
          constraintId: e.constraint,
          check: e.check,
          of: e.count,
          remaining: e.count,
          satisfied: false,
          evidence: [],
          declared: null,
          reference: null,
        };
        break;
      case "timed_restriction":
        out.timed = {
          timer: { startedAt: now, duration: durationOf(e.duration, size) },
          ruleId: e.ruleId,
          cooldown: e.cooldown === undefined ? null : forSize(e.cooldown, size),
          expired: false,
        };
        break;
      case "auto_clear_after":
        out.autoClear = {
          startedAt: now,
          duration: forSize(e.after, size),
        };
        break;
      case "watch":
        out.watch = {
          watchId: `watch-${curseId}` as never,
          failure: e.failure,
          award: forSize(e.award, size),
          once: e.once,
          status: "active",
          triggers: 0,
        };
        break;
      case "persistent_restriction":
      case "forced_action":
      case "question_ban":
      case "category_disable_random":
        out.persistent = true;
        break;
      case "question_area_ban":
        out.timed = {
          timer: { startedAt: now, duration: forSize(e.duration, size) },
          ruleId: "plagued_word_area_ban",
          cooldown: null,
          expired: false,
        };
        break;
      case "role_assignment":
        out.timed = {
          timer: { startedAt: now, duration: forSize(e.duration, size) },
          ruleId: e.role,
          cooldown: null,
          expired: false,
        };
        break;
      default:
        // The expansion curses' effects are in `expansion.ts`, the deck
        // changes in the deck machine and the Sniper in `sniper.ts`.
        break;
    }
  }
  const sp = specialParts(def, now);
  out.special = sp.special;
  out.persistent = out.persistent || sp.persistent;
  // A one-shot watch waits for the gate, then goes to the settlement prompt.
  if (out.watch !== null && out.watch.once && out.gate !== null) {
    out.watch = { ...out.watch, status: "pending_gate" };
  }
  return out;
}

/** A one-shot watch that is active registers its settlement prompt. */
function registerWatch(acc: Acc, c: CurseInstance): void {
  const w = c.watch;
  if (w === null || !w.once || w.status !== "active") return;
  acc.deck("RegisterWatch", {
    watchId: w.watchId,
    failure: w.failure,
    award: w.award,
    defId: c.defId,
  }, "system");
}

function decideCast(
  state: PlayState,
  run: RunRecord,
  who: RosterMember,
  payload: Extract<CurseIntent, { type: "CastCurse" }>["payload"],
  ctx: DecideContext,
  env: CurseEnv,
): Decision<PlayEvent> {
  if (env.cards === undefined) return no("error.cards_unavailable");
  const plan = planCast({
    state,
    run,
    now: ctx.now,
    who: who.id,
    payload,
    ports: env.curses,
  });
  if ("code" in plan) return no(plan.code, plan.params);
  const bad = precheckCast(plan, payload, state, run);
  if (bad !== null) return no(bad.code, bad.params);
  // Blind Wanderer measures from where the seekers stand at the cast.
  const reference =
    plan.def.effects.some((e) =>
        e.type === "next_question_constraint" &&
        e.constraint === BLIND_WANDERER
      )
      ? env.curses.conditions.seekerCentroid(ctx.now)
      : null;
  if (
    reference === null &&
    plan.def.effects.some((e) =>
      e.type === "next_question_constraint" && e.constraint === BLIND_WANDERER
    )
  ) {
    return no("error.curse_reference_unavailable");
  }
  const acc = new Acc(state, ctx, env);
  castEvents(acc, plan, payload, reference);
  if (acc.failure !== null) return no(acc.failure.code, acc.failure.params);
  return accept<PlayEvent>(...acc.drafts);
}

function castEvents(
  acc: Acc,
  plan: CastPlan,
  payload: Extract<CurseIntent, { type: "CastCurse" }>["payload"],
  reference: GeoPoint | null,
): void {
  const { def, card, curseId } = plan;
  if (plan.inputs.length > 0) {
    acc.curse("CurseConditionsEvaluated", {
      curseId,
      cardId: card.id,
      defId: def.id,
      results: plan.inputs,
    } as never);
  }
  if (plan.kind === "cost_failed") {
    acc.curse("CurseCostFailed", { cardId: card.id, defId: def.id } as never);
    return;
  }
  // First of all: the discards below let the deck open the next step of a
  // reward, and Empty Mind's cost ends the rest of it (E-21).
  if (plan.noMoreDraws && plan.kind !== "fizzle") {
    acc.deck("SetRewardModifier", { modifier: "no_more_draws" }, "system");
  }
  if (plan.discardIds.length > 0) {
    acc.deck("DiscardCards", {
      cardIds: plan.discardIds,
      reason: "cost",
      to: "discard",
    });
  }
  if (plan.kind === "fizzle") {
    acc.deck("DiscardCards", {
      cardIds: [card.id],
      reason: "curse",
      to: "discard",
    });
    acc.curse("CurseFizzled", {
      cardId: card.id,
      defId: def.id,
      face: plan.dice!.face,
      source: plan.dice!.source,
    } as never);
    return;
  }
  const parts = initialParts(
    def,
    acc.state.settings.size,
    acc.ctx.now,
    curseId,
    requirementSubjects(acc.state),
  );
  if (parts.constraint !== null && reference !== null) {
    parts.constraint = { ...parts.constraint, reference };
  }
  acc.deck("DiscardCards", {
    cardIds: [card.id],
    reason: "curse",
    to: "in_play",
  });
  acc.curse("CurseCast", {
    curseId,
    cardId: card.id,
    defId: def.id,
    params: plan.params,
    cost: plan.cost,
    serverDie: plan.serverDie,
    forfeit: plan.forfeit,
    ...parts,
  } as never);
  // Overflowing Chalice: the deck counts the charges (01 §6.4).
  const charges = chaliceCharges(def);
  if (charges > 0) {
    acc.deck("SetRewardModifier", { modifier: "chalice", charges }, "system");
  }
  castEffects(acc, plan, payload);
  registerWatchOf(acc, curseId);
  acc.settle(curseId, "applied");
}

function registerWatchOf(acc: Acc, id: CurseId): void {
  const c = curseOf(acc.run, id);
  if (c !== undefined) registerWatch(acc, c);
}

// ---------------------------------------------------------------------------
// Intents

function actorPlayer(
  state: PlayState,
  actor: DecideContext["actor"],
): RosterMember | undefined {
  const who = member(state.game, actor);
  return who === undefined || who.role !== "player" || who.teamId === null ||
      state.game.leftMembers.includes(who.id)
    ? undefined
    : who;
}

/**
 * A Duplicate that copies a curse of the hand (01 §5.3, E-35). The cast is the
 * curse's own, paid with the curse's own cost; the Duplicate is the card that
 * is spent. `DuplicatePlayed` comes first and is public like the cast.
 */
export function decideDuplicateCurse(
  state: PlayState,
  intent: Extract<PlayIntent, { type: "PlayDuplicate" }>,
  ctx: DecideContext,
  env: CurseEnv | undefined,
): Decision<PlayEvent> {
  const { cardId, targetCardId, cast } = intent.payload;
  const run = activeRun(state);
  const target = run?.deck.hand.find((c) => c.id === targetCardId);
  const d = decideCurse(
    state,
    {
      type: "CastCurse",
      intentId: intent.intentId,
      payload: { ...cast, cardId, copyOf: targetCardId },
    } as CurseIntent,
    ctx,
    env,
  );
  if (!d.ok || run === undefined || target === undefined) return d;
  const played = {
    type: "DuplicatePlayed",
    runId: run.id,
    payload: {
      cardId,
      copiedCardId: target.id,
      copiedDefId: target.defId,
      isPublic: true,
    },
    visibility: "public",
  } as unknown as Draft;
  return accept<PlayEvent>(played, ...(d.events as Draft[]));
}

export function decideCurse(
  state: PlayState,
  intent: CurseIntent,
  ctx: DecideContext,
  env: CurseEnv | undefined,
): Decision<PlayEvent> {
  if (env === undefined) return no("error.curses_unavailable");
  if (ctx.actor === "system") return no("error.not_a_player");
  const gate = gateGameIntent(state.game);
  if (gate !== null) return no(gate.code, gate.params);
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");
  if (run.phase !== "seeking") return no("error.run_not_seeking");
  const who = actorPlayer(state, ctx.actor);
  if (who === undefined) return no("error.not_a_player");
  const side = sideOf(state.game, who);
  const hider = side === "hider_team";

  const hiderOnly = (): Decision<PlayEvent> | null =>
    hider ? null : no("error.not_hider_team");
  const seekerOnly = (): Decision<PlayEvent> | null =>
    hider ? no("error.not_a_seeker") : null;

  const acc = new Acc(state, ctx, env);
  const id = run.id;

  switch (intent.type) {
    case "StartCurseCost": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      const spent = castCard(
        run.deck,
        intent.payload.cardId,
        intent.payload.copyOf,
      );
      if ("code" in spent) return no(spent.code, spent.params);
      const { card, def } = spent;
      const phys = def.costs.find((c) => c.type === "physical");
      if (
        phys?.type !== "physical" ||
        (phys.timer === undefined && phys.mustCastImmediately !== true)
      ) {
        return no("error.curse_cost_not_timed");
      }
      if (run.curses.casting !== null) {
        return no("error.curse_cast_in_progress");
      }
      // Ransom Note and Cairn cannot start while a curse could not be cast.
      if (phys.cannotStartIfLocked === true && lockBlocks(state, def)) {
        return no("error.curse_lock_held");
      }
      acc.curse("CurseCastingStarted", {
        castId: `${id}-cast-${run.curses.instances.length + 1}` as CastId,
        cardId: card.id,
        defId: def.id,
        startedAt: ctx.now,
        mustCastImmediately: phys.mustCastImmediately === true,
      } as never);
      return accept<PlayEvent>(...acc.drafts);
    }

    case "AbandonCurseCost": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      const casting = run.curses.casting;
      if (casting === null || casting.castId !== intent.payload.castId) {
        return no("error.no_cost_in_progress");
      }
      if (casting.mustCastImmediately) return no("error.curse_cannot_abandon");
      acc.curse("CurseCastingAbandoned", { castId: casting.castId } as never);
      return accept<PlayEvent>(...acc.drafts);
    }

    case "CastCurse": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      return decideCast(state, run, who, intent.payload, ctx, env);
    }

    case "ConfirmCurseClear":
    case "DisputeCurseClear": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const g = c.gate;
      const claim = g?.claim;
      if (
        g === null || g.status !== "claimed" || claim === null ||
        claim === undefined
      ) {
        return no("error.no_open_clear_claim");
      }
      if (intent.type === "ConfirmCurseClear") {
        cleared(acc, c, claim.attemptId, "hider", who.id);
      } else {
        acc.curse("CurseClearDisputed", {
          curseId: c.id,
          attemptId: claim.attemptId,
          by: who.id,
        } as never);
        // TODO(RULES-13): a dispute opens a Dispute record (01 §8.5).
        if (g.attemptCooldown !== null) {
          acc.curse("CurseCooldownStarted", {
            curseId: c.id,
            key: "attempt",
            duration: g.attemptCooldown,
          } as never);
        }
      }
      return finish(acc);
    }

    case "PredictQuestion": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      const bad = predictQuestion(acc, intent.payload);
      return bad === null ? finish(acc) : no(bad.code, bad.params);
    }

    case "GuessLongShotStation": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      const bad = guessLongShot(acc, who.id, intent.payload, env.curses);
      return bad === null ? finish(acc) : no(bad.code, bad.params);
    }

    case "SubmitSniperPhoto": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      const bad = submitSniperPhoto(acc, who.id, intent.payload);
      return bad === null ? finish(acc) : no(bad.code, bad.params);
    }

    case "ConfirmSniperPhoto":
    case "RejectSniperPhoto": {
      const denied = hiderOnly();
      if (denied !== null) return denied;
      const bad = judgeSniperPhoto(
        acc,
        who.id,
        intent.payload.curseId,
        intent.type === "ConfirmSniperPhoto",
      );
      return bad === null ? finish(acc) : no(bad.code, bad.params);
    }

    case "StartCurseDwell":
    case "ClaimCurseClear": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      // A Long Shot freeze stops progress on every other curse (01 §5.5.2).
      if (seekersFrozen(state)) return no("error.curse_frozen");
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const g = c.gate;
      if (g === null) return no("error.curse_has_no_gate");
      if (g.status === "cleared") return no("error.curse_gate_cleared");
      // A won game of hangman is claimed like any other clear. Mind Meld,
      // Oracle and Pong are claimed the same way.
      if (
        g.by !== "seekers_claim_hider_confirms" && !isHangman(c) &&
        !CLAIMABLE_SUBGAMES.has(g.requirementId)
      ) {
        return no("error.curse_not_claimable");
      }
      if (g.status === "claimed") return no("error.curse_claim_open");
      if (cooldownRunning(state, c, FINAL_WAIT, ctx.now)) {
        return no("error.curse_hangman_final_wait");
      }
      if (intent.type === "StartCurseDwell") {
        if (g.dwell === null) return no("error.curse_has_no_dwell");
        acc.curse("CurseDwellStarted", { curseId: c.id, by: who.id } as never);
        return finish(acc);
      }
      if (g.dwell !== null) {
        const spent = g.dwellStartedAt === null
          ? null
          : ran(state, "curse_duration", g.dwellStartedAt, ctx.now);
        if (spent === null || Temporal.Duration.compare(spent, g.dwell) < 0) {
          return no("error.curse_dwell_not_met");
        }
      }
      if (cooldownRunning(state, c, "attempt", ctx.now)) {
        return no("error.curse_cooldown_active", { key: "attempt" });
      }
      const evidence = intent.payload.evidence;
      if (
        g.evidenceKinds.length > 0 &&
        !evidence.some((e) => g.evidenceKinds.includes(e.kind))
      ) {
        return no("error.curse_evidence_required");
      }
      acc.curse("CurseClearClaimed", {
        curseId: c.id,
        attemptId: `${c.id}-a${c.attempts.length + 1}`,
        by: who.id,
        evidence,
      } as never);
      return finish(acc);
    }

    case "SatisfyCurseConstraint": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      if (seekersFrozen(state)) return no("error.curse_frozen");
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const k = c.constraint;
      if (k === null || k.remaining === 0) {
        return no("error.curse_no_constraint");
      }
      if (k.satisfied) return no("error.curse_constraint_satisfied");
      const needs = CONSTRAINT_EVIDENCE[k.constraintId] ?? [];
      const evidence = intent.payload.evidence ?? [];
      if (needs.length > 0 && !evidence.some((e) => needs.includes(e.kind))) {
        return no("error.curse_evidence_required");
      }
      const bad = declarationCheck(k, intent.payload.category);
      if (bad !== null) return no(bad.code, bad.params);
      acc.curse("CurseConstraintSatisfied", {
        curseId: c.id,
        by: who.id,
        evidence,
        ...(intent.payload.category === undefined
          ? {}
          : { declared: intent.payload.category }),
      } as never);
      return finish(acc);
    }

    case "StartCurseCooldown": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const t = c.timed;
      if (t === null || t.expired || t.cooldown === null) {
        return no("error.curse_no_cooldown");
      }
      const key = intent.payload.key;
      if (key === "" || key.length > 80) return no("error.curse_cooldown_key");
      if (cooldownRunning(state, c, key, ctx.now)) {
        return no("error.curse_cooldown_active", { key });
      }
      acc.curse("CurseCooldownStarted", {
        curseId: c.id,
        key,
        duration: t.cooldown,
      } as never);
      return finish(acc);
    }

    case "LogHangmanResult": {
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const plan = planHangmanResult(
        state,
        c,
        hider ? "hider_team" : "seeker_side",
        intent.payload.result,
        ctx.now,
      );
      if ("code" in plan) return no(plan.code, plan.params);
      if (plan.kind === "clear") {
        cleared(acc, c, null, "hider", who.id);
      } else {
        acc.curse("CurseHangmanLossLogged", {
          curseId: c.id,
          by: who.id,
          losses: plan.losses,
        } as never);
        acc.curse("CurseCooldownStarted", {
          curseId: c.id,
          ...plan.cooldown,
        } as never);
      }
      return finish(acc);
    }

    case "SetSpottyMapping":
    case "RollSpottyCategory": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const r = c.rest;
      if (r?.kind !== "category_disable") return no("error.curse_not_spotty");
      if (intent.type === "SetSpottyMapping") {
        if (r.rolls > 0) return no("error.curse_mapping_locked");
        const bad = checkMapping(
          state.settings.size,
          intent.payload.categories,
        );
        if (bad !== null) return no(bad.code, bad.params);
        acc.curse("CurseSpottyMappingSet", {
          curseId: c.id,
          mapping: intent.payload.categories,
          by: who.id,
        } as never);
        return finish(acc);
      }
      if (rollsOwed(run, r) <= 0) return no("error.curse_no_roll_due");
      const roll = planSpottyRoll(
        r,
        intent.payload.face,
        env.curses.rng,
        run.id,
        run.curses.diceRolls,
      );
      if ("code" in roll) return no(roll.code, roll.params);
      acc.curse("CurseCategoryRolled", {
        curseId: c.id,
        ...roll,
        by: who.id,
      } as never);
      return finish(acc);
    }

    case "CompleteForcedAction": {
      const denied = seekerOnly();
      if (denied !== null) return denied;
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      if (c.rest?.kind !== "forced_action" || c.rest.done) {
        return no("error.curse_no_forced_action");
      }
      acc.curse(
        "CurseForcedActionDone",
        { curseId: c.id, by: who.id } as never,
      );
      acc.settle(c.id, "cleared");
      return finish(acc);
    }

    case "ReportWatchFailure": {
      const c = curseOf(run, intent.payload.curseId);
      if (c === undefined || c.status !== "active") {
        return no("error.unknown_curse");
      }
      const w = c.watch;
      if (w === null || w.status === "triggered") {
        return no("error.curse_watch_spent");
      }
      if (w.status !== "active") return no("error.curse_watch_inactive");
      acc.curse("CurseWatchTriggered", {
        curseId: c.id,
        failure: w.failure,
        by: who.id,
        triggers: w.triggers + 1,
      } as never);
      if (w.once) {
        acc.deck(
          "AnswerSettlementPrompt",
          { watchId: w.watchId, failed: true },
          "system",
        );
      } else {
        acc.deck("AwardBonus", {
          source: { kind: "curse_penalty", defId: c.defId, failure: w.failure },
          amount: w.award,
        }, "system");
      }
      acc.settle(c.id, "watch_triggered");
      return finish(acc);
    }
  }
}

function finish(acc: Acc): Decision<PlayEvent> {
  if (acc.failure !== null) return no(acc.failure.code, acc.failure.params);
  return accept<PlayEvent>(...acc.drafts);
}

/** The gate is cleared: its watch starts, and the curse may be over. */
function cleared(
  acc: Acc,
  c: CurseInstance,
  attemptId: string | null,
  via: "hider" | "auto" | "timeout",
  by: RosterMember["id"] | null,
): void {
  acc.curse("CurseClearConfirmed", {
    curseId: c.id,
    attemptId,
    via,
    confirmedBy: by,
  } as never);
  registerWatchOf(acc, c.id);
  acc.settle(c.id, "cleared");
}

// ---------------------------------------------------------------------------
// Timers

interface DueDeadline extends Deadline {
  curseId: CurseId;
  kind:
    | "curse_expiry"
    | "curse_claim_auto_confirm"
    | "curse_auto_clear"
    | "curse_hangman_final_wait"
    | "long_shot_guess_expiry"
    | "sniper_photo_expiry"
    | "sniper_verdict_expiry";
}

function deadlinesOf(state: PlayState): DueDeadline[] {
  const run = activeRun(state);
  if (run === undefined || run.phase !== "seeking") return [];
  const out: DueDeadline[] = [];
  for (const c of liveCurses(state)) {
    const add = (
      kind: DueDeadline["kind"],
      at: Temporal.Instant | null,
    ) => {
      if (at !== null) out.push({ at, kind, curseId: c.id });
    };
    if (c.timed !== null && !c.timed.expired) {
      add("curse_expiry", timerEnd(state, "curse_duration", c.timed.timer));
    }
    const g = c.gate;
    if (g !== null && g.status === "claimed" && g.claim !== null) {
      add(
        "curse_claim_auto_confirm",
        timerEnd(state, "claim_auto_confirm", {
          startedAt: g.claim.at,
          duration: CLAIM_AUTO_CONFIRM.add(g.claim.graceExtension),
        }),
      );
    }
    add("curse_hangman_final_wait", finalWaitEnd(state, c));
    if (g !== null && g.status !== "cleared" && c.autoClear !== null) {
      add(
        "curse_auto_clear",
        timerEnd(state, "seabird_auto_clear", c.autoClear),
      );
    }
  }
  out.push(...specialDeadlines(state), ...sniperDeadlines(state));
  return out;
}

export function curseDeadlines(state: PlayState): Deadline[] {
  return deadlinesOf(state);
}

/** Every curse deadline at or before the tick. */
export function tickCurses(
  state: PlayState,
  tick: ClockTick,
  ctx: DecideContext,
  env: CurseEnv | undefined,
): Draft[] {
  if (env === undefined) return [];
  const due = deadlinesOf(state).filter((d) => cmp(d.at, tick.at) <= 0)
    .sort((a, b) => cmp(a.at, b.at));
  if (due.length === 0) return [];
  const acc = new Acc(state, ctx, env);
  for (const d of due) {
    const c = curseOf(acc.run, d.curseId);
    if (c === undefined || c.status !== "active") continue;
    switch (d.kind) {
      case "curse_expiry":
        if (c.timed === null || c.timed.expired) break;
        acc.curse("CurseExpired", { curseId: c.id } as never);
        acc.settle(c.id, "expired");
        break;
      case "curse_claim_auto_confirm":
        if (c.gate?.status !== "claimed") break;
        cleared(acc, c, c.gate.claim?.attemptId ?? null, "auto", null);
        break;
      case "curse_auto_clear":
      case "curse_hangman_final_wait":
        if (c.gate === null || c.gate.status === "cleared") break;
        cleared(acc, c, null, "timeout", null);
        break;
      case "long_shot_guess_expiry":
        longShotTimeout(acc, c);
        break;
      case "sniper_photo_expiry":
        sniperTimeout(acc, c);
        break;
      case "sniper_verdict_expiry":
        sniperAutoConfirm(acc, c);
        break;
    }
  }
  return acc.drafts.map(bySystem);
}

/**
 * Outage grace (PLAN R15): the hider confirms a clear claim in the app, so
 * that auto-confirm moves. Durations, cooldowns and dwell are real-world
 * timers and stay.
 */
export function curseOutageGrace(
  state: PlayState,
  outage: { from: Temporal.Instant; to: Temporal.Instant },
): Draft[] {
  const run = activeRun(state);
  if (run === undefined || run.phase !== "seeking") return [];
  const out: Draft[] = [];
  for (const g of longShotGrace(state, outage)) {
    out.push(bySystem(cdraft(run.id, "LongShotDeadlineExtended", {
      curseId: g.curseId,
      from: outage.from,
      to: outage.to,
      extendBy: g.extendBy,
    })));
  }
  for (const g of sniperGrace(state, outage)) {
    out.push(bySystem(cdraft(run.id, "SniperDeadlineExtended", {
      curseId: g.curseId,
      target: g.target,
      from: outage.from,
      to: outage.to,
      extendBy: g.extendBy,
    })));
  }
  for (const c of liveCurses(state)) {
    const g = c.gate;
    if (g === null || g.status !== "claimed" || g.claim === null) continue;
    const due = timerEnd(state, "claim_auto_confirm", {
      startedAt: g.claim.at,
      duration: CLAIM_AUTO_CONFIRM.add(g.claim.graceExtension),
    });
    if (due === null || cmp(due, outage.from) < 0 || cmp(due, outage.to) > 0) {
      continue;
    }
    out.push(bySystem(cdraft(run.id, "CurseClaimDeadlineExtended", {
      curseId: c.id,
      from: outage.from,
      to: outage.to,
      extendBy: outage.from.until(outage.to),
    })));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Follow-ups of question intents

/**
 * After a question intent was accepted: an ask uses up one of every
 * next-question constraint, and an on-time answer uses up a forfeited reward
 * (01 §5.5). The question engine reads the same state through the hooks.
 */
export function curseAfterQuestion(
  state: PlayState,
  intent: QuestionIntent,
  events: readonly Draft[],
  ctx: DecideContext,
  env: CurseEnv | undefined,
): Draft[] {
  if (env === undefined || activeRun(state) === undefined) return [];
  const acc = new Acc(state, ctx, env);
  acc.fold(events);
  if (intent.type === "AskQuestion") {
    const asked = events.find((e) =>
      e.type === "QuestionAsked" &&
      (e as QuestionEvent & { type: "QuestionAsked" }).payload
          .replacedQuestionId === null
    ) as (QuestionEvent & { type: "QuestionAsked" }) | undefined;
    if (asked !== undefined) {
      for (const c of liveCurses(state)) {
        const k = c.constraint;
        if (k === null || k.remaining === 0) continue;
        acc.curse("CurseCounterDecremented", {
          curseId: c.id,
          remaining: k.remaining - 1,
          questionId: asked.payload.questionId,
        } as never);
        acc.settle(c.id, "counter_exhausted");
      }
    }
  } else if (intent.type === "SendAnswer") {
    const answered = events.find((e) => e.type === "QuestionAnswered") as
      | (QuestionEvent & { type: "QuestionAnswered" })
      | undefined;
    if (answered !== undefined && !answered.payload.late) {
      for (const c of liveCurses(state)) {
        if (c.forfeit !== "pending") continue;
        acc.curse("CurseRewardForfeitUsed", {
          curseId: c.id,
          questionId: answered.payload.questionId,
        } as never);
        acc.settle(c.id, "forfeit_used");
      }
    }
  }
  afterQuestion(
    acc,
    intent.type,
    events as unknown as Parameters<typeof afterQuestion>[2],
    env.curses.rng,
  );
  return acc.drafts.map(bySystem);
}

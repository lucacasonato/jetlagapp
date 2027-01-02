// What the curse screens show (03 §2.9.6, §2.9.7, §5.9, §5.10), derived from
// the run's curse state. Pure: a state goes in, plain view data comes out. The
// state is what this viewer's streams carried, so a seeker's has no hider-only
// part (the casting in progress, the condition inputs, a fizzled curse), and
// nothing here can show what the viewer was not sent. The server decides every
// cast and every clear; this says what the screen offers and why not.
import {
  activePlayers,
  activeRun,
  type CardDef,
  cardDef,
  type CardInstance,
  clockStateOf,
  type CurseInstance,
  type EvidenceKind,
  exclusionsOf,
  holdsLock,
  liveCurses,
  type PlayState,
  remaining,
  type RunRecord,
  sideOf,
  type Size,
  withRun,
} from "@jetlag/rules";
import { CLAIM_AUTO_CONFIRM } from "@jetlag/rules";
import type { MsgRef } from "@jetlag/i18n";
import type {
  ActiveItem,
  CardView,
  ClaimView,
  CurseCondition,
  CurseCounter,
  CursePenalty,
  CurseState,
  CurseTimer,
  DiscardConstraint,
  EvidenceRef,
  GateHandle,
  Handle,
} from "@jetlag/ui";

export type {
  ClaimView,
  ConstraintHandle,
  EvidenceRef,
  GateHandle,
  Handle,
  HangmanHandle,
  SpottyHandle,
  WatchHandle,
} from "@jetlag/ui";
import { ref } from "../screens.ts";
import { cardArgs, cardViewOf, conditionArgs } from "./cards.ts";

type Args = MsgRef["params"];

// -- the curses of a run ------------------------------------------------------

export interface CurseCostView {
  readonly evidence: readonly EvidenceRef[];
  /** A count, a duration in seconds or a text, as the cast recorded it. */
  readonly record: string | number | null;
  readonly dice: {
    readonly face: number;
    readonly source: "server" | "physical";
  } | null;
  /** The condition ids the hider asserted, for "Cast without location check". */
  readonly asserted: readonly string[];
}

export interface CurseView {
  readonly id: string;
  readonly defId: string;
  readonly cardId: string;
  readonly name: MsgRef;
  readonly text: MsgRef;
  readonly clarification: MsgRef | undefined;
  readonly state: CurseState;
  readonly blocks: readonly ("questions" | "transit")[];
  readonly castAt: Temporal.Instant;
  readonly cost: CurseCostView;
  /** The line the seekers have to meet to clear it, as a checklist. */
  readonly conditions: readonly CurseCondition[];
  /** The rest of what the curse does: its rule, its constraint and its penalty. */
  readonly effects: readonly MsgRef[];
  readonly timers: readonly CurseTimer[];
  readonly counters: readonly CurseCounter[];
  readonly penalty: CursePenalty | undefined;
  readonly claim: ClaimView | undefined;
  readonly handle: Handle;
  /** The curse keeps the lock: no other curse can be cast meanwhile. */
  readonly locks: boolean;
  readonly live: boolean;
}

export interface CursesModel {
  /** Live curses first, oldest first, then the ones that ended, newest first. */
  readonly curses: readonly CurseView[];
  readonly byId: ReadonlyMap<string, CurseView>;
  /** The curse that keeps the lock and so blocks asking: it is the sheet's. */
  readonly blocking: CurseView | undefined;
  readonly strip: readonly ActiveItem[];
}

export interface CurseContext {
  readonly size: Size;
  readonly now: Temporal.Instant;
}

const duration = (value: unknown): Temporal.Duration | undefined =>
  value instanceof Temporal.Duration ? value : undefined;

function bySizeDuration(
  value: unknown,
  size: Size,
): Temporal.Duration | undefined {
  if (value instanceof Temporal.Duration) return value;
  if (typeof value === "object" && value !== null && size in value) {
    return duration((value as Record<string, unknown>)[size]);
  }
  return undefined;
}

/** A timer on the game clock, as the countdowns take it. */
export function timerOf(
  state: PlayState,
  id: string,
  kind: CurseTimer["kind"],
  label: MsgRef,
  timer: { startedAt: Temporal.Instant; duration: Temporal.Duration },
  timerKind: Parameters<typeof remaining>[0],
  now: Temporal.Instant,
): CurseTimer {
  // A Move window does not stop curse timers (01 §3.2): only pauses and rests.
  const ex = withRun(exclusionsOf(state.game), {
    moveWindows: [],
    overdueQuestions: [],
  });
  const left = remaining(timerKind, timer, now, ex);
  const clock = clockStateOf(state.game);
  const frozen = clock !== null && clock !== "active";
  const since = [...state.game.pauses, ...state.game.rests].map((p) =>
    "pausedAt" in p ? p.pausedAt : p.startedAt
  ).at(-1);
  return frozen
    ? {
      id,
      kind,
      label,
      deadline: now.add(left),
      startedAt: timer.startedAt,
      remainingAtPause: left,
      pausedAt: since ?? now,
      pausedReason: clock === "resting" ? "rest" : "game",
    }
    : { id, kind, label, deadline: now.add(left), startedAt: timer.startedAt };
}

function evidenceOf(
  list: readonly { kind: EvidenceKind; ref: string; caption?: string }[],
  prefix: string,
): EvidenceRef[] {
  return list.map((item, index) => ({
    id: `${prefix}-${index}`,
    kind: item.kind,
    ref: item.ref,
    ...(item.caption === undefined ? {} : { caption: item.caption }),
  }));
}

/** The gate of a curse that blocks, for the page that clears it. */
function gateHandle(
  state: PlayState,
  c: CurseInstance,
  def: CardDef,
  size: Size,
  now: Temporal.Instant,
): GateHandle | undefined {
  const g = c.gate;
  if (g === null || g.status === "cleared") return undefined;
  const dwellTimer = g.dwell !== null && g.dwellStartedAt !== null
    ? timerOf(
      state,
      `${c.id}-dwell`,
      "curse",
      ref("game.curse.timer.dwell"),
      { startedAt: g.dwellStartedAt, duration: g.dwell },
      "curse_duration",
      now,
    )
    : undefined;
  const dwellLeft = dwellTimer === undefined
    ? undefined
    : (dwellTimer.remainingAtPause ?? now.until(dwellTimer.deadline));
  const dwellMet = g.dwell === null ||
    (dwellLeft !== undefined && dwellLeft.total("second") <= 0);
  const attempt = c.cooldowns.find((k) => k.key === "attempt");
  const cooldown = attempt === undefined ? undefined : timerOf(
    state,
    `${c.id}-attempt`,
    "cooldown",
    ref("game.curse.timer.attempt"),
    attempt.timer,
    "curse_cooldown",
    now,
  );
  const cooling = cooldown !== undefined &&
    (cooldown.remainingAtPause ?? now.until(cooldown.deadline)).total(
        "second",
      ) > 0;
  const hangman = c.subgame?.kind === "hangman";
  const finalWait = c.cooldowns.find((k) => k.key === "final_wait");
  const waiting = hangman && finalWait !== undefined;
  const claim = g.status === "claimed";
  const blocked: MsgRef | undefined = claim
    ? ref("game.curse.blocked.claimed")
    : waiting
    ? ref("game.curse.blocked.finalWait")
    : g.dwell !== null && g.dwellStartedAt === null
    ? ref("game.curse.blocked.dwellFirst")
    : !dwellMet
    ? ref("game.curse.blocked.dwell")
    : cooling
    ? ref("game.curse.blocked.cooldown")
    : undefined;
  void size;
  void def;
  return {
    requirement: ref(
      `clear.${g.requirementId}.requirement`,
      requirementArgs(def, size),
    ),
    evidence: g.evidenceKinds,
    status: claim ? "claimed" : "open",
    dwell: g.dwell === null ? undefined : {
      duration: g.dwell,
      started: g.dwellStartedAt !== null,
      timer: dwellTimer,
      met: dwellMet,
    },
    cooldown: cooling ? cooldown : undefined,
    subgame: hangman ? "hangman" : undefined,
    blocked,
  };
}

function requirementArgs(def: CardDef, size: Size): Args {
  return cardArgs(def, size) as Args;
}

/** One curse as the screens show it. */
export function curseViewOf(
  state: PlayState,
  run: RunRecord,
  c: CurseInstance,
  ctx: CurseContext,
): CurseView | undefined {
  const def = cardDef(c.defId);
  if (def === undefined) return undefined;
  const { size, now } = ctx;
  const params = cardArgs(def, size) as Args;
  const g = c.gate;
  const gateOpen = g !== null && g.status !== "cleared";
  const live = c.status === "active";
  const constraintOpen = c.constraint !== null && c.constraint.remaining > 0 &&
    !c.constraint.satisfied;
  const blocks: ("questions" | "transit")[] = gateOpen
    ? [...g.blocks]
    : constraintOpen
    ? ["questions"]
    : [];
  const locks = live && holdsLock(c);
  const state2: CurseState = !live
    ? endedState(c)
    : g?.status === "claimed"
    ? "awaitingVerification"
    : locks && blocks.length > 0
    ? "activeBlocking"
    : "active";

  // Timers: the rule's own duration, a dwell, the waits and the claim's.
  const timers: CurseTimer[] = [];
  if (live && c.timed !== null && !c.timed.expired) {
    timers.push(timerOf(
      state,
      `${c.id}-duration`,
      "curse",
      ref("game.curse.timer.duration"),
      c.timed.timer,
      "curse_duration",
      now,
    ));
  }
  const gate = live ? gateHandle(state, c, def, size, now) : undefined;
  if (gate?.dwell?.timer !== undefined) timers.push(gate.dwell.timer);
  if (gate?.cooldown !== undefined) timers.push(gate.cooldown);
  if (live && c.autoClear !== null && gateOpen) {
    timers.push(timerOf(
      state,
      `${c.id}-auto`,
      "curse",
      ref("game.curse.timer.autoClear"),
      c.autoClear,
      "seabird_auto_clear",
      now,
    ));
  }
  const hangmanWait = c.cooldowns.find((k) => k.key === "final_wait");
  const finalWait = live && hangmanWait !== undefined
    ? timerOf(
      state,
      `${c.id}-final`,
      "cooldown",
      ref("game.curse.timer.finalWait"),
      hangmanWait.timer,
      "curse_cooldown",
      now,
    )
    : undefined;
  if (finalWait !== undefined) timers.push(finalWait);
  // Doorways of the Jammed Door each have a wait of their own.
  if (live) {
    for (const k of c.cooldowns) {
      if (!k.key.startsWith("doorway:")) continue;
      const timer = timerOf(
        state,
        `${c.id}-${k.key}`,
        "cooldown",
        ref("game.curse.timer.doorway", {
          name: k.key.slice("doorway:".length),
        }),
        k.timer,
        "curse_cooldown",
        now,
      );
      if (
        (timer.remainingAtPause ?? now.until(timer.deadline)).total("second") >
          0
      ) {
        timers.push(timer);
      }
    }
  }

  let claim: ClaimView | undefined;
  if (live && g?.status === "claimed" && g.claim !== null) {
    const attempt = c.attempts.find((a) => a.id === g.claim?.attemptId);
    claim = {
      attemptId: g.claim.attemptId,
      by: attempt?.by ?? "",
      at: g.claim.at,
      evidence: evidenceOf(attempt?.evidence ?? [], `${c.id}-claim`),
      autoConfirm: timerOf(
        state,
        `${c.id}-claim`,
        "generic",
        ref("game.curse.timer.claim"),
        {
          startedAt: g.claim.at,
          duration: CLAIM_AUTO_CONFIRM.add(g.claim.graceExtension),
        },
        "claim_auto_confirm",
        now,
      ),
    };
  }

  const counters: CurseCounter[] = [];
  if (live && c.constraint !== null && c.constraint.of > 1) {
    counters.push({
      id: `${c.id}-constraint`,
      label: ref("game.curse.counterOf.questions"),
      done: c.constraint.of - c.constraint.remaining,
      total: c.constraint.of,
    });
  }
  if (c.subgame?.kind === "hangman") {
    counters.push({
      id: `${c.id}-hangman`,
      label: ref("game.curse.counterOf.losses"),
      done: c.subgame.losses,
      total: c.subgame.limit,
    });
  }

  const effects: MsgRef[] = [];
  for (const effect of def.effects) {
    if (effect.type === "timed_restriction") {
      effects.push(ref(`effect.${effect.ruleId}`, params));
    } else if (
      effect.type === "persistent_restriction" ||
      effect.type === "forced_action"
    ) {
      effects.push(ref(`effect.${effect.ruleId}`, params));
    } else if (effect.type === "next_question_constraint") {
      effects.push(ref(`effect.constraint.${effect.constraint}`, params));
    }
  }

  const watch = c.watch;
  const penalty: CursePenalty | undefined = watch === null ? undefined : {
    label: ref(`effect.watch.${watch.failure}`, params),
    award: watch.award,
    awarded: watch.triggers > 0 && watch.status === "triggered",
  };

  const handle: Handle = live
    ? {
      gate,
      ...(c.constraint !== null && c.constraint.remaining > 0 &&
          def.effects.some((e) => e.type === "next_question_constraint")
        ? {
          constraint: {
            text: ref(
              `effect.constraint.${c.constraint.constraintId}`,
              params,
            ),
            remaining: c.constraint.remaining,
            total: c.constraint.of,
            satisfied: c.constraint.satisfied,
            evidence: constraintEvidence(c.constraint.constraintId),
          },
        }
        : {}),
      ...(watch !== null && watch.status === "active"
        ? {
          watch: {
            text: ref(`effect.watch.${watch.failure}`, params),
            award: watch.award,
            open: true,
            triggers: watch.triggers,
          },
        }
        : {}),
      ...(c.subgame?.kind === "hangman"
        ? {
          hangman: {
            losses: c.subgame.losses,
            limit: c.subgame.limit,
            finalWait,
          },
        }
        : {}),
      ...(c.rest?.kind === "category_disable"
        ? {
          spotty: {
            mapping: c.rest.mapping,
            disabled: c.rest.disabled,
            owed: spottyOwed(run, c),
            editable: c.rest.rolls === 0,
            faces: c.rest.mapping.length,
          },
        }
        : {}),
      ...(c.timed !== null && !c.timed.expired && c.timed.cooldown !== null
        ? { doorways: { cooldown: c.timed.cooldown } }
        : {}),
      ...(c.rest?.kind === "forced_action"
        ? {
          forced: {
            text: ref(`effect.${c.rest.ruleId}`, params),
            done: c.rest.done,
          },
        }
        : {}),
    }
    : {};

  const requirement = gate?.requirement;
  const conditions: CurseCondition[] = requirement === undefined ? [] : [{
    id: `${c.id}-clear`,
    label: requirement,
    status: g?.status === "claimed" ? "checked" : "unchecked",
    needsEvidence: (g?.evidenceKinds.length ?? 0) > 0,
  }];

  return {
    id: c.id,
    defId: c.defId,
    cardId: c.cardId,
    name: ref(`card.${def.id}.name`),
    text: ref(`card.${def.id}.text`, params),
    clarification: def.hasClarification
      ? ref(`card.${def.id}.clarification`, params)
      : undefined,
    state: state2,
    blocks,
    castAt: c.castAt,
    cost: {
      evidence: evidenceOf(c.cost.evidence, `${c.id}-cost`),
      record: c.cost.record,
      dice: c.cost.dice,
      asserted: c.cost.conditions.filter((k) =>
        k.outcome === "asserted_inputs_stale" ||
        k.outcome === "asserted_inputs_missing"
      ).map((k) => k.conditionId),
    },
    conditions,
    effects,
    timers,
    counters,
    penalty,
    claim,
    handle,
    locks,
    live,
  };
}

function spottyOwed(run: RunRecord, c: CurseInstance): number {
  const rest = c.rest;
  if (rest?.kind !== "category_disable") return 0;
  const asked = run.questions.slice(rest.questionsAtCast)
    .filter((q) => q.replacedQuestionId === null).length;
  return Math.max(0, 1 + asked - rest.rolls);
}

/** Evidence the seekers attach when they declare a constraint met (01 §8.2). */
function constraintEvidence(id: string): EvidenceKind[] {
  return id === "ransom_note_photo_attached" ||
      id === "quill_category_matches_spelled" ||
      id === "post_office_letter_mailed"
    ? ["photo"]
    : [];
}

function endedState(c: CurseInstance): CurseState {
  switch (c.endReason) {
    case "expired":
      return "expired";
    case "watch_triggered":
      return "penaltyAwarded";
    case "cleared":
      return c.gate?.clearedVia === "auto" || c.gate?.clearedVia === "timeout"
        ? "autoCleared"
        : "cleared";
    default:
      return "cleared";
  }
}

/** The curses of the active run, for the page, the sheet and the strip. */
export function deriveCurses(
  state: PlayState,
  ctx: CurseContext,
): CursesModel {
  const run = activeRun(state);
  if (run === undefined) {
    return { curses: [], byId: new Map(), blocking: undefined, strip: [] };
  }
  const all = run.curses.instances.flatMap((c) => {
    const view = curseViewOf(state, run, c, ctx);
    return view === undefined ? [] : [view];
  });
  const live = all.filter((c) => c.live);
  const ended = all.filter((c) => !c.live).toReversed();
  const curses = [...live, ...ended];
  const blocking = live.find((c) => c.locks && c.blocks.length > 0);
  return {
    curses,
    byId: new Map(curses.map((c) => [c.id, c])),
    blocking,
    strip: live.map((c): ActiveItem => {
      const first = c.timers.find((t) => t.kind === "curse");
      return {
        id: `curse-${c.id}`,
        kind: "curse",
        label: c.name,
        blocking: c.state === "activeBlocking" ||
          c.state === "awaitingVerification",
        ...(first === undefined ? { untilCleared: true } : {
          timer: {
            kind: "curse" as const,
            deadline: first.deadline,
            ...(first.startedAt === undefined
              ? {}
              : { startedAt: first.startedAt }),
            ...(first.pausedAt === undefined
              ? {}
              : { pausedAt: first.pausedAt }),
            ...(first.pausedReason === undefined
              ? {}
              : { pausedReason: first.pausedReason }),
            ...(first.remainingAtPause === undefined
              ? {}
              : { remainingAtPause: first.remainingAtPause }),
          },
        }),
      };
    }),
  };
}

// -- casting -------------------------------------------------------------------

/** What a cast needs from the hider besides the cost. */
export type ParamKind =
  | "country"
  | "banned"
  | "destination"
  | "pattern"
  /** Gilded Inquiry: the question the hider picks in secret. */
  | "secret"
  /** Passenger Princess: the seeker the hider picks. */
  | "member";

export interface CostLine {
  readonly kind:
    | "discard"
    | "dice"
    | "physical"
    | "condition"
    | "info";
  readonly text: MsgRef | undefined;
}

export interface DiscardPlan {
  readonly constraint: DiscardConstraint;
  /** The hand without the curse being cast. */
  readonly cards: readonly CardView[];
  readonly ineligible: Readonly<Record<string, MsgRef>>;
  readonly discardMe: string | undefined;
}

export interface PhysicalPlan {
  readonly evidence: readonly EvidenceKind[];
  readonly record:
    | "count"
    | "duration"
    | "distance"
    | "category"
    | "percent"
    | "century"
    | "attributes"
    | undefined;
  /** The cost has a timer that starts it (Labyrinth, Bird Guide, Cairn). */
  readonly timer: Temporal.Duration | undefined;
  /** The cost starts before the cast, and the cast comes at once (Cairn, Ransom Note). */
  readonly immediate: boolean;
  readonly canFail: boolean;
  readonly instruction: MsgRef;
}

export interface ConditionPlan {
  readonly id: string;
  readonly level: "computed" | "classifier" | "asserted";
  readonly label: MsgRef;
}

export interface CastPlanView {
  readonly cardId: string;
  readonly defId: string;
  readonly discard: DiscardPlan | undefined;
  /** The whole hand goes (Drained Brain): the screen asks to confirm. */
  readonly discardsHand: boolean;
  readonly dice: { readonly noEffectOn: readonly number[] } | undefined;
  readonly physical: PhysicalPlan | undefined;
  readonly conditions: readonly ConditionPlan[];
  readonly params: readonly ParamKind[];
  /** Costs that ask for nothing but a yes (forfeit, tracker, home address). */
  readonly info: readonly MsgRef[];
  readonly homeAddress: boolean;
  /** The cost started and is running: the card is "casting in progress". */
  readonly started: boolean;
  readonly startedAt: Temporal.Instant | undefined;
  readonly mustCastImmediately: boolean;
}

export interface CastOptionView {
  readonly card: CardView;
  readonly castable:
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: MsgRef };
  readonly plan: CastPlanView;
  readonly clarification: MsgRef | undefined;
}

export interface CastModel {
  readonly options: readonly CastOptionView[];
  /** A cost the hider started is open: the card it is for. */
  readonly casting: string | undefined;
  /** A kept card that has to be cast now (Empty Mind), if there is one. */
  readonly now: string | undefined;
  /** Why no curse can be cast now, if none can. */
  readonly lock: MsgRef | undefined;
}

/** Whether the game clock allows play, by the phase. */
function lockHeld(state: PlayState, def: CardDef): boolean {
  if (!liveCurses(state).some(holdsLock)) return false;
  const mode = state.settings.curseLock ?? "strict";
  return mode === "strict" || def.lock === "gating";
}

const NOTHING = "x_nothing";

const isTimeBonus = (d: CardDef) =>
  d.kind === "time_bonus" || d.kind === "time_bonus_pct";

type DiscardCost = Extract<
  CardDef["costs"][number],
  { type: `discard_${string}` }
>;

const isDiscard = (c: CardDef["costs"][number]): c is DiscardCost =>
  c.type.startsWith("discard");

function eligibleFor(cost: DiscardCost, d: CardDef): MsgRef | undefined {
  switch (cost.type) {
    case "discard_any":
      return d.id === NOTHING ? ref("game.cast.ineligible.nothing") : undefined;
    case "discard_kind": {
      const ok = cost.kind === "curse"
        ? d.kind === "curse"
        : cost.kind === "powerup"
        ? d.countsAsPowerupForCosts
        : isTimeBonus(d);
      return ok ? undefined : ref(`game.cast.ineligible.${cost.kind}`);
    }
    case "discard_def":
      return cost.defIds.includes(d.id)
        ? undefined
        : ref("game.cast.ineligible.other");
    case "discard_time_minutes":
      return d.kind === "time_bonus"
        ? undefined
        : ref("game.cast.ineligible.minutes");
    default:
      return undefined;
  }
}

function discardPlan(
  cost: DiscardCost,
  hand: readonly CardInstance[],
  self: CardInstance,
  size: Size,
): DiscardPlan {
  const others = hand.filter((c) => c.id !== self.id);
  const cards: CardView[] = [];
  const ineligible: Record<string, MsgRef> = {};
  let discardMe: string | undefined;
  for (const instance of others) {
    const view = cardViewOf(instance, size);
    const d = cardDef(instance.defId);
    if (view === undefined || d === undefined) continue;
    cards.push(view);
    if (d.play.kind === "payment_only") discardMe = view.id;
    const why = cost.type === "discard_hand" ? undefined : eligibleFor(cost, d);
    if (why !== undefined) ineligible[view.id] = why;
  }
  const constraint: DiscardConstraint = cost.type === "discard_hand"
    ? { type: "hand" }
    : cost.type === "discard_time_minutes"
    ? { type: "minutes", atLeast: cost.atLeast[size] }
    : { type: "count", count: cost.count };
  return { constraint, cards, ineligible, discardMe };
}

function conditionPlans(def: CardDef, size: Size): ConditionPlan[] {
  return def.costs.flatMap((c) =>
    c.type === "condition"
      ? [{
        id: c.id,
        level: c.check,
        label: ref(
          `condition.${c.id}.label`,
          conditionArgs(c.params, size) as Args,
        ),
      }]
      : []
  );
}

function paramsOf(def: CardDef): ParamKind[] {
  const out: ParamKind[] = [];
  if (def.id === "curse_distant_cuisine") out.push("country");
  if (def.effects.some((e) => e.type === "question_ban")) out.push("banned");
  if (def.id === "curse_mediocre_travel_agent") out.push("destination");
  if (def.id === "curse_u_turn") out.push("pattern");
  if (def.effects.some((e) => e.type === "secret_question_trap")) {
    out.push("secret");
  }
  if (def.effects.some((e) => e.type === "role_assignment")) {
    out.push("member");
  }
  return out;
}

/** The plan of the cast of one curse card of the hand. */
export function castPlanOf(
  run: RunRecord,
  card: CardInstance,
  def: CardDef,
  size: Size,
): CastPlanView {
  const discard = def.costs.find(isDiscard);
  const physical = def.costs.find((c) => c.type === "physical");
  const die = def.costs.find((c) => c.type === "dice");
  const info: MsgRef[] = [];
  for (const c of def.costs) {
    if (c.type === "forfeit_next_reward") {
      info.push(ref("game.cast.info.forfeit"));
    } else if (c.type === "no_more_draws") {
      info.push(ref("game.cast.info.noMoreDraws"));
    } else if (c.type === "tracker_reversed") {
      info.push(ref("game.cast.info.tracker"));
    } else if (c.type === "zone_radius") info.push(ref("game.cast.info.zone"));
  }
  const casting = run.curses.casting;
  const timer = physical?.type === "physical" && physical.timer !== undefined
    ? bySizeDuration(physical.timer, size)
    : undefined;
  return {
    cardId: card.id,
    defId: def.id,
    discard: discard === undefined
      ? undefined
      : discardPlan(discard, run.deck.hand, card, size),
    discardsHand: discard?.type === "discard_hand",
    dice: die?.type === "dice" ? { noEffectOn: die.noEffectOn } : undefined,
    physical: physical?.type === "physical"
      ? {
        evidence: physical.evidence,
        record: physical.record,
        timer,
        immediate: physical.mustCastImmediately === true,
        canFail: physical.canFail === true,
        instruction: ref(`card.${def.id}.cost`, cardArgs(def, size) as Args),
      }
      : undefined,
    conditions: conditionPlans(def, size),
    params: paramsOf(def),
    info,
    homeAddress: def.costs.some((c) => c.type === "share_home_address"),
    started: casting !== null && casting.cardId === card.id,
    startedAt: casting !== null && casting.cardId === card.id
      ? casting.startedAt
      : undefined,
    mustCastImmediately: casting?.cardId === card.id &&
      casting.mustCastImmediately,
  };
}

export interface CastContext {
  readonly size: Size;
  /** The game clock, from the shell's model. */
  readonly clock: "active" | "paused" | "resting" | null;
}

/** The curses of the hand and whether each can be cast now. */
export function deriveCast(
  state: PlayState,
  ctx: CastContext,
): CastModel | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const casting = run.curses.casting;
  const seekers =
    activePlayers(state.game).filter((m) =>
      sideOf(state.game, m) === "seeker_side"
    ).length;
  const blockingCurse = liveCurses(state).find(holdsLock);
  const blockedName = blockingCurse === undefined
    ? undefined
    : ref(`card.${blockingCurse.defId}.name`);
  const options: CastOptionView[] = [];
  // A card kept with "cast when kept" (Empty Mind) is not in the hand: it is
  // cast from where it lies, ahead of the hand.
  for (const card of [...run.deck.castNow, ...run.deck.hand]) {
    const def = cardDef(card.defId);
    const view = cardViewOf(card, ctx.size);
    if (def === undefined || view === undefined || def.kind !== "curse") {
      continue;
    }
    const plan = castPlanOf(run, card, def, ctx.size);
    let reason: MsgRef | undefined;
    if (run.phase !== "seeking") reason = ref("game.hand.reason.notSeeking");
    else if (ctx.clock !== "active") reason = ref("game.hand.reason.paused");
    else if (casting !== null && casting.cardId !== card.id) {
      reason = ref("game.cast.reason.inProgress");
    } else if (
      casting?.mustCastImmediately !== true && lockHeld(state, def) &&
      blockedName !== undefined
    ) {
      reason = ref("game.cast.reason.blocked", { name: blockedName });
    } else if (def.notInEndGame && run.endGame !== null) {
      reason = ref("game.cast.reason.endGame");
    } else if (def.minSeekers !== undefined && seekers < def.minSeekers) {
      reason = ref("game.cast.reason.minSeekers", { min: def.minSeekers });
    }
    options.push({
      card: view,
      castable: reason === undefined ? { ok: true } : { ok: false, reason },
      plan,
      clarification: def.hasClarification
        ? ref(`card.${def.id}.clarification`, cardArgs(def, ctx.size) as Args)
        : undefined,
    });
  }
  return {
    options,
    casting: casting?.cardId,
    now: run.deck.castNow[0]?.id,
    lock: blockedName === undefined
      ? undefined
      : ref("game.cast.reason.blocked", { name: blockedName }),
  };
}

/**
 * Whether a curse in the hand can be cast, for the hand's own badge
 * (03 §2.9.6): castable, blocked or casting in progress.
 */
export function castableIn(
  model: CastModel | undefined,
  cardId: string,
): CastOptionView["castable"] | undefined {
  return model?.options.find((o) => o.card.id === cardId)?.castable;
}

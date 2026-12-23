// The questions engine: deciding and folding the question events inside the
// play machine (01 §2.5, §3.4, §4.3-4.8). `createPlayMachine` calls it.
import { balance, scale, ZERO } from "@jetlag/time";
import {
  type ClockTick,
  type Deadline,
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  reject,
  type Rejection,
} from "../harness.ts";
import { createVisibility } from "../visibility.ts";
import { gateGameIntent } from "../game/machine.ts";
import { member, type RosterMember, sideOf } from "../game/state.ts";
import {
  getQuestion,
  questionDeadline,
  type QuestionDef,
  type QuestionDefId,
  rewardSteps,
} from "../catalog/questions.ts";
import { lengthIn } from "../units.ts";
import {
  activeRun,
  openMoveWindow,
  type PlayEvent,
  type PlayState,
  type RunId,
  type RunRecord,
} from "../run/state.ts";
import {
  ASSERTED_CHECK_WINDOW,
  OVERDUE_REMINDER_INTERVAL,
  RECOMPUTE_MIN_INTERVAL,
  REMINDERS_BEFORE_DEADLINE,
} from "./constants.ts";
import type { GeoAnswerResult, QuestionPorts } from "./ports.ts";
import {
  askGateInput,
  deadlineAt,
  disabledReason,
  isFixUsable,
  isLate,
  isValidLength,
  openQuestion,
  projectGameTimer,
  questionOf,
  randomizePool,
  repetitionOf,
} from "./rules.ts";
import {
  type AnswerComputationRecord,
  type ComputationStatus,
  type GeoFix,
  isOpen,
  type QuestionAnswer,
  type QuestionAskedPayload,
  type QuestionEvent,
  type QuestionEventType,
  type QuestionId,
  type QuestionIntent,
  type QuestionRecord,
  questionVisibility,
  type SendAnswerHow,
  type ThermometerPins,
} from "./state.ts";

const cmp = Temporal.Instant.compare;

type Draft = EventDraft<PlayEvent>;
type Payload<T extends QuestionEventType> = Extract<
  QuestionEvent,
  { type: T }
>["payload"];

const qvis = createVisibility<QuestionEvent>(questionVisibility);

function qd<T extends QuestionEventType>(
  runId: RunId,
  type: T,
  payload: Payload<T>,
): Draft {
  return {
    type,
    runId,
    payload,
    visibility: qvis.visibilityOf(type, payload as never),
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

function updateQuestion(
  run: RunRecord,
  id: QuestionId,
  f: (q: QuestionRecord) => QuestionRecord,
): RunRecord {
  return {
    ...run,
    questions: run.questions.map((q) => (q.id === id ? f(q) : q)),
  };
}

/** Ends the open overdue interval, if there is one (one question is open at a time). */
function closeOverdue(run: RunRecord, at: Temporal.Instant): RunRecord {
  const intervals = run.exclusions.overdueQuestions;
  if (!intervals.some((i) => i.end === null)) return run;
  return {
    ...run,
    exclusions: {
      ...run.exclusions,
      overdueQuestions: intervals.map((i) =>
        i.end === null ? { start: i.start, end: at } : i
      ),
    },
  };
}

const closed = (
  q: QuestionRecord,
  outcome: NonNullable<QuestionRecord["outcome"]>,
  at: Temporal.Instant,
): QuestionRecord => ({
  ...q,
  status: "closed",
  outcome,
  closedAt: at,
});

/**
 * A run ended (found, hard-out, aborted): its open questions are cancelled and
 * the overdue interval, if any, ends. Questions that are still rewarding stay
 * so, because the hider may still resolve open offers (E-33).
 */
export function cancelOpenQuestions(
  run: RunRecord,
  at: Temporal.Instant,
): RunRecord {
  return {
    ...closeOverdue(run, at),
    questions: run.questions.map((q) =>
      isOpen(q) ? closed(q, "cancelled", at) : q
    ),
    thermometer: null,
  };
}

function askedRecord(
  p: QuestionAskedPayload,
  runId: RunId,
  at: Temporal.Instant,
): QuestionRecord {
  return {
    id: p.questionId,
    runId,
    catalogId: p.catalogId,
    category: p.category,
    answerSource: p.answerSource,
    askedBy: p.askedBy,
    askedAt: at,
    askLocation: p.askLocation,
    askLocationManual: p.askLocationManual,
    customRadius: p.customRadius,
    thermometer: p.thermometer,
    routePattern: p.routePattern,
    seekerSideFacts: p.seekerSideFacts,
    repetition: p.repetition,
    replacedQuestionId: p.replacedQuestionId,
    tricksterWindow: p.tricksterWindow,
    status: "pending",
    outcome: null,
    deadline: {
      startedAt: at,
      duration: p.deadline,
      extension: ZERO,
    },
    remindersSent: 0,
    overdueSince: null,
    computation: null,
    computations: 0,
    answer: null,
    assertedChecked: false,
    closedAt: null,
  };
}

export function evolveQuestionEvent(
  state: PlayState,
  event: QuestionEvent,
): PlayState {
  const at = event.at;
  const id = event.runId;
  switch (event.type) {
    case "ThermometerStarted":
      return updateRun(state, id, (r) => ({
        ...r,
        thermometer: {
          catalogId: event.payload.catalogId,
          startFix: event.payload.startFix,
          startManual: event.payload.startManual,
          startedAt: at,
        },
      }));

    case "ThermometerCancelled":
      return updateRun(state, id, (r) => ({ ...r, thermometer: null }));

    case "QuestionAsked":
      return updateRun(state, id, (r) => ({
        ...r,
        // Asking a thermometer ends its travel phase.
        thermometer: event.payload.thermometer === null ? r.thermometer : null,
        questions: [...r.questions, askedRecord(event.payload, r.id, at)],
      }));

    case "QuestionAutoResolved":
      if (event.payload.outcome === "chasm_randomized") return state;
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(
            r,
            event.payload.questionId,
            (q) => closed(q, "auto_vetoed", at),
          ),
      );

    case "AnswerComputed": {
      const p = event.payload;
      const record: AnswerComputationRecord = {
        id: p.computationId,
        computedAt: at,
        status: p.status,
        hiderFix: p.hiderFix,
        answer: p.answer,
        borderline: p.borderline,
        trace: p.trace,
      };
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(r, p.questionId, (q) => ({
            ...q,
            computation: record,
            computations: q.computations + 1,
          })),
      );
    }

    case "QuestionVetoed":
      return updateRun(
        state,
        id,
        (r) =>
          closeOverdue(
            updateQuestion(
              r,
              event.payload.questionId,
              (q) => closed(q, "vetoed", at),
            ),
            at,
          ),
      );

    case "QuestionRandomized":
      return updateRun(
        state,
        id,
        (r) => ({
          ...updateQuestion(
            r,
            event.payload.questionId,
            (q) => closed(q, "randomized_away", at),
          ),
          randomizePending: null,
        }),
      );

    case "QuestionDeadlinePassed":
      return updateRun(state, id, (r) => ({
        ...updateQuestion(r, event.payload.questionId, (q) => ({
          ...q,
          status: "overdue",
          overdueSince: at,
        })),
        exclusions: {
          ...r.exclusions,
          overdueQuestions: [...r.exclusions.overdueQuestions, {
            start: at,
            end: null,
          }],
        },
      }));

    case "DeadlineReminderDue":
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(r, event.payload.questionId, (q) => ({
            ...q,
            remindersSent: q.remindersSent + 1,
          })),
      );

    case "QuestionAnswered": {
      const p = event.payload;
      return updateRun(state, id, (r) => {
        let run = r;
        const q = questionOf(run, p.questionId);
        if (p.late && q?.status === "pending" && p.overdueSince !== null) {
          // The deadline passed before its timer event: the clock paused then.
          run = {
            ...run,
            exclusions: {
              ...run.exclusions,
              overdueQuestions: [...run.exclusions.overdueQuestions, {
                start: p.overdueSince,
                end: null,
              }],
            },
          };
        }
        if (p.late) run = closeOverdue(run, at);
        return updateQuestion(run, p.questionId, (q) => ({
          ...q,
          status: p.late ? "closed" : "rewarding",
          outcome: p.late
            ? "answered_late"
            : p.answer.kind === "cannot_answer"
            ? "cannot_answer"
            : "answered",
          answer: {
            answer: p.answer,
            publicProvenance: p.publicProvenance,
            provenance: null,
            sentBy: event.actor as RosterMember["id"],
            receivedAt: p.receivedAt,
            late: p.late,
          },
          closedAt: p.late ? at : null,
        }));
      });
    }

    case "QuestionAnswerProvenance":
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(
            r,
            event.payload.questionId,
            (q) =>
              q.answer === null ? q : {
                ...q,
                answer: { ...q.answer, provenance: event.payload.provenance },
              },
          ),
      );

    case "AssertedAnswerChecked":
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(
            r,
            event.payload.questionId,
            (q) => ({ ...q, assertedChecked: true }),
          ),
      );

    case "QuestionRewardEarned":
      // RULES-07 deals the cards and then closes the question.
      return state;

    case "QuestionClosed":
      return updateRun(
        state,
        id,
        (r) =>
          updateQuestion(r, event.payload.questionId, (q) => ({
            ...q,
            status: "closed",
            closedAt: at,
          })),
      );

    case "QuestionDeadlinesExtended":
      return updateRun(state, id, (r) => ({
        ...r,
        questions: r.questions.map((q) =>
          event.payload.questionIds.includes(q.id)
            ? {
              ...q,
              deadline: {
                ...q.deadline,
                extension: q.deadline.extension.add(event.payload.extendBy),
              },
            }
            : q
        ),
      }));
  }
}

// ---------------------------------------------------------------------------
// Drafts that see their own effects

/** Drafts so far and the state after them, so later steps see earlier ones. */
class Drafts {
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
      this.state = evolveQuestionEvent(this.state, {
        ...d,
        seq: 0,
        gameId: "" as Id<"Game">,
        at: this.#ctx.now,
        actor: d.actor ?? this.#ctx.actor,
      } as unknown as QuestionEvent);
    }
  }

  run(): RunRecord {
    return activeRun(this.state)!;
  }
}

// ---------------------------------------------------------------------------
// Computations and asking

function computeFor(
  deps: QuestionPorts,
  state: PlayState,
  q: QuestionRecord,
  hider: GeoFix | null,
  now: Temporal.Instant,
): GeoAnswerResult {
  return deps.geo.computeAnswer({
    question: q.catalogId,
    units: state.settings.units,
    now,
    hider,
    anchor: q.askLocation,
    ...(q.thermometer === null ? {} : {
      thermometer: {
        start: q.thermometer.startFix,
        end: q.thermometer.endFix,
      },
    }),
    ...(q.customRadius === null ? {} : { customRadius: q.customRadius }),
    ...(q.routePattern === null ? {} : { routePattern: q.routePattern }),
  });
}

function computationDraft(
  run: RunRecord,
  q: QuestionRecord,
  hiderFix: GeoFix | null,
  result: GeoAnswerResult,
): Draft {
  let status: ComputationStatus = "ok";
  if (result.status === "location_unavailable") {
    status = result.reason === "missing"
      ? "location_missing"
      : "location_stale";
  }
  return qd(run.id, "AnswerComputed", {
    questionId: q.id,
    computationId: `${q.id}-c${q.computations + 1}`,
    status,
    hiderFix,
    answer: result.status === "answer" ? result.answer : null,
    borderline: result.status === "answer" ? result.borderline : false,
    trace: result.status === "answer" ? result.trace : null,
  });
}

function nextQuestionId(run: RunRecord): QuestionId {
  return `${run.id}-q${run.questions.length + 1}` as QuestionId;
}

interface NewQuestion {
  def: QuestionDef;
  askedBy: QuestionRecord["askedBy"];
  askLocation: GeoFix;
  askLocationManual: boolean;
  customRadius: QuestionRecord["customRadius"];
  thermometer: ThermometerPins | null;
  routePattern: string | null;
  transitOverride: boolean;
  replacedQuestionId: QuestionId | null;
  /** A replacement stays in its original's Trickster window (§4.8). */
  inheritedTrickster: string | null;
  /** How the original was replaced, `null` for a new ask. */
  replacedVia?: "card" | "chasm" | null;
  hiderFix: GeoFix | null;
}

/**
 * A new question (asked or a replacement): `QuestionAsked`, then the first
 * computation or an automatic outcome from the curses (§2.5).
 */
function pushNewQuestion(
  acc: Drafts,
  deps: QuestionPorts,
  ctx: DecideContext,
  n: NewQuestion,
): void {
  const { state } = acc;
  const run = acc.run();
  const { def } = n;
  const hook = deps.hooks?.onAsked?.({
    state,
    def,
    replacedQuestionId: n.replacedQuestionId,
    replacedVia: n.replacedVia ?? null,
    now: ctx.now,
    randomPool: () =>
      randomizePool(
        state,
        run,
        { category: def.category, catalogId: def.id },
        deps,
      ),
  }) ?? {};
  const questionId = nextQuestionId(run);
  const computed = def.answerSource === "computed";
  acc.push(qd(run.id, "QuestionAsked", {
    questionId,
    catalogId: def.id,
    category: def.category,
    answerSource: def.answerSource,
    askedBy: n.askedBy,
    askLocation: n.askLocation,
    askLocationManual: n.askLocationManual,
    customRadius: n.customRadius,
    thermometer: n.thermometer,
    routePattern: n.routePattern,
    transitOverride: n.transitOverride,
    seekerSideFacts: computed
      ? deps.geo.seekerSideFacts({
        question: def.id,
        units: state.settings.units,
        anchor: n.askLocation,
        ...(n.customRadius === null ? {} : { customRadius: n.customRadius }),
        ...(n.routePattern === null ? {} : { routePattern: n.routePattern }),
      })
      : {},
    repetition: repetitionOf(run, def.id),
    replacedQuestionId: n.replacedQuestionId,
    tricksterWindow: hook.tricksterWindow ?? n.inheritedTrickster,
    deadline: questionDeadline(def, state.settings.size),
  }));

  const auto = hook.autoOutcome;
  if (auto !== undefined && auto.kind !== "chasm_randomized") {
    acc.push(qd(run.id, "QuestionAutoResolved", {
      questionId,
      outcome: auto.kind,
    }));
    return;
  }
  const created = questionOf(acc.run(), questionId)!;
  if (
    auto !== undefined && auto.kind === "chasm_randomized" &&
    n.replacedQuestionId === null
  ) {
    acc.push(qd(run.id, "QuestionAutoResolved", {
      questionId,
      outcome: "chasm_randomized",
    }));
    pushRandomize(acc, deps, ctx, created, {
      via: "chasm",
      cardId: null,
      pick: auto.pick,
      roll: null,
      customRadius: auto.customRadius ?? null,
      hiderFix: n.hiderFix,
    });
    return;
  }
  if (computed) {
    acc.push(computationDraft(
      run,
      created,
      n.hiderFix,
      computeFor(deps, state, created, n.hiderFix, ctx.now),
    ));
  }
}

interface RandomizeInput {
  via: "card" | "chasm";
  cardId: string | null;
  pick: QuestionDefId;
  roll: number | null;
  customRadius: QuestionRecord["customRadius"];
  hiderFix: GeoFix | null;
}

/** The pick replaces `original`. The pick is already validated against the pool. */
function pushRandomize(
  acc: Drafts,
  deps: QuestionPorts,
  ctx: DecideContext,
  original: QuestionRecord,
  r: RandomizeInput,
): void {
  const { state } = acc;
  const run = acc.run();
  const def = getQuestion(r.pick);
  const poolSize = randomizePool(state, run, original, deps).length;
  const isThermometer = def.category === "thermometer";
  // A longer thermometer goes back to travelling with the same start pin (E-11).
  const reopen = isThermometer && original.thermometer !== null &&
    def.param !== undefined && "imperial" in def.param &&
    !deps.geo.pinsFarEnough(
      original.thermometer.startFix,
      original.thermometer.endFix,
      lengthIn(def.param, state.settings.units),
    );
  acc.push(qd(run.id, "QuestionRandomized", {
    questionId: original.id,
    replacementId: reopen ? null : nextQuestionId(run),
    via: r.via,
    cardId: r.cardId,
    pick: r.pick,
    poolSize,
    roll: r.roll,
  }));
  if (reopen) {
    acc.push(qd(run.id, "ThermometerStarted", {
      catalogId: def.id,
      startFix: original.thermometer!.startFix,
      startManual: original.thermometer!.startManual,
      startedBy: original.askedBy,
      reopenedFrom: original.id,
    }));
    return;
  }
  pushNewQuestion(acc, deps, ctx, {
    def,
    askedBy: original.askedBy,
    askLocation: original.askLocation,
    askLocationManual: original.askLocationManual,
    customRadius: def.id === "radar.choose" ? r.customRadius : null,
    thermometer: isThermometer ? original.thermometer : null,
    routePattern: def.seekerInputs.some((i) =>
        i.kind === "riding_route_pattern"
      )
      ? deps.geo.seekersTransit().routePattern
      : null,
    transitOverride: false,
    replacedQuestionId: original.id,
    inheritedTrickster: original.tricksterWindow,
    replacedVia: r.via,
    hiderFix: r.hiderFix,
  });
}

// ---------------------------------------------------------------------------
// Decide

function player(
  state: PlayState,
  ctx: DecideContext,
): RosterMember | undefined {
  const m = member(state.game, ctx.actor);
  return m !== undefined && m.role === "player" && m.teamId !== null &&
      !state.game.leftMembers.includes(m.id)
    ? m
    : undefined;
}

function sameAnswer(a: QuestionAnswer, b: QuestionAnswer): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "place" ||
    a.featureId === (b as { featureId: string }).featureId;
}

/** The answer kind is one the question allows, and a place is on the layer (§4.4). */
function validAnswer(
  def: QuestionDef,
  answer: QuestionAnswer,
  deps: QuestionPorts,
): Rejection | null {
  if (answer.kind === "photo") {
    if (def.category !== "photo" || answer.mediaIds.length === 0) {
      return { code: "error.answer_kind_invalid", params: { kind: "photo" } };
    }
    return null;
  }
  if (!def.answerKinds.includes(answer.kind)) {
    return { code: "error.answer_kind_invalid", params: { kind: answer.kind } };
  }
  if (answer.kind === "place") {
    const layer = def.computation?.kind === "tentacle"
      ? def.computation.layer
      : undefined;
    if (layer === undefined || !deps.geo.hasFeature(layer, answer.featureId)) {
      return { code: "error.unknown_feature" };
    }
  }
  return null;
}

const publicOf = (def: QuestionDef) =>
  def.answerSource === "human" ? "human" as const : "computed" as const;

/**
 * Decides one question intent. `askGate` is `questionGate(state, now)` from
 * the run machine: game paused, no active run, planning, hiding period and
 * the undeclared-station wait (§2.4, E-1, E-39).
 */
export function decideQuestionIntent(
  state: PlayState,
  intent: QuestionIntent,
  ctx: DecideContext,
  deps: QuestionPorts,
  askGate: Rejection | null,
): Decision<PlayEvent> {
  const system = ctx.actor === "system";
  const systemOnly = (): Decision<PlayEvent> | null =>
    system ? null : no("error.system_only");

  if (intent.type === "CheckAssertedAnswer") {
    return systemOnly() ??
      checkAssertedAnswer(state, intent.payload, ctx, deps);
  }
  if (intent.type === "ApplyVeto" || intent.type === "ApplyRandomize") {
    const denied = systemOnly();
    if (denied !== null) return denied;
  }
  if (intent.type === "RefreshComputation" && system) {
    return refreshComputation(state, intent.payload, ctx, deps, true);
  }

  const gate =
    intent.type === "StartThermometer" || intent.type === "AskQuestion"
      ? askGate
      : gateGameIntent(state.game);
  if (gate !== null) return refuse(gate);
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");
  const acc = new Drafts(state, ctx);
  const who = player(state, ctx);

  switch (intent.type) {
    case "StartThermometer": {
      if (who === undefined) return no("error.not_a_player");
      if (sideOf(state.game, who) !== "seeker_side") {
        return no("error.not_a_seeker");
      }
      const p = intent.payload;
      const def = findDef(p.catalogId);
      if (def === undefined) return no("error.unknown_question");
      if (def.category !== "thermometer") return no("error.not_a_thermometer");
      if (run.thermometer !== null) return no("error.thermometer_open");
      if (!def.sizes.includes(state.settings.size)) {
        return no("error.question_unavailable_size", {
          size: state.settings.size,
        });
      }
      if (deps.hooks?.banned?.(state, def) === true) {
        return no("error.question_banned");
      }
      if (openMoveWindow(run) !== undefined) {
        return no("error.move_window_active");
      }
      if (!pinOk(p.startFix, p.manualPin, p.clientCreatedAt ?? ctx.now)) {
        return no("error.ask_fix_unusable");
      }
      acc.push(qd(run.id, "ThermometerStarted", {
        catalogId: def.id,
        startFix: p.startFix,
        startManual: p.manualPin,
        startedBy: who.id,
        reopenedFrom: null,
      }));
      return { ok: true, events: acc.drafts };
    }

    case "CancelThermometer": {
      if (who === undefined) return no("error.not_a_player");
      if (sideOf(state.game, who) !== "seeker_side") {
        return no("error.not_a_seeker");
      }
      if (run.thermometer === null) return no("error.no_open_thermometer");
      acc.push(qd(run.id, "ThermometerCancelled", {}));
      return { ok: true, events: acc.drafts };
    }

    case "AskQuestion": {
      if (who === undefined) return no("error.not_a_player");
      if (sideOf(state.game, who) !== "seeker_side") {
        return no("error.not_a_seeker");
      }
      return askQuestion(acc, run, intent.payload, who, ctx, deps);
    }

    case "SendAnswer": {
      if (who === undefined) return no("error.not_a_player");
      if (who.teamId !== run.hiderTeamId) return no("error.not_hider_team");
      return sendAnswer(acc, run, intent.payload, who, ctx, deps);
    }

    case "RefreshComputation": {
      if (who === undefined) return no("error.not_a_player");
      if (who.teamId !== run.hiderTeamId) return no("error.not_hider_team");
      return refreshComputation(state, intent.payload, ctx, deps, false);
    }

    case "ApplyVeto": {
      const q = questionOf(run, intent.payload.questionId);
      const closedWindow = responseWindow(state, run, q, ctx.now);
      if (closedWindow !== null) return refuse(closedWindow);
      acc.push(qd(run.id, "QuestionVetoed", {
        questionId: q!.id,
        cardId: intent.payload.cardId,
      }));
      return { ok: true, events: acc.drafts };
    }

    case "ApplyRandomize": {
      const p = intent.payload;
      const q = questionOf(run, p.questionId);
      const closedWindow = responseWindow(state, run, q, ctx.now);
      if (closedWindow !== null) return refuse(closedWindow);
      const pool = randomizePool(state, run, q!, deps);
      if (pool.length === 0) return no("error.randomize_pool_empty");
      if (!pool.includes(p.pick)) return no("error.randomize_pick_invalid");
      if (
        p.pick === "radar.choose" &&
        (p.customRadius === undefined ||
          !isValidLength(p.customRadius, state.settings.units))
      ) {
        return no("error.custom_radius_required");
      }
      pushRandomize(acc, deps, ctx, q!, {
        via: p.via,
        cardId: p.cardId,
        pick: p.pick,
        roll: p.roll ?? null,
        customRadius: p.customRadius ?? null,
        hiderFix: p.hiderFix,
      });
      return { ok: true, events: acc.drafts };
    }
  }
}

function findDef(id: QuestionDefId): QuestionDef | undefined {
  try {
    return getQuestion(id);
  } catch {
    return undefined;
  }
}

/** A manual pin is flagged; any other pin must be fresh (R11). */
function pinOk(
  fix: GeoFix,
  manual: boolean,
  usedAt: Temporal.Instant,
): boolean {
  return manual || isFixUsable(fix, usedAt);
}

/** Veto and Randomize: only a pending question, received before its deadline (§3.4). */
function responseWindow(
  state: PlayState,
  run: RunRecord,
  q: QuestionRecord | undefined,
  now: Temporal.Instant,
): Rejection | null {
  if (q === undefined) return { code: "error.unknown_question" };
  if (!isOpen(q)) return { code: "error.question_not_open" };
  if (isLate(state, run, q, now)) {
    return { code: "error.response_window_closed" };
  }
  return null;
}

function askQuestion(
  acc: Drafts,
  run: RunRecord,
  p: Extract<QuestionIntent, { type: "AskQuestion" }>["payload"],
  who: RosterMember,
  ctx: DecideContext,
  deps: QuestionPorts,
): Decision<PlayEvent> {
  const { state } = acc;
  const def = findDef(p.catalogId);
  if (def === undefined) return no("error.unknown_question");
  const usedAt = p.clientCreatedAt ?? ctx.now;
  if (!pinOk(p.askFix, p.manualPin, usedAt)) {
    return no("error.ask_fix_unusable");
  }
  const ask = {
    askFix: p.askFix,
    askFixManual: p.manualPin,
    transitOverride: p.transitOverride === true,
  };
  const reason = disabledReason(state, run, def, deps, ctx.now, ask);
  if (reason !== null) return refuse(reason);

  let customRadius: QuestionRecord["customRadius"] = null;
  if (def.id === "radar.choose") {
    if (p.customRadius === undefined) return no("error.custom_radius_required");
    if (!isValidLength(p.customRadius, state.settings.units)) {
      return no("error.custom_radius_invalid");
    }
    customRadius = p.customRadius;
  }

  let thermometer: ThermometerPins | null = null;
  if (def.category === "thermometer") {
    const open = run.thermometer;
    if (open === null || open.catalogId !== def.id) {
      return no("error.thermometer_not_started");
    }
    if (
      def.param === undefined || !("imperial" in def.param) ||
      !deps.geo.pinsFarEnough(
        open.startFix,
        p.askFix,
        lengthIn(def.param, state.settings.units),
      )
    ) {
      return no("error.thermometer_too_short");
    }
    thermometer = {
      startFix: open.startFix,
      startManual: open.startManual,
      endFix: p.askFix,
      endManual: p.manualPin,
      startedAt: open.startedAt,
    };
  }

  let routePattern: string | null = null;
  // A curse refused the ask until the seekers overrode the classifier.
  let transitOverride = deps.hooks?.askOverridden?.(
    askGateInput(state, def, deps, ctx.now, ask),
  ) === true;
  if (def.preconditions.some((c) => c.kind === "seekers_on_moving_transit")) {
    const transit = deps.geo.seekersTransit();
    if (!transit.onMovingTransit) {
      if (p.transitOverride !== true) return no("error.needs_moving_transit");
      transitOverride = true;
    }
    routePattern = p.routePattern ?? transit.routePattern;
    if (routePattern === null) return no("error.route_pattern_required");
  }

  pushNewQuestion(acc, deps, ctx, {
    def,
    askedBy: who.id,
    askLocation: p.askFix,
    askLocationManual: p.manualPin,
    customRadius,
    thermometer,
    routePattern,
    transitOverride,
    replacedQuestionId: null,
    inheritedTrickster: null,
    hiderFix: p.hiderFix,
  });
  return { ok: true, events: acc.drafts };
}

function sendAnswer(
  acc: Drafts,
  run: RunRecord,
  p: Extract<QuestionIntent, { type: "SendAnswer" }>["payload"],
  who: RosterMember,
  ctx: DecideContext,
  deps: QuestionPorts,
): Decision<PlayEvent> {
  const { state } = acc;
  if (run.phase !== "seeking") return no("error.run_not_seeking");
  const q = questionOf(run, p.questionId);
  if (q === undefined) return no("error.unknown_question");
  if (run.randomizePending?.questionId === q.id) {
    return no("error.randomize_pending");
  }
  if (!isOpen(q)) {
    return no(
      q.outcome === "answered" || q.outcome === "answered_late" ||
        q.outcome === "cannot_answer"
        ? "error.already_answered"
        : "error.question_not_open",
    );
  }
  const def = getQuestion(q.catalogId);
  const usedAt = p.clientCreatedAt ?? ctx.now;
  const how: SendAnswerHow = p;

  let answer: QuestionAnswer;
  let provenance:
    | "computed"
    | "trickster_override"
    | "asserted_location_unavailable"
    | "human";
  let answerFix: GeoFix | null = null;
  let computed: GeoAnswerResult | null = null;
  let clientAnswerDiffered = false;
  let tricksterInstance: string | null = null;

  switch (how.how) {
    case "computed": {
      if (def.answerSource !== "computed") {
        return no("error.answer_not_computable");
      }
      if (!isFixUsable(how.answerFix, usedAt)) {
        return no("error.answer_fix_unusable");
      }
      if (cmp(how.answerFix.fixAt, q.askedAt) < 0) {
        return no("error.answer_fix_before_ask");
      }
      computed = computeFor(deps, state, q, how.answerFix, usedAt);
      if (computed.status !== "answer") {
        return no("error.answer_fix_unusable", { reason: computed.reason });
      }
      answer = computed.answer;
      answerFix = how.answerFix;
      provenance = "computed";
      clientAnswerDiffered = how.clientAnswer !== undefined &&
        !sameAnswer(how.clientAnswer, computed.answer);
      break;
    }
    case "asserted": {
      if (def.answerSource !== "computed") {
        return no("error.answer_not_computable");
      }
      const bad = validAnswer(def, how.answer, deps);
      if (bad !== null) return refuse(bad);
      if (
        how.serverAnchorFix !== null &&
        isFixUsable(how.serverAnchorFix, ctx.now)
      ) {
        return no("error.fresh_location_available");
      }
      answer = how.answer;
      provenance = "asserted_location_unavailable";
      break;
    }
    case "human": {
      if (def.answerSource !== "human") return no("error.answer_not_human");
      if (how.answer.kind === "cannot_answer") {
        if (!def.answerKinds.includes("cannot_answer")) {
          return no("error.cannot_answer_photo_only");
        }
      } else {
        const bad = validAnswer(def, how.answer, deps);
        if (bad !== null) return refuse(bad);
      }
      answer = how.answer;
      provenance = "human";
      break;
    }
    case "override": {
      tricksterInstance = deps.hooks?.tricksterAllowance?.(state, q.id) ?? null;
      if (tricksterInstance === null) {
        return no("error.answer_must_match_computation");
      }
      const bad = validAnswer(def, how.answer, deps);
      if (bad !== null) return refuse(bad);
      if (how.answer.kind === "cannot_answer") {
        return no("error.answer_kind_invalid", { kind: "cannot_answer" });
      }
      answer = how.answer;
      provenance = "trickster_override";
      if (def.answerSource === "computed" && how.answerFix !== null) {
        answerFix = how.answerFix;
        if (isFixUsable(how.answerFix, usedAt)) {
          computed = computeFor(deps, state, q, how.answerFix, usedAt);
        }
      }
      break;
    }
  }

  const late = isLate(state, run, q, ctx.now);
  const overdueSince = late && q.status === "pending"
    ? deadlineAt(state, run, q)
    : null;

  if (computed !== null) {
    acc.push(computationDraft(run, q, answerFix, computed));
  }
  const computationId = computed === null
    ? null
    : `${q.id}-c${q.computations + 1}`;
  acc.push(qd(run.id, "QuestionAnswered", {
    questionId: q.id,
    answer,
    publicProvenance: provenance === "trickster_override"
      ? publicOf(def)
      : provenance,
    late,
    receivedAt: ctx.now,
    overdueSince,
  }));
  acc.push(qd(run.id, "QuestionAnswerProvenance", {
    questionId: q.id,
    provenance,
    computationId,
    answerFix,
    clientAnswerDiffered,
    computedAnswer: provenance === "trickster_override" &&
        computed?.status === "answer"
      ? computed.answer
      : null,
    tricksterInstance,
    sentBy: who.id,
    clientCreatedAt: p.clientCreatedAt ?? null,
  }));

  if (!late) {
    const mods = deps.hooks?.rewardModifiers?.(state, q.id) ?? {};
    if (mods.forfeited === true) {
      acc.push(qd(run.id, "QuestionClosed", { questionId: q.id }));
    } else {
      acc.push(qd(run.id, "QuestionRewardEarned", {
        questionId: q.id,
        category: q.category,
        repetition: q.repetition,
        steps: rewardSteps(q.category, q.repetition),
        soothsayerFactor: mods.soothsayerFactor ?? 1,
        chaliceBonusDraw: mods.chaliceBonusDraw ?? 0,
      }));
    }
  }
  return { ok: true, events: acc.drafts };
}

function refreshComputation(
  state: PlayState,
  p: Extract<QuestionIntent, { type: "RefreshComputation" }>["payload"],
  ctx: DecideContext,
  deps: QuestionPorts,
  throttled: boolean,
): Decision<PlayEvent> {
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");
  const q = questionOf(run, p.questionId);
  if (q === undefined) return no("error.unknown_question");
  if (!isOpen(q)) return no("error.question_not_open");
  if (q.answerSource !== "computed") return no("error.answer_not_computable");
  if (
    throttled && q.computation !== null &&
    Temporal.Duration.compare(
        ctx.now.since(q.computation.computedAt),
        RECOMPUTE_MIN_INTERVAL,
      ) < 0
  ) {
    return no("error.refresh_throttled");
  }
  return {
    ok: true,
    events: [
      computationDraft(
        run,
        q,
        p.hiderFix,
        computeFor(deps, state, q, p.hiderFix, ctx.now),
      ),
    ],
  };
}

function checkAssertedAnswer(
  state: PlayState,
  p: Extract<QuestionIntent, { type: "CheckAssertedAnswer" }>["payload"],
  ctx: DecideContext,
  deps: QuestionPorts,
): Decision<PlayEvent> {
  const run = activeRun(state);
  if (run === undefined) return no("error.no_active_run");
  const q = questionOf(run, p.questionId);
  if (q === undefined) return no("error.unknown_question");
  const sent = q.answer;
  if (
    sent === null || sent.provenance !== "asserted_location_unavailable" ||
    q.assertedChecked
  ) {
    return no("error.not_an_asserted_answer");
  }
  if (
    Temporal.Duration.compare(
      ctx.now.since(sent.receivedAt),
      ASSERTED_CHECK_WINDOW,
    ) > 0
  ) {
    return no("error.check_window_closed");
  }
  if (!isFixUsable(p.hiderFix, ctx.now)) return no("error.answer_fix_unusable");
  const result = computeFor(deps, state, q, p.hiderFix, ctx.now);
  const computed = result.status === "answer" ? result.answer : null;
  return {
    ok: true,
    events: [qd(run.id, "AssertedAnswerChecked", {
      questionId: q.id,
      asserted: sent.answer,
      computed,
      matches: computed === null ? null : sameAnswer(sent.answer, computed),
    })],
  };
}

/**
 * The server was down from `from` to `to` (PLAN R15): a pending question
 * whose deadline falls inside the window gets the window's length on top.
 * Overdue questions and Move-frozen deadlines are not touched.
 */
export function questionOutageGrace(
  state: PlayState,
  window: { from: Temporal.Instant; to: Temporal.Instant },
): Decision<PlayEvent> {
  const run = activeRun(state);
  if (run === undefined || run.phase !== "seeking") {
    return { ok: true, events: [] };
  }
  const hit = run.questions.filter((q) => {
    if (q.status !== "pending") return false;
    const at = deadlineAt(state, run, q);
    return at !== null && cmp(at, window.from) >= 0 && cmp(at, window.to) <= 0;
  });
  if (hit.length === 0) return { ok: true, events: [] };
  return {
    ok: true,
    events: [qd(run.id, "QuestionDeadlinesExtended", {
      from: window.from,
      to: window.to,
      extendBy: balance(window.from.until(window.to)),
      questionIds: hit.map((q) => q.id),
    })],
  };
}

// ---------------------------------------------------------------------------
// Timers

interface Step {
  at: Temporal.Instant;
  step: "reminder_before" | "deadline" | "reminder_overdue";
  run: RunRecord;
  q: QuestionRecord;
}

/** The next timer event of the open question (§3.4), if the clocks run. */
function nextStep(state: PlayState): Step | undefined {
  const run = activeRun(state);
  if (run === undefined || run.phase !== "seeking") return undefined;
  const q = openQuestion(run);
  if (q === undefined) return undefined;
  if (q.status === "pending") {
    const at = deadlineAt(state, run, q);
    if (at === null) return undefined;
    const before = REMINDERS_BEFORE_DEADLINE[q.remindersSent];
    return before === undefined
      ? { at, step: "deadline", run, q }
      : { at: at.subtract(before), step: "reminder_before", run, q };
  }
  // Overdue reminders follow the game clock only: a Move window does not stop them.
  const n = q.remindersSent - REMINDERS_BEFORE_DEADLINE.length;
  if (q.overdueSince === null || n < 1) return undefined;
  const at = projectGameTimer(
    "hiding_period",
    {
      startedAt: q.overdueSince,
      duration: scale(OVERDUE_REMINDER_INTERVAL, n),
    },
    state,
    run,
  );
  return at === null ? undefined : { at, step: "reminder_overdue", run, q };
}

export function questionDeadlines(state: PlayState): readonly Deadline[] {
  const s = nextStep(state);
  if (s === undefined) return [];
  return [{
    at: s.at,
    kind: s.step === "deadline" ? "question_deadline" : "question_reminder",
  }];
}

/**
 * The drafts for the question timer event that is due at `tick.at`, or none.
 * The caller applies them and asks again, until nothing is due.
 */
export function dueQuestionDrafts(
  state: PlayState,
  tick: ClockTick,
): readonly Draft[] {
  const s = nextStep(state);
  if (s === undefined || cmp(s.at, tick.at) > 0) return [];
  const { run, q } = s;
  switch (s.step) {
    case "reminder_before":
      return [qd(run.id, "DeadlineReminderDue", {
        questionId: q.id,
        offset: REMINDERS_BEFORE_DEADLINE[q.remindersSent]!.negated(),
      })];
    case "deadline":
      return [
        qd(run.id, "QuestionDeadlinePassed", { questionId: q.id }),
        qd(run.id, "DeadlineReminderDue", { questionId: q.id, offset: ZERO }),
      ];
    case "reminder_overdue":
      return [qd(run.id, "DeadlineReminderDue", {
        questionId: q.id,
        offset: scale(
          OVERDUE_REMINDER_INTERVAL,
          q.remindersSent - REMINDERS_BEFORE_DEADLINE.length,
        ),
      })];
  }
}

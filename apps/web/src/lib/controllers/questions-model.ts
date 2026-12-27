// What the Questions tab shows, derived from the seeker's folded state and the
// rules (03 §5.3–5.5, §6.5). Pure functions: a state, a composer list and a
// server time go in, plain data comes out. The state is what the seekers'
// streams carried, so nothing here can show a computation, the true
// provenance or the hider's place: the views are built from the public fields
// of a question only.
import {
  CATEGORIES,
  clockStateOf,
  type ComposerEntry,
  deadlineAt,
  exclusionsOf,
  getCategory,
  getQuestion,
  type Length,
  lengthIn,
  openMoveWindow,
  type PairedLength,
  type PlayState,
  type QuestionCategory,
  type QuestionDef,
  type QuestionRecord,
  type Rejection,
  remaining,
  repetitionOf,
  type RunRecord,
  type SeekerSideFacts,
  type UnitSystem,
  withRun,
} from "@jetlag/rules";
import type { OutboxRecord } from "@jetlag/client";
import type {
  AnswerView,
  CardCost,
  CatalogCategory,
  DeadlineView,
  FeatureView,
  PinView,
  QuestionRef,
  QuestionState,
  SeekerQuestion,
  TextContent,
} from "@jetlag/ui";
import type { CatalogRow, HistoryItem } from "../../views/questions.ts";
import { ref } from "../screens.ts";
import { userText } from "./user-text.ts";

/** The categories in the order of the printed catalog. */
const QUESTION_CATEGORIES: readonly QuestionCategory[] = CATEGORIES.map((c) =>
  c.id
);

/** The category's reward, which is what a question costs the hider. */
export function costOf(category: QuestionCategory): CardCost {
  const { draw, keep } = getCategory(category).reward;
  return { draw, keep };
}

/** A question of the catalog as the cards draw it. */
export function refOf(
  def: QuestionDef,
  customRadius: Length | null = null,
): QuestionRef {
  const param = def.param;
  const distance: PairedLength | Length | undefined = customRadius !== null
    ? customRadius
    : param === undefined || "kind" in param
    ? undefined
    : param;
  return {
    id: def.id,
    category: def.category,
    ...(distance === undefined ? {} : { distance }),
  };
}

/** The question's distance in the game's units, for radar and thermometer. */
export function distanceOf(
  def: QuestionDef,
  units: UnitSystem,
): Length | undefined {
  const param = def.param;
  return param === undefined || "kind" in param
    ? undefined
    : lengthIn(param, units);
}

// -- why a question cannot be asked --------------------------------------------

/**
 * The words for a refusal of the rules (01 §4.1, 03 §2.9.3). The codes are
 * the rules' own. One that has no message of its own gets the plain one.
 */
export function reasonRef(rejection: Rejection): TextContent {
  switch (rejection.code) {
    case "error.question_pending":
      return ref("game.questions.reason.pending");
    case "error.question_unavailable_size":
      return ref("game.questions.reason.size");
    case "error.question_banned":
      return ref("game.questions.reason.banned");
    case "error.layer_unavailable":
      return ref("game.questions.reason.layer");
    case "error.move_window_active":
      return ref("game.questions.reason.move");
    case "error.category_disabled":
      return ref("game.questions.reason.categoryDisabled");
    case "error.curse_gate_open":
      return ref("game.questions.reason.curse");
    case "error.curse_constraint_unmet":
      return ref("game.questions.reason.constraint");
    case "error.curse_no_ask_on_transit":
      return ref("game.questions.reason.transit");
    case "error.curse_roll_due":
      return ref("game.questions.reason.roll");
    case "error.game_paused":
      return ref("game.questions.reason.paused");
    case "error.declare_station_pending":
      return ref("game.questions.reason.station");
    case "error.run_not_seeking":
    case "error.no_active_run":
    case "error.game_not_in_progress":
      return ref("game.questions.reason.notSeeking");
    case "error.ask_fix_unusable":
      return ref("game.questions.reason.fix");
    case "error.thermometer_open":
      return ref("game.questions.reason.thermometerOpen");
    case "error.thermometer_not_started":
      return ref("game.questions.reason.thermometerNotStarted");
    case "error.thermometer_too_short":
      return ref("game.questions.reason.thermometerShort");
    case "error.needs_moving_transit":
    case "error.route_pattern_required":
      return ref("game.questions.reason.movingTransit");
    default:
      return ref("game.questions.reason.other");
  }
}

// -- the catalog ---------------------------------------------------------------

export interface CatalogModel {
  readonly categories: readonly CatalogCategory[];
  readonly rows: readonly CatalogRow[];
  /** Nobody can ask now, and why: the game's reason, not a question's. */
  readonly gate: TextContent | undefined;
}

/**
 * What the rules say about every question of the room's size (03 §5.5).
 * `gate` is the reason that stops every question: it is said once, so a row
 * says nothing of it. `inFlight` are the questions asked and not answered,
 * which no longer count as left.
 */
export function catalogOf(
  list: readonly ComposerEntry[],
  gate: Rejection | null = null,
  inFlight: ReadonlySet<string> = new Set(),
): CatalogModel {
  const rows = list.map((entry): CatalogRow => ({
    id: entry.def.id,
    category: entry.def.category,
    question: refOf(entry.def),
    repetition: entry.repetition,
    blocked: entry.disabled !== null,
    reason: entry.disabled === null || entry.disabled.code === gate?.code
      ? undefined
      : reasonRef(entry.disabled),
  }));
  const categories: CatalogCategory[] = [];
  for (const category of QUESTION_CATEGORIES) {
    const of = list.filter((entry) => entry.def.category === category);
    // A category the size does not use is not drawn (03 §2.9.3).
    if (of.length === 0) continue;
    const refused = of[0]!.disabled;
    const wide = refused !== null &&
      refused.code === "error.category_disabled" &&
      of.every((entry) => entry.disabled?.code === refused.code);
    categories.push({
      category,
      cost: costOf(category),
      remaining: of.filter((entry) =>
        entry.repetition === 1 && !inFlight.has(entry.def.id)
      ).length,
      total: of.length,
      state: wide ? "disabled" : "available",
      ...(wide ? { disabledReason: reasonRef(refused) } : {}),
    });
  }
  return {
    categories,
    rows,
    gate: gate === null ? undefined : reasonRef(gate),
  };
}

// -- history -------------------------------------------------------------------

/** The answer as both sides see it, from the sent answer. */
function answerView(
  record: QuestionRecord,
  placeName: (def: QuestionDef, featureId: string) => string | undefined,
): AnswerView | undefined {
  const sent = record.answer?.answer;
  if (sent === undefined) return undefined;
  switch (sent.kind) {
    case "place": {
      const name = placeName(getQuestion(record.catalogId), sent.featureId);
      return { kind: "place", name: userText(name ?? sent.featureId) };
    }
    case "photo":
      // TODO(SCR-11): the photos come with the answer sheet and the media viewer.
      return { kind: "photo", photos: [] };
    default:
      return { kind: sent.kind };
  }
}

function stateOf(record: QuestionRecord): QuestionState {
  if (record.status === "pending") return "pending";
  if (record.status === "overdue") return "overdue";
  switch (record.outcome) {
    case "vetoed":
      return "vetoed";
    case "auto_vetoed":
      return "autoVetoed";
    case "randomized_away":
      return "randomized";
    case "cannot_answer":
      return "cannotAnswer";
    default:
      break;
  }
  const kind = record.answer?.answer.kind;
  if (kind === "not_within_reach") return "notWithinReach";
  if (kind === "null") return "null";
  return "answered";
}

function deadlineView(
  state: PlayState,
  run: RunRecord,
  record: QuestionRecord,
  now: Temporal.Instant,
): DeadlineView {
  const { startedAt, duration, extension } = record.deadline;
  const extendedBy = extension.sign > 0 ? { extendedBy: extension } : {};
  const projected = deadlineAt(state, run, record);
  if (projected !== null) {
    return { startedAt, deadline: projected, ...extendedBy };
  }
  // Stopped: the game clock, a rest, a Move window or a randomize in waiting.
  const left = remaining(
    "question_deadline",
    { startedAt, duration: duration.add(extension) },
    now,
    withRun(exclusionsOf(state.game), run.exclusions),
  );
  const clock = clockStateOf(state.game);
  return {
    startedAt,
    deadline: now.add(left),
    pausedAt: now,
    pausedReason: clock === "resting"
      ? "rest"
      : clock === "paused"
      ? "game"
      : openMoveWindow(run) !== undefined
      ? "move"
      : "game",
    remainingAtPause: left,
    ...extendedBy,
  };
}

export interface HistoryContext {
  readonly state: PlayState;
  readonly now: Temporal.Instant;
  /** A membership's name, as the room lists it. */
  readonly nameOf: (membershipId: string) => string;
  readonly mapVersion: string;
  /** The name of a place the hider answered with, from the map. */
  readonly placeName: (
    def: QuestionDef,
    featureId: string,
  ) => string | undefined;
}

/** One asked question as the seekers' side sees it: public fields only. */
export function seekerView(
  record: QuestionRecord,
  run: RunRecord,
  context: HistoryContext,
): SeekerQuestion {
  const def = getQuestion(record.catalogId);
  const state = stateOf(record);
  const open = state === "pending" || state === "overdue";
  const answer = answerView(record, context.placeName);
  const replacement = run.questions.find((q) =>
    q.replacedQuestionId === record.id
  );
  const provenance = record.answer?.publicProvenance;
  const pins: PinView[] = record.thermometer === null
    ? [{
      id: `${record.id}-ask`,
      kind: "ask",
      manual: record.askLocationManual,
      at: record.askedAt,
    }]
    : [
      {
        id: `${record.id}-start`,
        kind: "start",
        manual: record.thermometer.startManual,
        at: record.thermometer.startedAt,
      },
      {
        id: `${record.id}-end`,
        kind: "end",
        manual: record.thermometer.endManual,
        at: record.askedAt,
      },
    ];
  return {
    viewer: "seeker",
    id: record.id,
    question: refOf(def, record.customRadius),
    state,
    repetition: record.repetition,
    cost: costOf(record.category),
    // A player without a name is not named.
    ...(context.nameOf(record.askedBy) === ""
      ? {}
      : { askedBy: userText(context.nameOf(record.askedBy)) }),
    askedAt: record.askedAt,
    pins,
    ...(open
      ? { deadline: deadlineView(context.state, run, record, context.now) }
      : {}),
    ...(answer === undefined ? {} : { answer }),
    ...(provenance === undefined ? {} : {
      provenance: {
        kind: provenance === "asserted_location_unavailable"
          ? "asserted"
          : provenance,
      },
    }),
    tricksterWindow: record.tricksterWindow !== null,
    mapVersion: context.mapVersion,
    ...(replacement === undefined ? {} : { replacementId: replacement.id }),
  };
}

/** A question in the outbox of this device that the server has not answered. */
export function queuedView(
  record: OutboxRecord,
  run: RunRecord | undefined,
  context: HistoryContext,
): SeekerQuestion | undefined {
  if (record.type !== "AskQuestion") return undefined;
  const payload = record.payload as {
    catalogId?: unknown;
    customRadius?: unknown;
  } | null;
  if (typeof payload?.catalogId !== "string") return undefined;
  let def: QuestionDef;
  try {
    def = getQuestion(payload.catalogId);
  } catch {
    return undefined;
  }
  const radius = payload.customRadius as Length | undefined;
  return {
    viewer: "seeker",
    id: record.requestId,
    question: refOf(def, radius ?? null),
    state: "queued",
    repetition: run === undefined ? 1 : repetitionOf(run, def.id),
    cost: costOf(def.category),
    askedAt: Temporal.Instant.from(record.createdAt),
    tricksterWindow: false,
    mapVersion: context.mapVersion,
  };
}

/** This run's questions, newest first, with the ones not yet delivered on top. */
export function historyOf(
  run: RunRecord | undefined,
  records: readonly OutboxRecord[],
  context: HistoryContext,
): readonly SeekerQuestion[] {
  const asked = (run?.questions ?? []).map((q) => seekerView(q, run!, context))
    .reverse();
  const waiting = records
    .filter((r) => r.status === "queued" || r.status === "sending")
    .map((r) => queuedView(r, run, context))
    .filter((q): q is SeekerQuestion => q !== undefined)
    .reverse();
  return [...waiting, ...asked];
}

// -- "This question uses" ------------------------------------------------------

export interface UsesModel {
  readonly features: readonly FeatureView[];
  readonly total: number;
}

interface FactRef {
  id: string;
  name: string | null;
  distanceCm?: number;
}

const feature = (fact: FactRef): FeatureView => ({
  id: fact.id,
  name: userText(fact.name ?? "–"),
  ...(fact.distanceCm === undefined
    ? {}
    : { distanceMetres: fact.distanceCm / 100 }),
});

/**
 * The map features a question will be computed from, from the seekers' side of
 * the engine's explanation (02 §4.8): the nearest feature, the division, the
 * candidates in reach. `layerCount` is how many features the layer has.
 */
export function usesOf(
  facts: SeekerSideFacts,
  layerCount: (layer: string) => number | undefined,
): UsesModel | undefined {
  const fact = (name: string) => facts[name] as FactRef | null | undefined;
  switch (facts["kind"]) {
    case "matching_nearest":
    case "measuring_distance": {
      const seeker = fact("seeker");
      const total = layerCount(String(facts["layer"])) ?? 0;
      return seeker === null || seeker === undefined
        ? { features: [], total: 0 }
        : { features: [feature(seeker)], total: Math.max(total, 1) };
    }
    case "matching_division":
    case "matching_landmass":
    case "matching_street":
    case "matching_station_name_length": {
      const seeker = fact("seeker");
      return seeker === null || seeker === undefined
        ? { features: [], total: 0 }
        : { features: [feature(seeker)], total: 1 };
    }
    case "tentacle": {
      const candidates = (facts["candidates"] ?? []) as FactRef[];
      return {
        features: candidates.map(feature),
        total: candidates.length,
      };
    }
    default:
      return undefined;
  }
}

// -- the thermometer ------------------------------------------------------------

/** The question a thermometer in progress was started for. */
export function thermometerOf(run: RunRecord | undefined) {
  return run?.thermometer ?? undefined;
}

// -- history rows ---------------------------------------------------------------

/** The answer as words: a place is its name as written. */
export function answerText(answer: AnswerView): TextContent {
  switch (answer.kind) {
    case "yes":
      return ref("ask.answer.yes");
    case "no":
      return ref("ask.answer.no");
    case "closer":
      return ref("ask.answer.closer");
    case "further":
      return ref("ask.answer.further");
    case "hotter":
      return ref("ask.answer.hotter");
    case "colder":
      return ref("ask.answer.colder");
    case "photo":
      return ref("ask.answer.photo");
    case "not_within_reach":
      return ref("ask.answer.notWithinReach");
    case "null":
      return ref("ask.answer.null");
    case "cannot_answer":
      return ref("ask.answer.cannotAnswer");
    case "place":
      return answer.name;
  }
}

/** One row of the history: what the question was, when, and how it stands. */
export function historyItemOf(
  q: SeekerQuestion,
  now: Temporal.Instant,
): HistoryItem {
  const open = q.state === "pending" || q.state === "overdue";
  const status = q.answer !== undefined
    ? undefined
    : q.state === "queued"
    ? ref("ask.stamp.queued")
    : q.state === "vetoed"
    ? ref("ask.stamp.vetoed")
    : q.state === "autoVetoed"
    ? ref("ask.stamp.autoVetoed")
    : q.state === "randomized"
    ? ref("ask.stamp.randomized")
    : q.state === "cannotAnswer"
    ? ref("ask.stamp.cannotAnswer")
    : undefined;
  return {
    id: q.id,
    state: q.state,
    question: q.question,
    // A question is never asked in the future: the clock this device
    // estimates for the server can lag a jump of the server's.
    askedAt:
      q.askedAt === undefined || Temporal.Instant.compare(q.askedAt, now) <= 0
        ? q.askedAt
        : now,
    askedBy: q.askedBy,
    ...(q.answer === undefined ? {} : { answer: answerText(q.answer) }),
    ...(status === undefined ? {} : { status }),
    ...(open && q.deadline !== undefined ? { deadline: q.deadline } : {}),
  };
}

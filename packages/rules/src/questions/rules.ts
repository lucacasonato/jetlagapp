// Pure question rules: fixes, repeat cost, deadlines, the composer's disabled
// reasons and the Randomize pool (01 §3.4, §4.1, §4.5, §4.6).
import { projectedEndAt, withRun } from "../game/clocks.ts";
import type { ClockTimer } from "../game/clocks.ts";
import { clockStateOf, exclusionsOf } from "../game/state.ts";
import type { Rejection } from "../harness.ts";
import {
  type QuestionDef,
  type QuestionDefId,
  questionsForSize,
} from "../catalog/questions.ts";
import type { Length, UnitSystem } from "../units.ts";
import {
  activeRun,
  openMoveWindow,
  type PlayState,
  type RunRecord,
} from "../run/state.ts";
import { FIX_MAX_ACCURACY_METERS, FIX_MAX_AGE } from "./constants.ts";
import type { AskGateInput, QuestionPorts } from "./ports.ts";
import {
  COUNTED_OUTCOMES,
  type GeoFix,
  isOpen,
  type QuestionId,
  type QuestionRecord,
} from "./state.ts";

const cmp = Temporal.Instant.compare;

/**
 * A fix is usable for a computed answer or an ask location when it is at most
 * `FIX_MAX_AGE` old at `usedAt` and accurate to `FIX_MAX_ACCURACY_METERS`
 * (PLAN R11). Both limits are inclusive. A fix from the future (clock skew)
 * is not old.
 */
export function isFixUsable(fix: GeoFix, usedAt: Temporal.Instant): boolean {
  if (
    !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon) ||
    !Number.isFinite(fix.accuracyM) || fix.accuracyM < 0 ||
    Math.abs(fix.lat) > 90 || Math.abs(fix.lon) > 180
  ) {
    return false;
  }
  if (Temporal.Duration.compare(usedAt.since(fix.fixAt), FIX_MAX_AGE) > 0) {
    return false;
  }
  return fix.accuracyM <= FIX_MAX_ACCURACY_METERS;
}

/** True when `length` is a positive number in the room's unit system. */
export function isValidLength(length: Length, units: UnitSystem): boolean {
  const unitsOf: readonly string[] = units === "imperial"
    ? ["ft", "mi", "in"]
    : ["m", "km", "cm"];
  return Number.isFinite(length.value) && length.value > 0 &&
    unitsOf.includes(length.unit);
}

export function questionOf(
  run: RunRecord,
  id: QuestionId,
): QuestionRecord | undefined {
  return run.questions.find((q) => q.id === id);
}

/** The pending or overdue question. At most one exists (§4.3 rule 1). */
export function openQuestion(run: RunRecord): QuestionRecord | undefined {
  return run.questions.find(isOpen);
}

/**
 * The repeat count for the next ask of `catalogId` in this run (§4.5): one
 * more than the earlier questions that were answered, vetoed or auto-vetoed.
 * A randomized-away original does not count.
 */
export function repetitionOf(
  run: RunRecord,
  catalogId: QuestionDefId,
): number {
  return 1 +
    run.questions.filter((q) =>
      q.catalogId === catalogId && q.outcome !== null &&
      COUNTED_OUTCOMES.has(q.outcome)
    ).length;
}

// ---------------------------------------------------------------------------
// Deadlines

/** The question deadline timer (game clock; Move windows pause it). */
export function deadlineTimer(q: QuestionRecord): ClockTimer {
  return {
    startedAt: q.deadline.startedAt,
    duration: q.deadline.duration.add(q.deadline.extension),
  };
}

/**
 * The instant a game-clock timer would end if nothing changed from now on,
 * or `null` while a pausing condition holds. `from` is the latest end of any
 * closed pause, rest or Move window, so the projection starts after them.
 */
export function projectGameTimer(
  kind: "question_deadline" | "hiding_period",
  timer: ClockTimer,
  state: PlayState,
  run: RunRecord,
): Temporal.Instant | null {
  if (
    state.game.status !== "in_progress" || clockStateOf(state.game) !== "active"
  ) {
    return null;
  }
  // `hiding_period` stands for the plain game clock: only pause and rest stop it.
  if (kind === "question_deadline" && openMoveWindow(run) !== undefined) {
    return null;
  }
  // A Randomize waits for the seekers' roll or distance: the question is
  // frozen until it is replaced (RULES-08).
  if (kind === "question_deadline" && run.randomizePending !== null) {
    return null;
  }
  const ex = withRun(
    exclusionsOf(state.game),
    kind === "question_deadline"
      ? run.exclusions
      : { moveWindows: [], overdueQuestions: [] },
  );
  let from = timer.startedAt;
  for (const i of [...ex.game_pause, ...ex.rest_period, ...ex.move_window]) {
    if (i.end !== null && cmp(i.end, from) > 0) from = i.end;
  }
  return projectedEndAt(kind, timer, from, ex);
}

/**
 * When a pending question's deadline passes, or `null` while the game clock
 * or the question is paused (pause, rest, Move window).
 */
export function deadlineAt(
  state: PlayState,
  run: RunRecord,
  q: QuestionRecord,
): Temporal.Instant | null {
  return projectGameTimer("question_deadline", deadlineTimer(q), state, run);
}

/**
 * True when an answer received at `now` is late (R9): the question is
 * overdue, or its deadline lies before `now` and the timer event has not been
 * written yet. Receipt exactly at the deadline is in time.
 */
export function isLate(
  state: PlayState,
  run: RunRecord,
  q: QuestionRecord,
  now: Temporal.Instant,
): boolean {
  if (q.status === "overdue") return true;
  const at = deadlineAt(state, run, q);
  return at !== null && cmp(at, now) < 0;
}

// ---------------------------------------------------------------------------
// Ask validation

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

/**
 * Why a question cannot be asked right now, or `null`. This is the composer's
 * greyed-out reason and the first half of the ask check (01 §4.1, §8.2).
 * `ask` is the ask input once the seekers have chosen to send.
 */
export function disabledReason(
  state: PlayState,
  run: RunRecord,
  def: QuestionDef,
  deps: QuestionPorts,
  now: Temporal.Instant,
  ask: {
    askFix: GeoFix | null;
    askFixManual: boolean;
    transitOverride?: boolean;
  } = {
    askFix: null,
    askFixManual: false,
  },
): Rejection | null {
  const { size } = state.settings;
  if (!def.sizes.includes(size)) {
    return no("error.question_unavailable_size", { size });
  }
  if (deps.hooks?.banned?.(state, def) === true) {
    return no("error.question_banned");
  }
  for (const pre of def.preconditions) {
    if (pre.kind === "size_in" && !pre.sizes.includes(size)) {
      return no("error.question_unavailable_size", { size });
    }
    if (pre.kind === "map_layers_available") {
      for (const layer of def.requiredLayers) {
        if (!deps.geo.layerAvailable(layer)) {
          return no("error.layer_unavailable", { layer });
        }
      }
    }
  }
  // A thermometer in progress is not pending; starting one is not blocked either.
  if (openQuestion(run) !== undefined) return no("error.question_pending");
  if (openMoveWindow(run) !== undefined) return no("error.move_window_active");
  const gate = deps.hooks?.askGate?.(
    askGateInput(state, def, deps, now, ask),
  );
  return gate ?? null;
}

/** What the curses see of an ask (RULES-09). */
export function askGateInput(
  state: PlayState,
  def: QuestionDef,
  deps: QuestionPorts,
  now: Temporal.Instant,
  ask: {
    askFix: GeoFix | null;
    askFixManual: boolean;
    transitOverride?: boolean;
  },
): AskGateInput {
  return {
    state,
    def,
    now,
    askFix: ask.askFix,
    askFixManual: ask.askFixManual,
    transit: deps.geo.seekersTransit(),
    transitOverride: ask.transitOverride === true,
  };
}

export interface ComposerEntry {
  def: QuestionDef;
  /** 1 for the first ask; the reward repeats this many times (§4.5). */
  repetition: number;
  /** `null`: askable. */
  disabled: Rejection | null;
}

/**
 * Every question of the room's size with its repeat count and, if it cannot
 * be asked, why (01 §4.1, §4.5). `gate` is `questionGate` for the state.
 */
export function composer(
  state: PlayState,
  deps: QuestionPorts,
  now: Temporal.Instant,
  gate: Rejection | null,
): readonly ComposerEntry[] {
  const run = activeRun(state);
  return questionsForSize(state.settings.size).map((def) => ({
    def,
    repetition: run === undefined ? 1 : repetitionOf(run, def.id),
    disabled: gate ??
      (run === undefined
        ? no("error.no_active_run")
        : disabledReason(state, run, def, deps, now)),
  }));
}

// ---------------------------------------------------------------------------
// Randomize (§4.6)

/**
 * The catalog entries a Randomize can pick for `original`, in catalog order:
 * same category, this size, enabled on the map, unasked in this run, not
 * banned, not the original, preconditions satisfied now. `radar.choose` only
 * with `randomizeIncludesCustomRadar`. Empty means the card cannot be played.
 */
export function randomizePool(
  state: PlayState,
  run: RunRecord,
  original: Pick<QuestionRecord, "category" | "catalogId">,
  deps: QuestionPorts,
): readonly QuestionDefId[] {
  const transit = deps.geo.seekersTransit();
  return questionsForSize(state.settings.size).filter((def) => {
    if (def.category !== original.category || def.id === original.catalogId) {
      return false;
    }
    if (
      def.id === "radar.choose" && !state.settings.randomizeIncludesCustomRadar
    ) {
      return false;
    }
    if (repetitionOf(run, def.id) !== 1) return false;
    if (deps.hooks?.banned?.(state, def) === true) return false;
    if (!def.requiredLayers.every((l) => deps.geo.layerAvailable(l))) {
      return false;
    }
    for (const pre of def.preconditions) {
      if (
        pre.kind === "seekers_on_moving_transit" &&
        !(transit.onMovingTransit && transit.routePattern !== null)
      ) {
        return false;
      }
    }
    return true;
  }).map((def) => def.id);
}

// Pure curse rules: the lock, timers and the catalog lookups (01 §3.5, §5.4).
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import {
  type ClockTimer,
  elapsed,
  hiderClock,
  projectedEndAt,
  remaining,
  type TimerKind,
  withRun,
} from "../game/clocks.ts";
import { clockStateOf, exclusionsOf } from "../game/state.ts";
import { activeRun, type PlayState, type RunRecord } from "../run/state.ts";
import type { CurseId, CurseInstance } from "./state.ts";

const cmp = Temporal.Instant.compare;

/** The live curses of the active run, oldest first. */
export function liveCurses(state: PlayState): readonly CurseInstance[] {
  const run = activeRun(state);
  return run === undefined
    ? []
    : run.curses.instances.filter((c) => c.status === "active");
}

export function curseOf(
  run: RunRecord,
  id: CurseId,
): CurseInstance | undefined {
  return run.curses.instances.find((c) => c.id === id);
}

export const defOf = (c: CurseInstance): CardDef | undefined =>
  cardDef(c.defId);

/**
 * The curse blocks questions or transit until the seekers do something: an
 * open gate, or a next-question constraint that is still to come (01 §5.4).
 */
export function holdsLock(c: CurseInstance): boolean {
  if (c.status !== "active" || defOf(c)?.lock !== "gating") return false;
  const gateOpen = c.gate !== null && c.gate.status !== "cleared";
  const constraint = c.constraint !== null && c.constraint.remaining > 0;
  return gateOpen || constraint;
}

/**
 * `strict` (default): no curse can be cast while a gating curse holds the
 * lock. `gating_only`: only another gating curse is refused (01 §5.4).
 */
export function lockBlocks(state: PlayState, def: CardDef): boolean {
  if (!liveCurses(state).some(holdsLock)) return false;
  const mode = state.settings.curseLock ?? "strict";
  return mode === "strict" || def.lock === "gating";
}

/** For the deck: a curse kept by Empty Mind cannot be cast now (E-24). */
export function curseLocked(state: PlayState): boolean {
  return (state.settings.curseLock ?? "strict") === "strict" &&
    liveCurses(state).some(holdsLock);
}

// ---------------------------------------------------------------------------
// Timers. Curse timers run on the game clock. A Move window does not stop
// them (01 §3.2), so only the game's pauses and rests count.

function exclusions(state: PlayState) {
  return withRun(exclusionsOf(state.game), {
    moveWindows: [],
    overdueQuestions: [],
  });
}

/** The instant a timer runs out, or `null` while the game clock is stopped. */
export function timerEnd(
  state: PlayState,
  kind: TimerKind,
  timer: ClockTimer,
): Temporal.Instant | null {
  if (
    state.game.status !== "in_progress" || clockStateOf(state.game) !== "active"
  ) {
    return null;
  }
  const ex = exclusions(state);
  let from = timer.startedAt;
  for (const i of [...ex.game_pause, ...ex.rest_period]) {
    if (i.end !== null && cmp(i.end, from) > 0) from = i.end;
  }
  return projectedEndAt(kind, timer, from, ex);
}

/** Game-clock time that ran since `from`. */
export function ran(
  state: PlayState,
  kind: TimerKind,
  from: Temporal.Instant,
  now: Temporal.Instant,
): Temporal.Duration {
  return elapsed(kind, from, now, exclusions(state));
}

export function timeLeft(
  state: PlayState,
  kind: TimerKind,
  timer: ClockTimer,
  now: Temporal.Instant,
): Temporal.Duration {
  return remaining(kind, timer, now, exclusions(state));
}

/** Is cooldown `key` still running at `now`? */
export function cooldownRunning(
  state: PlayState,
  c: CurseInstance,
  key: string,
  now: Temporal.Instant,
): boolean {
  const k = c.cooldowns.find((x) => x.key === key);
  return k !== undefined &&
    timeLeft(state, "curse_cooldown", k.timer, now).total("second") > 0;
}

/** The hider clock of `run` at `now` (01 §3.1). */
export function hiderClockOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): Temporal.Duration {
  return hiderClock(
    { seekingStartedAt: run.seekingStartedAt, stoppedAt: run.stoppedAt },
    now,
    withRun(exclusionsOf(state.game), run.exclusions),
  );
}

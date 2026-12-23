// The server clock and scheduler (05 §2.6.4). `CLOCK=system` is the host
// clock behind a monotonic guard. `CLOCK=sim` (staging and E2E only, the
// config refuses it in production) is a `FakeClock` that moves only through
// `SimTime`, and timers fire as it moves.
import { type Clock, FakeClock, milliseconds, systemClock } from "@jetlag/time";
import type { Config } from "../config.ts";
import { type Scheduler, SimScheduler, SystemScheduler } from "./scheduler.ts";

/** Wall clock and monotonic estimate may differ by this much (05 §2.6.4). */
export const CLOCK_JUMP_TOLERANCE: Temporal.Duration = Temporal.Duration.from({
  seconds: 2,
});

/**
 * Wraps a wall clock with a monotonic anchor. While the wall clock agrees with
 * the monotonic estimate within the tolerance, it is used and the anchor moves
 * to it. If it jumps further, `now()` returns the monotonic estimate until
 * they agree again.
 */
export class GuardedClock implements Clock {
  readonly #wall: Clock;
  readonly #monotonic: () => number;
  readonly #onJump: ((deviation: Temporal.Duration) => void) | undefined;
  #anchor: Temporal.Instant;
  #anchorMonotonic: number;
  #jumping = false;

  /** `monotonic` returns milliseconds from a source that never goes back. */
  constructor(
    wall: Clock,
    monotonic: () => number = () => performance.now(),
    onJump?: (deviation: Temporal.Duration) => void,
  ) {
    this.#wall = wall;
    this.#monotonic = monotonic;
    this.#onJump = onJump;
    this.#anchor = wall.now();
    this.#anchorMonotonic = monotonic();
  }

  now(): Temporal.Instant {
    const wall = this.#wall.now();
    const mono = this.#monotonic();
    const estimate = this.#anchor.add(
      milliseconds(Math.round(mono - this.#anchorMonotonic)),
    );
    const deviation = wall.until(estimate).abs();
    if (Temporal.Duration.compare(deviation, CLOCK_JUMP_TOLERANCE) > 0) {
      if (!this.#jumping) {
        this.#jumping = true;
        this.#onJump?.(deviation);
      }
      return estimate;
    }
    this.#jumping = false;
    this.#anchor = wall;
    this.#anchorMonotonic = mono;
    return wall;
  }
}

/** Moves sim time and fires the timers that fall due on the way. */
export class SimTime {
  readonly clock: FakeClock;
  readonly scheduler: SimScheduler;

  constructor(start: Temporal.Instant) {
    this.clock = new FakeClock(start);
    this.scheduler = new SimScheduler(this.clock);
  }

  /** Moves forward by an exact duration. Resolves when every due timer has run. */
  advance(duration: Temporal.Duration): Promise<void> {
    return this.scheduler.advanceTo(this.clock.now().add(duration));
  }

  advanceTo(instant: Temporal.Instant): Promise<void> {
    return this.scheduler.advanceTo(instant);
  }

  /** Runs timers that are due now without moving the clock. */
  flush(): Promise<void> {
    return this.scheduler.advanceTo(this.clock.now());
  }
}

export interface TimeSource {
  clock: Clock;
  scheduler: Scheduler;
  /** Present with `CLOCK=sim`. */
  sim?: SimTime;
}

export function createTimeSource(
  config: Pick<Config, "drivers">,
  onJump?: (deviation: Temporal.Duration) => void,
): TimeSource {
  if (config.drivers.clock === "sim") {
    const sim = new SimTime(systemClock.now());
    return { clock: sim.clock, scheduler: sim.scheduler, sim };
  }
  const clock = new GuardedClock(systemClock, undefined, onJump);
  return { clock, scheduler: new SystemScheduler(clock) };
}

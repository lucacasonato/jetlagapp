// Timer scheduling (05 §2.6.5). The actor asks for one wake-up per game. The
// system scheduler uses `setTimeout`; the sim scheduler runs timers when sim
// time is advanced, so tests and `CLOCK=sim` never wait in real time.
import { type Clock, type FakeClock, toTimerDelay } from "@jetlag/time";

export type Cancel = () => void;

export interface Scheduler {
  /**
   * Runs `fn` once, when the clock reaches `at` (at once if it already has).
   * The returned function cancels it. The sim scheduler awaits `fn`.
   */
  at(at: Temporal.Instant, fn: () => void | Promise<void>): Cancel;
}

/**
 * `setTimeout` based. `toTimerDelay` clamps delays to 6 h, so a long wait
 * re-arms itself and picks up clock corrections (05 §2.6.5).
 */
export class SystemScheduler implements Scheduler {
  readonly #clock: Clock;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  at(at: Temporal.Instant, fn: () => void | Promise<void>): Cancel {
    let handle: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const arm = () => {
      const now = this.#clock.now();
      if (Temporal.Instant.compare(now, at) >= 0) {
        handle = setTimeout(() => {
          if (!cancelled) void fn();
        }, 0);
        return;
      }
      handle = setTimeout(() => {
        if (!cancelled) arm();
      }, toTimerDelay(now.until(at)));
    };
    arm();
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }
}

interface SimTimer {
  at: Temporal.Instant;
  order: number;
  fn: () => void | Promise<void>;
}

/** Timers fire in time order, ties in the order they were armed. */
export class SimScheduler implements Scheduler {
  readonly #clock: FakeClock;
  readonly #timers = new Set<SimTimer>();
  #order = 0;

  constructor(clock: FakeClock) {
    this.#clock = clock;
  }

  at(at: Temporal.Instant, fn: () => void | Promise<void>): Cancel {
    const timer: SimTimer = { at, order: this.#order++, fn };
    this.#timers.add(timer);
    return () => {
      this.#timers.delete(timer);
    };
  }

  /** Number of armed timers. */
  get pending(): number {
    return this.#timers.size;
  }

  #earliest(): SimTimer | undefined {
    let best: SimTimer | undefined;
    for (const t of this.#timers) {
      const c = best === undefined
        ? -1
        : Temporal.Instant.compare(t.at, best.at);
      if (c < 0 || (c === 0 && t.order < best!.order)) best = t;
    }
    return best;
  }

  /**
   * Fires every timer due at or before `target` in order, moving the clock to
   * each timer's time first, then sets the clock to `target`. Timers armed by
   * a callback are picked up in the same run.
   */
  async advanceTo(target: Temporal.Instant): Promise<void> {
    for (;;) {
      const next = this.#earliest();
      if (next === undefined || Temporal.Instant.compare(next.at, target) > 0) {
        break;
      }
      this.#timers.delete(next);
      if (Temporal.Instant.compare(next.at, this.#clock.now()) > 0) {
        this.#clock.set(next.at);
      }
      await next.fn();
    }
    if (Temporal.Instant.compare(target, this.#clock.now()) > 0) {
      this.#clock.set(target);
    }
  }
}

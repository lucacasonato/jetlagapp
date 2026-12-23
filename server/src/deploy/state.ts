// What the process knows about deploys: one announced for the future (05
// §10.4 step 2) and the outage this process booted after.
import { seconds } from "@jetlag/time";

export interface DeployPending {
  expectedAt: Temporal.Instant;
  expectedDowntime: Temporal.Duration;
}

/** One measured outage: last heartbeat of the old process to ready of this one. */
export interface MeasuredOutage {
  from: Temporal.Instant;
  readyAt: Temporal.Instant;
  outage: Temporal.Duration;
  /** The part of it spent in this process: open, migrate, load, listen. */
  boot: Temporal.Duration;
}

/** Told to clients before any outage was measured (05 §2.6 example). */
export const DEFAULT_EXPECTED_DOWNTIME: Temporal.Duration = seconds(45);
const MIN_EXPECTED_DOWNTIME = seconds(15);
/** The budget of 05 §10.4. A longer expectation would only mislead clients. */
const MAX_EXPECTED_DOWNTIME = seconds(120);

export class DeployState {
  #pending: DeployPending | undefined;
  #last: MeasuredOutage | undefined;

  get pending(): DeployPending | undefined {
    return this.#pending;
  }

  get lastOutage(): MeasuredOutage | undefined {
    return this.#last;
  }

  announce(pending: DeployPending): void {
    this.#pending = pending;
  }

  clearPending(): void {
    this.#pending = undefined;
  }

  recordOutage(outage: MeasuredOutage): void {
    this.#last = outage;
  }

  /**
   * What to tell clients to expect: the announced downtime if there is one,
   * else 1.5 times the last measured outage (between 15 s and 120 s), else 45 s.
   */
  expectedDowntime(): Temporal.Duration {
    if (this.#pending !== undefined) return this.#pending.expectedDowntime;
    if (this.#last === undefined) return DEFAULT_EXPECTED_DOWNTIME;
    const total = Math.ceil(this.#last.outage.total("seconds") * 1.5);
    const guess = seconds(total);
    if (Temporal.Duration.compare(guess, MIN_EXPECTED_DOWNTIME) < 0) {
      return MIN_EXPECTED_DOWNTIME;
    }
    if (Temporal.Duration.compare(guess, MAX_EXPECTED_DOWNTIME) > 0) {
      return MAX_EXPECTED_DOWNTIME;
    }
    return guess;
  }
}

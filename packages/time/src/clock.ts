/** The only way code gets "now". Inject it; never read a global clock. */
export interface Clock {
  now(): Temporal.Instant;
}

/** The host clock. Production on NTP-disciplined hosts. */
export const systemClock: Clock = {
  now: () => Temporal.Now.instant(),
};

/** A clock tests move by hand. Time only changes through `set` and `advance`. */
export class FakeClock implements Clock {
  #now: Temporal.Instant;

  constructor(start: Temporal.Instant) {
    this.#now = start;
  }

  now(): Temporal.Instant {
    return this.#now;
  }

  /** Jumps to `instant`, forwards or backwards. */
  set(instant: Temporal.Instant): void {
    this.#now = instant;
  }

  /** Moves by an exact duration (negative durations move backwards). */
  advance(duration: Temporal.Duration): void {
    this.#now = this.#now.add(duration);
  }
}

/**
 * Estimated `serverNow - localNow` as a signed exact duration. Clients keep
 * one and apply it to their own clock (05 §2.6.6). It is a duration, never an
 * epoch number. Estimating it is client work (CLI tasks).
 */
export type ServerOffset = Temporal.Duration;

/** Server time for a local instant. */
export function toServerTime(
  local: Temporal.Instant,
  offset: ServerOffset,
): Temporal.Instant {
  return local.add(offset);
}

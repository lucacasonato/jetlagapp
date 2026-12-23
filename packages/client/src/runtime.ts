// What the clients need from the host: clocks, timers and randomness. Each is
// an interface so tests can drive them. The defaults are the only place in
// this package that reads a global clock, timer or random source.
import { toTimerDelay } from "@jetlag/time";

/**
 * The two local clocks (05 §2.6.6). `wall` follows the device clock and jumps
 * when the user changes it. `mono` never jumps. Elapsed time is always a
 * difference of two `mono` readings.
 */
export interface LocalClock {
  wall(): Temporal.Instant;
  /** Time since an arbitrary origin, never going backwards. */
  mono(): Temporal.Duration;
}

export const systemLocalClock: LocalClock = {
  wall: () => Temporal.Now.instant(),
  mono: () =>
    // Whole microseconds keep the duration integral and under 2^53 for years.
    Temporal.Duration.from({
      microseconds: Math.round(performance.now() * 1000),
    }),
};

export type Cancel = () => void;

export interface Timers {
  /** Calls `run` after `delay` on the local monotonic clock. */
  after(delay: Temporal.Duration, run: () => void): Cancel;
}

export const systemTimers: Timers = {
  after(delay, run) {
    // A delay beyond `MAX_TIMER_DELAY` is clamped by `toTimerDelay`. Callers
    // here wait seconds, so the clamp never matters.
    const handle = setTimeout(run, toTimerDelay(delay));
    return () => clearTimeout(handle);
  },
};

/** Resolves after `delay`, or rejects with the signal's reason when aborted. */
export function sleep(
  timers: Timers,
  delay: Temporal.Duration,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const cancel = timers.after(delay, () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    const onAbort = () => {
      cancel();
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface Random {
  /** Fills `bytes` with random values. */
  fill(bytes: Uint8Array): void;
  /** A number in `[0, 1)`. */
  unit(): number;
}

export const systemRandom: Random = {
  fill: (bytes) => {
    crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
  },
  unit() {
    const word = new Uint32Array(1);
    crypto.getRandomValues(word);
    return word[0]! / 2 ** 32;
  },
};

/** Backoff with jitter (05 §4.4): 0.5 s up to a 30 s cap, then half to full of that. */
export interface BackoffOptions {
  base: Temporal.Duration;
  cap: Temporal.Duration;
}

export const DEFAULT_BACKOFF: BackoffOptions = {
  base: Temporal.Duration.from({ milliseconds: 500 }),
  cap: Temporal.Duration.from({ seconds: 30 }),
};

/**
 * The delay before retry number `attempt` (0 for the first retry): the base
 * doubled `attempt` times, capped, then jittered into its upper half so that
 * clients that dropped together do not return together.
 */
export function backoffDelay(
  options: BackoffOptions,
  attempt: number,
  random: Random,
): Temporal.Duration {
  const baseNs = nanos(options.base);
  const capNs = nanos(options.cap);
  const raw = Math.min(capNs, baseNs * 2 ** Math.min(attempt, 32));
  const jittered = raw / 2 + (raw / 2) * random.unit();
  return fromNanos(jittered);
}

// Duration arithmetic that `@jetlag/time` has no helper for. The numbers stay
// inside these two functions.
export function nanos(d: Temporal.Duration): number {
  return d.total({ unit: "nanosecond" });
}

export function fromNanos(ns: number): Temporal.Duration {
  return Temporal.Duration.from({ nanoseconds: Math.round(ns) }).round({
    largestUnit: "hour",
  });
}

export function half(d: Temporal.Duration): Temporal.Duration {
  return fromNanos(nanos(d) / 2);
}

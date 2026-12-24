import { getContext, setContext } from "svelte";
import type { Clock } from "@jetlag/time";

// The clock every time component reads (04 §5.1, §5.9.1). `now()` is server
// time: the local clock plus the server offset (05 §2.6.6), a
// `Temporal.Duration`. It changes once per second boundary of server time, so
// a component that reads it re-renders once a second and no more. Components
// never read a host clock themselves; tests and the gallery give the provider
// a `FakeClock`.

export interface ClockContext {
  /** Server time as of the last tick. Reactive. */
  now(): Temporal.Instant;
  /** The offset applied to the local clock (server minus local). */
  offset(): Temporal.Duration;
  /**
   * Whether the connection to the server is up. While it is down the clock
   * keeps ticking from the last known offset (R9), and time components show
   * a small offline mark because the deadline itself does not move.
   */
  online(): boolean;
  /** Reads the clock now instead of waiting for the next tick. */
  refresh(): void;
}

const KEY = Symbol("jetlag.clock");

export function setClockContext(value: ClockContext): void {
  setContext(KEY, value);
}

/** The clock context, or `undefined` outside a `ClockProvider`. */
export function getClockContext(): ClockContext | undefined {
  return getContext<ClockContext | undefined>(KEY);
}

/** For time components: throws when there is no clock. */
export function requireClockContext(): ClockContext {
  const value = getClockContext();
  if (value === undefined) {
    throw new Error("No clock: wrap the component in a ClockProvider.");
  }
  return value;
}

/** Server time for a local clock and an offset. */
export function serverNow(
  clock: Clock,
  offset: Temporal.Duration,
): Temporal.Instant {
  return clock.now().add(offset);
}

/**
 * How long until the next whole second of server time. Ticks are aligned to
 * it, so every device flips its digits together (04 §5.9.1). Never zero: at
 * an exact boundary it is one second.
 */
export function untilNextSecond(now: Temporal.Instant): Temporal.Duration {
  const next = now.round({ smallestUnit: "second", roundingMode: "floor" })
    .add({ seconds: 1 });
  return next.since(now);
}

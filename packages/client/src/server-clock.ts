// The client's estimate of the server clock (05 §2.6.6).
//
// Samples come from two places. A request and its answer (the `hello` and its
// `welcome`, or `GET /v1/server/status`) give a round trip: the server stamped
// its time somewhere between send and receive, so it is taken at the midpoint.
// A server `ping` gives only a one-way stamp. It is corrected by half the
// shortest round trip seen so far, and loses to any sample with a shorter
// known round trip.
//
// Of the last 8 samples the best one wins: the shortest round trip, then the
// shortest one-way delay. The estimate is anchored on the monotonic clock, so
// the user changing the device clock or time zone does not move countdowns.
// The offset (`serverNow - wall`) is a `Temporal.Duration`, never a number.
import { clampNonNegative, ZERO } from "@jetlag/time";
import { half, type LocalClock } from "./runtime.ts";

export const SAMPLE_WINDOW = 8;
/** A round trip longer than this says nothing about the clock. */
const MAX_ROUND_TRIP = Temporal.Duration.from({ seconds: 20 });

export type ClockStatus =
  /** Backed by a sample from this session. */
  | "verified"
  /** From the persisted offset or from nothing: show clocks as unverified. */
  | "unverified";

interface Sample {
  /** The monotonic reading the estimate is anchored on. */
  at: Temporal.Duration;
  /** Server time at `at`. */
  server: Temporal.Instant;
  /** Round trip, or the assumed one for one-way samples. */
  rtt: Temporal.Duration;
}

export class ServerClock {
  readonly #local: LocalClock;
  #samples: Sample[] = [];
  /** From `restore()`: used until the first real sample. */
  #restored: Sample | null = null;
  #shortestRtt: Temporal.Duration | null = null;
  readonly #listeners = new Set<() => void>();

  constructor(local: LocalClock) {
    this.#local = local;
  }

  /** Server time now. Falls back to the device clock when nothing is known. */
  now(): Temporal.Instant {
    const best = this.#best();
    if (best === null) return this.#local.wall();
    return best.server.add(this.#local.mono().subtract(best.at));
  }

  /** `serverNow - deviceNow`, signed, balanced to hours. Zero when unknown. */
  offset(): Temporal.Duration {
    return this.now().since(this.#local.wall(), { largestUnit: "hour" });
  }

  status(): ClockStatus {
    return this.#samples.length > 0 ? "verified" : "unverified";
  }

  /**
   * Starts from an offset kept from an earlier session, so an offline cold
   * start has an estimate. It stays `unverified` until a real sample arrives.
   */
  restore(offset: Temporal.Duration): void {
    if (this.#samples.length > 0) return;
    this.#restored = {
      at: this.#local.mono(),
      server: this.#local.wall().add(offset),
      rtt: ZERO,
    };
    this.#changed();
  }

  /**
   * A request and its answer. `sentAt` and `receivedAt` are `mono()` readings
   * taken around the exchange, `serverNow` the time the server stamped.
   */
  addExchange(
    sentAt: Temporal.Duration,
    receivedAt: Temporal.Duration,
    serverNow: Temporal.Instant,
  ): void {
    const rtt = receivedAt.subtract(sentAt);
    if (
      Temporal.Duration.compare(rtt, ZERO) < 0 ||
      Temporal.Duration.compare(rtt, MAX_ROUND_TRIP) > 0
    ) return;
    if (
      this.#shortestRtt === null ||
      Temporal.Duration.compare(rtt, this.#shortestRtt) < 0
    ) this.#shortestRtt = rtt;
    this.#add({
      at: receivedAt,
      server: serverNow.add(half(rtt)),
      rtt,
    });
  }

  /** A server `ping` received at `receivedAt` (a `mono()` reading). */
  addPing(receivedAt: Temporal.Duration, serverNow: Temporal.Instant): void {
    const rtt = this.#shortestRtt ?? ZERO;
    this.#add({ at: receivedAt, server: serverNow.add(half(rtt)), rtt });
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #add(sample: Sample): void {
    this.#restored = null;
    this.#samples.push(sample);
    if (this.#samples.length > SAMPLE_WINDOW) this.#samples.shift();
    this.#changed();
  }

  #best(): Sample | null {
    if (this.#samples.length === 0) return this.#restored;
    const now = this.#local.mono();
    let best = this.#samples[0]!;
    for (const sample of this.#samples) {
      const byRtt = Temporal.Duration.compare(sample.rtt, best.rtt);
      if (byRtt < 0) {
        best = sample;
      } else if (byRtt === 0) {
        // The same round trip: the later server time at one reading is the
        // sample whose message was delayed least.
        const a = sample.server.add(now.subtract(sample.at));
        const b = best.server.add(now.subtract(best.at));
        if (Temporal.Instant.compare(a, b) > 0) best = sample;
      }
    }
    return best;
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/** Time left until `deadline` by the server clock, never negative. */
export function remaining(
  clock: ServerClock,
  deadline: Temporal.Instant,
): Temporal.Duration {
  return clampNonNegative(
    clock.now().until(deadline, { largestUnit: "hour" }),
  );
}

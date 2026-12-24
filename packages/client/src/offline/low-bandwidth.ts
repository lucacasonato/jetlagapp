// Low-bandwidth mode (05 §4.6.7, 03 §9.6).
//
// On by the user's toggle, or automatically when the link has been bad for
// `ENTER_AFTER` (round trip over 1.5 s, or under 50 kbit/s) and off again once
// it has been good for `LEAVE_AFTER`. A policy says what each layer does:
// the realtime client reports `low` so the server coalesces locations to one
// per subject per 15 s, media shows thumbnails only, video does not play by
// itself and downloads wait for a tap.
//
// Inputs are measurements, not policy: `recordRoundTrip` from any request and
// its answer, `recordTransfer` from a download or upload that took long enough
// to say something about throughput.
import {
  type Cancel,
  type LocalClock,
  systemLocalClock,
  systemTimers,
  type Timers,
} from "../runtime.ts";

export const SLOW_ROUND_TRIP = Temporal.Duration.from({ milliseconds: 1500 });
/** 50 kbit/s. */
export const SLOW_BITS_PER_SECOND = 50_000;
export const ENTER_AFTER = Temporal.Duration.from({ seconds: 30 });
export const LEAVE_AFTER = Temporal.Duration.from({ seconds: 30 });
/** A transfer shorter than this, or smaller than `MIN_BYTES`, says nothing about throughput. */
const MIN_TRANSFER_TIME = Temporal.Duration.from({ seconds: 1 });
const MIN_BYTES = 8_000;

export type LowBandwidthSetting = "auto" | "on" | "off";

export interface LowBandwidthPolicy {
  low: boolean;
  /** At most one `locs` update per subject in this window. */
  locationWindow: Temporal.Duration;
  /** Received media loads as a thumbnail only. */
  thumbnailsOnly: boolean;
  videoAutoplay: boolean;
  /** Media downloads wait until the user taps (game-critical media excepted). */
  deferMediaDownloads: boolean;
  /** Presence and own-position uplink: seconds between batches while moving. */
  uplinkInterval: Temporal.Duration;
}

const NORMAL: LowBandwidthPolicy = {
  low: false,
  locationWindow: Temporal.Duration.from({ seconds: 1 }),
  thumbnailsOnly: false,
  videoAutoplay: true,
  deferMediaDownloads: false,
  uplinkInterval: Temporal.Duration.from({ seconds: 10 }),
};

const LOW: LowBandwidthPolicy = {
  low: true,
  locationWindow: Temporal.Duration.from({ seconds: 15 }),
  thumbnailsOnly: true,
  videoAutoplay: false,
  deferMediaDownloads: true,
  uplinkInterval: Temporal.Duration.from({ seconds: 15 }),
};

export function policyFor(low: boolean): LowBandwidthPolicy {
  return low ? LOW : NORMAL;
}

export interface LowBandwidthOptions {
  local?: LocalClock;
  timers?: Timers;
  setting?: LowBandwidthSetting;
}

export class LowBandwidth {
  readonly #local: LocalClock;
  readonly #timers: Timers;
  readonly #listeners = new Set<(policy: LowBandwidthPolicy) => void>();
  #setting: LowBandwidthSetting;
  #auto = false;
  /** Whether the latest measurement was slow, and when that began. */
  #slow: boolean | undefined;
  #since: Temporal.Duration | undefined;
  #timer: Cancel | undefined;
  #last: LowBandwidthPolicy;

  constructor(options: LowBandwidthOptions = {}) {
    this.#local = options.local ?? systemLocalClock;
    this.#timers = options.timers ?? systemTimers;
    this.#setting = options.setting ?? "auto";
    this.#last = policyFor(this.#effective());
  }

  get setting(): LowBandwidthSetting {
    return this.#setting;
  }

  /** The user toggle: on, off, or automatic. */
  set(setting: LowBandwidthSetting): void {
    this.#setting = setting;
    this.#publish();
  }

  policy(): LowBandwidthPolicy {
    return this.#last;
  }

  onChange(listener: (policy: LowBandwidthPolicy) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  recordRoundTrip(rtt: Temporal.Duration): void {
    this.#measure(Temporal.Duration.compare(rtt, SLOW_ROUND_TRIP) > 0);
  }

  recordTransfer(bytes: number, elapsed: Temporal.Duration): void {
    if (
      bytes < MIN_BYTES ||
      Temporal.Duration.compare(elapsed, MIN_TRANSFER_TIME) < 0
    ) return;
    const seconds = elapsed.total({ unit: "second" });
    this.#measure((bytes * 8) / seconds < SLOW_BITS_PER_SECOND);
  }

  stop(): void {
    this.#timer?.();
    this.#timer = undefined;
  }

  #effective(): boolean {
    return this.#setting === "on" ||
      (this.#setting === "auto" && this.#auto);
  }

  /** A run of slow (or good) measurements flips the mode after its window. */
  #measure(slow: boolean): void {
    if (this.#slow === slow) return;
    this.#slow = slow;
    this.#since = this.#local.mono();
    this.#timer?.();
    this.#timer = undefined;
    // Nothing to wait for when the measurement agrees with the current mode.
    if (slow === this.#auto) return;
    this.#timer = this.#timers.after(slow ? ENTER_AFTER : LEAVE_AFTER, () => {
      this.#timer = undefined;
      if (this.#slow !== slow || this.#since === undefined) return;
      this.#auto = slow;
      this.#publish();
    });
  }

  #publish(): void {
    const next = policyFor(this.#effective());
    if (next === this.#last) return;
    this.#last = next;
    for (const listener of [...this.#listeners]) listener(next);
  }
}

/**
 * Keeps one `locs` update per subject per window. `locs` frames are
 * latest-wins, so a dropped item is replaced by the next one.
 */
export class LocationThinner {
  readonly #local: LocalClock;
  readonly #lastAt = new Map<string, Temporal.Duration>();

  constructor(local: LocalClock = systemLocalClock) {
    this.#local = local;
  }

  /** The items of `items` that may pass now. */
  thin<T extends { subject: string }>(
    items: readonly T[],
    window: Temporal.Duration,
  ): T[] {
    const now = this.#local.mono();
    const out: T[] = [];
    for (const item of items) {
      const last = this.#lastAt.get(item.subject);
      if (
        last !== undefined &&
        Temporal.Duration.compare(now.subtract(last), window) < 0
      ) continue;
      this.#lastAt.set(item.subject, now);
      out.push(item);
    }
    return out;
  }

  clear(): void {
    this.#lastAt.clear();
  }
}

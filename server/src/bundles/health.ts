// Release health (05 §9.2, §9.5): how many reports the fingerprints that are
// new in a bundle produce, per bundle, in process. A new bundle whose new
// fingerprints are loud, and much louder than the previous bundle's were
// when it was new, freezes its rollout.
//
// The counts live in memory. A restart forgets them, which only delays a
// freeze: the bundle's next new fingerprints start a fresh count.
import type { Clock } from "@jetlag/time";

export interface HealthThresholds {
  /** The window the rates are counted in. */
  window: Temporal.Duration;
  /** Reports of one new fingerprint inside the window that make a spike. */
  perFingerprint: number;
  /**
   * The new fingerprints of the bundle must also produce this many times the
   * previous bundle's reports in its own first window. A previous bundle with
   * fewer than one counts as one.
   */
  ratio: number;
  /** Only bundles that have been on a channel this long can freeze it. */
  observeFor: Temporal.Duration;
}

/** 05 §9.2: a new fingerprint with more than 20 events an hour. */
export const DEFAULT_THRESHOLDS: HealthThresholds = {
  window: Temporal.Duration.from({ hours: 1 }),
  perFingerprint: 20,
  ratio: 3,
  observeFor: Temporal.Duration.from({ hours: 24 }),
};

export interface HealthEvent {
  bundleId: string;
  fingerprint: string;
  /** Reports this one stands for. */
  count: number;
  /** The fingerprint was seen for the first time by this report. */
  isNew: boolean;
  at: Temporal.Instant;
}

export interface Spike {
  bundleId: string;
  /** The loudest new fingerprint. */
  fingerprint: string;
  /** Its reports inside the window. */
  fingerprintEvents: number;
  /** Reports of all new fingerprints of the bundle inside the window. */
  events: number;
  /** The previous bundle's reports in its own first window. */
  baseline: number;
}

export interface BundleHealth {
  bundleId: string;
  newFingerprints: number;
  /** Reports of the new fingerprints inside the window. */
  events: number;
  /** Reports in the first window of the bundle. */
  firstWindowEvents: number;
}

interface Entry {
  at: Temporal.Instant;
  fingerprint: string;
  count: number;
}

class BundleStats {
  /** Fingerprints that were new when this bundle reported them. */
  readonly fingerprints = new Set<string>();
  /** Reports of those fingerprints, oldest first. */
  entries: Entry[] = [];
  firstAt: Temporal.Instant | null = null;
  /** Reports inside the first window. Fixed once the window has passed. */
  firstWindow = 0;
}

/** Events older than this are dropped. The longest look-back is the window. */
const KEEP_FACTOR = 2;

export class ReleaseHealth {
  readonly #clock: Clock;
  readonly thresholds: HealthThresholds;
  readonly #bundles = new Map<string, BundleStats>();

  constructor(
    clock: Clock,
    thresholds: Partial<HealthThresholds> = {},
  ) {
    this.#clock = clock;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  }

  /** Returns whether the report counts towards the bundle's new fingerprints. */
  record(event: HealthEvent): boolean {
    let stats = this.#bundles.get(event.bundleId);
    if (stats === undefined) {
      stats = new BundleStats();
      this.#bundles.set(event.bundleId, stats);
    }
    if (event.isNew) stats.fingerprints.add(event.fingerprint);
    if (!stats.fingerprints.has(event.fingerprint)) return false;
    stats.firstAt ??= event.at;
    if (
      Temporal.Instant.compare(
        event.at,
        stats.firstAt.add(this.thresholds.window),
      ) < 0
    ) stats.firstWindow += event.count;
    stats.entries.push({
      at: event.at,
      fingerprint: event.fingerprint,
      count: event.count,
    });
    const keep = this.#clock.now().subtract(
      Temporal.Duration.from({
        seconds: this.thresholds.window.total({ unit: "seconds" }) *
          KEEP_FACTOR,
      }),
    );
    stats.entries = stats.entries.filter((e) =>
      Temporal.Instant.compare(e.at, keep) >= 0
    );
    return true;
  }

  /** What the bundle's new fingerprints did inside the window. */
  #window(stats: BundleStats): { events: number; loudest: [string, number] } {
    const since = this.#clock.now().subtract(this.thresholds.window);
    const per = new Map<string, number>();
    let events = 0;
    for (const e of stats.entries) {
      if (Temporal.Instant.compare(e.at, since) < 0) continue;
      events += e.count;
      per.set(e.fingerprint, (per.get(e.fingerprint) ?? 0) + e.count);
    }
    let loudest: [string, number] = ["", 0];
    for (const entry of per) if (entry[1] > loudest[1]) loudest = entry;
    return { events, loudest };
  }

  /**
   * Whether the bundle's new fingerprints are a spike compared with the
   * previous bundle on the same channel (`null`: there is none).
   */
  check(bundleId: string, previousId: string | null): Spike | null {
    const stats = this.#bundles.get(bundleId);
    if (stats === undefined) return null;
    const { events, loudest } = this.#window(stats);
    if (loudest[1] < this.thresholds.perFingerprint) return null;
    const baseline = previousId === null
      ? 0
      : this.#bundles.get(previousId)?.firstWindow ?? 0;
    if (events < this.thresholds.ratio * Math.max(baseline, 1)) return null;
    return {
      bundleId,
      fingerprint: loudest[0],
      fingerprintEvents: loudest[1],
      events,
      baseline,
    };
  }

  snapshot(bundleId: string): BundleHealth {
    const stats = this.#bundles.get(bundleId);
    if (stats === undefined) {
      return {
        bundleId,
        newFingerprints: 0,
        events: 0,
        firstWindowEvents: 0,
      };
    }
    return {
      bundleId,
      newFingerprints: stats.fingerprints.size,
      events: this.#window(stats).events,
      firstWindowEvents: stats.firstWindow,
    };
  }
}

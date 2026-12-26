// Release health (05 §9.2, §9.5): how many reports the fingerprints that are
// new in a bundle produce, per bundle. A new bundle whose new fingerprints are
// loud, and much louder than the previous bundle's were when it was new,
// freezes its rollout. A fingerprint is loud with 20 reports an hour, or with
// reports that make up 1% of the bundle's sessions in that hour.
//
// The counts are in a `HealthStore`: memory for tests, `ephemeral.db` in the
// server, so a restart keeps them. A session is a manifest request that names
// the running bundle (one per app start).
import type { Clock } from "@jetlag/time";
import { type HealthStore, MemoryHealthStore } from "./health-store.ts";

export interface HealthThresholds {
  /** The window the rates are counted in. */
  window: Temporal.Duration;
  /** Reports of one new fingerprint inside the window that make a spike. */
  perFingerprint: number;
  /**
   * Or this share of the bundle's sessions inside the window (0.01 is 1%).
   * Needs `minShareReports` reports, so a handful of sessions cannot trip it.
   */
  sessionShare: number;
  minShareReports: number;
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
  sessionShare: 0.01,
  minShareReports: 5,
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
  /** The bundle's sessions inside the window. */
  sessions: number;
  /** Which rule made the fingerprint loud. */
  rule: "reports" | "sessions";
}

export interface BundleHealth {
  bundleId: string;
  newFingerprints: number;
  /** Reports of the new fingerprints inside the window. */
  events: number;
  /** Reports in the first window of the bundle. */
  firstWindowEvents: number;
  /** Sessions of the bundle inside the window. */
  sessions: number;
}

/** Events older than this are dropped. The longest look-back is the window. */
const KEEP_FACTOR = 2;

/** Fingerprint sets of bundles older than this are dropped. */
const FINGERPRINTS_KEPT = Temporal.Duration.from({ hours: 24 * 30 });

export class ReleaseHealth {
  readonly #clock: Clock;
  readonly #store: HealthStore;
  readonly thresholds: HealthThresholds;

  constructor(
    clock: Clock,
    thresholds: Partial<HealthThresholds> = {},
    store: HealthStore = new MemoryHealthStore(),
  ) {
    this.#clock = clock;
    this.#store = store;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  }

  #keepSince(): Temporal.Instant {
    return this.#clock.now().subtract(
      Temporal.Duration.from({
        seconds: this.thresholds.window.total({ unit: "seconds" }) *
          KEEP_FACTOR,
      }),
    );
  }

  /** Returns whether the report counts towards the bundle's new fingerprints. */
  record(event: HealthEvent): boolean {
    const store = this.#store;
    if (event.isNew) store.addFingerprint(event.bundleId, event.fingerprint);
    if (!store.hasFingerprint(event.bundleId, event.fingerprint)) return false;
    store.setFirst(event.bundleId, event.at);
    const first = store.first(event.bundleId)!;
    if (
      Temporal.Instant.compare(
        event.at,
        first.at.add(this.thresholds.window),
      ) < 0
    ) store.addFirstWindow(event.bundleId, event.count);
    store.addEvent(event.bundleId, event.fingerprint, event.at, event.count);
    return true;
  }

  /** One session of the bundle: the shell asked for updates while running it. */
  recordSession(bundleId: string, at: Temporal.Instant): void {
    this.#store.addSessions(bundleId, at, 1);
  }

  /** What the bundle's new fingerprints did inside the window. */
  #window(bundleId: string): { events: number; loudest: [string, number] } {
    const since = this.#clock.now().subtract(this.thresholds.window);
    let events = 0;
    let loudest: [string, number] = ["", 0];
    for (const row of this.#store.eventsSince(bundleId, since)) {
      events += row.count;
      if (row.count > loudest[1]) loudest = [row.fingerprint, row.count];
    }
    return { events, loudest };
  }

  #sessions(bundleId: string): number {
    return this.#store.sessionsSince(
      bundleId,
      this.#clock.now().subtract(this.thresholds.window),
    );
  }

  /**
   * Whether the bundle's new fingerprints are a spike compared with the
   * previous bundle on the same channel (`null`: there is none).
   */
  check(bundleId: string, previousId: string | null): Spike | null {
    const { events, loudest } = this.#window(bundleId);
    const sessions = this.#sessions(bundleId);
    const t = this.thresholds;
    let rule: Spike["rule"];
    if (loudest[1] >= t.perFingerprint) rule = "reports";
    else if (
      sessions > 0 && loudest[1] >= t.minShareReports &&
      loudest[1] >= t.sessionShare * sessions
    ) rule = "sessions";
    else return null;
    const baseline = previousId === null
      ? 0
      : this.#store.first(previousId)?.window ?? 0;
    if (events < t.ratio * Math.max(baseline, 1)) return null;
    return {
      bundleId,
      fingerprint: loudest[0],
      fingerprintEvents: loudest[1],
      events,
      baseline,
      sessions,
      rule,
    };
  }

  snapshot(bundleId: string): BundleHealth {
    return {
      bundleId,
      newFingerprints: this.#store.fingerprintCount(bundleId),
      events: this.#window(bundleId).events,
      firstWindowEvents: this.#store.first(bundleId)?.window ?? 0,
      sessions: this.#sessions(bundleId),
    };
  }

  /** Drops counts nothing looks at any more. Returns how many rows went. */
  purge(): number {
    return this.#store.purgeCounts(this.#keepSince()) +
      this.#store.purgeBundles(this.#clock.now().subtract(FINGERPRINTS_KEPT));
  }
}

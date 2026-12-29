// Location ingest, fan-out and gap detection (05 §8.2, §8.3; 02 §6).
//
// Uploads arrive as batches over the WebSocket (`loc` frames) or HTTP. For
// each batch the service
//   1. checks that the sender is a player of the game and drops the fixes that
//      are unusable or were taken while nobody should be sharing,
//   2. remembers the newest fix per account and queues the rest for
//      `ephemeral.db`, written every two seconds,
//   3. hands the newest fresh fix to the gateway, addressed to the views that
//      `locationAudience` allows (D6). Nothing else decides who sees a
//      position: a view that is not listed gets nothing, and the gateway adds
//      no rule of its own.
//
// Gap detection: while the game is sharing, a player who has not uploaded for
// five minutes gets a "tap to resume" push, at most every 15 minutes. The push
// goes to that player's devices only, so a silent hider tells nobody else.
//
// Coordinates are never logged and never part of an error.
import type { DatabaseSync } from "node:sqlite";
import type { Fix, LocItem, View } from "@jetlag/api/realtime";
import { type GameState, type RosterMember, sideOf } from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import type { Cancel, Scheduler } from "../game/scheduler.ts";
import type { Logger } from "../log.ts";
import { recordLocationFixes } from "../metrics.ts";
import type { Notification } from "../push/policy.ts";
import type { IngestResult, LocationIngest } from "../realtime/gateway.ts";
import type { LocBatch } from "@jetlag/api/realtime";
import { LocationStore, type Sample } from "./store.ts";
import {
  FIX_MAX_ACCURACY_METERS,
  FIX_MAX_AGE,
  inMoveWindow,
  locationAudience,
  type LocationFacts,
  playerOf,
  sharingAt,
  sharingNow,
} from "./visibility.ts";

/** The game as the location pipeline reads it. */
export interface LocationFeed {
  readonly gameId: string;
  /** The current facts. Cheap: read for every batch. */
  facts(): LocationFacts;
  /** Called after each commit of the game. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface LocationGames {
  /** `undefined` when there is no such game. */
  feed(gameId: string): Promise<LocationFeed | undefined>;
}

/** The gateway, as far as locations go. */
export interface LocationSink {
  publishLocations(
    gameId: string,
    byView: Partial<Record<View, readonly LocItem[]>>,
  ): void;
  /** Drops positions that wait for the next frame. */
  clearLocations(gameId: string): void;
}

export interface LocationServiceOptions {
  clock: Clock;
  scheduler: Scheduler;
  /** `ephemeral.db`. */
  db: DatabaseSync;
  games: LocationGames;
  sink: LocationSink;
  /** Sends the resume push (`PushService.notifyMember`). Without it nothing is sent. */
  notify?: (
    gameId: string,
    game: GameState,
    membership: string,
    notification: Notification,
  ) => void;
  logger?: Logger;
  /**
   * Called after a batch of `membership` was kept (the end-game and asserted
   * answer checks run on it). It must not throw or wait.
   */
  kept?: (gameId: string, membership: string) => void;
  /**
   * Keep the made-up positions of the location simulator (`sim: true`)? Only a
   * server that is not in production does, so a solo tester can play both
   * sides. Default: no, and they are dropped like any fix that is refused.
   */
  allowSimulated?: boolean;
  /** How often the queue is written. Default 2 s. */
  flushEvery?: Temporal.Duration;
  /** Silence before the resume push. Default 5 min (03 N34). */
  staleAfter?: Temporal.Duration;
  /** Gap between two resume pushes to one player. Default 15 min. */
  repeatEvery?: Temporal.Duration;
  /** How often silence is checked. Default 30 s. */
  checkEvery?: Temporal.Duration;
}

/** What the sender learns. `sharing: false` tells the device to stop sampling. */
export type IngestOutcome =
  | { ok: true; accepted: number; dropped: number; sharing: boolean }
  | Extract<IngestResult, { ok: false }>;

/** The server ignores fixes worse than this (05 §4.4). */
export const IGNORE_ACCURACY_M = 200;
/** A fix this far ahead of the server clock is a clock error. */
export const MAX_FUTURE: Temporal.Duration = Temporal.Duration.from({
  seconds: 30,
});
/**
 * While an account has sent a made-up position this recently, its real ones
 * are ignored (a phone's own sharing runs on beside the simulator).
 */
export const SIMULATED_WINS_FOR: Temporal.Duration = Temporal.Duration.from({
  seconds: 20,
});
/** The write queue holds this many samples at most (the database is down). */
const MAX_QUEUE = 20_000;

const seconds = (n: number) => Temporal.Duration.from({ seconds: n });
const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

/** Coordinates are quantized before any use (02 §6.1). */
const quantize = (degrees: number): number => Math.round(degrees * 1e7) / 1e7;

const TRACKER_STALE = (side: string): Notification => ({
  id: "tracker_stale",
  level: "pushTimeSensitive",
  subject: "tracker",
  channel: "game",
  args: { side },
});

interface Watch {
  feed: LocationFeed;
  unsubscribe: () => void;
  /** Who is to be told what, as of the last commit. A change clears queued frames. */
  audienceKey: string;
  sharing: boolean;
  /** When sharing began, or when the server started watching. */
  since: Temporal.Instant | null;
  /** Last upload per membership. */
  seen: Map<string, Temporal.Instant>;
  pushed: Map<string, Temporal.Instant>;
  /** Newest fix per account, ahead of the database by up to two seconds. */
  latest: Map<string, Sample>;
}

export class LocationService implements LocationIngest {
  readonly #o: LocationServiceOptions;
  readonly #store: LocationStore;
  readonly #watches = new Map<string, Watch>();
  /** When each account last sent a made-up position (a server that allows them). */
  readonly #simulatedAt = new Map<string, Temporal.Instant>();
  #queue: Sample[] = [];
  #flushTimer: Cancel | undefined;
  #sweepTimer: Cancel | undefined;
  #stopped = false;

  constructor(options: LocationServiceOptions) {
    this.#o = options;
    this.#store = new LocationStore(options.db);
  }

  get store(): LocationStore {
    return this.#store;
  }

  // -- ingest ----------------------------------------------------------------

  async ingest(input: {
    gameId: string;
    userId: string;
    membership: string;
    batch: LocBatch;
  }): Promise<IngestOutcome> {
    const { gameId, userId, membership, batch } = input;
    const feed = await this.#o.games.feed(gameId);
    if (this.#stopped) return { ok: false, code: "server.unavailable" };
    if (feed === undefined) return { ok: false, code: "auth.forbidden" };
    // Nothing below awaits: the facts do not change under the batch.
    const facts = feed.facts();
    const member = playerOf(facts, membership);
    if (member === undefined) return { ok: false, code: "auth.forbidden" };
    const watch = this.#watch(feed, facts);
    const now = this.#o.clock.now();
    watch.seen.set(membership, now);

    const accepted = this.#accept(gameId, userId, batch.fixes, facts, now);
    const dropped = batch.fixes.length - accepted.length;
    recordLocationFixes(
      accepted.length,
      dropped,
      accepted.length === 0
        ? undefined
        : accepted.at(-1)!.at.until(now).total("seconds"),
    );
    if (accepted.length > 0) {
      const known = watch.latest.get(userId);
      const newest = accepted.at(-1)!;
      if (
        known === undefined ||
        Temporal.Instant.compare(known.at, newest.at) <= 0
      ) watch.latest.set(userId, newest);
      this.#enqueue(accepted);
      this.#fanOut(gameId, facts, member, accepted, now);
      this.#o.kept?.(gameId, membership);
    }
    return {
      ok: true,
      accepted: accepted.length,
      dropped,
      sharing: sharingNow(facts),
    };
  }

  /** The fixes that may be kept, newest last. Duplicate capture times keep one. */
  #accept(
    gameId: string,
    userId: string,
    fixes: readonly Fix[],
    facts: LocationFacts,
    now: Temporal.Instant,
  ): Sample[] {
    const latestAllowed = now.add(MAX_FUTURE);
    const byAt = new Map<string, Sample>();
    const allowSimulated = this.#o.allowSimulated === true;
    const simulatedAt = this.#simulatedAt.get(`${gameId}:${userId}`);
    const simulating = simulatedAt !== undefined &&
      Temporal.Duration.compare(simulatedAt.until(now), SIMULATED_WINS_FOR) < 0;
    for (const fix of fixes) {
      if (fix.acc > IGNORE_ACCURACY_M) continue;
      if (fix.sim === true) {
        if (!allowSimulated) continue;
        this.#simulatedAt.set(`${gameId}:${userId}`, now);
      } else if (simulating) continue;
      const at = Temporal.Instant.from(fix.at);
      if (Temporal.Instant.compare(at, latestAllowed) > 0) continue;
      if (!sharingAt(facts, at)) continue;
      byAt.set(fix.at, {
        gameId,
        userId,
        at,
        receivedAt: now,
        lat: quantize(fix.lat),
        lng: quantize(fix.lng),
        accM: fix.acc,
        ...(fix.spd === undefined ? {} : { speed: fix.spd }),
        ...(fix.hdg === undefined ? {} : { heading: fix.hdg }),
        ...(fix.alt === undefined ? {} : { alt: fix.alt }),
        ...(fix.altAcc === undefined ? {} : { altAcc: fix.altAcc }),
        source: fix.src,
      });
    }
    return [...byAt.values()].sort((a, b) =>
      Temporal.Instant.compare(a.at, b.at)
    );
  }

  /**
   * Sends the newest accepted fix to the views that may see it. A fix older
   * than `FIX_MAX_AGE` (a queue flushed after a gap) feeds trails and replays,
   * not the current position.
   */
  #fanOut(
    gameId: string,
    facts: LocationFacts,
    member: RosterMember,
    accepted: readonly Sample[],
    now: Temporal.Instant,
  ): void {
    const newest = accepted.at(-1)!;
    if (
      Temporal.Duration.compare(newest.at.until(now), FIX_MAX_AGE) > 0
    ) return;
    const views = locationAudience(facts, member, newest.at, now);
    if (views.length === 0) return;
    const item: LocItem = {
      subject: member.id,
      at: newest.at.toString({ fractionalSecondDigits: 3 }),
      lat: newest.lat,
      lng: newest.lng,
      acc: newest.accM,
      ...(newest.speed === undefined ? {} : { spd: newest.speed }),
      ...(newest.heading === undefined ? {} : { hdg: newest.heading }),
    };
    const byView: Partial<Record<View, readonly LocItem[]>> = {};
    for (const view of views) byView[view] = [item];
    this.#o.sink.publishLocations(gameId, byView);
  }

  /** The newest sample of an account, whatever its age. The rules judge its age and accuracy. */
  latestFix(gameId: string, userId: string): Sample | undefined {
    return this.#watches.get(gameId)?.latest.get(userId) ??
      this.#store.latest(gameId, userId);
  }

  /**
   * The newest sample of an account that the rules accept at `usedAt`: at most
   * `FIX_MAX_AGE` old and no worse than `FIX_MAX_ACCURACY` (02 §4.2.1). Both
   * limits are inclusive. For answers and conditions that snap to a player.
   */
  usableFix(
    gameId: string,
    userId: string,
    usedAt: Temporal.Instant,
  ): Sample | undefined {
    const sample = this.#watches.get(gameId)?.latest.get(userId) ??
      this.#store.latest(gameId, userId);
    if (sample === undefined) return undefined;
    const age = sample.at.until(usedAt);
    if (Temporal.Duration.compare(age, FIX_MAX_AGE) > 0) return undefined;
    if (sample.accM > FIX_MAX_ACCURACY_METERS) return undefined;
    return sample;
  }

  // -- the write queue -------------------------------------------------------

  #enqueue(samples: readonly Sample[]): void {
    this.#queue.push(...samples);
    if (this.#queue.length > MAX_QUEUE) {
      this.#queue = this.#queue.slice(-MAX_QUEUE);
    }
    if (this.#flushTimer !== undefined || this.#stopped) return;
    const every = this.#o.flushEvery ?? seconds(2);
    this.#flushTimer = this.#o.scheduler.at(
      this.#o.clock.now().add(every),
      () => {
        this.#flushTimer = undefined;
        this.flush();
      },
    );
  }

  /** Writes the queue now. A failure keeps the samples for the next try. */
  flush(): void {
    if (this.#queue.length === 0) return;
    const batch = this.#queue;
    this.#queue = [];
    try {
      this.#store.add(batch);
    } catch (error) {
      this.#queue = [...batch, ...this.#queue].slice(-MAX_QUEUE);
      this.#o.logger?.error("location.flush_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
        samples: batch.length,
      });
      if (this.#flushTimer === undefined && !this.#stopped) {
        this.#flushTimer = this.#o.scheduler.at(
          this.#o.clock.now().add(this.#o.flushEvery ?? seconds(2)),
          () => {
            this.#flushTimer = undefined;
            this.flush();
          },
        );
      }
    }
  }

  // -- watching games --------------------------------------------------------

  /** Starts gap detection for a game (call it for the games in progress at boot). */
  async watch(gameId: string): Promise<void> {
    const feed = await this.#o.games.feed(gameId);
    if (feed !== undefined && !this.#stopped) this.#watch(feed, feed.facts());
  }

  #watch(feed: LocationFeed, facts: LocationFacts): Watch {
    const known = this.#watches.get(feed.gameId);
    if (known !== undefined) return known;
    const now = this.#o.clock.now();
    const sharing = sharingNow(facts);
    const watch: Watch = {
      feed,
      unsubscribe: () => {},
      audienceKey: this.#audienceKey(facts, now),
      sharing,
      since: sharing ? now : null,
      seen: new Map(),
      pushed: new Map(),
      latest: new Map(),
    };
    watch.unsubscribe = feed.subscribe(() => this.#onCommit(watch));
    this.#watches.set(feed.gameId, watch);
    this.#armSweep();
    return watch;
  }

  /** Everything that changes who sees whom, as text. */
  #audienceKey(facts: LocationFacts, now: Temporal.Instant): string {
    return [
      sharingNow(facts),
      inMoveWindow(facts, now),
      facts.run?.trackerReversed ?? false,
      facts.game.hiderTeamId,
    ].join("|");
  }

  #onCommit(watch: Watch): void {
    if (this.#stopped) return;
    const facts = watch.feed.facts();
    const now = this.#o.clock.now();
    const key = this.#audienceKey(facts, now);
    if (key !== watch.audienceKey) {
      watch.audienceKey = key;
      // A frame that waits for its second must not outlive the change.
      this.#o.sink.clearLocations(watch.feed.gameId);
    }
    const sharing = sharingNow(facts);
    if (sharing && !watch.sharing) {
      // Sharing starts again (a run began, a pause ended): everyone gets the
      // full silence window from now.
      watch.since = now;
      watch.seen.clear();
      watch.pushed.clear();
    } else if (!sharing) {
      watch.since = null;
    }
    watch.sharing = sharing;
    if (
      facts.game.status === "completed" || facts.game.status === "abandoned"
    ) {
      this.#close(watch);
    }
  }

  #close(watch: Watch): void {
    watch.unsubscribe();
    this.#watches.delete(watch.feed.gameId);
  }

  // -- gap detection ---------------------------------------------------------

  #armSweep(): void {
    if (this.#sweepTimer !== undefined || this.#stopped) return;
    this.#sweepTimer = this.#o.scheduler.at(
      this.#o.clock.now().add(this.#o.checkEvery ?? seconds(30)),
      () => {
        this.#sweepTimer = undefined;
        this.sweep();
        if (this.#watches.size > 0) this.#armSweep();
      },
    );
  }

  /** Looks for players who should be sharing and are silent. Runs every 30 s. */
  sweep(): void {
    const now = this.#o.clock.now();
    const staleAfter = this.#o.staleAfter ?? minutes(5);
    const repeatEvery = this.#o.repeatEvery ?? minutes(15);
    for (const watch of [...this.#watches.values()]) {
      const facts = watch.feed.facts();
      if (!sharingNow(facts) || watch.since === null) continue;
      for (const member of facts.game.config.roster.members) {
        if (playerOf(facts, member.id) === undefined) continue;
        const last = watch.seen.get(member.id) ?? watch.since;
        const silent = last.until(now);
        if (Temporal.Duration.compare(silent, staleAfter) < 0) continue;
        const pushed = watch.pushed.get(member.id);
        if (
          pushed !== undefined &&
          Temporal.Duration.compare(pushed.until(now), repeatEvery) < 0
        ) continue;
        watch.pushed.set(member.id, now);
        const side = sideOf(facts.game, member);
        this.#o.logger?.info("location.stale_push", {
          gameId: watch.feed.gameId,
          side,
        });
        // Only the silent player is told, on their own devices.
        this.#o.notify?.(
          watch.feed.gameId,
          facts.game,
          member.id,
          TRACKER_STALE(side),
        );
      }
    }
  }

  /** Writes what is queued and stops every timer. */
  stop(): void {
    this.#flushTimer?.();
    this.#sweepTimer?.();
    for (const watch of this.#watches.values()) watch.unsubscribe();
    this.#watches.clear();
    this.flush();
    // A failed final write is not retried.
    this.#flushTimer?.();
    this.#flushTimer = this.#sweepTimer = undefined;
    this.#stopped = true;
  }
}

// The purge job for raw positions (05 §8.2 "Retention"). Samples are deleted
// 72 h after the game ended (the room may choose 0 to 7 days). A sample whose
// game is gone, or that is older than the hard cap, is deleted too: a game
// that never ended must not keep positions forever.
//
// TODO(SRV-11): coarsen the positions that are part of events (to about
// 100 m, except revealed hiding spots) in the same pass.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { instantFromDb } from "../db/mod.ts";
import type { Cancel, Scheduler } from "../game/scheduler.ts";
import type { Logger } from "../log.ts";
import type { LocationStore } from "./store.ts";

export const DEFAULT_RETENTION: Temporal.Duration = Temporal.Duration.from({
  hours: 72,
});
const MAX_RETENTION = Temporal.Duration.from({ hours: 7 * 24 });
/** No sample outlives this, whatever happened to its game. */
export const HARD_CAP: Temporal.Duration = Temporal.Duration.from({
  hours: 30 * 24,
});
const EVERY = Temporal.Duration.from({ minutes: 15 });

export interface RetentionOptions {
  main: DatabaseSync;
  store: LocationStore;
  clock: Clock;
  scheduler: Scheduler;
  logger?: Logger;
  /** The room's choice. Clamped to 0 to 7 days. Defaults to 72 h. */
  retentionOf?: (gameId: string) => Temporal.Duration;
}

export class LocationRetention {
  readonly #o: RetentionOptions;
  #cancel: Cancel | undefined;
  #stopped = true;

  constructor(options: RetentionOptions) {
    this.#o = options;
  }

  /** Runs one pass now, then every 15 minutes. */
  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#loop();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = undefined;
  }

  #loop(): void {
    if (this.#stopped) return;
    try {
      this.run();
    } catch (error) {
      this.#o.logger?.error("location.purge_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
    this.#cancel = this.#o.scheduler.at(
      this.#o.clock.now().add(EVERY),
      () => this.#loop(),
    );
  }

  /** One purge pass. Returns the number of samples deleted. */
  run(): number {
    const { main, store, clock } = this.#o;
    const now = clock.now();
    const ended = main.prepare("SELECT ended_at FROM games WHERE id = ?");
    let samples = 0;
    let games = 0;
    for (const gameId of store.games()) {
      const row = ended.get(gameId) as { ended_at: string | null } | undefined;
      // No game row: the game was deleted.
      const due = row === undefined ||
        (row.ended_at !== null && Temporal.Instant.compare(
              instantFromDb(row.ended_at).add(this.#retention(gameId)),
              now,
            ) <= 0);
      if (due) {
        samples += store.deleteGame(gameId);
        games++;
      }
    }
    samples += store.deleteReceivedBefore(now.subtract(HARD_CAP));
    if (samples > 0 || games > 0) {
      this.#o.logger?.info("location.purged", { samples, games });
    }
    return samples;
  }

  #retention(gameId: string): Temporal.Duration {
    const chosen = this.#o.retentionOf?.(gameId) ?? DEFAULT_RETENTION;
    const zero = Temporal.Duration.from({ hours: 0 });
    if (Temporal.Duration.compare(chosen, zero) < 0) return zero;
    return Temporal.Duration.compare(chosen, MAX_RETENTION) > 0
      ? MAX_RETENTION
      : chosen;
  }
}

// The liveness row in `ephemeral.db` (05 §2.3, outage grace). It is written
// every 5 s while the process runs and on a clean stop. On boot the downtime
// is the span from that row to the boot time.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { instantFromDb, instantToDb } from "../db/time.ts";
import type { Cancel, Scheduler } from "./scheduler.ts";

export const HEARTBEAT_INTERVAL: Temporal.Duration = Temporal.Duration.from({
  seconds: 5,
});

export interface OutageWindow {
  /** The last heartbeat. */
  from: Temporal.Instant;
  /** The boot time. */
  to: Temporal.Instant;
  length: Temporal.Duration;
}

export class Heartbeat {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #scheduler: Scheduler;
  readonly #interval: Temporal.Duration;
  #cancel: Cancel | undefined;

  constructor(
    ephemeral: DatabaseSync,
    clock: Clock,
    scheduler: Scheduler,
    interval: Temporal.Duration = HEARTBEAT_INTERVAL,
  ) {
    this.#db = ephemeral;
    this.#clock = clock;
    this.#scheduler = scheduler;
    this.#interval = interval;
  }

  /** The stored time, or `undefined` on the first boot. */
  last(): Temporal.Instant | undefined {
    const row = this.#db.prepare("SELECT at FROM heartbeat WHERE id = 1")
      .get() as { at: string } | undefined;
    return row === undefined ? undefined : instantFromDb(row.at);
  }

  beat(): void {
    this.#db.prepare(
      `INSERT INTO heartbeat (id, at) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET at = excluded.at`,
    ).run(instantToDb(this.#clock.now()));
  }

  /**
   * The downtime before `boot`, or `undefined` if there is no heartbeat yet
   * or it is not before `boot` (a sim clock restarts at real time).
   */
  outageWindow(boot: Temporal.Instant): OutageWindow | undefined {
    const from = this.last();
    if (from === undefined || Temporal.Instant.compare(from, boot) >= 0) {
      return undefined;
    }
    return { from, to: boot, length: from.until(boot) };
  }

  /** Beats now and then every interval, until `stop()`. */
  start(): void {
    this.stop();
    this.beat();
    const arm = () => {
      this.#cancel = this.#scheduler.at(
        this.#clock.now().add(this.#interval),
        () => {
          this.beat();
          arm();
        },
      );
    };
    arm();
  }

  /** Cancels the timer and writes a last beat, so a clean stop is not downtime. */
  stop(): void {
    if (this.#cancel === undefined) return;
    this.#cancel();
    this.#cancel = undefined;
    this.beat();
  }
}

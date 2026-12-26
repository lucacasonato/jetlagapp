// Background sweeps (05 §13 P1, P4, §9.4). Each sweep is a named function that
// deletes what is past its retention, or does a bounded piece of upkeep, and
// returns how many rows or items it handled. The sweeper runs every sweep once
// at start, then each on its own interval, on the injected clock and
// scheduler. Logs carry names and counts only.
import type { Clock } from "@jetlag/time";
import type { Cancel, Scheduler } from "../game/scheduler.ts";
import type { Logger } from "../log.ts";

export interface Sweep {
  name: string;
  every: Temporal.Duration;
  /** Deletes what is due and returns the number of rows (or items) removed. */
  run(): number | Promise<number>;
}

export interface SweeperOptions {
  clock: Clock;
  scheduler: Scheduler;
  logger?: Logger | undefined;
  sweeps: readonly Sweep[];
}

export class Sweeper {
  readonly #o: SweeperOptions;
  readonly #cancels = new Map<string, Cancel>();
  readonly #running = new Set<Promise<void>>();
  #stopped = true;

  constructor(options: SweeperOptions) {
    this.#o = options;
  }

  /** Runs every sweep now, then each one after its own interval. */
  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    for (const sweep of this.#o.sweeps) void this.#tick(sweep);
  }

  /** Cancels the timers and waits for the sweeps that are running. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const cancel of this.#cancels.values()) cancel();
    this.#cancels.clear();
    await Promise.all([...this.#running]);
  }

  /** One run of a sweep, then the timer for the next one. */
  #tick(sweep: Sweep): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    const run = this.#once(sweep).then(() => {
      if (this.#stopped) return;
      this.#cancels.set(
        sweep.name,
        this.#o.scheduler.at(
          this.#o.clock.now().add(sweep.every),
          () => this.#tick(sweep),
        ),
      );
    });
    this.#running.add(run);
    void run.finally(() => this.#running.delete(run));
    return run;
  }

  async #once(sweep: Sweep): Promise<void> {
    try {
      const count = await sweep.run();
      if (count > 0) {
        this.#o.logger?.info("retention.swept", { sweep: sweep.name, count });
      }
    } catch (error) {
      this.#o.logger?.error("retention.sweep_failed", {
        sweep: sweep.name,
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

// The start sequence of L7 (03 §2.6): 3, 2, 1, then the hiding order and who
// hides first. It runs on the device. The server drew the order; this only
// shows it, at the same moment for everyone who has the page open.
import type { Timers } from "./lobby.ts";

export const COUNT_FROM = 3;
/** One number of the countdown stays this long. */
export const COUNT_STEP = Temporal.Duration.from({ seconds: 1 });

export interface SequenceState {
  readonly phase: "countdown" | "reveal";
  /** The number on screen while counting down. */
  readonly count: number;
}

export class StartSequence {
  readonly #timers: Timers;
  readonly #listener: (state: SequenceState) => void;
  #timer: unknown;
  #state: SequenceState = { phase: "countdown", count: COUNT_FROM };

  constructor(timers: Timers, listener: (state: SequenceState) => void) {
    this.#timers = timers;
    this.#listener = listener;
  }

  get state(): SequenceState {
    return this.#state;
  }

  begin(): void {
    this.#set({ phase: "countdown", count: COUNT_FROM });
    this.#tick();
  }

  stop(): void {
    if (this.#timer !== undefined) this.#timers.clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #set(state: SequenceState): void {
    this.#state = state;
    this.#listener(state);
  }

  #tick(): void {
    this.#timer = this.#timers.setTimeout(() => {
      const { count } = this.#state;
      if (count <= 1) {
        this.#set({ phase: "reveal", count: 0 });
        return;
      }
      this.#set({ phase: "countdown", count: count - 1 });
      this.#tick();
    }, COUNT_STEP.total({ unit: "milliseconds" }));
  }
}

// Runs a step again and again: at once while it finds work, after a pause
// when it doesn't. `stop()` waits for the step that is running.
export class PollLoop {
  readonly #step: () => Promise<boolean>;
  readonly #idleMs: number;
  readonly #onError: (error: unknown) => void;
  #stopped = true;
  #running: Promise<void> | undefined;
  #wake: (() => void) | undefined;

  /** `step` resolves to `true` when it did work and may have more to do. */
  constructor(
    step: () => Promise<boolean>,
    options: { idle: Temporal.Duration; onError: (error: unknown) => void },
  ) {
    this.#step = step;
    this.#idleMs = options.idle.total("milliseconds");
    this.#onError = options.onError;
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#running = this.#run();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#wake?.();
    await this.#running;
    this.#running = undefined;
  }

  async #run(): Promise<void> {
    while (!this.#stopped) {
      let again = false;
      try {
        again = await this.#step();
      } catch (error) {
        this.#onError(error);
      }
      if (again || this.#stopped) continue;
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          this.#wake = undefined;
          resolve();
        };
        const timer = setTimeout(finish, this.#idleMs);
        this.#wake = finish;
      });
    }
  }
}

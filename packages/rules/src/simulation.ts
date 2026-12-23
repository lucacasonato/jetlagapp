// Scenario driver for rules tests: a machine, a FakeClock and the loop the
// server scheduler runs. Later rules tasks build their scenario tests on it.
import type { FakeClock } from "@jetlag/time";
import {
  type ClockTick,
  type Deadline,
  type DomainEvent,
  earliestDeadline,
  type EventActor,
  type Id,
  type Intent,
  type Machine,
  step,
  type StepResult,
} from "./harness.ts";

const MAX_TICKS_PER_ADVANCE = 10_000;

export class Simulation<S, I extends Intent, E extends DomainEvent> {
  readonly events: E[] = [];
  state: S;

  readonly #machine: Machine<S, I, E>;
  readonly #clock: FakeClock;
  readonly #gameId: Id<"Game">;

  constructor(
    machine: Machine<S, I, E>,
    initial: S,
    clock: FakeClock,
    gameId: Id<"Game"> = "game-1" as Id<"Game">,
  ) {
    this.#machine = machine;
    this.state = initial;
    this.#clock = clock;
    this.#gameId = gameId;
  }

  /** Submits an intent at the clock's current time. */
  submit(
    intent: I | ClockTick,
    actor: EventActor = "system",
  ): StepResult<S, E> {
    const result = step(
      this.#machine,
      this.state,
      intent,
      { now: this.#clock.now(), actor },
      { gameId: this.#gameId, nextSeq: this.events.length + 1 },
    );
    if (result.ok) {
      this.state = result.state;
      this.events.push(...result.events);
    }
    return result;
  }

  nextDeadline(): Deadline | undefined {
    return earliestDeadline(this.#machine.nextDeadlines(this.state));
  }

  /**
   * Moves the clock to `target`, firing every deadline that falls at or
   * before it, in order, each at its own instant.
   */
  advanceTo(target: Temporal.Instant): void {
    for (let ticks = 0;; ticks++) {
      const next = this.nextDeadline();
      if (next === undefined || Temporal.Instant.compare(next.at, target) > 0) {
        break;
      }
      if (ticks >= MAX_TICKS_PER_ADVANCE) {
        throw new Error(
          `deadline "${next.kind}" keeps firing without changing state`,
        );
      }
      if (Temporal.Instant.compare(next.at, this.#clock.now()) > 0) {
        this.#clock.set(next.at);
      }
      const result = this.submit({ type: "ClockTick", at: next.at }, "timer");
      if (!result.ok) {
        throw new Error(
          `tick for "${next.kind}" was rejected: ${result.error.code}`,
        );
      }
    }
    if (Temporal.Instant.compare(target, this.#clock.now()) > 0) {
      this.#clock.set(target);
    }
  }

  advance(duration: Temporal.Duration): void {
    this.advanceTo(this.#clock.now().add(duration));
  }
}

// A scenario driver that does what the server does after a correction: when a
// step emits `CorrectionApplied`, re-fold the state from the stream and send
// `RescoreRuns` (01 §8.3). Use it where a plain `Simulation` would keep the
// state from before the correction.
import type { FakeClock } from "@jetlag/time";
import type { EventActor, Id, Machine, StepResult } from "../harness.ts";
import type { ClockTick } from "../harness.ts";
import type { PlayEvent, PlayIntent, PlayState } from "../run/state.ts";
import { Simulation } from "../simulation.ts";
import { refold } from "./refold.ts";

export class CorrectingSimulation
  extends Simulation<PlayState, PlayIntent, PlayEvent> {
  readonly #machine: Machine<PlayState, PlayIntent, PlayEvent>;
  readonly #initial: PlayState;

  constructor(
    machine: Machine<PlayState, PlayIntent, PlayEvent>,
    initial: PlayState,
    clock: FakeClock,
    gameId?: Id<"Game">,
  ) {
    super(machine, initial, clock, gameId);
    this.#machine = machine;
    this.#initial = initial;
  }

  override submit(
    intent: PlayIntent | ClockTick,
    actor: EventActor = "system",
  ): StepResult<PlayState, PlayEvent> {
    const result = super.submit(intent, actor);
    if (
      result.ok && result.events.some((e) => e.type === "CorrectionApplied")
    ) {
      this.state = refold(this.#machine, this.#initial, this.events);
      const rescored = super.submit(
        { type: "RescoreRuns", payload: {}, intentId: "rescore" },
        "system",
      );
      if (!rescored.ok) {
        throw new Error(`rescore rejected: ${rescored.error.code}`);
      }
      return {
        ok: true,
        state: this.state,
        events: [...result.events, ...rescored.events],
      };
    }
    return result;
  }
}

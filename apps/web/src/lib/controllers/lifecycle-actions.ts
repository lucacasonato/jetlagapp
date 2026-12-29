// The game lifecycle intents a player sends (03 §8.3, §8.4): pausing, saying
// "I'm in position" to resume, confirming the start of a game day, and the
// host's two overrides. The first three are queued intents (a pause is retried
// until the server has it, and the game runs until then). The host's overrides
// are online only and ask the server at once, so the answer is known here.
import {
  ApiProblemError,
  type IntentInput,
  IntentRejectedError,
  OfflineRefusal,
  type OutboxRecord,
} from "@jetlag/client";
import type { GamePauseReason } from "@jetlag/ui";

/** What a host override is doing. */
export type OverrideState =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  /** No connection: nothing was sent. */
  | { readonly kind: "offline" }
  /** The server said no: the game has moved on. */
  | { readonly kind: "refused" };

export interface LifecycleState {
  readonly forceResume: OverrideState;
  readonly startDay: OverrideState;
}

export const IDLE_LIFECYCLE: LifecycleState = {
  forceResume: { kind: "idle" },
  startDay: { kind: "idle" },
};

export interface LifecycleOptions {
  submit(input: Omit<IntentInput, "game">): Promise<OutboxRecord>;
  /** The state changed: draw again. */
  changed(): void;
}

const IDLE: OverrideState = { kind: "idle" };

export class LifecycleActions {
  readonly #o: LifecycleOptions;
  #state: LifecycleState = IDLE_LIFECYCLE;

  constructor(options: LifecycleOptions) {
    this.#o = options;
  }

  get state(): LifecycleState {
    return this.#state;
  }

  /** Pauses the game for everyone. Queued: the server's receipt time is the pause. */
  async pause(
    reason: GamePauseReason,
    note: string | undefined,
  ): Promise<void> {
    await this.#queued("Pause", {
      reason,
      ...(note === undefined ? {} : { note }),
    });
  }

  /** "I'm in position" while paused. */
  async approveResume(): Promise<void> {
    await this.#queued("ApproveResume", {});
  }

  /** "I'm in position" for the next game day, for the viewer's team. */
  async confirmDayStart(): Promise<void> {
    await this.#queued("ConfirmGameDayStart", {});
  }

  /** The host resumes at once. The overlay asked first. */
  async forceResume(): Promise<void> {
    await this.#override("forceResume", "ForceResume");
  }

  /** The host starts the game day at once. The overlay asked first. */
  async startDay(): Promise<void> {
    await this.#override("startDay", "HostStartGameDay");
  }

  /** Forgets a refusal so the screen can say the next one. */
  clear(): void {
    this.#set(IDLE_LIFECYCLE);
  }

  async #queued(
    type: string,
    payload: IntentInput["payload"],
  ): Promise<void> {
    try {
      await this.#o.submit({ type, payload });
    } catch (error) {
      console.error(error);
    }
    this.#o.changed();
  }

  async #override(
    name: keyof LifecycleState,
    type: string,
  ): Promise<void> {
    this.#set({ ...this.#state, [name]: { kind: "sending" } });
    try {
      await this.#o.submit({ type, payload: { confirmed: true } });
      this.#set({ ...this.#state, [name]: IDLE });
    } catch (error) {
      this.#set({ ...this.#state, [name]: overrideFailure(error) });
    }
  }

  #set(next: LifecycleState): void {
    this.#state = next;
    this.#o.changed();
  }
}

function overrideFailure(error: unknown): OverrideState {
  if (error instanceof OfflineRefusal) return { kind: "offline" };
  if (
    error instanceof IntentRejectedError || error instanceof ApiProblemError
  ) {
    return { kind: "refused" };
  }
  console.error(error);
  return { kind: "refused" };
}

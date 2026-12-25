// The rules host: `@jetlag/rules` on the device for previews (05 §2.5, §4.6).
//
// The server decides. The client asks the same pure machine "what would
// happen" so the UI can say which questions can be asked, why one cannot, and
// what an intent would do, before anything is sent. A preview never changes
// stored state and is never sent.
import {
  composer,
  type ComposerEntry,
  createPlayMachine,
  type EventActor,
  type Id,
  type PlayEvent,
  type PlayIntent,
  type PlayMachine,
  type PlayState,
  questionGate,
  type QuestionPorts,
  type Rejection,
  type StationPort,
  step,
  type StepResult,
} from "@jetlag/rules";
import type { GameFold } from "../offline/game-sync.ts";
import { hasHiddenCards } from "./cards.ts";
import { playFold, type ViewedPlayEvent } from "./fold.ts";

/** The refusal of a preview that needs a card the viewer cannot see. */
export const HIDDEN_CARDS_REJECTION: Rejection = {
  code: "error.preview_hidden_cards",
};

export interface RulesHostOptions {
  /** The official stations of the pinned map version. */
  stations: StationPort;
  /** The questions engine's geo port (the hider's, from the offline pack). */
  questions?: QuestionPorts;
}

export interface RulesHost {
  readonly machine: PlayMachine;
  /** The fold for `LocalStore.game`. */
  fold(options: { game: string; initial: () => PlayState }): GameFold<
    PlayState,
    ViewedPlayEvent
  >;
  /**
   * Every question of the room's size, with its repeat count and, if it cannot
   * be asked now, why (01 §4.1). Needs `questions`.
   */
  composer(state: PlayState, now: Temporal.Instant): readonly ComposerEntry[];
  /** Why no question can be asked now, or `null`. */
  questionGate(state: PlayState, now: Temporal.Instant): Rejection | null;
  /**
   * What the machine would do with an intent at `now`: the events and the
   * state after them, or the refusal. The state may hold hidden cards (a draw
   * from a pile the viewer cannot read). A preview that would have to read
   * one, such as a score, is refused with `HIDDEN_CARDS_REJECTION`.
   */
  preview(
    state: PlayState,
    intent: PlayIntent,
    at: { game: string; now: Temporal.Instant; actor: EventActor },
  ): StepResult<PlayState, PlayEvent>;
}

export function createRulesHost(options: RulesHostOptions): RulesHost {
  const machine = createPlayMachine(
    options.stations,
    options.questions === undefined ? {} : { questions: options.questions },
  );
  return {
    machine,
    fold: ({ game, initial }) => playFold({ game, initial, machine }),
    composer(state, now) {
      if (options.questions === undefined) {
        throw new Error("the rules host has no questions port");
      }
      return composer(state, options.questions, now, questionGate(state, now));
    },
    questionGate,
    preview(state, intent, { game, now, actor }) {
      try {
        return step(machine, state, intent, { now, actor }, {
          gameId: game as Id<"Game">,
          nextSeq: 1,
        });
      } catch (error) {
        // The rules throw a `RangeError` for a card the catalog does not have,
        // which is what a hidden card is. Anything else is a bug.
        if (error instanceof RangeError && hasHiddenCards(state)) {
          return { ok: false, error: HIDDEN_CARDS_REJECTION };
        }
        throw error;
      }
    },
  };
}

// What the actor needs to host one kind of game: the machine plus the
// storage facts around it. `gameDefinition` is the real one, built on
// RULES-04's `gameMachine`. Tests bring their own small machines.
import {
  type DomainEvent,
  type EventVisibility,
  type GameConfig,
  type GameIntent,
  type GameLifecycleEvent,
  gameMachine,
  type GameState,
  gameVisibility,
  type Id,
  initialGameState,
  type Intent,
  type Machine,
  NO_REVEALS,
  type RevealState,
  type Viewer,
} from "@jetlag/rules";
import type { OutageWindow } from "./heartbeat.ts";

export interface GameDefinition<
  S,
  I extends Intent,
  E extends DomainEvent,
> {
  machine: Machine<S, I, E>;
  /** Version of the snapshot shape. A snapshot with another version is dropped (05 §2.3). */
  stateSchemaVersion: number;
  /** Version of the stored event payloads. Events with another version are refused until an upcaster exists. */
  eventSchemaVersion: number;
  /** State of a game without events. Called once per load. */
  initialState(gameId: string): S;
  visibility: EventVisibility<E>;
  /** The streams to write projected events to (05 §4.4). */
  viewers(state: S): readonly Viewer[];
  /** Facts that open D6 reveals. Defaults to none. */
  revealState?(state: S): RevealState;
  /** True once no more events will come. Sets `games.ended_at`. */
  finished?(state: S): boolean;
  /**
   * The system intent that extends player-obligation deadlines after downtime
   * (`clock.outage_grace`, 05 §2.3). Leave it out when the machine has no
   * such deadline.
   */
  outageGraceIntent?(window: OutageWindow): I;
  /**
   * Corrections (01 §8.3). After a step that emits an event `triggers` accepts,
   * the actor replaces the state with `refold` of the whole log, sends
   * `rescore()` as the system, and writes both steps in one transaction. A
   * load does the same when the events it replays hold such an event.
   */
  corrections?: {
    triggers(event: E): boolean;
    /** The state for a whole log, oldest first, with its corrections applied. */
    refold(initial: S, events: readonly E[]): S;
    rescore(): I;
  };
  /**
   * A system intent the server owes now, if any (the play machine's
   * `ScoreRun` once settlement is done). The actor tries it after every
   * commit, as a dry run: an intent the machine refuses writes nothing.
   */
  followUp?(state: S): I | undefined;
  /** Called when the runtime stops (releases the game's map version). */
  close?(): void;
}

export type GameLifecycleDefinition = GameDefinition<
  GameState,
  GameIntent,
  GameLifecycleEvent
>;

/**
 * The game lifecycle machine (RULES-04). `configOf` returns the frozen room
 * facts for a game that has no events yet.
 *
 * No `outageGraceIntent`: the lifecycle timers are schedule times (hard-out,
 * game-day end and start), which an outage does not move. The first
 * player-obligation deadline arrives with the question machine.
 */
export function gameDefinition(
  configOf: (gameId: string) => GameConfig,
): GameLifecycleDefinition {
  return {
    machine: gameMachine,
    stateSchemaVersion: 1,
    eventSchemaVersion: 1,
    initialState: (gameId) => initialGameState(configOf(gameId)),
    // The run lifecycle (RULES-05) widened `gameVisibility` to the run events
    // too. This machine only emits lifecycle events, so the narrower view is safe.
    visibility: gameVisibility as EventVisibility<GameLifecycleEvent>,
    viewers(state) {
      const viewers: Viewer[] = [
        { class: "hider_team" },
        { class: "seeker_side" },
        { class: "spectator" },
      ];
      for (const m of state.config.roster.members) {
        viewers.push({
          class: "user_private",
          membership: m.id as Id<"Membership">,
        });
      }
      return viewers;
    },
    revealState: (state) => ({
      ...NO_REVEALS,
      gameEnded: state.status === "completed",
    }),
    finished: (state) =>
      state.status === "completed" || state.status === "abandoned",
  };
}

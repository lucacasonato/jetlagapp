// The definition of a game on the full play machine (RULES-05 and later): the
// runs, questions, cards, curses, time traps, corrections and the feed.
//
// `playDefinition` is what the actor needs around one machine. The machine
// itself carries the ports of one game (its seed, its map version), so a game
// gets its own, built when it loads (`PlayDefinitions` in `play-games.ts`).
import {
  activeRun,
  cardDef,
  type EventVisibility,
  gameVisibility,
  type Id,
  type MembershipId,
  NO_REVEALS,
  outageGraceIntent,
  type PlayEvent,
  type PlayIntent,
  type PlayMachine,
  type PlayState,
  refold,
  type RevealState,
  type Viewer,
} from "@jetlag/rules";
import type { GameDefinition } from "./definition.ts";

export type PlayDefinition = GameDefinition<PlayState, PlayIntent, PlayEvent>;

/** The state shape the snapshot holds. Version 1 was the lifecycle state alone. */
export const PLAY_STATE_VERSION = 2;

/** Runs whose events are open to everyone: `RunRevealed` happened (D6 `end_of_run`). */
function revealedRuns(state: PlayState): Set<Id<"Run">> {
  const out = new Set<Id<"Run">>();
  for (const run of state.runs) {
    if (run.phase === "scored" || run.phase === "aborted") out.add(run.id);
  }
  return out;
}

/** Runs where a curse reversed the tracker (D6 `untethered_spirit`). */
function reversedRuns(state: PlayState): Set<Id<"Run">> {
  const out = new Set<Id<"Run">>();
  for (const run of state.runs) {
    const reversed = run.curses.instances.some((c) =>
      cardDef(c.defId)?.costs.some((cost) => cost.type === "tracker_reversed")
    );
    if (reversed) out.add(run.id);
  }
  return out;
}

/** What the rules open to everyone, derived from the play state. */
export function revealsOf(state: PlayState): RevealState {
  return {
    ...NO_REVEALS,
    revealedRuns: revealedRuns(state),
    trackerReversedRuns: reversedRuns(state),
    gameEnded: state.game.status === "completed",
  };
}

/** The stream every viewer class and every member reads (05 §4.4). */
export function playViewers(state: PlayState): Viewer[] {
  const viewers: Viewer[] = [
    { class: "hider_team" },
    { class: "seeker_side" },
    { class: "spectator" },
  ];
  for (const m of state.game.config.roster.members) {
    viewers.push({
      class: "user_private",
      membership: m.id as MembershipId,
    });
  }
  return viewers;
}

/**
 * The system intent for a run that is ready to be scored: the settlement is
 * done (nothing open) and the machine says so. `ScoreRun` is never sent by a
 * client. The machine refuses it while a prompt, an offer or a hand overflow
 * is open, and the actor sees the refusal as "not yet".
 */
export function playFollowUp(state: PlayState): PlayIntent | undefined {
  const run = activeRun(state);
  if (run === undefined || run.phase !== "settlement") return undefined;
  return {
    type: "ScoreRun",
    payload: {},
    intentId: `system:score:${run.id}`,
  };
}

/**
 * A definition around `machine`. `initialState` builds the state of a game
 * without events from the room's frozen facts.
 */
export function playDefinition(
  machine: PlayMachine,
  initialState: (gameId: string) => PlayState,
  close?: () => void,
): PlayDefinition {
  return {
    machine,
    stateSchemaVersion: PLAY_STATE_VERSION,
    eventSchemaVersion: 1,
    initialState,
    visibility: gameVisibility as EventVisibility<PlayEvent>,
    viewers: playViewers,
    revealState: revealsOf,
    finished: (state) =>
      state.game.status === "completed" || state.game.status === "abandoned",
    outageGraceIntent: (window) => outageGraceIntent(window),
    corrections: {
      triggers: (event) => event.type === "CorrectionApplied",
      refold: (initial, events) => refold(machine, initial, events),
      rescore: () => ({
        type: "RescoreRuns",
        payload: {},
        intentId: "system:rescore",
      }),
    },
    followUp: playFollowUp,
    ...(close === undefined ? {} : { close }),
  };
}

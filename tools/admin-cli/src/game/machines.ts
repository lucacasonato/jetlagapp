// The rules machines the CLI can refold with, by the name the server reports
// in `GET /admin/games/{id}`. Only `evolve` is used, so the machines that need
// ports get inert ones. A server that hosts a game with another machine or
// state shape adds its name here.
import {
  createPlayMachine,
  type DomainEvent,
  gameMachine,
  type PlayEvent,
  type PlayState,
} from "@jetlag/rules";

export interface FoldMachine {
  evolve(state: unknown, event: DomainEvent): unknown;
}

const inertStations = {
  center: () => null,
  distanceMeters: () => Number.NaN,
};

export const MACHINES: Readonly<Record<string, FoldMachine>> = {
  /** The game lifecycle (RULES-04). */
  game: gameMachine as unknown as FoldMachine,
  /** The play machine (RULES-05 and later): runs, questions, curses, corrections. */
  play: {
    evolve: (() => {
      const machine = createPlayMachine(inertStations);
      return (state: unknown, event: DomainEvent) =>
        machine.evolve(state as PlayState, event as PlayEvent);
    })(),
  },
};

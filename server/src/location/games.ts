// Connects the location service to the game runtime: a game's feed is its
// actor, and the facts are read from the actor's state.
import type { DomainEvent, Intent } from "@jetlag/rules";
import type { GameRuntime } from "../game/runtime.ts";
import type { LocationGames } from "./service.ts";
import type { LocationFacts } from "./visibility.ts";

/**
 * `factsOf` turns the actor's state into location facts: `factsOfPlay` for
 * the play machine, `factsOfGame` for the lifecycle machine alone.
 */
export function runtimeLocationGames<
  S,
  I extends Intent,
  E extends DomainEvent,
>(
  runtime: Pick<GameRuntime<S, I, E>, "actor">,
  factsOf: (state: S) => LocationFacts,
): LocationGames {
  return {
    async feed(gameId) {
      const actor = await runtime.actor(gameId);
      if (actor === undefined) return undefined;
      return {
        gameId,
        facts: () => factsOf(actor.state),
        subscribe: (listener) => actor.subscribe(() => listener()),
      };
    },
  };
}

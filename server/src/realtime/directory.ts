// Connects the gateway to the game runtime: a game's feed is its actor.
import type { DomainEvent, GameState, Intent } from "@jetlag/rules";
import type { GameRuntime } from "../game/runtime.ts";
import type { GameDirectory } from "./viewers.ts";

/**
 * `gameOf` picks the lifecycle state out of the actor's state (the same
 * function `PushService.attach` takes).
 */
export function runtimeDirectory<S, I extends Intent, E extends DomainEvent>(
  runtime: Pick<GameRuntime<S, I, E>, "actor">,
  gameOf: (state: S) => GameState,
): GameDirectory {
  return {
    async feed(gameId) {
      const actor = await runtime.actor(gameId);
      if (actor === undefined) return undefined;
      return {
        gameId,
        game: () => gameOf(actor.state),
        subscribe: (listener) => actor.subscribe((commit) => listener(commit)),
      };
    },
  };
}

// The link between a room and its game: the frozen config the lifecycle
// machine starts from, and the port that sends `StartGame` to the actor.
import type { DatabaseSync } from "node:sqlite";
import type {
  DomainEvent,
  GameConfig,
  GameIntent,
  Intent,
} from "@jetlag/rules";
import { decodeJson } from "../game/codec.ts";
import type { IntentRequest, SubmitResult } from "../game/actor.ts";
import type { GameRuntime } from "../game/runtime.ts";

/** Versions written to `games` at start (05 §2.3 "Rules changes mid-game"). */
export const RULES_VERSION = "1.0.0";
export const CONTENT_VERSION = "1.0.0";

/** The purpose string of the hiding-order shuffle (01 §8.4), counter 0. */
export const HIDING_ORDER_PURPOSE = "hiding_order";

/**
 * `configOf` for `gameDefinition`: the room facts frozen into the game row at
 * start. A game without them has no room behind it.
 */
export function gameConfigOf(
  db: DatabaseSync,
): (gameId: string) => GameConfig {
  return (gameId) => {
    const row = db.prepare("SELECT config_json FROM games WHERE id = ?").get(
      gameId,
    ) as { config_json: string | null } | undefined;
    if (row?.config_json == null) throw new Error("game.config_unavailable");
    return decodeJson(JSON.parse(row.config_json)) as GameConfig;
  };
}

/** Sends the first intent of a game to its actor. */
export interface GameStarter {
  submit(
    gameId: string,
    request: IntentRequest<GameIntent>,
  ): Promise<SubmitResult>;
}

/** A starter on the game runtime. The runtime loads the actor on first use. */
export function runtimeStarter<S, I extends Intent, E extends DomainEvent>(
  runtime: Pick<GameRuntime<S, I, E>, "actor">,
): GameStarter {
  return {
    async submit(gameId, request) {
      const actor = await runtime.actor(gameId);
      if (actor === undefined) throw new Error("game.not_found");
      // The play machine's intents are a superset of the lifecycle ones. Its
      // `StartGame` also says where everyone waits for run 1: nowhere in
      // particular until the host picks a point.
      const intent = request.intent.type === "StartGame"
        ? {
          ...request.intent,
          payload: { startLocation: null, ...request.intent.payload },
        }
        : request.intent;
      return await actor.submit(
        { ...request, intent } as unknown as IntentRequest<I>,
      );
    },
  };
}

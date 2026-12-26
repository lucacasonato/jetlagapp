// Ending the games of a load test run (SRV-15). A load test leaves its games
// running: nobody plays them, so they never end, and every one stays loaded.
// The operator ends them through the admin API.
//
// The selector is one load run and nothing else (`loadtest-<run>-<n>`, the
// display names `load-seed` gives). There is no "all". An account that is not
// a load account is never matched: a person cannot make themselves one by
// choosing a name, because load accounts have no contact (`load-seed` makes
// none) and every real sign-in method creates one.
import type { DatabaseSync } from "node:sqlite";
import type { PlayEvent, PlayIntent, PlayState } from "@jetlag/rules";
import { LOAD_NAME_PREFIX } from "../load-seed.ts";
import type { GameRuntime } from "./runtime.ts";

/** What happened when a game was told to end. */
export type EndOutcome =
  | { outcome: "ended" }
  | { outcome: "already_ended" }
  | { outcome: "failed"; code: string };

/** Ends one game. The real one submits `AbandonGame` to the game's actor. */
export interface GameEnder {
  end(gameId: string, intentId: string): Promise<EndOutcome>;
}

/**
 * Ends games through the actors, so the log, the streams, the room and the
 * sockets see an ordinary end. The intent is the host's: `AbandonGame` is a
 * host intent in the rules. It is sent with no user, and the audit row names
 * the admin.
 */
export function runtimeGameEnder(
  runtime: Pick<GameRuntime<PlayState, PlayIntent, PlayEvent>, "actor">,
): GameEnder {
  return {
    async end(gameId, intentId) {
      const actor = await runtime.actor(gameId);
      if (actor === undefined) {
        return { outcome: "failed", code: "admin.game_not_found" };
      }
      const game = actor.state.game;
      if (game.status === "completed" || game.status === "abandoned") {
        return { outcome: "already_ended" };
      }
      const host = game.config.roster.members.find((m) => m.isHost);
      if (host === undefined) {
        return { outcome: "failed", code: "error.not_host" };
      }
      const result = await actor.submit({
        intent: { type: "AbandonGame", payload: {}, intentId },
        userId: null,
        actor: host.id,
      });
      return result.ok
        ? { outcome: "ended" }
        : { outcome: "failed", code: result.error.code };
    },
  };
}

/** The open games of one load run after `after`, oldest id first. */
export function openLoadGames(
  db: DatabaseSync,
  run: string,
  after: string | undefined,
): string[] {
  const prefix = `${LOAD_NAME_PREFIX}-${run}-`;
  // `run` is checked by the schema: lowercase letters, digits and dashes, so
  // it holds no LIKE wildcard.
  const rows = db.prepare(
    `SELECT g.id AS id, u.display_name AS name
       FROM games g
       JOIN rooms r ON r.id = g.id
       JOIN users u ON u.id = r.owner_user_id
      WHERE g.ended_at IS NULL AND g.id > ?
        AND u.display_name LIKE ?
        AND NOT EXISTS (SELECT 1 FROM user_contacts c WHERE c.user_id = u.id)
      ORDER BY g.id`,
  ).all(after ?? "", `${prefix}%`) as { id: string; name: string }[];
  // `loadtest-r1-` also starts `loadtest-r1-2-5`, a name of the run `r1-2`.
  return rows.filter((r) => /^\d+$/.test(r.name.slice(prefix.length))).map((
    r,
  ) => r.id);
}

// `deno task admin game replay|verify-seed|verify-geo <gameId>` (05 §6.6) and
// `deno task admin game end-load --run <name>` (SRV-15).
//
//   replay       refolds the event log with the rules package and compares the
//                result with the state the server holds.
//   verify-seed  checks the seed commitment of `GameStarted` against the
//                revealed seed.
//   verify-geo   asks the server to recompute its logged geo answers.
//   end-load     ends the open games of one load test run. Lists them unless
//                `--yes` is given. See `endLoad` in `./end-load.ts`.
//
// The first three only read. Sign in first with `deno task admin login`.
import { parseArgs } from "node:util";
import type { Json } from "./codec.ts";
import { AdminApiError } from "../unlock/client.ts";
import { type CliDeps, clientFor, reportFailure } from "../common.ts";
import type { FoldMachine } from "./machines.ts";
import { endLoad } from "./end-load.ts";
import { readAllEvents, replayGame } from "./replay.ts";
import { verifySeed } from "./seed.ts";

export const GAME_USAGE =
  `usage: deno task admin game <command> <gameId> [options]

commands
  replay       refold the event log and compare it with the server's state
  verify-seed  check the seed commitment against the revealed seed
  verify-geo   recompute the server's logged geo answers and compare them
  end-load     end the open games of one load test run (no game id)

options
  --env <name>        local, or any name with JETLAG_ADMIN_URL_<NAME> set
  --url <url>         server URL, https only (http for localhost)
  --seed-file <path>  verify-seed: a file with the seed in hex, instead of
                      asking the server (never pass a seed on the command line)

end-load --run <name> [--dry-run | --yes] [--allow-production]
  --run <name>        the load test run (as in load-seed --run). Only open games of
                      that run's accounts are matched. There is no "all".
  --dry-run           list what would end (the default without --yes)
  --yes               end them
  --allow-production  needed when the server is production. Ask the product
                      owner first.

Sign in first: deno task admin login --env <name>`;

export interface GameCliDeps extends CliDeps {
  /** Machines to refold with. Defaults to the rules package's. */
  machines?: Readonly<Record<string, FoldMachine>>;
}

export async function runGame(
  args: string[],
  deps: GameCliDeps,
): Promise<number> {
  const [, command, ...rest] = args;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        env: { type: "string" },
        url: { type: "string" },
        "seed-file": { type: "string" },
        run: { type: "string" },
        yes: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        "allow-production": { type: "boolean", default: false },
      },
    });
  } catch {
    deps.err(GAME_USAGE);
    return 2;
  }
  if (command === "end-load") {
    const { values } = parsed;
    if (parsed.positionals.length > 0 || values.run === undefined) {
      deps.err(GAME_USAGE);
      return 2;
    }
    if (values.yes && values["dry-run"]) {
      deps.err("error: --yes and --dry-run cannot be used together");
      return 2;
    }
    try {
      const client = await clientFor(deps, values);
      if (client === null) return 2;
      return await endLoad(deps, client, {
        run: values.run,
        dryRun: !values.yes,
        allowProduction: values["allow-production"],
        env: values.env,
      });
    } catch (error) {
      const code = reportFailure(deps, error);
      if (code !== undefined) return code;
      throw error;
    }
  }
  const gameId = parsed.positionals[0];
  if (
    command === undefined ||
    !["replay", "verify-seed", "verify-geo"].includes(command)
  ) {
    deps.err(GAME_USAGE);
    return 2;
  }
  if (gameId === undefined) {
    deps.err("error: a game id is required");
    return 2;
  }
  const { values } = parsed;
  try {
    const client = await clientFor(deps, values);
    if (client === null) return 2;
    const game = await client.game(gameId);

    if (command === "replay") {
      const events = await readAllEvents((cursor) =>
        client.eventsPage(gameId, cursor, 500)
      );
      const server = await client.gameState(gameId);
      const verdict = replayGame({
        game,
        events,
        server: { seq: server.seq, state: server.state as Json },
        ...(deps.machines === undefined ? {} : { machines: deps.machines }),
      });
      switch (verdict.kind) {
        case "match":
          deps.out(
            `${gameId}: the refold of ${verdict.foldedThrough} events ` +
              `matches the ${server.source} server state` +
              (verdict.corrections > 0
                ? ` (${verdict.corrections} corrections applied)`
                : ""),
          );
          return 0;
        case "mismatch":
          deps.err(
            `error: the refold of ${verdict.foldedThrough} events differs ` +
              `from the ${server.source} server state`,
          );
          for (const path of verdict.paths) deps.err(`  differs at ${path}`);
          if (verdict.matchesPlainFold) {
            deps.err(
              "  the server state equals the fold without corrections: " +
                "the server did not refold after a correction",
            );
          }
          return 1;
        case "unknown_machine":
          deps.err(`error: this CLI has no machine named ${verdict.machine}`);
          return 1;
        case "unsupported_event_version":
          deps.err(
            `error: event ${verdict.seq} has payload version ${verdict.version}, ` +
              "which this CLI cannot fold",
          );
          return 1;
        case "log_invalid":
          deps.err(`error: the event log is not usable: ${verdict.reason}`);
          return 1;
      }
    }

    if (command === "verify-seed") {
      const events = await readAllEvents((cursor) =>
        client.eventsPage(gameId, cursor, 500)
      );
      const seedFile = values["seed-file"];
      let seedHex: string | undefined;
      if (seedFile !== undefined) {
        seedHex = new TextDecoder().decode(await deps.readFile(seedFile));
      } else if (game.endedAt !== null) {
        try {
          seedHex = (await client.gameSeed(gameId)).seed;
        } catch (error) {
          if (
            !(error instanceof AdminApiError) ||
            error.code !== "admin.seed_unavailable"
          ) throw error;
        }
      }
      const verdict = verifySeed({
        rowCommitment: game.seedCommitment,
        events,
        ended: game.endedAt !== null,
        seedHex,
      });
      switch (verdict.kind) {
        case "verified":
          deps.out(`${gameId}: the revealed seed matches the commitment`);
          return 0;
        case "committed":
          deps.out(
            `${gameId}: the commitments agree. The game has not ended, ` +
              "so there is no seed to check yet",
          );
          return 0;
        case "no_game_started":
          deps.err("error: the log has no GameStarted event");
          return 1;
        case "commitment_mismatch":
          deps.err(
            "error: the commitment in GameStarted differs from the one " +
              "stored for the game",
          );
          return 1;
        case "seed_missing":
          deps.err("error: the game has ended, but no seed is available");
          return 1;
        case "seed_invalid":
          deps.err("error: the seed must be 64 hex characters");
          return 1;
        case "seed_mismatch":
          deps.err("error: the seed does not match the commitment");
          return 1;
      }
    }

    // verify-geo
    const report = await client.geoCheck(gameId);
    deps.out(
      `${gameId}: ${report.checked} geo computations checked, ` +
        `${report.mismatches.length} differ (engine ${report.engineVersion})`,
    );
    for (const m of report.mismatches) {
      deps.err(
        `  #${m.id} ${m.kind} ${m.subject} at ${m.at}, map ${m.mapVersionId}, ` +
          `algo ${m.geoAlgoVersion}, engine ${m.engineVersion}`,
      );
    }
    return report.mismatches.length === 0 ? 0 : 1;
  } catch (error) {
    const code = reportFailure(deps, error);
    if (code !== undefined) return code;
    throw error;
  }
}

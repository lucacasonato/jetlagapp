// `deno task admin game end-load --run <name>`: ends the games a load test
// left running (SRV-15). The server does the work and audits it; this is the
// loop around it and the guards on this side.
//
// Without `--yes` it only lists. A server named `production` (or `prod`) is
// refused unless `--allow-production` is given, and the server checks the same
// on its own: a production server refuses a request without
// `allowProduction`, whatever its URL is called.
import type { CliDeps } from "../common.ts";
import type { AdminClient } from "../unlock/client.ts";

export interface EndLoadOptions {
  run: string;
  dryRun: boolean;
  allowProduction: boolean;
  /** The `--env` name, for the production guard. */
  env: string | undefined;
}

/** Games looked at in one call. A dry run reads more, because it writes nothing. */
const PAGE = 200;
const PAGE_DRY = 2000;

const isProductionName = (env: string | undefined) =>
  env !== undefined && ["production", "prod"].includes(env.toLowerCase());

/** Returns the exit code. */
export async function endLoad(
  deps: CliDeps,
  client: AdminClient,
  options: EndLoadOptions,
): Promise<number> {
  if (isProductionName(options.env) && !options.allowProduction) {
    deps.err(
      "error: this is production. Ending games there needs --allow-production",
    );
    return 1;
  }
  const where = options.env ?? "this server";
  let after: string | undefined;
  let listed = 0;
  let ended = 0;
  let failed = 0;
  let already = 0;
  for (;;) {
    const report = await client.endLoadGames({
      run: options.run,
      dryRun: options.dryRun,
      allowProduction: options.allowProduction,
      limit: options.dryRun ? PAGE_DRY : PAGE,
      ...(after === undefined ? {} : { after }),
    });
    if (after === undefined) {
      deps.out(
        `run ${options.run} on ${where}: ${report.matched} open games` +
          (options.dryRun ? " would end (dry run)" : ""),
      );
    }
    for (const game of report.games) {
      listed++;
      if (game.outcome === "would_end") deps.out(`  would end ${game.gameId}`);
      else if (game.outcome === "failed") {
        deps.err(`  ${game.gameId}: not ended (${game.code ?? "unknown"})`);
      } else if (game.outcome === "already_ended") already++;
    }
    ended += report.ended;
    failed += report.failed;
    if (!options.dryRun) {
      deps.out(`  ended ${ended}, not ended ${failed}`);
    }
    if (report.nextAfter === null) break;
    after = report.nextAfter;
  }
  if (options.dryRun) {
    deps.out(
      listed === 0
        ? "nothing to end"
        : `dry run: ${listed} games. Pass --yes to end them`,
    );
    return 0;
  }
  deps.out(
    `ended ${ended} games` +
      (already > 0 ? `, ${already} had ended already` : "") +
      (failed > 0 ? `, ${failed} could not be ended` : ""),
  );
  return failed === 0 ? 0 : 1;
}

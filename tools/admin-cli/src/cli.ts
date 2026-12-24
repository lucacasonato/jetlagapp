// `deno task admin <group> <command> ...`: unlock banks and game replay.
import type { CliDeps } from "./common.ts";
import { runGame } from "./game/cli.ts";
import { run as runUnlock } from "./unlock/cli.ts";

export type { CliDeps };

export function run(args: string[], deps: CliDeps): Promise<number> {
  switch (args[0]) {
    case "unlock":
      return runUnlock(args, deps);
    case "game":
      return runGame(args, deps);
    default:
      deps.err(
        "usage: deno task admin <unlock|game> <command> [options]\n\n" +
          "  unlock  validate, diff, import, retire and activate unlock banks\n" +
          "  game    replay a game, verify its seed and its geo answers\n\n" +
          "Run a group without a command for its options.",
      );
      return Promise.resolve(2);
  }
}

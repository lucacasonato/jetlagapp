// `deno task admin <group> <command> ...`: sign in, unlock banks, game replay,
// map import.
import { parseArgs } from "node:util";
import { login, logout } from "./auth/login.ts";
import { type CliDeps, reportFailure, serverOf } from "./common.ts";
import { runGame } from "./game/cli.ts";
import { runMaps } from "./maps/cli.ts";
import { AdminClient } from "./unlock/client.ts";
import { run as runUnlock } from "./unlock/cli.ts";

export type { CliDeps };

const USAGE = `usage: deno task admin <login|logout|unlock|game|maps> ...

  login   show a code, wait for an admin to approve it, keep the session
  logout  end the session and remove it from this machine
  unlock  validate, diff, import, retire and activate unlock banks
  game    replay a game, verify its seed and its geo answers
  maps    import a prebuilt map bundle as a public map

login and logout take --env <name> or --url <url>. The session lasts a few
hours. It is kept in the OS keychain, or in
~/.config/jetlag-admin/credentials.json (mode 0600) without one. Tokens are
never printed.

Run a group without a command for its options.`;

export function run(args: string[], deps: CliDeps): Promise<number> {
  switch (args[0]) {
    case "login":
    case "logout":
      return session(args[0], args.slice(1), deps);
    case "unlock":
      return runUnlock(args, deps);
    case "game":
      return runGame(args, deps);
    case "maps":
      return runMaps(args, deps);
    default:
      deps.err(USAGE);
      return Promise.resolve(2);
  }
}

async function session(
  command: "login" | "logout",
  args: string[],
  deps: CliDeps,
): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: { env: { type: "string" }, url: { type: "string" } },
      allowPositionals: false,
    }));
  } catch {
    deps.err(USAGE);
    return 2;
  }
  try {
    const url = serverOf(deps, values);
    if (url === null) return 2;
    const client = (token?: string) =>
      new AdminClient({
        baseUrl: url,
        ...(token === undefined ? {} : { token }),
        ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      });
    return command === "login"
      ? await login(deps, client(), url)
      : await logout(deps, url, client);
  } catch (error) {
    const code = reportFailure(deps, error);
    if (code === undefined) throw error;
    return code;
  }
}

// Starts a game on the local stack for a browser suite (TEST-03's helpers):
// bots make accounts, get the base game and the Monaco map, and take a room
// through the lobby to its start. The browsers then sign in as the same
// accounts. Runs under Deno because the helpers write the stack's database and
// map files, which Playwright's Node process has no business doing.
//
//   deno run --allow-net --allow-read --allow-write --allow-env \
//     tools/simbot/src/seed-game.ts --api <url> --mailpit <url> --data <dir> \
//     --blobs <dir> --ca <rootCA.pem> --email a@x --email b@x \
//     [--deck <defId>:<count>]... [--expansion 1] [--schedule <json>] \
//     [--bypass <e2e rate-limit token>]
//
// `--deck` sets the room's deck (repeat it per card), so a browser suite knows
// which cards the hider can draw. Without it the room has the bots' four curses.
//
// It prints one JSON line: the game, the order teams hide in, and which team
// each email is on.
import { systemClock } from "@jetlag/time";
import { DatabaseSync } from "node:sqlite";
import { insertEntitlement } from "../../../server/src/auth/entitlements.ts";
import { Bot, type Failure } from "./bot.ts";
import { type LobbySchedule, openLobby } from "./lobby.ts";
import { connectLocal, trusting } from "./stack.ts";

function parse(args: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]!.replace(/^--/, "");
    const value = args[i + 1];
    if (value === undefined) throw new Error(`--${name} needs a value`);
    found.set(name, [...found.get(name) ?? [], value]);
  }
  return found;
}

const args = parse(Deno.args);
const one = (name: string): string => {
  const value = args.get(name)?.[0];
  if (value === undefined) throw new Error(`missing --${name}`);
  return value;
};
const emails = args.get("email") ?? [];
if (emails.length < 2) throw new Error("a game needs two --email");

/**
 * `fetch` that sends the e2e rate-limit bypass token (`--bypass`, from the
 * runner), as the web server does for the pages. A local or test api honours
 * it; without the flag nothing is added.
 */
function bypassing(
  base: typeof fetch,
  token: string | undefined,
): typeof fetch {
  if (token === undefined) return base;
  return ((input: Request | URL | string, init?: RequestInit) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set("x-e2e-rate-limit-bypass", token);
    return base(input, { ...init, headers });
  }) as typeof fetch;
}

const stack = connectLocal({
  apiUrl: one("api"),
  mailpitUrl: one("mailpit"),
  dataDir: one("data"),
  blobDir: one("blobs"),
  transport: trusting(await Deno.readTextFile(one("ca"))),
});

const failures: Failure[] = [];
const bots = emails.map((email, i) =>
  new Bot({
    name: `player${i + 1}`,
    email,
    apiUrl: stack.apiUrl,
    fetch: bypassing(stack.fetch, args.get("bypass")?.[0]),
    inbox: stack.inbox,
    onFailure: (failure) => failures.push(failure),
  })
);
// One at a time: each sign-in reads the newest mail to its own address.
for (const bot of bots) await bot.signIn();
const { mapVersionId } = await stack.provision(bots.map((bot) => bot.userId));
// `provision` gives the map to the first account that ever asked. A suite
// plays several games on one stack, so this game's host takes it over.
{
  const db = new DatabaseSync(`${one("data")}/main.db`);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    db.prepare("UPDATE player_maps SET owner_user_id = ? WHERE id = ?").run(
      bots[0]!.userId,
      `map_${mapVersionId}`,
    );
    // The host of an expansion game owns the expansion.
    if (args.has("expansion")) {
      insertEntitlement(
        db,
        bots[0]!.userId,
        "exp1",
        "admin",
        systemClock.now(),
      );
    }
  } finally {
    db.close();
  }
}
/**
 * The room's schedule from `--schedule`, a JSON object of offsets from the
 * server's clock now, as ISO durations: `{"days":[{"startsIn":"-PT1H",
 * "endsIn":"PT3H"}],"hardOutIn":"PT30H"}`. The times are made in the room's
 * zone (Europe/Monaco), as the app makes them.
 */
async function scheduleOf(json: string): Promise<LobbySchedule> {
  const spec = JSON.parse(json) as {
    days: { startsIn: string; endsIn: string }[];
    hardOutIn?: string;
    hardOutRunPolicy?: "score_as_found" | "void_run";
  };
  const now = Temporal.Instant.from((await stack.clock.now()).now);
  const at = (offset: string) =>
    now.add(Temporal.Duration.from(offset)).toZonedDateTimeISO("Europe/Monaco")
      .toString();
  return {
    days: spec.days.map((day) => ({
      startsAt: at(day.startsIn),
      endsAt: at(day.endsIn),
    })),
    hardOutAt: spec.hardOutIn === undefined ? null : at(spec.hardOutIn),
    hardOutRunPolicy: spec.hardOutRunPolicy ?? "score_as_found",
  };
}
const deck = (args.get("deck") ?? []).map((entry) => {
  const [defId, count] = entry.split(":");
  if (defId === undefined || count === undefined || !/^\d+$/.test(count)) {
    throw new Error(`--deck wants <defId>:<count>, got ${entry}`);
  }
  return { defId, count: Number(count) };
});
const lobby = await openLobby(
  bots,
  mapVersionId,
  deck.length === 0 ? undefined : deck,
  {
    ...(args.has("expansion") ? { expansion: true } : {}),
    ...(args.has("schedule")
      ? { schedule: await scheduleOf(one("schedule")) }
      : {}),
  },
);

console.log(JSON.stringify({
  gameId: lobby.gameId,
  mapVersionId,
  hidingOrder: lobby.hidingOrder,
  players: bots.map((bot, i) => ({
    email: bot.email,
    userId: bot.userId,
    teamId: lobby.teamOf[i],
  })),
  failures,
}));
Deno.exit(0);

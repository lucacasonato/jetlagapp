// `jetlag-server load-seed seed|cleanup`: accounts for the load tests (05
// §11.5, TEST-04). It runs on the machine that holds the databases, next to the
// running server, and writes through the same services the API uses.
//
//   jetlag-server load-seed seed --games 2000 --players 6 --run r1 \
//     --map-version <id> > accounts.json
//   jetlag-server load-seed cleanup --run 2026-12-25a
//
// `seed` makes verified users that have no email address, gives them the base
// game and a session each, puts them in lobbies (`seedLoadRooms`), and prints
// the sessions and rooms as JSON on stdout (the sessions are secrets: keep the
// file private). Having no address means that no mail is
// ever sent to them, also when they are deleted. `cleanup` deletes the
// accounts of a run (or of every run) the way account deletion does.
//
// It refuses `APP_ENV=production`: there is no reason to make test accounts
// there.
import { parseArgs } from "node:util";
import { type Clock, systemClock } from "@jetlag/time";
import { zRoomSettings } from "@jetlag/api";
import { AccountService } from "./auth/accounts.ts";
import { deleteAccount } from "./auth/deletion.ts";
import { EntitlementService, insertEntitlement } from "./auth/entitlements.ts";
import { SessionService } from "./auth/sessions.ts";
import { openMigrated } from "./db/open.ts";
import { ephemeralMigrations, mainMigrations } from "./db/migrations.ts";
import type { Mailer } from "./drivers/mailer.ts";
import { RoomService } from "./rooms/service.ts";
import type { DatabaseSync } from "node:sqlite";

/** Every account the seed makes has a display name that starts with this. */
export const LOAD_NAME_PREFIX = "loadtest";

/** What a load generator needs to act as the account. Secret. */
export interface LoadAccount {
  userId: string;
  deviceId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export interface SeedOptions {
  main: DatabaseSync;
  clock?: Clock;
  count: number;
  /** Names the run: the display names are `loadtest-<run>-<n>`. */
  run: string;
}

/** The wire form of an instant: milliseconds, `Z`. */
const WIRE = { fractionalSecondDigits: 3 } as const;

const RUN = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function checkRunName(run: string): void {
  if (!RUN.test(run)) {
    throw new RangeError(
      "the run name is 1 to 24 lowercase letters, digits and dashes",
    );
  }
}

/** Makes `count` accounts with the base game and one session each. */
export async function seedLoadAccounts(
  options: SeedOptions,
): Promise<LoadAccount[]> {
  checkRunName(options.run);
  if (!Number.isInteger(options.count) || options.count < 1) {
    throw new RangeError("count must be a positive whole number");
  }
  const clock = options.clock ?? systemClock;
  const accounts = new AccountService({ db: options.main, clock });
  const sessions = new SessionService({ db: options.main, clock });
  const out: LoadAccount[] = [];
  for (let i = 1; i <= options.count; i++) {
    const userId = accounts.createUser({
      displayName: `${LOAD_NAME_PREFIX}-${options.run}-${i}`,
      locale: "en",
      verified: true,
    });
    insertEntitlement(options.main, userId, "base", "admin", clock.now());
    const session = await sessions.createSession(
      userId,
      { platform: "android", nativeBuild: "0.0.0", locale: "en" },
      {},
      "email",
    );
    out.push({
      userId,
      deviceId: session.deviceId,
      accessToken: session.accessToken,
      accessExpiresAt: session.accessExpiresAt.toString(WIRE),
      refreshToken: session.refreshToken,
      refreshExpiresAt: session.refreshExpiresAt.toString(WIRE),
    });
  }
  return out;
}

/** A lobby the seed made: the host is the first member. */
export interface LoadRoom {
  id: string;
  /** User ids, the host first. */
  members: string[];
}

const LOAD_DECK = [
  "curse_right_turn",
  "curse_overflowing_chalice",
  "curse_jammed_door",
  "curse_urban_explorer",
];

/**
 * Makes one lobby per `players` accounts, in order: the first account hosts,
 * the others join. The joining is done here, through the room service without
 * a client network, because the API limits invite lookups to 100 an hour for
 * each network (`DEFAULT_JOIN_LIMITS`), and a load generator has one. The
 * invites are made with a key that is thrown away, so nobody can use them.
 * Teams, readiness and the start are left to the generator, over the API.
 */
export async function seedLoadRooms(options: {
  main: DatabaseSync;
  clock?: Clock;
  userIds: readonly string[];
  players: number;
  mapVersionId: string;
}): Promise<LoadRoom[]> {
  const clock = options.clock ?? systemClock;
  if (options.players < 2 || options.userIds.length % options.players !== 0) {
    throw new RangeError("the accounts must fill whole rooms of 2 or more");
  }
  const rooms = new RoomService({
    db: options.main,
    clock,
    secret: crypto.randomUUID() + crypto.randomUUID(),
    linkOrigin: "https://load.invalid",
    entitlements: new EntitlementService({ db: options.main, clock }),
    games: {
      submit: () => Promise.reject(new Error("games are started over the API")),
    },
    maxPlayers: Math.max(12, options.players),
  });
  const settings = zRoomSettings.parse({
    name: "load",
    mapVersionId: options.mapVersionId,
    size: "S",
    units: "metric",
    timeZone: "Europe/Monaco",
    deck: { entries: LOAD_DECK.map((defId) => ({ defId, count: 1 })) },
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  });
  const out: LoadRoom[] = [];
  for (let i = 0; i < options.userIds.length; i += options.players) {
    const members = options.userIds.slice(i, i + options.players);
    const host = members[0]!;
    const room = rooms.create(host, settings);
    const invite = await rooms.createInvite(host, room.id, { reset: false });
    for (const guest of members.slice(1)) {
      await rooms.accept(guest, invite.token, null);
    }
    out.push({ id: room.id, members: [...members] });
  }
  return out;
}

/** Ids of the load accounts that are not deleted: of one run, or of all. */
export function loadUserIds(main: DatabaseSync, run?: string): string[] {
  const like = run === undefined
    ? `${LOAD_NAME_PREFIX}-%`
    : `${LOAD_NAME_PREFIX}-${run}-%`;
  return (main.prepare(
    `SELECT id FROM users WHERE display_name LIKE ? ESCAPE '\\'
       AND deleted_at IS NULL ORDER BY id`,
  ).all(like.replaceAll("_", "\\_")) as { id: string }[]).map((r) => r.id);
}

const NO_MAIL: Mailer = {
  send: () => Promise.resolve({ id: "none" }),
};

export interface CleanupOptions {
  main: DatabaseSync;
  ephemeral: DatabaseSync;
  clock?: Clock;
  /** Omitted: every load run. */
  run?: string;
}

/**
 * Deletes the accounts the way the API does: sessions end, the user row
 * becomes a tombstone and the deletion job is queued. The running server
 * finishes it. Returns how many accounts were deleted.
 */
export async function removeLoadAccounts(
  options: CleanupOptions,
): Promise<number> {
  const clock = options.clock ?? systemClock;
  if (options.run !== undefined) checkRunName(options.run);
  const sessions = new SessionService({ db: options.main, clock });
  let deleted = 0;
  for (const userId of loadUserIds(options.main, options.run)) {
    const result = await deleteAccount({
      main: options.main,
      ephemeral: options.ephemeral,
      clock,
      sessions,
      // These accounts have no address, so the job never sends mail.
      mailer: NO_MAIL,
    }, userId);
    if (result !== null) deleted++;
  }
  return deleted;
}

export interface LoadSeedDeps {
  env(name: string): string | undefined;
  out(line: string): void;
  err(line: string): void;
  clock?: Clock;
}

const USAGE = `usage: jetlag-server load-seed <command> [options]

commands
  seed     --games <n> --players <n> --run <name> --map-version <id>
                                      make the accounts and lobbies, print them as JSON
  cleanup  [--run <name>]             delete the accounts of a run (default: all runs)

options
  --data-dir <path>   where main.db is (default: DATA_DIR, else .local/data)

Refused when APP_ENV=production. The sessions on stdout are secrets.`;

/** Returns the exit code. */
export async function runLoadSeed(
  args: string[],
  deps: LoadSeedDeps,
): Promise<number> {
  const [command, ...rest] = args;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        games: { type: "string" },
        players: { type: "string" },
        "map-version": { type: "string" },
        run: { type: "string" },
        "data-dir": { type: "string" },
      },
      allowPositionals: false,
    }));
  } catch {
    deps.err(USAGE);
    return 2;
  }
  if (command !== "seed" && command !== "cleanup") {
    deps.err(USAGE);
    return 2;
  }
  if (deps.env("APP_ENV") === "production") {
    deps.err("error: load-seed is refused when APP_ENV=production");
    return 1;
  }
  const dir = values["data-dir"] ?? deps.env("DATA_DIR") ?? ".local/data";
  try {
    const main = openMigrated(`${dir}/main.db`, mainMigrations).db;
    try {
      if (command === "seed") {
        const mapVersion = values["map-version"];
        if (
          values.games === undefined || values.players === undefined ||
          values.run === undefined || mapVersion === undefined
        ) {
          deps.err(USAGE);
          return 2;
        }
        const players = Number(values.players);
        const accounts = await seedLoadAccounts({
          main,
          count: Number(values.games) * players,
          run: values.run,
          ...(deps.clock === undefined ? {} : { clock: deps.clock }),
        });
        const rooms = await seedLoadRooms({
          main,
          players,
          mapVersionId: mapVersion,
          userIds: accounts.map((a) => a.userId),
          ...(deps.clock === undefined ? {} : { clock: deps.clock }),
        });
        deps.out(JSON.stringify({
          run: values.run,
          mapVersionId: mapVersion,
          players,
          accounts,
          rooms,
        }));
        deps.err(
          `seeded ${accounts.length} accounts in ${rooms.length} rooms ` +
            `for run ${values.run}`,
        );
        return 0;
      }
      const ephemeral = openMigrated(
        `${dir}/ephemeral.db`,
        ephemeralMigrations,
      ).db;
      try {
        const count = await removeLoadAccounts({
          main,
          ephemeral,
          ...(values.run === undefined ? {} : { run: values.run }),
          ...(deps.clock === undefined ? {} : { clock: deps.clock }),
        });
        deps.err(
          `deleted ${count} accounts` +
            (values.run === undefined ? "" : ` of run ${values.run}`),
        );
        return 0;
      } finally {
        ephemeral.close();
      }
    } finally {
      main.close();
    }
  } catch (error) {
    deps.err(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

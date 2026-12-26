// Ending the games of a load test run (SRV-15): the selector, the dry run, the
// production guard, the audit, and the CLI against the real HTTP app.
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  commitSeed,
  defaultRunSettings,
  type GameConfig,
  initialGameState,
  initialPlayState,
  type MembershipId,
  newSeed,
  type PlayIntent,
  type TeamId,
} from "@jetlag/rules";
import { run as runCli } from "../../../tools/admin-cli/src/cli.ts";
import { createTestAuth } from "../auth/testing.ts";
import { seedGame } from "../db/testing.ts";
import { createApp } from "../server.ts";
import { AdminGameError, AdminGames } from "./admin.ts";
import { runtimeGameEnder } from "./admin-end.ts";
import { foldMachine } from "./play-games.ts";
import { playDefinition } from "./play.ts";
import { GameRuntime } from "./runtime.ts";
import { SimTime } from "./time-source.ts";

const ZONE = "Europe/Zurich";
const at = (s: string) => Temporal.Instant.from(s);
const zoned = (s: string) => at(s).toZonedDateTimeISO(ZONE);
const A = "A" as TeamId;
const B = "B" as TeamId;
const HOST = "host" as MembershipId;

const config: GameConfig = {
  roster: {
    teams: [A, B],
    members: [
      { id: HOST, teamId: A, role: "player", isHost: true },
      { id: "a2" as MembershipId, teamId: A, role: "player", isHost: false },
      { id: "b1" as MembershipId, teamId: B, role: "player", isHost: false },
    ],
  },
  timeZone: ZONE,
  schedule: [{
    index: 1,
    startsAt: zoned("2026-12-23T10:00:00Z"),
    endsAt: zoned("2026-12-23T18:00:00Z"),
  }],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

const SEED = newSeed((n) => crypto.getRandomValues(new Uint8Array(n)));
let counter = 0;

/** What the games are, by owner: the name of the account that owns the room. */
interface Seeded {
  id: string;
  owner: string;
  /** A real sign-in method: the owner has an email contact. */
  contact?: boolean;
  /** Left in the lobby: the game row exists but `StartGame` never ran. */
  lobby?: boolean;
  ended?: boolean;
}

const GAMES: Seeded[] = [
  { id: "gam_1", owner: "loadtest-r1-1" },
  { id: "gam_2", owner: "loadtest-r1-2" },
  { id: "gam_3", owner: "loadtest-r1-3" },
  { id: "gam_4", owner: "loadtest-r2-1" },
  // The name starts like run `r1`, but it is a game of run `r1-2`.
  { id: "gam_5", owner: "loadtest-r1-2-1" },
  // A person who chose a load name: they have an email contact.
  { id: "gam_6", owner: "loadtest-r1-9", contact: true },
  { id: "gam_7", owner: "Ada" },
  { id: "gam_8", owner: "loadtest-r1-4", ended: true },
];

async function setup(
  options: { games?: Seeded[]; production?: boolean } = {},
) {
  const t = createTestAuth();
  const { storage } = t;
  const seeded = options.games ?? GAMES;
  for (const g of seeded) {
    seedGame(storage.main, g.id);
    storage.main.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(
      g.owner,
      `usr_owner_${g.id}`,
    );
    if (g.contact === true) {
      storage.main.prepare(
        `INSERT INTO user_contacts (id, user_id, kind, value_normalized, verified_at, is_primary)
         VALUES (?, ?, 'email', ?, '2026-12-23T10:00:00.000Z', 1)`,
      ).run(`ct_${g.id}`, `usr_owner_${g.id}`, `${g.id}@example.com`);
    }
    if (g.ended === true) {
      storage.main.prepare(
        "UPDATE games SET ended_at = '2026-12-23T12:00:00.000Z' WHERE id = ?",
      ).run(g.id);
    }
  }

  const sim = new SimTime(at("2026-12-23T10:00:00Z"));
  const definition = playDefinition(
    foldMachine(),
    () =>
      initialPlayState(
        initialGameState(config),
        defaultRunSettings("S", "metric"),
      ),
  );
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition,
  });
  await runtime.start();
  for (const g of seeded) {
    if (g.lobby === true || g.ended === true) continue;
    const actor = (await runtime.actor(g.id))!;
    const result = await actor.submit({
      intent: {
        type: "StartGame",
        payload: { hidingOrder: [A, B], rngSeedCommitment: commitSeed(SEED) },
        intentId: `start-${++counter}`,
      } as unknown as PlayIntent,
      userId: `usr_${HOST}`,
      actor: HOST,
    });
    assert(result.ok, "the game starts");
  }

  const games = new AdminGames({
    db: storage.main,
    clock: t.clock,
    definition,
    machine: "play",
    ender: runtimeGameEnder(runtime),
    ...(options.production === true ? { production: true } : {}),
  });
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, adminGames: games },
  });
  const makeAdmin = (name: string, id: string, scopes: string[]) => {
    const userId = t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
    storage.main.prepare(
      `INSERT INTO admin_users (id, user_id, created_at, scopes_json)
       VALUES (?, ?, '2026-12-23T10:00:00.000Z', ?)`,
    ).run(id, userId, JSON.stringify(scopes));
    return userId;
  };
  const adminUser = makeAdmin("Admin", "adm_1", ["games"]);
  const unlockOnly = makeAdmin("Unlock admin", "adm_2", ["unlock"]);

  const requests: string[] = [];
  async function cli(args: string[], user = adminUser) {
    const session = await t.auth.sessions.createAdminSession(user);
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(args, {
      env: () => undefined,
      tokens: {
        get: () =>
          Promise.resolve({
            accessToken: session.accessToken,
            accessExpiresAt: session.accessExpiresAt.toString(),
            scopes: ["games"],
          }),
        set: () => Promise.resolve("file"),
        delete: () => Promise.resolve(),
      },
      now: () => t.clock.now(),
      sleep: () => Promise.resolve(),
      readFile: () => Promise.reject(new Deno.errors.NotFound()),
      fetch: (input, init) => {
        const request = new Request(input, init);
        requests.push(new URL(request.url).pathname);
        return app.handler(request);
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }

  const request = {
    run: "r1",
    dryRun: true,
    allowProduction: false,
    limit: 200,
  };
  const audit = () =>
    (storage.main.prepare(
      "SELECT kind, details_json FROM admin_audit ORDER BY at, rowid",
    ).all() as { kind: string; details_json: string }[]).map((r) => ({
      kind: r.kind,
      details: JSON.parse(r.details_json) as Record<string, unknown>,
    }));
  /** `ended_at` of every game, by id. */
  const endedAt = () =>
    Object.fromEntries(
      (storage.main.prepare("SELECT id, ended_at FROM games ORDER BY id")
        .all() as {
          id: string;
          ended_at: string | null;
        }[]).map((r) => [r.id, r.ended_at]),
    );
  const close = async () => {
    await runtime.stop();
    storage.close();
  };
  return {
    t,
    storage,
    runtime,
    games,
    app,
    adminUser,
    unlockOnly,
    cli,
    requests,
    request,
    audit,
    endedAt,
    close,
  };
}

const ids = (report: { games: { gameId: string }[] }) =>
  report.games.map((g) => g.gameId);

Deno.test("dry run lists the open games of the run and ends nothing", async () => {
  const s = await setup();
  try {
    const report = await s.games.endLoad("adm_1", s.request);
    assertEquals(ids(report), ["gam_1", "gam_2", "gam_3"]);
    assert(report.games.every((g) => g.outcome === "would_end"));
    assertEquals(report.matched, 3);
    assertEquals(report.ended, 0);
    assertEquals(report.nextAfter, null);
    assertEquals(
      Object.values(s.endedAt()).filter((v) => v === null).length,
      7,
    );
    for (const id of ["gam_1", "gam_2", "gam_3"]) {
      assertEquals(s.runtime.loaded.get(id)!.state.game.status, "in_progress");
    }
    // The call is audited, and nothing else.
    assertEquals(s.audit().map((a) => a.kind), ["game.end_load"]);
    assertEquals(s.audit()[0]!.details, {
      run: "r1",
      dryRun: true,
      production: false,
      matched: 3,
      listed: 3,
      ended: 0,
      failed: 0,
    });
  } finally {
    await s.close();
  }
});

Deno.test("ending takes the games of the run and no others", async () => {
  const s = await setup();
  try {
    const report = await s.games.endLoad("adm_1", {
      ...s.request,
      dryRun: false,
    });
    assertEquals(ids(report), ["gam_1", "gam_2", "gam_3"]);
    assertEquals(report.ended, 3);
    assertEquals(report.failed, 0);
    for (const id of ["gam_1", "gam_2", "gam_3"]) {
      assertEquals(s.runtime.loaded.get(id)!.state.game.status, "abandoned");
    }
    const ended = s.endedAt();
    for (const id of ["gam_1", "gam_2", "gam_3"]) assert(ended[id] !== null);
    // Another run, a run that starts the same, a person with an email
    // address, an ordinary player: all still open.
    for (const id of ["gam_4", "gam_5", "gam_6", "gam_7"]) {
      assertEquals(ended[id], null, id);
      assertEquals(s.runtime.loaded.get(id)!.state.game.status, "in_progress");
    }
    // The game was ended through its actor: the room is archived, and the
    // log says who and why.
    assertEquals(
      s.storage.main.prepare("SELECT status FROM rooms WHERE id = 'gam_1'")
        .get(),
      { status: "archived" },
    );
    const events = s.storage.main.prepare(
      "SELECT type FROM game_events WHERE game_id = 'gam_1' ORDER BY seq",
    ).all() as { type: string }[];
    assertEquals(events.at(-1)!.type, "GameAbandoned");

    // One audit row for each game, then the summary.
    assertEquals(s.audit().map((a) => a.kind), [
      "game.end",
      "game.end",
      "game.end",
      "game.end_load",
    ]);
    assertEquals(s.audit()[0]!.details, {
      gameId: "gam_1",
      run: "r1",
      outcome: "ended",
    });

    // Doing it again finds nothing, and the second run's games are unharmed.
    const again = await s.games.endLoad("adm_1", {
      ...s.request,
      dryRun: false,
    });
    assertEquals(again.matched, 0);
    assertEquals(again.games, []);
    const other = await s.games.endLoad("adm_1", {
      ...s.request,
      run: "r2",
      dryRun: true,
    });
    assertEquals(ids(other), ["gam_4"]);
  } finally {
    await s.close();
  }
});

Deno.test("a run name that is also the start of a longer run matches only its own games", async () => {
  const s = await setup();
  try {
    const report = await s.games.endLoad("adm_1", {
      ...s.request,
      run: "r1-2",
    });
    assertEquals(ids(report), ["gam_5"]);
  } finally {
    await s.close();
  }
});

Deno.test("paging: limit and after walk through the games, failures are skipped over", async () => {
  const s = await setup({
    games: [
      { id: "gam_1", owner: "loadtest-p-1" },
      // Never started: the rules refuse to abandon it.
      { id: "gam_2", owner: "loadtest-p-2", lobby: true },
      { id: "gam_3", owner: "loadtest-p-3" },
      { id: "gam_4", owner: "loadtest-p-4" },
      { id: "gam_5", owner: "loadtest-p-5" },
    ],
  });
  try {
    const base = { ...s.request, run: "p", dryRun: false, limit: 2 };
    const first = await s.games.endLoad("adm_1", base);
    assertEquals(ids(first), ["gam_1", "gam_2"]);
    assertEquals(first.matched, 5);
    assertEquals(first.ended, 1);
    assertEquals(first.failed, 1);
    assertEquals(first.games[1], {
      gameId: "gam_2",
      outcome: "failed",
      code: "error.game_not_in_progress",
    });
    assertEquals(first.nextAfter, "gam_2");
    const second = await s.games.endLoad("adm_1", {
      ...base,
      after: first.nextAfter!,
    });
    assertEquals(ids(second), ["gam_3", "gam_4"]);
    assertEquals(second.nextAfter, "gam_4");
    const third = await s.games.endLoad("adm_1", {
      ...base,
      after: second.nextAfter!,
    });
    assertEquals(ids(third), ["gam_5"]);
    assertEquals(third.nextAfter, null);
    const failed = s.audit().filter((a) => a.kind === "game.end").find((a) =>
      a.details["gameId"] === "gam_2"
    );
    assertEquals(failed?.details["outcome"], "failed");
    assertEquals(failed?.details["code"], "error.game_not_in_progress");
  } finally {
    await s.close();
  }
});

Deno.test("a production server refuses without allowProduction, and says so in the audit", async () => {
  const s = await setup({ production: true });
  try {
    for (const dryRun of [true, false]) {
      const error = await s.games.endLoad("adm_1", { ...s.request, dryRun })
        .then(() => undefined, (e) => e);
      assert(error instanceof AdminGameError);
      assertEquals(error.code, "admin.production_refused");
    }
    assertEquals(
      Object.values(s.endedAt()).filter((v) => v !== null).length,
      1,
    );
    assertEquals(s.audit().map((a) => a.kind), [
      "game.end_load_refused",
      "game.end_load_refused",
    ]);

    const report = await s.games.endLoad("adm_1", {
      ...s.request,
      dryRun: false,
      allowProduction: true,
    });
    assertEquals(report.ended, 3);
    assertEquals(s.audit().at(-1)!.details["production"], true);
  } finally {
    await s.close();
  }
});

Deno.test("without an ender, only the dry run works", async () => {
  const s = await setup();
  try {
    const games = new AdminGames({
      db: s.storage.main,
      clock: s.t.clock,
      definition: playDefinition(foldMachine(), () => {
        throw new Error("unused");
      }),
      machine: "play",
    });
    assertEquals((await games.endLoad("adm_1", s.request)).matched, 3);
    const error = await games.endLoad("adm_1", {
      ...s.request,
      dryRun: false,
    }).then(() => undefined, (e) => e);
    assert(error instanceof AdminGameError);
    assertEquals(error.code, "admin.end_unavailable");
  } finally {
    await s.close();
  }
});

Deno.test("the CLI lists by default, ends with --yes and needs a run", async () => {
  const s = await setup();
  try {
    const dry = await s.cli(["game", "end-load", "--run", "r1"]);
    assertEquals(dry.code, 0, dry.err);
    assertMatch(dry.out, /run r1 on this server: 3 open games would end/);
    assertMatch(dry.out, /would end gam_1/);
    assertMatch(dry.out, /would end gam_3/);
    assertMatch(dry.out, /Pass --yes to end them/);
    assertEquals(
      Object.values(s.endedAt()).filter((v) => v !== null).length,
      1,
    );

    const real = await s.cli(["game", "end-load", "--run", "r1", "--yes"]);
    assertEquals(real.code, 0, real.err);
    assertMatch(real.out, /ended 3 games/);
    assertEquals(s.endedAt()["gam_2"] !== null, true);
    assertEquals(s.endedAt()["gam_4"], null);

    const none = await s.cli(["game", "end-load", "--yes"]);
    assertEquals(none.code, 2);
    const both = await s.cli([
      "game",
      "end-load",
      "--run",
      "r1",
      "--yes",
      "--dry-run",
    ]);
    assertEquals(both.code, 2);
    // A run name the server would not take is refused as a bad request.
    const bad = await s.cli(["game", "end-load", "--run", "%"]);
    assertEquals(bad.code, 1);
    // Nothing selects every game.
    const all = await s.cli(["game", "end-load", "--run", "", "--yes"]);
    assertEquals(all.code, 1);
    assertEquals(s.endedAt()["gam_4"], null);
    assertEquals(s.endedAt()["gam_7"], null);
  } finally {
    await s.close();
  }
});

Deno.test("the CLI reports games that could not end and exits 1", async () => {
  const s = await setup({
    games: [
      { id: "gam_1", owner: "loadtest-f-1" },
      { id: "gam_2", owner: "loadtest-f-2", lobby: true },
    ],
  });
  try {
    const result = await s.cli(["game", "end-load", "--run", "f", "--yes"]);
    assertEquals(result.code, 1);
    assertMatch(result.err, /gam_2: not ended \(error.game_not_in_progress\)/);
    assertMatch(result.out, /ended 1 games, 1 could not be ended/);
  } finally {
    await s.close();
  }
});

Deno.test("the CLI refuses a server named production without --allow-production", async () => {
  const s = await setup();
  try {
    const refused = await s.cli([
      "game",
      "end-load",
      "--run",
      "r1",
      "--yes",
      "--env",
      "production",
      "--url",
      "https://localhost:8443",
    ]);
    assertEquals(refused.code, 1);
    assertMatch(refused.err, /needs --allow-production/);
    assertEquals(s.requests, []);
    const allowed = await s.cli([
      "game",
      "end-load",
      "--run",
      "r1",
      "--env",
      "production",
      "--url",
      "https://localhost:8443",
      "--allow-production",
    ]);
    assertEquals(allowed.code, 0, allowed.err);
    assertEquals(s.requests, ["/admin/load-games/end"]);
  } finally {
    await s.close();
  }
});

Deno.test("an admin without the games scope is refused, and a user is not an admin", async () => {
  const s = await setup();
  try {
    const result = await s.cli(
      ["game", "end-load", "--run", "r1", "--yes"],
      s.unlockOnly,
    );
    assertEquals(result.code, 1);
    assertMatch(result.err, /auth\.forbidden/);
    assertEquals(
      Object.values(s.endedAt()).filter((v) => v !== null).length,
      1,
    );
    assertEquals(s.audit(), []);
  } finally {
    await s.close();
  }
});

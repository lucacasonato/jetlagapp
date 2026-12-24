// Game replay through the whole HTTP stack: a real game actor writes the log,
// the admin routes serve it, and the real CLI refolds it and compares.
import type { DatabaseSync } from "node:sqlite";
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  commitSeed,
  type GameConfig,
  type GameIntent,
  type MembershipId,
  newSeed,
  seedToHex,
  type TeamId,
} from "@jetlag/rules";
import { run as runCli } from "../../../tools/admin-cli/src/cli.ts";
import {
  decodeJson as cliDecode,
  encodeJson as cliEncode,
} from "../../../tools/admin-cli/src/game/codec.ts";
import type { Authenticator } from "../api/context.ts";
import { createTestAuth } from "../auth/testing.ts";
import { seedGame } from "../db/testing.ts";
import { GeoEngine } from "../geo/engine.ts";
import { GeoMaps } from "../geo/maps.ts";
import { type ReplayCheck, SqliteReplayLog } from "../geo/replay.ts";
import { buildGoldenMap, goldenExtras, publishBundle } from "../geo/testing.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { createApp } from "../server.ts";
import { AdminGames, type AdminGamesOptions } from "./admin.ts";
import { decodeJson, encodeJson } from "./codec.ts";
import { gameDefinition } from "./definition.ts";
import { GameRuntime } from "./runtime.ts";
import { SimTime } from "./time-source.ts";

const ZONE = "Europe/Zurich";
const at = (s: string) => Temporal.Instant.from(s);
const zoned = (s: string) => at(s).toZonedDateTimeISO(ZONE);
const A = "A" as TeamId;
const B = "B" as TeamId;
const HOST = "host" as MembershipId;
const A2 = "a2" as MembershipId;
const B1 = "b1" as MembershipId;

const config: GameConfig = {
  roster: {
    teams: [A, B],
    members: [
      { id: HOST, teamId: A, role: "player", isHost: true },
      { id: A2, teamId: A, role: "player", isHost: false },
      { id: B1, teamId: B, role: "player", isHost: false },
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

let counter = 0;
const intent = (type: GameIntent["type"], payload: object = {}): GameIntent =>
  ({ type, payload, intentId: `i-${++counter}` }) as unknown as GameIntent;

const SEED = newSeed((n) => crypto.getRandomValues(new Uint8Array(n)));

async function setup(
  options: {
    live?: boolean;
    geo?: (
      db: DatabaseSync,
    ) => NonNullable<AdminGamesOptions<never, never, never>["geo"]>;
    ended?: boolean;
  } = {},
) {
  const t = createTestAuth();
  const { storage } = t;
  seedGame(storage.main, "gam_1");
  storage.main.prepare(
    "UPDATE games SET seed_commitment = ?, seed = ? WHERE id = 'gam_1'",
  ).run(commitSeed(SEED), SEED);

  const sim = new SimTime(at("2026-12-23T10:00:00Z"));
  const definition = gameDefinition(() => config);
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition,
  });
  await runtime.start();
  const actor = (await runtime.actor("gam_1"))!;
  const send = async (i: GameIntent, who: MembershipId = HOST) => {
    const result = await actor.submit({
      intent: i,
      userId: `usr_${who}`,
      actor: who,
    });
    assert(result.ok, "the intent is accepted");
  };
  await send(intent("StartGame", {
    hidingOrder: [A, B],
    rngSeedCommitment: commitSeed(SEED),
  }));
  await send(intent("Pause", { reason: "safety", note: "stretch" }), A2);
  await send(intent("ForceResume", { confirmed: true }));
  if (options.ended) {
    storage.main.prepare(
      "UPDATE games SET ended_at = '2026-12-23T12:00:00.000Z' WHERE id = 'gam_1'",
    ).run();
  }

  const games = new AdminGames({
    db: storage.main,
    clock: t.clock,
    definition,
    machine: "game",
    ...(options.live === false ? {} : {
      live: (id: string) => runtime.loaded.get(id),
    }),
    ...(options.geo === undefined ? {} : { geo: options.geo(storage.main) }),
    openSeed: (stored) => stored,
  });

  // Stands in for the admin scopes until the ADM task: a header grants them.
  const authenticator: Authenticator = {
    async authenticate(request) {
      const principal = await t.auth.authenticator.authenticate(request);
      if (principal?.kind === "user" && request.headers.has("x-test-admin")) {
        return { ...principal, adminScopes: ["games"] };
      }
      return principal;
    },
  };
  const app = createApp({
    logger: t.logger,
    auth: { ...t.auth, authenticator },
    api: { clock: t.clock, adminGames: games },
  });

  const newUser = (name: string) =>
    t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
  const adminUser = newUser("Admin");
  storage.main.prepare(
    "INSERT INTO admin_users (id, user_id, created_at) VALUES ('adm_1', ?, '2026-12-23T10:00:00.000Z')",
  ).run(adminUser);

  async function call(userId: string, path: string, scope = true) {
    const session = await t.auth.sessions.createSession(userId, {
      platform: "ios",
    });
    const headers = new Headers({
      authorization: `Bearer ${session.accessToken}`,
    });
    if (scope) headers.set("x-test-admin", "1");
    return await app.handler(
      new Request(`http://localhost${path}`, { headers }),
    );
  }

  /** The CLI against this app, with the admin's token. */
  async function cli(args: string[], files: Record<string, string> = {}) {
    const session = await t.auth.sessions.createSession(adminUser, {
      platform: "ios",
    });
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(args, {
      env: (name) => ({ JETLAG_ADMIN_TOKEN: session.accessToken })[name],
      readFile: (path) =>
        files[path] === undefined
          ? Promise.reject(new Deno.errors.NotFound())
          : Promise.resolve(new TextEncoder().encode(files[path])),
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-test-admin", "1");
        return app.handler(new Request(input, { ...init, headers }));
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { code, out: out.join("\n"), err: err.join("\n") };
  }

  const audit = () =>
    storage.main.prepare(
      "SELECT kind, details_json FROM admin_audit ORDER BY at, rowid",
    )
      .all() as { kind: string; details_json: string }[];

  const close = async () => {
    await runtime.stop();
    storage.close();
  };
  return {
    t,
    storage,
    runtime,
    actor,
    games,
    app,
    adminUser,
    newUser,
    call,
    cli,
    audit,
    close,
  };
}

Deno.test("replay: the CLI refolds the stored log and it matches the live state", async () => {
  const s = await setup();
  try {
    const result = await s.cli(["game", "replay", "gam_1"]);
    assertEquals(result.code, 0, result.err);
    assertMatch(
      result.out,
      /refold of \d+ events matches the live server state/,
    );
  } finally {
    await s.close();
  }
});

Deno.test("replay: a state rebuilt from the store matches too", async () => {
  const s = await setup({ live: false });
  try {
    const result = await s.cli(["game", "replay", "gam_1"]);
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /matches the stored server state/);
  } finally {
    await s.close();
  }
});

Deno.test("replay: an altered log is reported by path, without values", async () => {
  const s = await setup();
  try {
    s.storage.main.exec("DROP TRIGGER game_events_no_update");
    s.storage.main.exec(
      `UPDATE game_events SET payload_json = replace(payload_json, 'stretch', 'toilet')
       WHERE type = 'PauseStarted' OR payload_json LIKE '%stretch%'`,
    );
    const result = await s.cli(["game", "replay", "gam_1"]);
    assertEquals(result.code, 1);
    assertMatch(result.err, /differs at \$\.pauses\[0\]\.note/);
    assertEquals(result.err.includes("toilet"), false);
    assertEquals(result.err.includes("stretch"), false);
  } finally {
    await s.close();
  }
});

Deno.test("every read is audited, without payloads", async () => {
  const s = await setup();
  try {
    await s.cli(["game", "replay", "gam_1"]);
    const rows = s.audit();
    assertEquals(rows.map((r) => r.kind), [
      "game.read",
      "game.events",
      "game.state",
    ]);
    for (const row of rows) {
      const details = JSON.parse(row.details_json) as Record<string, unknown>;
      assertEquals(details.gameId, "gam_1");
      assertEquals(row.details_json.includes("rngSeedCommitment"), false);
      assertEquals(row.details_json.includes("stretch"), false);
    }
  } finally {
    await s.close();
  }
});

Deno.test("the routes need the games scope and an admin row", async () => {
  const s = await setup();
  try {
    const path = "/admin/games/gam_1";
    assertEquals((await s.call(s.adminUser, path)).status, 200);
    // A user without the scope.
    assertEquals((await s.call(s.adminUser, path, false)).status, 403);
    // The scope without an admin row.
    const other = s.newUser("Other");
    const refused = await s.call(other, path);
    assertEquals(refused.status, 403);
    assertEquals((await refused.json()).code, "auth.forbidden");
    // Nothing was audited for the refusals.
    assertEquals(s.audit().length, 1);
    // An unknown game.
    const missing = await s.call(s.adminUser, "/admin/games/nope");
    assertEquals(missing.status, 404);
    assertEquals((await missing.json()).code, "admin.game_not_found");
  } finally {
    await s.close();
  }
});

Deno.test("events come in pages that the CLI follows", async () => {
  const s = await setup();
  try {
    const first = await (await s.call(
      s.adminUser,
      "/admin/games/gam_1/events?limit=2",
    )).json();
    assertEquals(first.items.map((e: { seq: number }) => e.seq), [1, 2]);
    assertEquals(first.nextCursor, "2");
    const rest = await (await s.call(
      s.adminUser,
      "/admin/games/gam_1/events?limit=2&cursor=2",
    )).json();
    assertEquals(rest.items[0].seq, 3);
  } finally {
    await s.close();
  }
});

Deno.test("verify-seed: the revealed seed matches the commitment of GameStarted", async () => {
  const s = await setup({ ended: true });
  try {
    const result = await s.cli(["game", "verify-seed", "gam_1"]);
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /revealed seed matches/);
    assertEquals(result.out.includes(seedToHex(SEED)), false);
    assert(s.audit().some((r) => r.kind === "game.seed"));
  } finally {
    await s.close();
  }
});

Deno.test("verify-seed: a wrong seed is refused", async () => {
  const s = await setup({ ended: true });
  try {
    const wrong = seedToHex(new Uint8Array(32).fill(9));
    const result = await s.cli(
      ["game", "verify-seed", "gam_1", "--seed-file", "seed.txt"],
      { "seed.txt": `${wrong}\n` },
    );
    assertEquals(result.code, 1);
    assertMatch(result.err, /does not match the commitment/);
  } finally {
    await s.close();
  }
});

Deno.test("verify-seed: a running game gives its commitment and never its seed", async () => {
  const s = await setup();
  try {
    const result = await s.cli(["game", "verify-seed", "gam_1"]);
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /has not ended/);
    const route = await s.call(s.adminUser, "/admin/games/gam_1/seed");
    assertEquals(route.status, 409);
    assertEquals((await route.json()).code, "admin.game_not_ended");
    assertEquals(s.audit().some((r) => r.kind === "game.seed"), false);
  } finally {
    await s.close();
  }
});

Deno.test("verify-seed: a commitment that differs from the row is refused", async () => {
  const s = await setup();
  try {
    s.storage.main.prepare(
      "UPDATE games SET seed_commitment = ? WHERE id = 'gam_1'",
    ).run("0".repeat(64));
    const result = await s.cli(["game", "verify-seed", "gam_1"]);
    assertEquals(result.code, 1);
    assertMatch(result.err, /differs from the one stored/);
  } finally {
    await s.close();
  }
});

Deno.test("verify-geo: reports the computations that differ", async () => {
  const record = {
    id: 7,
    gameId: "gam_1",
    kind: "answer" as const,
    subject: "radar.r1",
    at: at("2026-12-23T10:05:00Z"),
    mapVersionId: "mv_x",
    geoAlgoVersion: "1",
    engineVersion: "1.0.0",
    inputs: {},
    outputs: {},
  };
  const checks: ReplayCheck[] = [
    { record, same: true, recomputed: {} },
    { record: { ...record, id: 8 }, same: false, recomputed: {} },
  ];
  const s = await setup({
    geo: () => ({ verify: () => Promise.resolve(checks) }),
  });
  try {
    const result = await s.cli(["game", "verify-geo", "gam_1"]);
    assertEquals(result.code, 1);
    assertMatch(result.out, /2 geo computations checked, 1 differ/);
    assertMatch(result.err, /#8 answer radar\.r1/);
    // Inputs and outputs hold coordinates. They are not sent.
    assertEquals(result.err.includes("inputs"), false);
    const audit = s.audit().find((r) => r.kind === "game.geo_check")!;
    assertEquals(JSON.parse(audit.details_json), {
      gameId: "gam_1",
      checked: 2,
      mismatches: 1,
    });
  } finally {
    await s.close();
  }
});

Deno.test("verify-geo: all clear exits 0, a missing engine answers 503", async () => {
  const clear = await setup({
    geo: () => ({ verify: () => Promise.resolve([]) }),
  });
  try {
    assertEquals((await clear.cli(["game", "verify-geo", "gam_1"])).code, 0);
  } finally {
    await clear.close();
  }
  const none = await setup();
  try {
    const result = await none.cli(["game", "verify-geo", "gam_1"]);
    assertEquals(result.code, 1);
    assertMatch(result.err, /admin\.geo_unavailable \(HTTP 503\)/);
  } finally {
    await none.close();
  }
});

Deno.test("the CLI codec reads what the server codec writes", () => {
  const sample = {
    at: at("2026-12-23T10:00:00Z"),
    local: zoned("2026-12-23T10:00:00Z"),
    length: Temporal.Duration.from({ minutes: 30 }),
    list: [1, "two", null, { nested: at("2026-12-24T00:00:00Z") }],
    skipped: undefined,
  };
  const json = encodeJson(sample);
  assertEquals(cliEncode(sample), json);
  assertEquals(cliDecode(json), decodeJson(json));
});

Deno.test("verify-geo: the real engine recomputes what it logged", async () => {
  const golden = await buildGoldenMap();
  const store = new MemoryBlobStore();
  await publishBundle(store, golden.bundle);
  let release = () => {};
  let engine!: GeoEngine;
  const s = await setup({
    geo: (db) =>
      engine = new GeoEngine({
        maps: new GeoMaps({
          store,
          extras: () => Promise.resolve(goldenExtras(golden)),
        }),
        replay: new SqliteReplayLog(db),
      }),
  });
  try {
    const now = at("2026-12-23T10:05:00Z");
    const geo = await engine.forGame({
      gameId: "gam_1",
      mapVersionId: golden.bundle.mapVersionId,
      seekers: () => [],
      now: () => now,
      hiderStation: () => null,
      hider: () => null,
    });
    release = () => geo.release();
    const here = { lat: 0.3, lon: 0, accuracyM: 5, fixAt: now };
    geo.port.computeAnswer({
      question: "radar.r1",
      units: "metric",
      now,
      hider: here,
      anchor: here,
    });
    const result = await s.cli(["game", "verify-geo", "gam_1"]);
    assertEquals(result.code, 0, result.err);
    assertMatch(result.out, /1 geo computations checked, 0 differ/);
  } finally {
    release();
    await s.close();
  }
});

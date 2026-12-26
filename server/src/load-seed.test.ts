import { assert, assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { SessionService } from "./auth/sessions.ts";
import { openStorage } from "./db/open.ts";
import {
  loadUserIds,
  removeLoadAccounts,
  runLoadSeed,
  seedLoadAccounts,
  seedLoadRooms,
} from "./load-seed.ts";

const START = Temporal.Instant.from("2026-12-25T10:00:00Z");

function setup() {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  return { storage, clock };
}

Deno.test("seed makes users with a working session and the base game", async () => {
  const { storage, clock } = setup();
  const accounts = await seedLoadAccounts({
    main: storage.main,
    clock,
    count: 3,
    run: "a1",
  });
  assertEquals(accounts.length, 3);
  const sessions = new SessionService({ db: storage.main, clock });
  for (const account of accounts) {
    const grant = await sessions.authenticateAccess(account.accessToken);
    assertEquals(grant?.userId, account.userId);
    assert(grant?.emailVerified);
    const owned = storage.main.prepare(
      "SELECT product_id FROM entitlements WHERE user_id = ?",
    ).all(account.userId);
    assertEquals(owned.map((r) => r.product_id), ["base"]);
  }
  // No address, so no mail can ever go to them.
  assertEquals(
    storage.main.prepare("SELECT count(*) AS n FROM user_contacts").get(),
    { n: 0 },
  );
  await assertRejects(() =>
    seedLoadAccounts({ main: storage.main, clock, count: 1, run: "Bad Run" })
  );
});

Deno.test("cleanup deletes the accounts of one run and no others", async () => {
  const { storage, clock } = setup();
  await seedLoadAccounts({ main: storage.main, clock, count: 2, run: "a1" });
  await seedLoadAccounts({ main: storage.main, clock, count: 2, run: "a2" });
  assertEquals(loadUserIds(storage.main).length, 4);
  const deleted = await removeLoadAccounts({
    main: storage.main,
    ephemeral: storage.ephemeral,
    clock,
    run: "a1",
  });
  assertEquals(deleted, 2);
  assertEquals(loadUserIds(storage.main, "a1").length, 0);
  assertEquals(loadUserIds(storage.main, "a2").length, 2);
  // Only the sessions of the other run are left.
  assertEquals(
    storage.main.prepare(
      `SELECT count(*) AS n FROM sessions WHERE revoked_at IS NULL`,
    ).get(),
    { n: 2 },
  );
});

Deno.test("load-seed is refused in production", async () => {
  const err: string[] = [];
  const code = await runLoadSeed([
    "seed",
    "--games",
    "1",
    "--players",
    "2",
    "--run",
    "x",
    "--map-version",
    "m",
  ], {
    env: (name) => name === "APP_ENV" ? "production" : undefined,
    out: () => {},
    err: (line) => err.push(line),
  });
  assertEquals(code, 1);
  assert(err[0]!.includes("production"));
});

Deno.test("seed fills lobbies without the invite limit of a network", async () => {
  const { storage, clock } = setup();
  const accounts = await seedLoadAccounts({
    main: storage.main,
    clock,
    count: 6 * 40,
    run: "a1",
  });
  const owner = accounts[0]!.userId;
  storage.main.prepare(
    `INSERT INTO player_maps (id, owner_user_id, title, visibility, created_at)
     VALUES ('map_x', ?, 'Monaco', 'unlisted', '2026-12-25T10:00:00.000Z')`,
  ).run(owner);
  storage.main.prepare(
    `INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES ('mv_x', 'map_x', 1, '{}', 'ready')`,
  ).run();
  // 40 rooms: more joins than the 100 an hour that a network may make.
  const rooms = await seedLoadRooms({
    main: storage.main,
    clock,
    userIds: accounts.map((a) => a.userId),
    players: 6,
    mapVersionId: "mv_x",
  });
  assertEquals(rooms.length, 40);
  assertEquals(rooms[0]!.members.length, 6);
  assertEquals(
    storage.main.prepare("SELECT count(*) AS n FROM room_members").get(),
    { n: 240 },
  );
  assertEquals(
    storage.main.prepare(
      "SELECT count(*) AS n FROM rooms WHERE status = 'lobby'",
    ).get(),
    { n: 40 },
  );
});

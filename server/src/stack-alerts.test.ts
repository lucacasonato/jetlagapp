// The game stack tells admins when a live-update rollout freezes (PLAT-11b):
// only the active admins with the `release` scope, on every device they have.
import { assertEquals } from "@std/assert";
import { parseConfig } from "./config.ts";
import { openStorage } from "./db/open.ts";
import { instantToDb } from "./db/time.ts";
import { createDrivers, RecordingPushProvider } from "./drivers/mod.ts";
import { SimTime } from "./game/time-source.ts";
import { Logger } from "./log.ts";
import { seedDevice, seedUser, T0 } from "./push/testing.ts";
import { buildStack } from "./stack.ts";

function admin(
  db: ReturnType<typeof openStorage>["main"],
  userId: string,
  scopes: string[],
  disabled = false,
) {
  db.prepare(
    `INSERT INTO admin_users (id, user_id, created_at, scopes_json, disabled_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    `adm_${userId}`,
    userId,
    instantToDb(T0),
    JSON.stringify(scopes),
    disabled ? instantToDb(T0) : null,
  );
}

Deno.test("a frozen rollout is pushed to the admins who can resume it", async () => {
  const sim = new SimTime(T0);
  const storage = openStorage(":memory:");
  const logger = new Logger({
    clock: sim.clock,
    level: "error",
    sink: () => {},
  });
  const config = parseConfig({ APP_ENV: "test" });
  const provider = new RecordingPushProvider(() => sim.clock.now());
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger,
    drivers: { ...createDrivers(config, sim.clock, logger), push: provider },
  });
  try {
    const { main } = storage;
    for (const user of ["ada", "bo", "cy", "di", "eve"]) {
      seedUser(main, `usr_${user}`);
    }
    seedDevice(main, { id: "ada-ios", userId: "usr_ada", platform: "ios" });
    seedDevice(main, { id: "ada-and", userId: "usr_ada", platform: "android" });
    seedDevice(main, { id: "bo-ios", userId: "usr_bo", platform: "ios" });
    seedDevice(main, { id: "cy-ios", userId: "usr_cy", platform: "ios" });
    seedDevice(main, { id: "di-ios", userId: "usr_di", platform: "ios" });
    // Ada can release, bo can only deploy, cy is a player, di was switched
    // off, eve has no device.
    admin(main, "usr_ada", ["release", "deploy"]);
    admin(main, "usr_bo", ["deploy"]);
    admin(main, "usr_di", ["release"], true);
    admin(main, "usr_eve", ["release"]);

    stack.server.onBundleFrozen({
      channel: "production",
      spike: {
        bundleId: "web-2026.12.25-abc1234",
        fingerprint: "0123456789abcdef",
        fingerprintEvents: 30,
        events: 30,
        baseline: 0,
        sessions: 0,
        rule: "reports",
      },
    });
    await stack.push.idle();

    assertEquals(
      provider.sent.map((p) => p.target.token).sort(),
      ["apns-token-ada-ios", "fcm-token-ada-and"],
    );
    const message = provider.sent[0]!.message;
    assertEquals(message.title, "Rollout frozen");
    assertEquals(
      message.body,
      "Bundle web-2026.12.25-abc1234 on production has a spike of new errors. Resume it or withdraw it.",
    );
    // No fingerprint, route or user data beyond the bundle and channel.
    assertEquals(message.data?.["notification"], "bundle_frozen");
  } finally {
    stack.stop();
    storage.close();
  }
});

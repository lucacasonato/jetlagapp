import { assertEquals, assertThrows } from "@std/assert";
import { openStorage } from "../db/open.ts";
import {
  clearPush,
  deviceById,
  devicesOf,
  PushRegistrationError,
  registerPush,
} from "./registry.ts";
import { seedDevice, seedUser, T0, WEB_KEYS } from "./testing.ts";

function setup() {
  const storage = openStorage(":memory:");
  seedUser(storage.main, "usr_a", "de-CH");
  seedUser(storage.main, "usr_b");
  const db = storage.main;
  for (
    const [id, userId, platform] of [
      ["a-ios", "usr_a", "ios"],
      ["a-and", "usr_a", "android"],
      ["a-web", "usr_a", "web"],
      ["b-ios", "usr_b", "ios"],
    ] as const
  ) {
    db.prepare("INSERT INTO devices (id, user_id, platform) VALUES (?, ?, ?)")
      .run(id, userId, platform);
  }
  return db;
}

const apns = {
  provider: "apns",
  token: "tok-1234567890",
  environment: "sandbox",
  bundleId: "app.jetlag",
  timeSensitiveEnabled: true,
  locale: "de-CH",
} as const;

Deno.test("registering stores the token, environment, locale and permission", () => {
  const db = setup();
  assertEquals(
    registerPush(db, {
      userId: "usr_a",
      deviceId: "a-ios",
      registration: apns,
      now: T0,
    }),
    true,
  );
  const device = deviceById(db, "a-ios")!;
  assertEquals(device.target, {
    platform: "ios",
    token: "tok-1234567890",
    bundleId: "app.jetlag",
    environment: "sandbox",
  });
  assertEquals(device.timeSensitiveEnabled, true);
  assertEquals(device.locales, ["de-CH"]);
  const row = db.prepare("SELECT last_seen_at FROM devices WHERE id = 'a-ios'")
    .get() as { last_seen_at: string };
  assertEquals(row.last_seen_at, "2026-12-23T10:00:00.000Z");
});

Deno.test("registering again refreshes the token", () => {
  const db = setup();
  const register = (token: string) =>
    registerPush(db, {
      userId: "usr_a",
      deviceId: "a-ios",
      registration: { ...apns, token },
      now: T0,
    });
  register("tok-1234567890");
  register("tok-0987654321");
  assertEquals(deviceById(db, "a-ios")!.target.token, "tok-0987654321");
});

Deno.test("web subscriptions keep their endpoint and keys", () => {
  const db = setup();
  registerPush(db, {
    userId: "usr_a",
    deviceId: "a-web",
    registration: {
      provider: "webpush",
      endpoint: "https://push.example/send/xyz",
      keys: WEB_KEYS,
    },
    now: T0,
  });
  assertEquals(deviceById(db, "a-web")!.target, {
    platform: "web",
    token: "https://push.example/send/xyz",
    webPush: WEB_KEYS,
  });
});

Deno.test("the device locale comes before the user's", () => {
  const db = setup();
  seedDevice(db, {
    id: "a-ios-2",
    userId: "usr_a",
    platform: "ios",
    locale: "fr",
  });
  assertEquals(devicesOf(db, "usr_a").map((d) => [d.deviceId, d.locales]), [
    ["a-ios-2", ["fr", "de-CH"]],
  ]);
});

Deno.test("only the owner can register, and only a fitting provider", () => {
  const db = setup();
  assertEquals(
    registerPush(db, {
      userId: "usr_b",
      deviceId: "a-ios",
      registration: apns,
      now: T0,
    }),
    false,
  );
  assertEquals(
    registerPush(db, {
      userId: "usr_a",
      deviceId: "nope",
      registration: apns,
      now: T0,
    }),
    false,
  );
  assertThrows(
    () =>
      registerPush(db, {
        userId: "usr_a",
        deviceId: "a-and",
        registration: apns,
        now: T0,
      }),
    PushRegistrationError,
    "does not fit",
  );
  assertThrows(
    () =>
      registerPush(db, {
        userId: "usr_a",
        deviceId: "a-web",
        registration: {
          provider: "webpush",
          endpoint: "http://push.example/insecure",
          keys: WEB_KEYS,
        },
        now: T0,
      }),
    PushRegistrationError,
  );
  assertThrows(
    () =>
      registerPush(db, {
        userId: "usr_a",
        deviceId: "a-web",
        registration: {
          provider: "webpush",
          endpoint: "https://push.example/x",
          keys: { p256dh: "short", auth: WEB_KEYS.auth },
        },
        now: T0,
      }),
    PushRegistrationError,
  );
});

Deno.test("a token that moves to another device leaves the old one", () => {
  const db = setup();
  registerPush(db, {
    userId: "usr_a",
    deviceId: "a-ios",
    registration: apns,
    now: T0,
  });
  registerPush(db, {
    userId: "usr_b",
    deviceId: "b-ios",
    registration: apns,
    now: T0,
  });
  assertEquals(deviceById(db, "a-ios"), undefined);
  assertEquals(deviceById(db, "b-ios")!.target.token, "tok-1234567890");
});

Deno.test("clearing removes the token, and deleted users get no pushes", () => {
  const db = setup();
  registerPush(db, {
    userId: "usr_a",
    deviceId: "a-ios",
    registration: apns,
    now: T0,
  });
  assertEquals(devicesOf(db, "usr_a").length, 1);
  db.prepare("UPDATE users SET deleted_at = ? WHERE id = 'usr_a'").run(
    "2026-12-23T11:00:00.000Z",
  );
  assertEquals(devicesOf(db, "usr_a").length, 0);
  db.prepare("UPDATE users SET deleted_at = NULL WHERE id = 'usr_a'").run();
  clearPush(db, "a-ios");
  assertEquals(devicesOf(db, "usr_a").length, 0);
});

// The notification settings are respected when sending (SCR-16, 03 §7.4): a
// category the person switched off is never queued, the required ones always
// are, quiet hours hold back the rest outside a game day, and every push opens
// the screen of its row in 03 §7.2.
import { assert, assertEquals } from "@std/assert";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from "@jetlag/api";
import type { GameEvent } from "@jetlag/rules";
import { FakeClock } from "@jetlag/time";
import { openStorage } from "../db/open.ts";
import { SimScheduler } from "../game/scheduler.ts";
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "../drivers/push.ts";
import { PUSH_MESSAGES, PUSH_TYPES } from "./messages.ts";
import { notificationApi } from "./api.ts";
import { PushService } from "./service.ts";
import { NotificationSettingsStore, pushRouting } from "./settings.ts";
import {
  domainEvent,
  seedDevice,
  seedUser,
  streamsOf,
  T0,
  testGame,
  userOf,
} from "./testing.ts";

class Recorder implements PushProvider {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message });
    return Promise.resolve({ status: "delivered" });
  }
  to(device: string) {
    return this.sent.filter((s) => s.target.token.endsWith(device));
  }
}

/** The defaults with `over` on top. */
const settings = (
  over: Partial<Omit<NotificationSettings, "categories">> & {
    categories?: Partial<NotificationSettings["categories"]>;
  } = {},
): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  ...over,
  categories: {
    ...DEFAULT_NOTIFICATION_SETTINGS.categories,
    ...over.categories,
  },
});

/** Everyone has the defaults but `cy` (a seeker), who has `cySettings`. */
function setup(cySettings: NotificationSettings) {
  const storage = openStorage(":memory:");
  for (const name of ["ada", "bo", "cy", "di", "eve"]) {
    seedUser(storage.main, `usr_${name}`);
  }
  seedDevice(storage.main, {
    id: "ada-ios",
    userId: "usr_ada",
    platform: "ios",
  });
  seedDevice(storage.main, {
    id: "bo-and",
    userId: "usr_bo",
    platform: "android",
  });
  seedDevice(storage.main, {
    id: "cy-ios",
    userId: "usr_cy",
    platform: "ios",
  });
  seedDevice(storage.main, {
    id: "di-and",
    userId: "usr_di",
    platform: "android",
  });
  const store = new NotificationSettingsStore(storage.main);
  store.put("usr_cy", cySettings);
  const clock = new FakeClock(T0);
  const provider = new Recorder();
  let n = 0;
  const service = new PushService({
    main: storage.main,
    ephemeral: storage.ephemeral,
    provider,
    clock,
    scheduler: new SimScheduler(clock),
    userOf,
    newId: () => `row-${++n}`,
    settings: (userId) => store.get(userId),
  });
  return { storage, store, provider, service };
}

const started = () => domainEvent<GameEvent>("GameStarted", {} as never);
const hidingEnded = () =>
  domainEvent<GameEvent>("HidingPeriodEnded", {} as never);
const paused = () =>
  domainEvent<GameEvent>(
    "GamePaused",
    { pauseId: "p1", reason: "safety" } as never,
  );
const dayEnded = () =>
  domainEvent<GameEvent>("GameDayEnded", { dayIndex: 1 } as never);

/** A game between two days: no game day is in progress. */
const resting = () =>
  testGame({ dayStart: { dayIndex: 2, opened: false, confirmations: [] } });

Deno.test("a category that is switched off is not sent, and the others are", async () => {
  const s = setup(settings({ categories: { game_events: false } }));
  s.service.handleCommit("gam_1", testGame(), streamsOf([started()]));
  await s.service.idle();
  // Game started is a game event: cy muted it, di did not.
  assertEquals(s.provider.to("cy-ios").length, 0);
  assertEquals(s.provider.to("di-and").length, 1);
  // Nothing was queued for cy either, so nothing is retried later.
  assertEquals(
    s.service.outbox.all().filter((r) => r.deviceId === "cy-ios"),
    [],
  );
});

Deno.test("the master switch holds back the optional categories only", async () => {
  const s = setup(settings({ master: false }));
  s.service.handleCommit("gam_1", testGame(), streamsOf([started(), paused()]));
  await s.service.idle();
  // The pause is required. The start is a game event.
  assertEquals(
    s.provider.to("cy-ios").map((p) => p.message.title),
    ["Game paused"],
  );
  assertEquals(s.provider.to("di-and").length, 2);
});

Deno.test("the required categories ignore every switch", async () => {
  const s = setup(settings({
    master: false,
    categories: {
      game_events: false,
      tracker: false,
      chat: false,
      reactions: false,
      lobby: false,
      system: false,
    },
  }));
  // Seeking started is a turn change.
  s.service.handleCommit("gam_1", testGame(), streamsOf([hidingEnded()]));
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios").length, 1);
  assertEquals(
    s.provider.to("cy-ios")[0]!.message.title,
    "Seeking has started",
  );
});

Deno.test("quiet hours hold back optional pushes outside a game day only", async () => {
  // T0 is 10:00 in UTC.
  const s = setup(settings({
    quietHours: { enabled: true, from: "09:00", to: "11:00", timeZone: "UTC" },
  }));
  s.service.handleCommit("gam_1", resting(), streamsOf([dayEnded()]));
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios").length, 0, "resting and quiet");
  assertEquals(s.provider.to("di-and").length, 1, "di has no quiet hours");

  // A game day is in progress: the game wins over the quiet hours.
  s.service.handleCommit("gam_1", testGame(), streamsOf([dayEnded()]));
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios").length, 1, "game day in progress");

  // The required ones are never held back, resting or not.
  s.service.handleCommit("gam_1", resting(), streamsOf([paused()]));
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios").length, 2);
});

Deno.test("quiet hours are read in the zone the person saved", async () => {
  // 10:00 UTC is 11:00 in Zurich: outside 09:30 to 10:30 there, inside in UTC.
  const hours = { enabled: true, from: "09:30", to: "10:30" };
  const zurich = setup(
    settings({ quietHours: { ...hours, timeZone: "Europe/Zurich" } }),
  );
  zurich.service.handleCommit("gam_1", resting(), streamsOf([dayEnded()]));
  await zurich.service.idle();
  assertEquals(zurich.provider.to("cy-ios").length, 1);

  const utc = setup(settings({ quietHours: { ...hours, timeZone: "UTC" } }));
  utc.service.handleCommit("gam_1", resting(), streamsOf([dayEnded()]));
  await utc.service.idle();
  assertEquals(utc.provider.to("cy-ios").length, 0);
});

Deno.test("hiding details sends the generic text", async () => {
  const s = setup(settings({ hideDetails: true }));
  s.service.handleCommit("gam_1", testGame(), streamsOf([hidingEnded()]));
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios")[0]!.message.title, "Check your game");
  assertEquals(
    s.provider.to("di-and")[0]!.message.title,
    "Seeking has started",
  );
});

Deno.test("the test notification ignores the settings and opens the settings", async () => {
  const s = setup(settings({ master: false }));
  const api = notificationApi(s.store, s.service);
  assertEquals(api.test("usr_cy"), 1);
  await s.service.idle();
  const message = s.provider.to("cy-ios")[0]!.message;
  assertEquals(message.title, "Test notification");
  assertEquals(message.data?.["route"], "/profile/notifications");
});

Deno.test("settings are saved per user and read back", () => {
  const s = setup(settings());
  assertEquals(s.store.get("usr_ada"), DEFAULT_NOTIFICATION_SETTINGS);
  const mine = settings({ hideDetails: true, categories: { chat: false } });
  assert(s.store.put("usr_ada", mine));
  assertEquals(s.store.get("usr_ada"), mine);
  assert(!s.store.put("usr_nobody", mine));
  // A row that no longer parses falls back to the defaults.
  s.storage.main.prepare(
    `UPDATE users SET notification_settings = '{"master":1}' WHERE id = 'usr_ada'`,
  ).run();
  assertEquals(s.store.get("usr_ada"), DEFAULT_NOTIFICATION_SETTINGS);
});

Deno.test("every push has a category and opens a route of the app", () => {
  for (
    const id of Object.keys(PUSH_MESSAGES) as (keyof typeof PUSH_MESSAGES)[]
  ) {
    const routing = pushRouting(id, { gameId: "gam_1" });
    assert(routing.route.startsWith("/"), id);
    assert(!routing.route.startsWith("//"), id);
    assert(PUSH_TYPES[id] !== undefined, id);
  }
  assertEquals(
    pushRouting("seeking_started", { gameId: "gam_1" }),
    { category: "turn", route: "/games/gam_1/questions" },
  );
  assertEquals(
    pushRouting("tracker_stale", { gameId: "gam_1" }),
    { category: "tracker", route: "/games/gam_1" },
  );
  assertEquals(
    pushRouting("game_ended", { gameId: "gam_1" }),
    { category: "game_events", route: "/games/gam_1/score" },
  );
  assertEquals(
    pushRouting("bundle_frozen", {}),
    { category: "system", route: "/profile/admin" },
  );
});

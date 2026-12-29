import { assert, assertEquals } from "@std/assert";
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
import { Logger } from "../log.ts";
import { devicesOf } from "./registry.ts";
import { JsonPushCatalog, PushRenderer } from "./render.ts";
import {
  type CommitSource,
  type CommittedStreams,
  PushService,
} from "./service.ts";
import {
  domainEvent,
  seedDevice,
  seedUser,
  streamsOf,
  T0,
  testGame,
  userOf,
} from "./testing.ts";
import { PUSH_MESSAGES } from "./messages.ts";
import en from "../../../messages/en/push.json" with { type: "json" };

class ScriptedProvider implements PushProvider {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  /** Results to return in order. After they run out: delivered. */
  script: PushResult[] = [];
  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message });
    return Promise.resolve(this.script.shift() ?? { status: "delivered" });
  }
  to(userDevice: string) {
    return this.sent.filter((s) => s.target.token.endsWith(userDevice));
  }
}

function setup(
  options: Partial<ConstructorParameters<typeof PushService>[0]> = {},
) {
  const storage = openStorage(":memory:");
  for (const name of ["ada", "bo", "cy", "di", "eve"]) {
    seedUser(storage.main, `usr_${name}`);
  }
  // Hiders: ada has a phone and a browser, bo an Android phone.
  seedDevice(storage.main, {
    id: "ada-ios",
    userId: "usr_ada",
    platform: "ios",
  });
  seedDevice(storage.main, {
    id: "ada-web",
    userId: "usr_ada",
    platform: "web",
  });
  seedDevice(storage.main, {
    id: "bo-and",
    userId: "usr_bo",
    platform: "android",
  });
  seedDevice(storage.main, { id: "cy-ios", userId: "usr_cy", platform: "ios" });
  seedDevice(storage.main, {
    id: "di-and",
    userId: "usr_di",
    platform: "android",
  });
  seedDevice(storage.main, {
    id: "eve-ios",
    userId: "usr_eve",
    platform: "ios",
  });
  const clock = new FakeClock(T0);
  const scheduler = new SimScheduler(clock);
  const provider = new ScriptedProvider();
  let n = 0;
  const service = new PushService({
    main: storage.main,
    ephemeral: storage.ephemeral,
    provider,
    clock,
    scheduler,
    userOf,
    newId: () => `row-${++n}`,
    ...options,
  });
  return { storage, clock, scheduler, provider, service };
}

const hidingStarted = (): GameEvent =>
  domainEvent<GameEvent>("HidingPeriodStarted", {
    duration: Temporal.Duration.from({ hours: 1, minutes: 30 }),
    trigger: "auto",
  } as never);

function commit(
  s: ReturnType<typeof setup>,
  events: readonly GameEvent[],
  game = testGame(),
) {
  s.service.handleCommit("gam_1", game, streamsOf(events));
}

Deno.test("a public event notifies each side with its own text", async () => {
  const s = setup();
  commit(s, [hidingStarted()]);
  await s.service.idle();

  // Hiders: ada's two devices and bo. Seekers: cy and di. Not the spectator.
  assertEquals(
    s.provider.sent.map((p) => p.target.token).sort(),
    [
      "apns-token-ada-ios",
      "fcm-token-bo-and",
      "fcm-token-di-and",
      "apns-token-cy-ios",
      "https://push.example/send/ada-web",
    ].sort(),
  );

  const ada = s.provider.to("ada-ios")[0]!.message;
  assertEquals(ada.title, "Hiding period started");
  assertEquals(
    ada.body,
    "You have 1 hour, 30 minutes to reach your hiding zone.",
  );
  assertEquals(ada.urgency, "high");
  assertEquals(ada.collapseId, "gam_1:run.phase");
  assertEquals(ada.threadId, "gam_1");
  assertEquals(ada.channel, "game");
  assertEquals(ada.ttl?.toString(), "PT10M");
  assertEquals(ada.data, {
    route: "/games/gam_1",
    gameId: "gam_1",
    subject: "run.phase",
    notification: "hiding_period_started_hider",
  });

  const cy = s.provider.to("cy-ios")[0]!.message;
  assertEquals(cy.title, "The hiders are on the move");
  assertEquals(cy.body, "Seeking starts in 1 hour, 30 minutes.");
  assertEquals(cy.urgency, "normal");
  assertEquals(s.provider.to("eve-ios").length, 0);

  assertEquals(
    s.service.outbox.all().map((r) => r.status),
    ["sent", "sent", "sent", "sent", "sent"],
  );
});

Deno.test("the member who caused the event is not notified of it", async () => {
  const s = setup();
  const paused = domainEvent<GameEvent>("GamePaused", {
    pauseId: "p1",
    reason: "safety",
  } as never, { actor: "ada" as never });
  commit(s, [paused]);
  await s.service.idle();
  assertEquals(s.provider.to("ada-ios").length, 0);
  assertEquals(s.provider.to("ada-web").length, 0);
  assertEquals(s.provider.to("bo-and").length, 1);
  assertEquals(
    s.provider.to("bo-and")[0]!.message.body,
    "Paused for safety. Stay where you are.",
  );
});

Deno.test("a time-sensitive push is a normal one on iOS without the permission", async () => {
  const s = setup();
  s.storage.main.prepare(
    "UPDATE devices SET time_sensitive_enabled = 0 WHERE id = 'cy-ios'",
  ).run();
  commit(s, [
    domainEvent<GameEvent>("HidingPeriodEnded", {} as never),
  ]);
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios")[0]!.message.urgency, "normal");
  assertEquals(s.provider.to("di-and")[0]!.message.urgency, "high");
  assertEquals(
    s.provider.to("cy-ios")[0]!.message.title,
    "Seeking has started",
  );
});

Deno.test("text follows the device locale, then the user locale, then en", async () => {
  const de: Record<string, string> = {};
  for (const [key, value] of Object.entries(en)) de[key] = `de: ${value}`;
  const renderer = new PushRenderer(new JsonPushCatalog({ en, de }));
  const s = setup({ renderer });
  s.storage.main.prepare(
    "UPDATE devices SET locale = 'de-CH' WHERE id = 'cy-ios'",
  ).run();
  s.storage.main.prepare("UPDATE users SET locale = 'de' WHERE id = 'usr_di'")
    .run();
  s.storage.main.prepare("UPDATE devices SET locale = 'ja' WHERE id = 'bo-and'")
    .run();
  commit(s, [hidingStarted()]);
  await s.service.idle();
  assert(s.provider.to("cy-ios")[0]!.message.title.startsWith("de: "));
  assert(s.provider.to("di-and")[0]!.message.title.startsWith("de: "));
  // Neither `ja` nor the user's `en` is German.
  assertEquals(
    s.provider.to("bo-and")[0]!.message.title,
    "Hiding period started",
  );
  assertEquals(
    s.service.outbox.all().find((r) => r.deviceId === "cy-ios")!.locale,
    "de",
  );
});

Deno.test("hide details sends the generic text", async () => {
  const s = setup({ hideDetails: (userId) => userId === "usr_cy" });
  commit(s, [hidingStarted()]);
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios")[0]!.message.title, "Check your game");
  assertEquals(
    s.provider.to("cy-ios")[0]!.message.body,
    "Open the app for details.",
  );
  assertEquals(
    s.provider.to("di-and")[0]!.message.title,
    "The hiders are on the move",
  );
});

Deno.test("devices with the app open get no push", async () => {
  const s = setup({ foreground: (deviceId) => deviceId === "ada-ios" });
  commit(s, [hidingStarted()]);
  await s.service.idle();
  assertEquals(s.provider.to("ada-ios").length, 0);
  assertEquals(s.provider.to("ada-web").length, 1);
});

Deno.test("a retryable failure is retried with backoff until it is delivered", async () => {
  const s = setup();
  const fail = { status: "failed", retryable: true } as const;
  const ok = { status: "delivered" } as const;
  // The first two sends fail. Of the two retries, the first fails again.
  s.provider.script = [fail, fail, ok, ok, ok, fail];
  s.service.handleCommit(
    "gam_1",
    testGame(),
    streamsOf([domainEvent<GameEvent>("GameStarted", {
      hidingOrder: [],
      rngSeedCommitment: "x",
      plannedEndAt: null,
    } as never)]),
  );
  await s.service.idle();
  // Five devices got a first attempt; the first two failed.
  assertEquals(s.provider.sent.length, 5);
  assertEquals(s.service.outbox.pending().length, 2);

  await s.scheduler.advanceTo(T0.add({ seconds: 5 }));
  await s.service.idle();
  assertEquals(s.service.outbox.pending().length, 1);
  await s.scheduler.advanceTo(T0.add({ seconds: 20 }));
  await s.service.idle();
  assertEquals(s.service.outbox.pending().length, 0);
  assertEquals(s.provider.sent.length, 8);
  const attempts = s.service.outbox.all().map((r) => r.attempts).sort();
  assertEquals(attempts, [1, 1, 1, 2, 3]);
});

Deno.test("retries stop at not_after and on a non-retryable failure", async () => {
  const s = setup();
  s.provider.script = Array.from({ length: 50 }, () => ({
    status: "failed" as const,
    retryable: true,
  }));
  commit(s, [hidingStarted()]);
  await s.service.idle();
  await s.scheduler.advanceTo(T0.add({ hours: 1 }));
  await s.service.idle();
  const rows = s.service.outbox.all();
  assertEquals(rows.some((r) => r.status === "pending"), false);
  assertEquals(rows.some((r) => r.status === "sent"), false);
  // Backoff 5 s, 15 s, 45 s, then 2 min, for a 10 minute ttl: eight attempts at most.
  assert(rows.every((r) => r.attempts >= 5 && r.attempts <= 8));

  const t = setup();
  t.provider.script = [{ status: "failed", retryable: false }];
  commit(t, [hidingStarted()]);
  await t.service.idle();
  assertEquals(
    t.service.outbox.all().filter((r) => r.status === "failed").length,
    1,
  );
  assertEquals(t.service.outbox.pending().length, 0);
});

Deno.test("a push to a disabled platform is recorded as failed and not retried", async () => {
  const s = setup();
  s.provider.script = [{ status: "disabled" }];
  commit(s, [hidingStarted()]);
  await s.service.idle();
  const failed = s.service.outbox.all().filter((r) => r.status === "failed");
  assertEquals(failed.length, 1);
  assertEquals(failed[0]!.attempts, 1);
  assertEquals(s.service.outbox.pending().length, 0);
});

Deno.test("an unregistered token is removed from the registry", async () => {
  const s = setup();
  s.provider.script = [{ status: "unregistered" }];
  commit(s, [hidingStarted()]);
  await s.service.idle();
  const gone = s.service.outbox.all().find((r) => r.status === "failed")!;
  assertEquals(
    devicesOf(s.storage.main, "usr_" + gone.deviceId.split("-")[0]).some(
      (d) => d.deviceId === gone.deviceId,
    ),
    false,
  );
  const row = s.storage.main.prepare(
    "SELECT push_token, web_push_endpoint FROM devices WHERE id = ?",
  ).get(gone.deviceId) as Record<string, string | null>;
  assertEquals([row.push_token, row.web_push_endpoint], [null, null]);
  // The others keep theirs.
  assertEquals(
    (s.storage.main.prepare(
      "SELECT COUNT(*) AS n FROM devices WHERE push_token IS NOT NULL OR web_push_endpoint IS NOT NULL",
    ).get() as { n: number }).n,
    5,
  );
});

Deno.test("a newer push for the same subject replaces a pending one", async () => {
  const s = setup();
  s.provider.script = Array.from({ length: 5 }, () => ({
    status: "failed" as const,
    retryable: true,
  }));
  commit(s, [domainEvent<GameEvent>("GamePaused", {
    pauseId: "p1",
    reason: "safety",
  } as never)]);
  await s.service.idle();
  assertEquals(s.service.outbox.pending().length, 5);

  commit(s, [domainEvent<GameEvent>("GameResumed", {
    pauseId: "p1",
    via: "approvals",
  } as never, { seq: 2 })]);
  await s.service.idle();
  const rows = s.service.outbox.all();
  assertEquals(rows.filter((r) => r.status === "expired").length, 5);
  assertEquals(rows.filter((r) => r.status === "sent").length, 5);
  assertEquals(
    s.provider.sent.at(-1)!.message.title,
    "Game resumed",
  );
});

Deno.test("resolving a subject stops its retries", async () => {
  const s = setup();
  s.provider.script = Array.from({ length: 5 }, () => ({
    status: "failed" as const,
    retryable: true,
  }));
  commit(s, [hidingStarted()]);
  await s.service.idle();
  s.service.resolveSubject("gam_1", "run.phase");
  const before = s.provider.sent.length;
  await s.scheduler.advanceTo(T0.add({ minutes: 30 }));
  await s.service.idle();
  assertEquals(s.provider.sent.length, before);
  assertEquals(s.service.outbox.pending().length, 0);
});

Deno.test("pending rows are sent again after a restart", async () => {
  const s = setup();
  s.provider.script = Array.from({ length: 5 }, () => ({
    status: "failed" as const,
    retryable: true,
  }));
  commit(s, [hidingStarted()]);
  await s.service.idle();
  s.service.stop();

  const provider = new ScriptedProvider();
  const restarted = new PushService({
    main: s.storage.main,
    ephemeral: s.storage.ephemeral,
    provider,
    clock: s.clock,
    scheduler: s.scheduler,
    userOf,
  });
  restarted.resume();
  await restarted.idle();
  assertEquals(provider.sent.length, 5);
  assertEquals(restarted.outbox.pending().length, 0);

  // Past not_after, a restart drops them instead.
  const late = setup();
  late.provider.script = Array.from({ length: 5 }, () => ({
    status: "failed" as const,
    retryable: true,
  }));
  commit(late, [hidingStarted()]);
  await late.service.idle();
  late.service.stop();
  late.clock.advance(Temporal.Duration.from({ hours: 1 }));
  const second = new ScriptedProvider();
  const later = new PushService({
    main: late.storage.main,
    ephemeral: late.storage.ephemeral,
    provider: second,
    clock: late.clock,
    scheduler: late.scheduler,
    userOf,
  });
  later.resume();
  await later.idle();
  assertEquals(second.sent.length, 0);
  assertEquals(later.outbox.all().every((r) => r.status === "expired"), true);
});

Deno.test("attach follows an actor's commits and reads its current state", async () => {
  const s = setup();
  const listeners: ((c: CommittedStreams) => void)[] = [];
  const source: CommitSource<ReturnType<typeof testGame>> = {
    gameId: "gam_1",
    state: testGame(),
    subscribe(listener) {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
  };
  const detach = s.service.attach(source, (state) => state);
  listeners[0]!(streamsOf([hidingStarted()]));
  await s.service.idle();
  assertEquals(s.provider.sent.length, 5);
  detach();
  assertEquals(listeners.length, 0);
});

Deno.test("a message that can't be rendered is sent as the generic text", async () => {
  const warnings: string[] = [];
  const s = setup({
    logger: new Logger({
      clock: new FakeClock(T0),
      level: "warn",
      sink: (line) => warnings.push(line),
    }),
  });
  // The seekers' text needs `duration`. This event doesn't have one.
  commit(s, [domainEvent<GameEvent>("HidingPeriodStarted", {
    trigger: "auto",
  } as never)]);
  await s.service.idle();
  assertEquals(s.provider.to("cy-ios")[0]!.message.title, "Check your game");
  assert(warnings.some((w) => w.includes("push.render_failed")));
  // No token or text in the log line.
  assert(warnings.every((w) => !w.includes("apns-token")));
});

Deno.test("an operator alert reaches every device of the named users, outside any game", async () => {
  const s = setup();
  // Even a device with the app open: nothing in the app shows the alert.
  const open = setup({ foreground: () => true });
  for (const t of [s, open]) {
    t.service.notifyUsers(["usr_ada", "usr_bo"], {
      id: "bundle_frozen",
      level: "push",
      subject: "bundle_frozen:web-1",
      channel: "game",
      args: { bundleId: "web-1", channel: "production" },
    });
    await t.service.idle();
    assertEquals(
      t.provider.sent.map((p) => p.target.token).sort(),
      [
        "apns-token-ada-ios",
        "fcm-token-bo-and",
        "https://push.example/send/ada-web",
      ].sort(),
    );
  }
  const sent = s.provider.to("bo-and")[0]!.message;
  assertEquals(sent.title, "Rollout frozen");
  assert(sent.body.includes("web-1"));
  assert(sent.body.includes("production"));
  assertEquals(sent.collapseId, "system:bundle_frozen:web-1");
  assertEquals(sent.threadId, undefined);
  assertEquals(sent.data?.["route"], "/profile/admin");
  // Nobody else is told.
  assertEquals(s.provider.to("cy-ios"), []);
});

Deno.test("every notification the policy can produce has catalog text", () => {
  const catalogKeys = new Set(Object.keys(en));
  const declared = Object.values(PUSH_MESSAGES).flat();
  assertEquals(new Set(declared), catalogKeys);
});

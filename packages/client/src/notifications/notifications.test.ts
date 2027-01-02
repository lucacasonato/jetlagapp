import { BRIDGE_VERSION } from "@jetlag/bridge";
import type { BridgeHello, LocalNotification } from "@jetlag/bridge";
import { createNativeBridge } from "@jetlag/bridge";
import { describe, expect, it } from "vitest";
import native from "../../../../messages/en/native.json" with { type: "json" };
import type { KeyValueStorage } from "../live-update/state.ts";
import { createNativePushModule } from "./module.ts";
import type { PushPort, PushPortEvent } from "./port.ts";
import {
  type AnswerDeadline,
  createReminderScheduler,
  planAnswerReminders,
} from "./reminders.ts";
import { tapRoute } from "./route.ts";

const at = (text: string) => Temporal.Instant.from(text);
const DEADLINE = at("2026-12-23T12:00:00Z");

const deadline: AnswerDeadline = {
  gameId: "g1",
  subject: "question.q1",
  deadline: DEADLINE,
  question: "Radar 1 km",
  questionId: "q1",
};

describe("planAnswerReminders", () => {
  it("plans T-2 min, T-30 s, T+0, then every 2 min", () => {
    const plan = planAnswerReminders(deadline, at("2026-12-23T11:50:00Z"));
    expect(plan.slice(0, 5).map((n) => [n.fireAt, n.messageKey])).toEqual([
      ["2026-12-23T11:58:00.000Z", "native.reminder.answer.twoMinutes"],
      ["2026-12-23T11:59:30.000Z", "native.reminder.answer.thirtySeconds"],
      ["2026-12-23T12:00:00.000Z", "native.reminder.answer.overdue"],
      ["2026-12-23T12:02:00.000Z", "native.reminder.answer.stillOverdue"],
      ["2026-12-23T12:04:00.000Z", "native.reminder.answer.stillOverdue"],
    ]);
    expect(plan.at(-1)?.fireAt).toBe("2026-12-23T12:30:00.000Z");
  });

  it("gives every reminder a distinct id and one collapse id", () => {
    const plan = planAnswerReminders(deadline, at("2026-12-23T11:50:00Z"));
    expect(new Set(plan.map((n) => n.id)).size).toBe(plan.length);
    expect(new Set(plan.map((n) => n.collapseId))).toEqual(
      new Set(["g1:question.q1"]),
    );
    expect(plan[0]).toMatchObject({
      args: { question: "Radar 1 km" },
      category: "deadline",
      threadId: "g1",
    });
  });

  it("opens the question on a tap, or the questions tab without one", () => {
    const now = at("2026-12-23T11:50:00Z");
    for (const n of planAnswerReminders(deadline, now)) {
      expect(n.route).toBe("/games/g1/questions/q1");
    }
    const { questionId: _, ...unknown } = deadline;
    for (const n of planAnswerReminders(unknown, now)) {
      expect(n.route).toBe("/games/g1/questions");
    }
  });

  it("leaves out reminders that are already in the past", () => {
    const plan = planAnswerReminders(deadline, at("2026-12-23T11:59:45Z"));
    expect(plan[0]?.messageKey).toBe("native.reminder.answer.overdue");
    const late = planAnswerReminders(deadline, at("2026-12-23T12:05:00Z"));
    expect(late[0]?.fireAt).toBe("2026-12-23T12:06:00.000Z");
    expect(
      planAnswerReminders(deadline, at("2026-12-23T13:00:00Z")),
    ).toEqual([]);
  });
});

describe("native strings", () => {
  it("has a title and body for every reminder message key", () => {
    const strings: Record<string, string> = native;
    const plan = planAnswerReminders(deadline, at("2026-12-23T11:00:00Z"));
    const keys = new Set(plan.map((n) => n.messageKey));
    expect(keys.size).toBe(4);
    for (const key of keys) {
      expect(strings[`${key}.title`], key).toBeTypeOf("string");
      expect(strings[`${key}.body`], key).toContain("{$question}");
    }
  });
});

function fakePush() {
  const calls: string[] = [];
  const scheduled = new Map<string, LocalNotification>();
  return {
    calls,
    scheduled,
    push: {
      scheduleLocal(notifications: LocalNotification[]) {
        calls.push(`schedule ${notifications.length}`);
        for (const n of notifications) scheduled.set(n.id, n);
        return Promise.resolve();
      },
      cancelLocal(ids: string[]) {
        calls.push(`cancel ${ids.length}`);
        for (const id of ids) scheduled.delete(id);
        return Promise.resolve();
      },
    },
  };
}

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
}

describe("createReminderScheduler", () => {
  const clock = { now: () => at("2026-12-23T11:50:00Z") };

  it("schedules new deadlines once", async () => {
    const { push, calls } = fakePush();
    const scheduler = createReminderScheduler({ push, clock });
    await scheduler.sync([deadline]);
    await scheduler.sync([deadline]);
    expect(calls).toEqual(["schedule 18"]);
  });

  it("replaces the schedule when the deadline moves", async () => {
    const { push, calls, scheduled } = fakePush();
    const scheduler = createReminderScheduler({ push, clock });
    await scheduler.sync([deadline]);
    await scheduler.sync([
      { ...deadline, deadline: at("2026-12-23T12:10:00Z") },
    ]);
    expect(calls).toEqual(["schedule 18", "schedule 18"]);
    // Nothing of the old schedule is left, nothing is duplicated.
    const fires = [...scheduled.values()].map((n) => n.fireAt).sort();
    expect(fires[0]).toBe("2026-12-23T12:08:00.000Z");
    expect(scheduled.size).toBe(18);
  });

  it("cancels the reminders of a deadline that is gone", async () => {
    const { push, scheduled } = fakePush();
    const scheduler = createReminderScheduler({ push, clock });
    await scheduler.sync([deadline]);
    await scheduler.sync([]);
    expect(scheduled.size).toBe(0);
  });

  it("remembers the schedule across app starts", async () => {
    const storage = new MemoryStorage();
    const first = fakePush();
    await createReminderScheduler({ push: first.push, clock, storage }).sync([
      deadline,
    ]);
    const second = fakePush();
    const restarted = createReminderScheduler({
      push: second.push,
      clock,
      storage,
    });
    await restarted.sync([deadline]);
    expect(second.calls).toEqual([]);
    await restarted.sync([]);
    expect(second.calls).toEqual(["cancel 18"]);
  });
});

describe("tapRoute", () => {
  it("returns the route of the payload", () => {
    expect(tapRoute({ data: { route: "/games/g1" } })).toBe("/games/g1");
  });

  it("ignores anything that isn't a path inside the app", () => {
    for (const route of ["https://evil.example", "//evil.example", "g1", ""]) {
      expect(tapRoute({ data: { route } })).toBeNull();
    }
    expect(tapRoute({ data: {} })).toBeNull();
  });
});

const hello: BridgeHello = {
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "android",
  osVersion: "16",
  locale: "en",
  capabilities: ["push.register.v1", "push.local.v1", "push.events.v1"],
};

function fakePort() {
  const listeners = new Map<PushPortEvent, (payload: unknown) => void>();
  const removed: PushPortEvent[] = [];
  const port: PushPort = {
    register: () =>
      Promise.resolve({
        provider: "fcm",
        token: "t",
        environment: "sandbox",
      }),
    permissionStatus: () =>
      Promise.resolve({ authorization: "granted", timeSensitive: false }),
    scheduleLocal: () => Promise.resolve(),
    cancelLocal: () => Promise.resolve(),
    addListener: (event, callback) => {
      listeners.set(event, callback);
      return Promise.resolve({
        remove: () => {
          removed.push(event);
          return Promise.resolve();
        },
      });
    },
  };
  return { port, listeners, removed };
}

describe("createNativePushModule", () => {
  it("serves register, permission and tap events from the plugin", async () => {
    const { port, listeners, removed } = fakePort();
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
      modules: [createNativePushModule({ port })],
    });
    expect(await bridge.push.register()).toEqual({
      provider: "fcm",
      token: "t",
      environment: "sandbox",
    });
    expect((await bridge.push.permissionStatus()).authorization).toBe(
      "granted",
    );

    const taps: unknown[] = [];
    const handle = bridge.push.addListener("tap", (tap) => taps.push(tap));
    listeners.get("tap")?.({
      id: "n1",
      category: null,
      threadId: "g1",
      data: { route: "/games/g1" },
    });
    // A payload that breaks the schema is dropped.
    listeners.get("tap")?.({ nope: true });
    expect(taps).toHaveLength(1);
    handle.remove();
    await Promise.resolve();
    expect(removed).toEqual(["tap"]);
  });

  it("reads the permission from the plugin on every call, so a change in the system settings shows", async () => {
    const { port } = fakePort();
    const answers = ["notDetermined", "denied", "granted"] as const;
    let calls = 0;
    port.permissionStatus = () =>
      Promise.resolve({
        authorization: answers[calls++]!,
        timeSensitive: false,
      });
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
      modules: [createNativePushModule({ port })],
    });
    expect((await bridge.push.permissionStatus()).authorization).toBe(
      "notDetermined",
    );
    expect((await bridge.push.permissionStatus()).authorization).toBe("denied");
    expect((await bridge.push.permissionStatus()).authorization).toBe(
      "granted",
    );
    expect(calls).toBe(3);
  });

  it("turns a refusal into a permissionDenied error", async () => {
    const { port } = fakePort();
    port.register = () =>
      Promise.reject({
        code: "permissionDenied",
        message: "notification permission not granted",
      });
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
      modules: [createNativePushModule({ port })],
    });
    await expect(bridge.push.register()).rejects.toMatchObject({
      code: "permissionDenied",
    });
  });

  it("rejects a registration the shell got wrong", async () => {
    const { port } = fakePort();
    port.register = () => Promise.resolve({ provider: "apns" });
    const bridge = await createNativeBridge({
      plugin: { hello: () => Promise.resolve(hello) },
      modules: [createNativePushModule({ port })],
    });
    await expect(bridge.push.register()).rejects.toThrow("invalid");
  });
});

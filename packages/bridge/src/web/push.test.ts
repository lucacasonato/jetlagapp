import { expect, test, vi } from "vitest";
import type {
  PushSubscriptionLike,
  ServiceWorkerRegistrationLike,
} from "./env.ts";
import { createWebBridge } from "./index.ts";
import { decodeBase64Url } from "./push.ts";
import { fakeEnv, realAtob } from "./test-env.ts";

// "AQID_-4" is bytes 01 02 03 ff ee in base64url.
const VAPID = "AQID_-4";

function setup(options: {
  permission?: string;
  existing?: PushSubscriptionLike | null;
  subscription?: PushSubscriptionLike;
} = {}) {
  const subscribe = vi.fn((
    _o: { userVisibleOnly: boolean; applicationServerKey: Uint8Array },
  ) =>
    Promise.resolve(
      options.subscription ?? {
        toJSON: () => ({
          endpoint: "https://push.example/abc",
          keys: { p256dh: "pk", auth: "ak" },
        }),
      },
    )
  );
  const registration: ServiceWorkerRegistrationLike = {
    pushManager: {
      getSubscription: () => Promise.resolve(options.existing ?? null),
      subscribe,
    },
  };
  const notification = {
    permission: options.permission ?? "default",
    requestPermission: vi.fn(() => {
      notification.permission = "granted";
      return Promise.resolve("granted");
    }),
  };
  const env = fakeEnv({
    Notification: notification,
    atob: realAtob,
  }, { serviceWorker: { ready: Promise.resolve(registration) } });
  return { env, subscribe, notification };
}

test("decodeBase64Url decodes unpadded base64url", () => {
  expect([...decodeBase64Url(VAPID, realAtob)]).toEqual([
    1,
    2,
    3,
    0xff,
    0xee,
  ]);
});

test("without Notification there is no push at all", async () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  expect(bridge.capabilities.has("push.permission.v1")).toBe(false);
  await expect(bridge.push.register()).rejects.toMatchObject({
    code: "unsupported",
  });
});

test("permissionStatus maps Notification.permission", async () => {
  for (
    const [permission, authorization] of [
      ["default", "notDetermined"],
      ["granted", "granted"],
      ["denied", "denied"],
    ] as const
  ) {
    const { env } = setup({ permission });
    const bridge = createWebBridge({ env });
    expect(await bridge.push.permissionStatus()).toEqual({
      authorization,
      timeSensitive: false,
    });
  }
});

test("register needs a VAPID key", async () => {
  const { env } = setup();
  const bridge = createWebBridge({ env });
  expect(bridge.capabilities.has("push.permission.v1")).toBe(true);
  expect(bridge.capabilities.has("push.register.v1")).toBe(false);
  await expect(bridge.push.register()).rejects.toMatchObject({
    code: "unsupported",
    capability: "push.register.v1",
  });
});

test("register asks for permission, subscribes and returns the subscription", async () => {
  const { env, subscribe, notification } = setup();
  const bridge = createWebBridge({ env, push: { vapidPublicKey: VAPID } });
  expect(bridge.capabilities.has("push.register.v1")).toBe(true);

  expect(await bridge.push.register()).toEqual({
    provider: "webpush",
    endpoint: "https://push.example/abc",
    keys: { p256dh: "pk", auth: "ak" },
  });
  expect(notification.requestPermission).toHaveBeenCalledOnce();
  const args = subscribe.mock.calls[0]![0];
  expect(args.userVisibleOnly).toBe(true);
  expect([...args.applicationServerKey]).toEqual([1, 2, 3, 0xff, 0xee]);
});

test("register reuses an existing subscription and never prompts when granted", async () => {
  const existing = {
    toJSON: () => ({
      endpoint: "https://push.example/old",
      keys: { p256dh: "p", auth: "a" },
      expirationTime: 1_800_000_000_000,
    }),
  };
  const { env, subscribe, notification } = setup({
    permission: "granted",
    existing,
  });
  const bridge = createWebBridge({ env, push: { vapidPublicKey: VAPID } });
  const registration = await bridge.push.register();
  expect(registration).toEqual({
    provider: "webpush",
    endpoint: "https://push.example/old",
    keys: { p256dh: "p", auth: "a" },
  });
  expect(subscribe).not.toHaveBeenCalled();
  expect(notification.requestPermission).not.toHaveBeenCalled();
});

test("register fails with permissionDenied", async () => {
  const { env, subscribe } = setup({ permission: "denied" });
  const bridge = createWebBridge({ env, push: { vapidPublicKey: VAPID } });
  await expect(bridge.push.register()).rejects.toMatchObject({
    code: "permissionDenied",
  });
  expect(subscribe).not.toHaveBeenCalled();
});

test("register rejects a subscription without keys", async () => {
  const { env } = setup({
    subscription: { toJSON: () => ({ endpoint: "https://push.example/x" }) },
  });
  const bridge = createWebBridge({ env, push: { vapidPublicKey: VAPID } });
  await expect(bridge.push.register()).rejects.toMatchObject({
    code: "failed",
  });
});

test("local scheduling and push events are not available on the web yet", async () => {
  const { env } = setup();
  const bridge = createWebBridge({ env, push: { vapidPublicKey: VAPID } });
  await expect(bridge.push.scheduleLocal([])).rejects.toMatchObject({
    code: "unsupported",
    capability: "push.local.v1",
  });
  expect(() => bridge.push.addListener("tap", () => {})).toThrow(
    /not supported/,
  );
});

// `/v1/me/notifications`, through the whole HTTP stack (03 §2.5 P4).
import { assertEquals } from "@std/assert";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
  type Problem,
} from "@jetlag/api";
import { createApp } from "../server.ts";
import { createTestAuth, signIn } from "../auth/testing.ts";
import { notificationApi } from "./api.ts";
import { NotificationSettingsStore } from "./settings.ts";

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

function setup() {
  const t = createTestAuth();
  const store = new NotificationSettingsStore(t.storage.main);
  let tests = 0;
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: {
      clock: t.clock,
      notifications: notificationApi(store, {
        sendTest: () => ++tests,
      }),
    },
  });
  const call = (
    method: string,
    path: string,
    token?: string,
    body?: unknown,
  ) => {
    const headers = new Headers();
    if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
    if (method !== "GET") headers.set("idempotency-key", key());
    if (body !== undefined) headers.set("content-type", "application/json");
    return app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  };
  return { t, call };
}

Deno.test("the settings start as the defaults, are replaced and read back", async () => {
  const { t, call } = setup();
  const ada = await signIn(t);
  const bo = await signIn(t, { displayName: "Bo" });

  const first = await call("GET", "/v1/me/notifications", ada.accessToken);
  assertEquals(first.status, 200);
  assertEquals(await first.json(), DEFAULT_NOTIFICATION_SETTINGS);

  const mine: NotificationSettings = {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    master: false,
    hideDetails: true,
    categories: { ...DEFAULT_NOTIFICATION_SETTINGS.categories, chat: false },
    quietHours: {
      enabled: true,
      from: "23:00",
      to: "07:30",
      timeZone: "Europe/Zurich",
    },
  };
  const saved = await call(
    "PUT",
    "/v1/me/notifications",
    ada.accessToken,
    mine,
  );
  assertEquals(saved.status, 200);
  assertEquals(await saved.json(), mine);
  assertEquals(
    await (await call("GET", "/v1/me/notifications", ada.accessToken)).json(),
    mine,
  );
  // Another account keeps its own.
  assertEquals(
    await (await call("GET", "/v1/me/notifications", bo.accessToken)).json(),
    DEFAULT_NOTIFICATION_SETTINGS,
  );
});

Deno.test("settings that do not fit the schema are refused", async () => {
  const { t, call } = setup();
  const ada = await signIn(t);
  for (
    const body of [
      { ...DEFAULT_NOTIFICATION_SETTINGS, master: "yes" },
      {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        quietHours: {
          ...DEFAULT_NOTIFICATION_SETTINGS.quietHours,
          from: "25:00",
        },
      },
      // The required categories have no switch.
      {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        categories: {
          ...DEFAULT_NOTIFICATION_SETTINGS.categories,
          questions: false,
        },
      },
    ]
  ) {
    const res = await call(
      "PUT",
      "/v1/me/notifications",
      ada.accessToken,
      body,
    );
    assertEquals(res.status, 422);
    assertEquals(((await res.json()) as Problem).code, "request.invalid");
  }
  assertEquals(
    await (await call("GET", "/v1/me/notifications", ada.accessToken)).json(),
    DEFAULT_NOTIFICATION_SETTINGS,
  );
});

Deno.test("the routes need a signed-in user, and the test says how many devices", async () => {
  const { t, call } = setup();
  const ada = await signIn(t);
  assertEquals((await call("GET", "/v1/me/notifications")).status, 401);
  assertEquals(
    (await call(
      "PUT",
      "/v1/me/notifications",
      undefined,
      DEFAULT_NOTIFICATION_SETTINGS,
    ))
      .status,
    401,
  );
  const test = await call("POST", "/v1/me/notifications/test", ada.accessToken);
  assertEquals(test.status, 200);
  assertEquals(await test.json(), { devices: 1 });
});

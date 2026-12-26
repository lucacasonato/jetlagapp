// The account and session routes, through the whole HTTP stack.
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Problem } from "@jetlag/api";
import { base64urlEncode } from "../drivers/push-crypto.ts";
import { createApp } from "../server.ts";
import { REFRESH_GRACE } from "./sessions.ts";
import { createTestAuth, signIn, type TestAuth } from "./testing.ts";

/** Just past the grace for a rotated refresh token. */
const PAST_GRACE = REFRESH_GRACE.add({ seconds: 1 });

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

function setup() {
  const t = createTestAuth();
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock },
  });
  async function call(
    method: string,
    path: string,
    options: { token?: string; body?: unknown; key?: string | null } = {},
  ) {
    const headers = new Headers();
    if (options.token !== undefined) {
      headers.set("authorization", `Bearer ${options.token}`);
    }
    if (method !== "GET" && options.key !== null) {
      headers.set("idempotency-key", options.key ?? key());
    }
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
    }
    const response = await app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
      }),
    );
    return response;
  }
  return { t, app, call };
}

async function problemOf(response: Response): Promise<Problem> {
  assertEquals(
    response.headers.get("content-type"),
    "application/problem+json",
  );
  return await response.json() as Problem;
}

Deno.test("GET /v1/me needs a valid access token", async () => {
  const { t, call } = setup();
  const s = await signIn(t, { displayName: "Ada" });
  assertEquals(
    (await problemOf(await call("GET", "/v1/me"))).code,
    "auth.unauthenticated",
  );
  const bad = await call("GET", "/v1/me", { token: s.refreshToken });
  assertEquals((await problemOf(bad)).code, "auth.unauthenticated");

  const res = await call("GET", "/v1/me", { token: s.accessToken });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    userId: s.userId,
    displayName: "Ada",
    avatarMediaId: null,
    locale: "en",
    defaultUnits: "metric",
    emailVerified: true,
    email: null,
    createdAt: "2026-12-23T10:00:00.000Z",
  });
});

Deno.test("a user whose email is not verified cannot use the profile routes", async () => {
  const { t, call } = setup();
  const s = await signIn(t, { verified: false });
  const res = await call("GET", "/v1/me", { token: s.accessToken });
  assertEquals(res.status, 403);
  assertEquals((await problemOf(res)).code, "auth.email_unverified");
});

Deno.test("the profile shows the verified primary email", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  t.storage.main.prepare(
    `INSERT INTO user_contacts (id, user_id, kind, value_normalized, verified_at, is_primary)
     VALUES ('con_1', ?, 'email', 'ada@example.com', '2026-12-23T10:00:00.000Z', 1)`,
  ).run(s.userId);
  const body = await (await call("GET", "/v1/me", { token: s.accessToken }))
    .json();
  assertEquals(body.email, "ada@example.com");
});

Deno.test("PATCH /v1/me changes the profile and checks values", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const res = await call("PATCH", "/v1/me", {
    token: s.accessToken,
    body: {
      displayName: "  Grace  ",
      avatarMediaId: "med_abc123",
      locale: "de-CH",
      defaultUnits: "imperial",
    },
  });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.displayName, "Grace");
  assertEquals(body.avatarMediaId, "med_abc123");
  assertEquals(body.locale, "de-CH");
  assertEquals(body.defaultUnits, "imperial");

  // Removing the avatar is an explicit null. Leaving it out keeps it.
  const kept = await call("PATCH", "/v1/me", {
    token: s.accessToken,
    body: { displayName: "Grace H" },
  });
  assertEquals((await kept.json()).avatarMediaId, "med_abc123");
  const cleared = await call("PATCH", "/v1/me", {
    token: s.accessToken,
    body: { avatarMediaId: null },
  });
  assertEquals((await cleared.json()).avatarMediaId, null);

  for (
    const bad of [
      { displayName: "   " },
      { displayName: "x".repeat(51) },
      { displayName: "a\u0000b" },
      { locale: "not a locale" },
      { defaultUnits: "furlongs" },
      { avatarMediaId: "../etc/passwd" },
      { isAdmin: true },
    ]
  ) {
    const res = await call("PATCH", "/v1/me", {
      token: s.accessToken,
      body: bad,
    });
    assertEquals(res.status, 422, JSON.stringify(bad));
    assertEquals((await problemOf(res)).code, "request.invalid");
  }
  // Nothing from the failed requests got through.
  const final = await (await call("GET", "/v1/me", { token: s.accessToken }))
    .json();
  assertEquals(final.displayName, "Grace H");
});

Deno.test("refresh answers a new pair and the old one stops working", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  t.clock.advance(Temporal.Duration.from({ minutes: 20 }));

  const k = key();
  const res = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: s.refreshToken },
    key: k,
  });
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  const next = await res.json();
  assertEquals(next.userId, s.userId);
  assertEquals(next.deviceId, s.deviceId);
  assertEquals(next.accessExpiresAt, "2026-12-23T10:35:00.000Z");
  assertEquals(next.refreshExpiresAt, "2027-02-21T10:20:00.000Z");
  assertEquals(
    (await call("GET", "/v1/me", { token: next.accessToken })).status,
    200,
  );

  // The old token with another key is a reuse once the grace has passed:
  // 401, and the session is gone.
  t.clock.advance(PAST_GRACE);
  const replay = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: s.refreshToken },
    key: key(),
  });
  assertEquals(replay.status, 401);
  assertEquals((await problemOf(replay)).code, "auth.refresh_invalid");
  assertEquals(
    (await call("GET", "/v1/me", { token: next.accessToken })).status,
    401,
  );
  const after = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: next.refreshToken },
  });
  assertEquals(after.status, 401);
});

Deno.test("refresh answers the same for tokens that never existed", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const answers = [];
  for (
    const refreshToken of [
      "nonsense",
      `jlrt.${s.sessionId}.${"A".repeat(43)}`,
      `jlrt.ses_${"B".repeat(22)}.${"A".repeat(43)}`,
    ]
  ) {
    const res = await call("POST", "/v1/auth/refresh", {
      body: { refreshToken },
      key: key(),
    });
    answers.push([res.status, (await problemOf(res)).code]);
  }
  assertEquals(answers, Array(3).fill([401, "auth.refresh_invalid"]));
});

Deno.test("refresh and logout need an idempotency key", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  for (const path of ["/v1/auth/refresh", "/v1/auth/logout"]) {
    const missing = await call("POST", path, {
      body: { refreshToken: s.refreshToken },
      key: null,
    });
    assertEquals(missing.status, 400, path);
    assertEquals((await problemOf(missing)).code, "idempotency.key_missing");
    const bad = await call("POST", path, {
      body: { refreshToken: s.refreshToken },
      key: "not-a-uuid",
    });
    assertEquals((await problemOf(bad)).code, "idempotency.key_invalid");
  }
  // Nothing happened to the session.
  assertEquals(
    (await call("GET", "/v1/me", { token: s.accessToken })).status,
    200,
  );
});

Deno.test("a retry with the same key gets the same tokens", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const k = key();
  const refresh = (k2: string) =>
    call("POST", "/v1/auth/refresh", {
      body: { refreshToken: s.refreshToken },
      key: k2,
    });
  const first = await refresh(k);
  assertEquals(first.status, 200);
  const tokens = await first.json();
  // The response was lost. The client sends the request again.
  t.clock.advance(Temporal.Duration.from({ seconds: 90 }));
  const again = await refresh(k);
  assertEquals(again.status, 200);
  assertEquals(again.headers.get("cache-control"), "no-store");
  assertEquals(await again.json(), tokens);
  // And it is still one rotation: the new token works, once.
  assertEquals(
    (await call("GET", "/v1/me", { token: tokens.accessToken })).status,
    200,
  );
});

Deno.test("a cancelled refresh is answered again with the same tokens, once", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const first = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: s.refreshToken },
  });
  assertEquals(first.status, 200);
  const tokens = await first.json();
  // The client never saw that answer. Its next try has a new key.
  t.clock.advance(Temporal.Duration.from({ seconds: 4 }));
  const again = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: s.refreshToken },
  });
  assertEquals(again.status, 200);
  assertEquals(await again.json(), tokens);
  // A third try is reuse.
  const third = await call("POST", "/v1/auth/refresh", {
    body: { refreshToken: s.refreshToken },
  });
  assertEquals(third.status, 401);
  assertEquals(
    (await call("GET", "/v1/me", { token: tokens.accessToken })).status,
    401,
  );
});

Deno.test("the same key after the window, or another key, is a reuse", async () => {
  const { t, call } = setup();
  const late = await signIn(t);
  const k = key();
  const body = { refreshToken: late.refreshToken };
  const first = await (await call("POST", "/v1/auth/refresh", { body, key: k }))
    .json();
  t.clock.advance(Temporal.Duration.from({ minutes: 2 }));
  const res = await call("POST", "/v1/auth/refresh", { body, key: k });
  assertEquals(res.status, 401);
  assertEquals(
    (await call("GET", "/v1/me", { token: first.accessToken })).status,
    401,
  );

  const other = await signIn(t);
  const body2 = { refreshToken: other.refreshToken };
  const second = await (await call("POST", "/v1/auth/refresh", {
    body: body2,
    key: key(),
  })).json();
  t.clock.advance(PAST_GRACE);
  const res2 = await call("POST", "/v1/auth/refresh", {
    body: body2,
    key: key(),
  });
  assertEquals(res2.status, 401);
  assertEquals(
    (await call("GET", "/v1/me", { token: second.accessToken })).status,
    401,
  );
});

Deno.test("concurrent duplicates with the same key rotate once", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const k = key();
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      call("POST", "/v1/auth/refresh", {
        body: { refreshToken: s.refreshToken },
        key: k,
      })),
  );
  const bodies = await Promise.all(results.map((r) => r.json()));
  for (const r of results) assertEquals(r.status, 200);
  for (const b of bodies) assertEquals(b, bodies[0]);
  const rotations = t.storage.main.prepare(
    "SELECT count(*) AS n FROM session_refresh_history WHERE session_id = ?",
  ).get(s.sessionId) as { n: number };
  assertEquals(rotations.n, 1);
});

Deno.test("logout ends the session and tells nothing about the token", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const bogus = await call("POST", "/v1/auth/logout", {
    body: { refreshToken: "nonsense" },
  });
  assertEquals(bogus.status, 200);
  assertEquals(bogus.headers.get("cache-control"), "no-store");
  assertEquals(
    (await call("GET", "/v1/me", { token: s.accessToken })).status,
    200,
  );
  const res = await call("POST", "/v1/auth/logout", {
    body: { refreshToken: s.refreshToken },
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {});
  assertEquals(
    (await call("GET", "/v1/me", { token: s.accessToken })).status,
    401,
  );
});

async function twoDevices(t: TestAuth) {
  const phone = await signIn(t, { device: { nativeBuild: "2026.12.3" } });
  const web = await t.auth.sessions.createSession(phone.userId, {
    platform: "web",
  });
  return { phone, web };
}

Deno.test("GET /v1/me/devices lists the devices and marks the current one", async () => {
  const { t, call } = setup();
  const { phone, web } = await twoDevices(t);
  const res = await call("GET", "/v1/me/devices", { token: phone.accessToken });
  assertEquals(res.status, 200);
  const page = await res.json();
  assertEquals(page.nextCursor, null);
  assertEquals(
    page.items.map((
      d: { deviceId: string; current: boolean },
    ) => [d.deviceId, d.current]).toSorted(),
    [[phone.deviceId, true], [web.deviceId, false]].toSorted(),
  );
  const mine = page.items.find((d: { deviceId: string }) =>
    d.deviceId === phone.deviceId
  );
  assertEquals(mine, {
    deviceId: phone.deviceId,
    platform: "ios",
    nativeBuild: "2026.12.3",
    signedInAt: "2026-12-23T10:00:00.000Z",
    lastSeenAt: "2026-12-23T10:00:00.000Z",
    pushRegistered: false,
    current: true,
  });

  const paged = await call("GET", "/v1/me/devices?limit=1", {
    token: phone.accessToken,
  });
  const first = await paged.json();
  assertEquals(first.items.length, 1);
  assert(first.nextCursor !== null);
});

Deno.test("DELETE /v1/me/devices/{id} signs the device out at once", async () => {
  const { t, call } = setup();
  const { phone, web } = await twoDevices(t);
  const stranger = await signIn(t);

  // Someone else's device, and one that does not exist, look the same.
  for (const id of [stranger.deviceId, "dev_missing"]) {
    const res = await call("DELETE", `/v1/me/devices/${id}`, {
      token: phone.accessToken,
    });
    assertEquals(res.status, 404);
    assertEquals((await problemOf(res)).code, "device.not_found");
  }
  assertEquals(
    (await call("GET", "/v1/me", { token: stranger.accessToken })).status,
    200,
  );

  const res = await call("DELETE", `/v1/me/devices/${web.deviceId}`, {
    token: phone.accessToken,
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { deviceId: web.deviceId });
  // No time has passed, and the web session is already refused.
  assertEquals(
    (await call("GET", "/v1/me", { token: web.accessToken })).status,
    401,
  );
  assertEquals(
    (await call("POST", "/v1/auth/refresh", {
      body: { refreshToken: web.refreshToken },
    })).status,
    401,
  );
  assertEquals(
    (await call("GET", "/v1/me", { token: phone.accessToken })).status,
    200,
  );
  const again = await call("DELETE", `/v1/me/devices/${web.deviceId}`, {
    token: phone.accessToken,
  });
  assertEquals(again.status, 404);
});

const APNS = {
  provider: "apns",
  token: "apns-token-1234567890",
  environment: "sandbox",
  bundleId: "app.jetlag",
  timeSensitiveEnabled: true,
  locale: "de-CH",
};

Deno.test("PUT /v1/me/devices/{id}/push registers the token of this device", async () => {
  const { t, call } = setup();
  const { phone, web } = await twoDevices(t);
  const res = await call("PUT", `/v1/me/devices/${phone.deviceId}/push`, {
    token: phone.accessToken,
    body: APNS,
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { deviceId: phone.deviceId });
  const row = t.storage.main.prepare(
    "SELECT push_provider, push_token, push_env, locale, time_sensitive_enabled FROM devices WHERE id = ?",
  ).get(phone.deviceId);
  assertEquals({ ...row }, {
    push_provider: "apns",
    push_token: APNS.token,
    push_env: "sandbox",
    locale: "de-CH",
    time_sensitive_enabled: 1,
  });
  const list = await (await call("GET", "/v1/me/devices", {
    token: phone.accessToken,
  })).json();
  assertEquals(
    list.items.find((d: { deviceId: string }) => d.deviceId === phone.deviceId)
      .pushRegistered,
    true,
  );

  // Another device of the same user, a missing one, a wrong provider.
  const other = await call("PUT", `/v1/me/devices/${web.deviceId}/push`, {
    token: phone.accessToken,
    body: APNS,
  });
  assertEquals(other.status, 404);
  assertEquals((await problemOf(other)).code, "device.not_found");
  const mismatch = await call("PUT", `/v1/me/devices/${phone.deviceId}/push`, {
    token: phone.accessToken,
    body: { provider: "fcm", token: "fcm-token-1234567890", bundleId: "x" },
  });
  assertEquals(mismatch.status, 422);
  assertEquals((await problemOf(mismatch)).code, "push.invalid_registration");
  const invalid = await call("PUT", `/v1/me/devices/${phone.deviceId}/push`, {
    token: phone.accessToken,
    body: { provider: "apns", token: "short" },
  });
  assertEquals(invalid.status, 422);
  assertEquals((await problemOf(invalid)).code, "request.invalid");
});

Deno.test("push registration of a web device", async () => {
  const { t, call } = setup();
  const s = await signIn(t, { device: { platform: "web" } });
  const res = await call("PUT", `/v1/me/devices/${s.deviceId}/push`, {
    token: s.accessToken,
    body: {
      provider: "webpush",
      endpoint: "https://push.example.test/send/abc",
      keys: {
        p256dh: base64urlEncode(new Uint8Array(65).fill(4)),
        auth: base64urlEncode(new Uint8Array(16).fill(7)),
      },
    },
  });
  assertEquals(res.status, 200);
  const row = t.storage.main.prepare(
    "SELECT web_push_endpoint FROM devices WHERE id = ?",
  ).get(s.deviceId) as { web_push_endpoint: string };
  assertEquals(row.web_push_endpoint, "https://push.example.test/send/abc");

  const http = await call("PUT", `/v1/me/devices/${s.deviceId}/push`, {
    token: s.accessToken,
    body: {
      provider: "webpush",
      endpoint: "http://push.example.test/send/abc",
      keys: { p256dh: "B".repeat(87), auth: "C".repeat(22) },
    },
  });
  assertEquals(http.status, 422);
});

Deno.test("revoking the device clears its push token", async () => {
  const { t, call } = setup();
  const { phone, web } = await twoDevices(t);
  await call("PUT", `/v1/me/devices/${phone.deviceId}/push`, {
    token: phone.accessToken,
    body: APNS,
  });
  const res = await call("DELETE", `/v1/me/devices/${phone.deviceId}`, {
    token: web.accessToken,
  });
  assertEquals(res.status, 200);
  const row = t.storage.main.prepare(
    "SELECT push_token FROM devices WHERE id = ?",
  ).get(phone.deviceId) as { push_token: string | null };
  assertEquals(row.push_token, null);
});

Deno.test("account routes answer 503 when the server has no accounts", async () => {
  const t = createTestAuth();
  const app = createApp({ logger: t.logger, api: { clock: t.clock } });
  const res = await app.handler(
    new Request("http://localhost/v1/auth/refresh", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": key(),
      },
      body: JSON.stringify({ refreshToken: "x" }),
    }),
  );
  assertEquals(res.status, 503);
});

Deno.test("requests never put tokens into logs or problems", async () => {
  const { t, call } = setup();
  const s = await signIn(t);
  const responses = [
    await call("POST", "/v1/auth/refresh", {
      body: { refreshToken: s.refreshToken },
    }),
    await call("POST", "/v1/auth/refresh", {
      body: { refreshToken: s.refreshToken },
    }),
    await call("GET", "/v1/me", { token: s.accessToken }),
    await call("POST", "/v1/auth/refresh", { body: { refreshToken: 12 } }),
  ];
  const errors = await Promise.all(
    responses.filter((r) => r.status >= 400).map((r) => r.text()),
  );
  const text = errors.join("\n") + t.logs.join("\n");
  assertFalse(text.includes(s.refreshToken));
  assertFalse(text.includes(s.accessToken));
  assertFalse(text.includes("droppedFields"));
  assert(t.logs.some((l) => l.includes("http.request")));
});

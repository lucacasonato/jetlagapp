import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { listRoutes, MissingPolicyError, type Problem } from "@jetlag/api";
import { os } from "@orpc/server";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { createApiHandler, isApiPath } from "./handler.ts";
import { fieldErrorFromIssue } from "./problems.ts";
import { PolicyConfigError } from "./policy.ts";
import {
  createHarness,
  createTestRouter,
  memoryErrorTelemetry,
  testContract,
  verifiedUser,
} from "./testing.ts";
import { type Principal, unlimitedRateLimiter } from "./context.ts";
import { MemoryIdempotencyStore } from "./idempotency.ts";

const key = (n: number) =>
  `01924f4e-0000-7000-8000-${String(n).padStart(12, "0")}`;

async function problemOf(res: Response): Promise<Problem> {
  assertEquals(res.headers.get("content-type"), "application/problem+json");
  return await res.json() as Problem;
}

const THING = { name: "a", at: "2026-12-23T10:00:00.123Z", within: "PT90M" };

Deno.test("public GET answers JSON with the wire time format", async () => {
  const h = createHarness();
  const res = await h.call("GET", "/v1/test/ping");
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-type"), "application/json");
  assert(res.headers.get("x-request-id"));
  assertEquals(await res.json(), {
    pong: true,
    at: "2026-12-23T10:00:00.000Z",
  });
  assertEquals(h.limited, ["public.default:unknown"]);
});

Deno.test("problems carry codes and params only", async () => {
  const h = createHarness();
  const res = await h.call("GET", "/v1/test/list");
  assertEquals(res.status, 401);
  const body = await problemOf(res);
  assertEquals(Object.keys(body).sort(), [
    "code",
    "instance",
    "params",
    "requestId",
    "status",
    "type",
  ]);
  assertEquals(body.code, "auth.unauthenticated");
  assertEquals(body.type, "https://example.test/problems/auth");
  assertEquals(body.status, 401);
  assertEquals(body.instance, "/v1/test/list");
  assertEquals(body.requestId, res.headers.get("x-request-id"));
});

Deno.test("every non-public route rejects anonymous callers", async () => {
  const h = createHarness();
  const routes = listRoutes(testContract);
  assert(routes.length >= 10);
  for (const r of routes) {
    const path = r.httpPath.replace(/\{[^}]+\}/g, "x");
    const res = await h.call(r.method, path, { key: key(1) });
    const label = `${r.method} ${r.httpPath}`;
    if (r.policy?.kind === "public") {
      assert(res.status < 400 || res.status === 422, label);
    } else {
      assertEquals(res.status, 401, label);
      assertEquals((await problemOf(res)).code, "auth.unauthenticated", label);
    }
    assertEquals(h.calls.count, 0, label);
  }
});

Deno.test("unverified users only reach unverifiedUser routes", async () => {
  const h = createHarness();
  const unverified = verifiedUser("u1", { emailVerified: false });
  for (const r of listRoutes(testContract)) {
    const path = r.httpPath.replace(/\{[^}]+\}/g, "room-1");
    const res = await h.call(r.method, path, {
      principal: unverified,
      key: key(2),
    });
    const label = `${r.method} ${r.httpPath}`;
    const kind = r.policy?.kind;
    if (kind === "public") continue;
    if (kind === "unverifiedUser") {
      assertEquals(res.status, 200, label);
    } else if (kind === "scopedToken") {
      assertEquals((await problemOf(res)).code, "auth.forbidden", label);
    } else {
      assertEquals(
        (await problemOf(res)).code,
        "auth.email_unverified",
        label,
      );
    }
  }
});

Deno.test("entitlements are checked and named in params", async () => {
  const h = createHarness();
  const denied = await h.call("POST", "/v1/test/premium", {
    principal: verifiedUser("u1"),
    key: key(3),
  });
  assertEquals(denied.status, 403);
  const body = await problemOf(denied);
  assertEquals(body.code, "auth.entitlement_required");
  assertEquals(body.params, { entitlement: "exp1" });
  const ok = await h.call("POST", "/v1/test/premium", {
    principal: verifiedUser("u1", { entitlements: ["exp1"] }),
    key: key(4),
  });
  assertEquals(ok.status, 200);
  await ok.body?.cancel();
});

Deno.test("room policies check membership and ownership", async () => {
  const h = createHarness();
  const post = (userId: string, n: number, room = "room-1") =>
    h.call("POST", `/v1/test/rooms/${room}/posts`, {
      principal: verifiedUser(userId),
      body: { text: "hi" },
      key: key(n),
    });
  const member = await post("member", 10);
  assertEquals(member.status, 200);
  assertEquals(await member.json(), { roomId: "room-1" });
  assertEquals((await post("owner", 11)).status, 200);
  assertEquals(
    (await problemOf(await post("stranger", 12))).code,
    "auth.forbidden",
  );
  assertEquals(
    (await problemOf(await post("member", 13, "room-404"))).code,
    "auth.forbidden",
  );
  const close = (userId: string, n: number) =>
    h.call("POST", "/v1/test/rooms/room-1/close", {
      principal: verifiedUser(userId),
      key: key(n),
    });
  assertEquals(
    (await problemOf(await close("member", 14))).code,
    "auth.forbidden",
  );
  assertEquals((await close("owner", 15)).status, 200);
});

Deno.test("game policies check the viewer's role", async () => {
  const h = createHarness();
  const intent = (userId: string, n: number) =>
    h.call("POST", "/v1/test/games/game-1/intents", {
      principal: verifiedUser(userId),
      key: key(n),
    });
  assertEquals((await intent("hider", 20)).status, 200);
  assertEquals(
    (await problemOf(await intent("seeker", 21))).code,
    "auth.forbidden",
  );
  assertEquals(
    (await problemOf(await intent("stranger", 22))).code,
    "auth.forbidden",
  );
});

Deno.test("scoped tokens reach only their own game and kind", async () => {
  const h = createHarness();
  const send = (principal: Principal, game: string, n: number) =>
    h.call("POST", `/v1/test/games/${game}/locations`, {
      principal,
      key: key(n),
    });
  const token: Principal = {
    kind: "scopedToken",
    token: "location",
    userId: "u1",
    gameId: "game-1",
  };
  assertEquals((await send(token, "game-1", 30)).status, 200);
  assertEquals(
    (await problemOf(await send(token, "game-2", 31))).code,
    "auth.forbidden",
  );
  assertEquals(
    (await problemOf(await send({ ...token, token: "courier" }, "game-1", 32)))
      .code,
    "auth.forbidden",
  );
  // A full session is not a scoped token.
  const user = await h.call("POST", "/v1/test/games/game-1/locations", {
    principal: verifiedUser("u1"),
    key: key(33),
  });
  assertEquals((await problemOf(user)).code, "auth.forbidden");
});

Deno.test("admin routes need the scope", async () => {
  const h = createHarness();
  const call = (adminScopes: ("unlock" | "deploy")[], n: number) =>
    h.call("POST", "/v1/test/admin/unlock", {
      principal: verifiedUser("a", {
        adminScopes,
        strongAuthAt: h.clock.now(),
      }),
      key: key(n),
    });
  assertEquals((await problemOf(await call([], 40))).code, "auth.forbidden");
  assertEquals(
    (await problemOf(await call(["deploy"], 41))).code,
    "auth.forbidden",
  );
  assertEquals((await call(["unlock"], 42)).status, 200);
});

Deno.test("a step-up policy needs a passkey or email sign-in from the last 5 minutes", async () => {
  const h = createHarness();
  const call = (strongAuthAt: Temporal.Instant | null, n: number) =>
    h.call("POST", "/v1/test/sensitive", {
      principal: verifiedUser("a", { strongAuthAt }),
      key: key(n),
    });
  const now = h.clock.now();
  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

  const never = await problemOf(await call(null, 60));
  assertEquals(never.code, "auth.step_up_required");
  assertEquals(never.params, { maxAge: "PT5M", methods: "passkey,email" });
  assertEquals((await call(now, 61)).status, 200);
  assertEquals(
    (await call(now.subtract(minutes(4)), 62)).status,
    200,
  );
  // Exactly 5 minutes old is no longer fresh.
  assertEquals(
    (await problemOf(await call(now.subtract(minutes(5)), 63))).code,
    "auth.step_up_required",
  );
  // The refusal is not stored: the same key works after signing in again.
  const retry = await h.call("POST", "/v1/test/sensitive", {
    principal: verifiedUser("a", { strongAuthAt: now }),
    key: key(60),
  });
  assertEquals(retry.status, 200);
});

Deno.test("an admin CLI session reaches admin routes only, without a step-up", async () => {
  const h = createHarness();
  const session = verifiedUser("a", {
    adminScopes: ["unlock"],
    sessionScope: "admin",
  });
  assertEquals(
    (await h.call("POST", "/v1/test/admin/unlock", {
      principal: session,
      key: key(70),
    })).status,
    200,
  );
  // Not for the user routes, whatever they need.
  for (const path of ["/v1/test/sensitive", "/v1/test/reject"]) {
    const res = await h.call("POST", path, {
      principal: session,
      key: key(71),
    });
    assertEquals((await problemOf(res)).code, "auth.forbidden", path);
  }
  // A user session needs the step-up for admin routes.
  const user = verifiedUser("a", { adminScopes: ["unlock"] });
  assertEquals(
    (await problemOf(
      await h.call("POST", "/v1/test/admin/unlock", {
        principal: user,
        key: key(72),
      }),
    )).code,
    "auth.step_up_required",
  );
});

Deno.test("rate limits apply per policy key and subject", async () => {
  const seen: string[] = [];
  const h = createHarness({
    trustedProxyHops: 1,
    rateLimiter: {
      allow: (k, subject) => {
        seen.push(`${k}:${subject}`);
        return Promise.resolve(false);
      },
    },
  });
  const res = await h.call("POST", "/v1/test/public", {
    body: { value: "x" },
    key: key(50),
    headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.9" },
  });
  assertEquals(res.status, 429);
  assertEquals((await problemOf(res)).code, "rate_limit.exceeded");
  assertEquals(seen, ["public.sensitive:203.0.113.9"]);
  assertEquals(h.store.size, 0);
});

Deno.test("invalid input is 422 with field codes and pointers", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const post = (body: unknown, n: number) =>
    h.call("POST", "/v1/test/things", { principal: u, body, key: key(n) });

  const res = await post({
    name: "",
    at: "2026-12-23T10:00:00Z",
    within: "P1D",
  }, 60);
  assertEquals(res.status, 422);
  const body = await problemOf(res);
  assertEquals(body.code, "request.invalid");
  assertEquals(
    Object.fromEntries(body.errors!.map((e) => [e.pointer, e.code])),
    {
      "/name": "validation.too_small",
      "/at": "validation.invalid_format",
      "/within": "time.duration_calendar_unit",
    },
  );
  assertEquals(JSON.stringify(body).includes("Too small"), false);

  const missing = await problemOf(await post({ at: THING.at }, 61));
  assertEquals(missing.errors, [
    {
      pointer: "/name",
      code: "validation.required",
      params: { expected: "string" },
    },
  ]);

  const offset = await problemOf(
    await post({ name: "a", at: "2026-12-23T11:00:00.000+01:00" }, 62),
  );
  assertEquals(offset.errors?.[0]?.pointer, "/at");
  assertEquals(offset.errors?.[0]?.code, "validation.invalid_format");
  assertEquals(offset.errors?.[0]?.params, {
    origin: "string",
    format: "datetime",
  });
  assertEquals(h.calls.count, 0);
});

Deno.test("validation failures are not stored for replay", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const bad = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: { name: "" },
    key: key(70),
  });
  assertEquals(bad.status, 422);
  await bad.body?.cancel();
  assertEquals(h.store.size, 0);
});

Deno.test("malformed JSON is 400 request.malformed", async () => {
  const h = createHarness();
  const res = await h.call("POST", "/v1/test/things", {
    principal: verifiedUser("u1"),
    rawBody: "{nope",
    key: key(71),
  });
  assertEquals(res.status, 400);
  assertEquals((await problemOf(res)).code, "request.malformed");
});

Deno.test("time values decode from and encode to canonical strings", async () => {
  const h = createHarness();
  const res = await h.call("POST", "/v1/test/things", {
    principal: verifiedUser("u1"),
    body: THING,
    key: key(72),
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), {
    id: "thing-1",
    at: "2026-12-23T10:00:00.123Z",
    within: "PT1H30M",
  });
});

Deno.test("query parameters are coerced and bounded", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const ok = await h.call("GET", "/v1/test/list?limit=2", { principal: u });
  assertEquals((await ok.json()).items.length, 2);
  const def = await h.call("GET", "/v1/test/list", { principal: u });
  assertEquals((await def.json()).items.length, 3);
  const over = await h.call("GET", "/v1/test/list?limit=201", { principal: u });
  assertEquals(over.status, 422);
  assertEquals((await problemOf(over)).errors?.[0]?.code, "validation.too_big");
});

Deno.test("writes need an Idempotency-Key that is a UUIDv7", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const missing = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: THING,
    key: null,
  });
  assertEquals(missing.status, 400);
  assertEquals((await problemOf(missing)).code, "idempotency.key_missing");

  for (const bad of ["abc", "7c9e6679-7425-40de-944b-e07fc1f90ae7"]) {
    const res = await h.call("POST", "/v1/test/things", {
      principal: u,
      body: THING,
      key: bad,
    });
    assertEquals(res.status, 400, bad);
    assertEquals((await problemOf(res)).code, "idempotency.key_invalid", bad);
  }
  assertEquals(h.calls.count, 0);
});

Deno.test("a route with its own idempotency needs the key but skips the store", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const missing = await h.call("POST", "/v1/test/own", {
    principal: u,
    key: null,
  });
  assertEquals((await problemOf(missing)).code, "idempotency.key_missing");
  const invalid = await h.call("POST", "/v1/test/own", {
    principal: u,
    key: "abc",
  });
  assertEquals((await problemOf(invalid)).code, "idempotency.key_invalid");
  assertEquals(h.calls.count, 0);

  // The same key runs the handler again: the handler's record replays it.
  for (const n of [1, 2]) {
    const res = await h.call("POST", "/v1/test/own", {
      principal: u,
      key: key(85),
    });
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("idempotency-replayed"), null);
    assertEquals(await res.json(), { n });
  }
  assertEquals(h.store.size, 0);
});

Deno.test("public writes need the key too", async () => {
  const h = createHarness();
  const res = await h.call("POST", "/v1/test/public", {
    body: { value: "x" },
    key: null,
  });
  assertEquals((await problemOf(res)).code, "idempotency.key_missing");
});

Deno.test("a retry with the same key and body replays the first answer", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const send = () =>
    h.call("POST", "/v1/test/things", {
      principal: u,
      body: THING,
      key: key(80),
    });
  const first = await send();
  assertEquals(first.headers.get("idempotency-replayed"), null);
  const firstBody = await first.json();
  const second = await send();
  assertEquals(second.status, 200);
  assertEquals(second.headers.get("idempotency-replayed"), "true");
  assertEquals(await second.json(), firstBody);
  assertEquals(h.calls.count, 1);
});

Deno.test("the same key with a different body is 422 idempotency.key_reused", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const first = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: THING,
    key: key(81),
  });
  await first.body?.cancel();
  const second = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: { ...THING, name: "b" },
    key: key(81),
  });
  assertEquals(second.status, 422);
  assertEquals((await problemOf(second)).code, "idempotency.key_reused");
  assertEquals(h.calls.count, 1);
});

Deno.test("the same key on another route is key_reused", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const first = await h.call("POST", "/v1/test/premium", {
    principal: verifiedUser("u1", { entitlements: ["exp1"] }),
    key: key(82),
  });
  await first.body?.cancel();
  const second = await h.call("POST", "/v1/test/reject", {
    principal: u,
    key: key(82),
  });
  assertEquals((await problemOf(second)).code, "idempotency.key_reused");
});

Deno.test("keys are scoped to the user", async () => {
  const h = createHarness();
  for (const id of ["u1", "u2"]) {
    const res = await h.call("POST", "/v1/test/things", {
      principal: verifiedUser(id),
      body: THING,
      key: key(83),
    });
    assertEquals(res.status, 200);
    await res.body?.cancel();
  }
  assertEquals(h.calls.count, 2);
});

Deno.test("domain problems are stored and replayed", async () => {
  const h = createHarness();
  const send = () =>
    h.call("POST", "/v1/test/reject", {
      principal: verifiedUser("u1"),
      key: key(84),
    });
  const first = await send();
  assertEquals(first.status, 422);
  const firstBody = await problemOf(first);
  assertEquals(firstBody.params, { reason: "test" });
  const second = await send();
  assertEquals(second.status, 422);
  assertEquals(second.headers.get("idempotency-replayed"), "true");
  const secondBody = await problemOf(second);
  assertEquals(secondBody.code, firstBody.code);
  assertEquals(secondBody.params, firstBody.params);
  assertEquals(h.calls.count, 1);
});

Deno.test("crashes are 500 server.internal, hide details and can be retried", async () => {
  const h = createHarness();
  const send = () =>
    h.call("POST", "/v1/test/crash", {
      principal: verifiedUser("u1"),
      key: key(85),
    });
  const first = await send();
  assertEquals(first.status, 500);
  const text = JSON.stringify(await problemOf(first));
  assertFalse(text.includes("secret"));
  const second = await send();
  assertEquals(second.status, 500);
  await second.body?.cancel();
  assertEquals(h.calls.count, 2);
});

Deno.test("every stored result expires after 24 hours, on game routes too", async () => {
  const h = createHarness();
  const hider = verifiedUser("hider");
  const u = verifiedUser("u1");
  const thing = () =>
    h.call("POST", "/v1/test/things", {
      principal: u,
      body: THING,
      key: key(86),
    });
  const intent = () =>
    h.call("POST", "/v1/test/games/game-1/intents", {
      principal: hider,
      key: key(87),
    });
  for (const send of [thing, intent]) await (await send()).body?.cancel();
  h.clock.advance(Temporal.Duration.from({ hours: 23 }));
  for (const send of [thing, intent]) await (await send()).body?.cancel();
  assertEquals(h.calls.count, 2);
  h.clock.advance(Temporal.Duration.from({ hours: 2 }));
  const again = await thing();
  assertEquals(again.headers.get("idempotency-replayed"), null);
  await again.body?.cancel();
  const again2 = await intent();
  assertEquals(again2.headers.get("idempotency-replayed"), null);
  await again2.body?.cancel();
  assertEquals(h.calls.count, 4);
});

Deno.test("a request that is still running blocks a retry with 409", async () => {
  const h = createHarness();
  const u = verifiedUser("u1");
  const now = h.clock.now();
  // Reserve the key the way a first request in flight would.
  const body = JSON.stringify(THING);
  const probe = new Request("http://localhost/v1/test/things", {
    method: "POST",
    body,
  });
  const fingerprintOf = async () => {
    const encoder = new TextEncoder();
    const data = encoder.encode(`POST /v1/test/things\n${body}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(
      new Uint8Array(digest),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
  };
  await probe.body?.cancel();
  await h.store.begin({
    scope: "u1",
    key: key(88),
    fingerprint: await fingerprintOf(),
    now,
    expiresAt: now.add({ hours: 24 }),
    pendingUntil: now.add({ minutes: 2 }),
  });
  const res = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: THING,
    key: key(88),
  });
  assertEquals(res.status, 409);
  assertEquals((await problemOf(res)).code, "idempotency.in_progress");
  // An abandoned reservation frees the key.
  h.clock.advance(Temporal.Duration.from({ minutes: 3 }));
  const retry = await h.call("POST", "/v1/test/things", {
    principal: u,
    body: THING,
    key: key(88),
  });
  assertEquals(retry.status, 200);
  await retry.body?.cancel();
});

Deno.test("reads do not need a key", async () => {
  const h = createHarness();
  const res = await h.call("GET", "/v1/test/list", {
    principal: verifiedUser("u1"),
  });
  assertEquals(res.status, 200);
  await res.body?.cancel();
  assertEquals(h.store.size, 0);
});

Deno.test("unknown paths are 404 problems, wrong methods 405 with Allow", async () => {
  const h = createHarness();
  const missing = await h.call("GET", "/v1/nope");
  assertEquals(missing.status, 404);
  assertEquals((await problemOf(missing)).code, "route.not_found");

  const other = await h.call("GET", "/elsewhere");
  assertEquals(other.status, 404);
  assertEquals((await problemOf(other)).code, "route.not_found");

  const wrong = await h.call("DELETE", "/v1/test/ping");
  assertEquals(wrong.status, 405);
  assertEquals(wrong.headers.get("allow"), "GET");
  assertEquals((await problemOf(wrong)).code, "route.method_not_allowed");

  const templated = await h.call("GET", "/v1/test/rooms/room-1/close");
  assertEquals(templated.status, 405);
  assertEquals(templated.headers.get("allow"), "POST");
  await templated.body?.cancel();
});

Deno.test("only /v1 and /admin belong to the API", () => {
  assert(isApiPath("/v1"));
  assert(isApiPath("/v1/me"));
  assert(isApiPath("/admin/unlock/imports"));
  assertFalse(isApiPath("/admin"));
  assertFalse(isApiPath("/administrator"));
  assertFalse(isApiPath("/v10"));
  assertFalse(isApiPath("/healthz"));
});

Deno.test("startup fails for a route without a policy", () => {
  const raw = os.route({ method: "GET", path: "/v1/test/raw" }).handler(
    () => null,
  );
  const contract = { raw } as unknown as typeof testContract;
  const error = assertThrows(
    () =>
      createApiHandler({
        contract,
        router: {},
        services: createHarnessServices(),
      }),
    MissingPolicyError,
  );
  assertEquals(error.routes, ["GET /v1/test/raw"]);
});

Deno.test("startup fails for a policy the services can't enforce", () => {
  const error = assertThrows(
    () =>
      createApiHandler({
        contract: testContract,
        router: createTestRouter({ count: 0 }),
        services: { ...createHarnessServices(), access: {} },
      }),
    PolicyConfigError,
  );
  assertEquals(error.routes.length, 3);
});

function createHarnessServices() {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  return {
    clock,
    errors: memoryErrorTelemetry(clock),
    version: "test",
    authenticator: { authenticate: () => Promise.resolve(null) },
    access: {
      roomRole: () => Promise.resolve(null),
      gameRoles: () => Promise.resolve(null),
    },
    rateLimiter: unlimitedRateLimiter,
    idempotency: new MemoryIdempotencyStore(),
    problemTypeBase: "/problems",
  };
}

Deno.test("an authenticator that throws is treated as anonymous", async () => {
  const h = createHarness();
  const api = createApiHandler({
    contract: testContract,
    router: createTestRouter(h.calls),
    services: {
      ...createHarnessServices(),
      authenticator: {
        authenticate: () => Promise.reject(new Error("db down")),
      },
    },
  });
  const { response } = await api.handle(
    new Request("http://localhost/v1/test/list"),
  );
  assertEquals(response.status, 401);
  await response.body?.cancel();
});

Deno.test("internal errors are reported to the caller of handle, not the client", async () => {
  const h = createHarness();
  const result = await h.api.handle(
    new Request("http://localhost/v1/test/crash", {
      method: "POST",
      headers: {
        "x-test-principal": JSON.stringify(verifiedUser("u1")),
        "idempotency-key": key(91),
      },
      body: "{}",
    }),
  );
  assertEquals(result.response.status, 500);
  assertEquals(result.route, "things.crash");
  assertEquals((result.internalError as Error).message, "secret detail");
  assertEquals(result.userId, "u1");
  await result.response.body?.cancel();
});

Deno.test("fieldErrorFromIssue maps Zod issues to codes and safe params", () => {
  assertEquals(
    fieldErrorFromIssue({
      code: "custom",
      message: "time.offset_mismatch",
      path: ["at"],
    }),
    { pointer: "/at", code: "time.offset_mismatch", params: {} },
  );
  assertEquals(
    fieldErrorFromIssue({
      code: "custom",
      message: "anything",
      params: { code: "time.invalid_zoned" },
      path: ["a", 0, "b/c"],
    }),
    { pointer: "/a/0/b~1c", code: "time.invalid_zoned", params: {} },
  );
  assertEquals(
    fieldErrorFromIssue({
      code: "too_big",
      message: "Too big",
      origin: "number",
      maximum: 5,
      inclusive: true,
      input: 9,
      path: [],
    }),
    {
      pointer: "",
      code: "validation.too_big",
      params: { origin: "number", maximum: 5, inclusive: true },
    },
  );
  assertEquals(
    fieldErrorFromIssue({ code: "something_new", message: "x", path: ["q"] })
      .code,
    "validation.custom",
  );
});

Deno.test("the real app answers /v1 with problems and logs without paths", async () => {
  const lines: Record<string, unknown>[] = [];
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  const logger = new Logger({
    clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const app = createApp({
    logger,
    api: { clock, problemTypeBase: "https://example.test/problems" },
  });
  const get = (path: string, method = "GET") =>
    app.handler(new Request(`http://localhost${path}`, { method }));

  const status = await get("/v1/server/status");
  assertEquals(status.status, 200);
  assertEquals(await status.json(), {
    version: "0.0.0-dev",
    serverTime: "2026-12-23T10:00:00.000Z",
  });

  const me = await get("/v1/me");
  assertEquals(me.status, 401);
  assertEquals((await problemOf(me)).code, "auth.unauthenticated");

  const unknown = await get("/invite/SECRET-TOKEN");
  assertEquals(unknown.status, 404);
  assertEquals((await problemOf(unknown)).code, "route.not_found");

  const health = await get("/healthz", "POST");
  assertEquals(health.status, 405);
  assertEquals((await problemOf(health)).code, "route.method_not_allowed");

  assertEquals(
    lines.map((l) => [l.route, l.status]),
    [["server.status", 200], ["me.get", 401], ["unmatched", 404]],
  );
  assertFalse(JSON.stringify(lines).includes("SECRET-TOKEN"));
});

Deno.test("a spoofed X-Forwarded-For does not change the client key", async () => {
  const seen: string[] = [];
  const subjects = (hops: number) =>
    createHarness({
      trustedProxyHops: hops,
      rateLimiter: {
        allow: (_k, subject) => {
          seen.push(subject);
          return Promise.resolve(true);
        },
      },
    });
  const post = async (hops: number, forwarded: string, n: number) => {
    const h = subjects(hops);
    await (await h.call("POST", "/v1/test/public", {
      body: { value: "x" },
      key: key(n),
      headers: { "x-forwarded-for": forwarded },
    })).body?.cancel();
  };
  // One trusted proxy: whatever the client puts on the left is ignored.
  await post(1, "1.1.1.1, 203.0.113.9", 70);
  await post(1, "9.9.9.9, 8.8.8.8, 203.0.113.9", 71);
  // Two trusted proxies: the second from the right.
  await post(2, "1.1.1.1, 198.51.100.7, 203.0.113.9", 72);
  // No trusted proxy: the header is not read at all.
  await post(0, "1.1.1.1", 73);
  // Fewer entries than hops: not from a proxy we trust.
  await post(2, "1.1.1.1", 74);
  assertEquals(seen, [
    "203.0.113.9",
    "203.0.113.9",
    "198.51.100.7",
    "unknown",
    "unknown",
  ]);
});

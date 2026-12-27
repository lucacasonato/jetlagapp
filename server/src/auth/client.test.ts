// @jetlag/client's HTTP client (CLI-02a) against the real API stack with real
// sessions: typed calls, idempotency keys, problems, and the refresh rule of
// 05 §5.4. The fetch is the app's handler, so no network is involved.
import {
  type Api,
  ApiProblemError,
  createHttpClient,
  isApiProblem,
  memoryTokenStore,
  NetworkError,
  type StoredSession,
  type TokenStore,
  UUID_V7,
} from "@jetlag/client";
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import { createApp } from "../server.ts";
import { createTestAuth, signIn, type TestAuth } from "./testing.ts";

const FAST_TIMERS = {
  after: (_delay: Temporal.Duration, run: () => void) => {
    const handle = setTimeout(run, 0);
    return () => clearTimeout(handle);
  },
};

function storedOf(
  s: Awaited<ReturnType<typeof signIn>>,
): StoredSession {
  return {
    userId: s.userId,
    deviceId: s.deviceId,
    accessToken: s.accessToken,
    accessExpiresAt: s.accessExpiresAt.toString(),
    refreshToken: s.refreshToken,
    refreshExpiresAt: s.refreshExpiresAt.toString(),
  };
}

interface Seen {
  method: string;
  path: string;
  authorization: string | null;
  key: string | null;
  client: string | null;
  body: string;
}

async function setup(options: {
  /** Lets a test break the network around the app. */
  wrap?: (
    forward: (request: Request) => Promise<Response>,
    seen: Seen[],
  ) => (request: Request) => Promise<Response>;
  tokens?: (initial: StoredSession) => TokenStore;
  maxAttempts?: number;
  serverSkew?: Temporal.Duration;
} = {}) {
  const t: TestAuth = createTestAuth();
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock },
  });
  const session = await signIn(t, { displayName: "Ada" });
  const seen: Seen[] = [];
  const forward = async (request: Request): Promise<Response> => {
    seen.push({
      method: request.method,
      path: new URL(request.url).pathname,
      authorization: request.headers.get("authorization"),
      key: request.headers.get("idempotency-key"),
      client: request.headers.get("x-client"),
      body: await request.clone().text(),
    });
    return app.handler(request);
  };
  const fetcher = options.wrap?.(forward, seen) ?? forward;
  const initial = storedOf(session);
  const tokens = options.tokens?.(initial) ?? memoryTokenStore(initial);
  // The device's clock follows the server's (by the fake clock), shifted by
  // the skew. The monotonic clock moves only when the test says so.
  let mono = Temporal.Duration.from({ seconds: 1 });
  const local = {
    wall: () =>
      t.clock.now().subtract(
        options.serverSkew ?? Temporal.Duration.from({ seconds: 0 }),
      ),
    mono: () => mono,
  };
  const advance = (d: Temporal.Duration) => {
    t.clock.advance(d);
    mono = mono.add(d);
  };
  const make = (over: { tokens?: TokenStore; maxAttempts?: number } = {}) =>
    createHttpClient({
      baseUrl: "http://localhost",
      client: "test/1 (bundle 1)",
      fetch: (request) => fetcher(request),
      tokens: over.tokens ?? tokens,
      local,
      timers: FAST_TIMERS,
      maxAttempts: over.maxAttempts ?? options.maxAttempts ?? 4,
    });
  return { t, app, session, seen, tokens, http: make(), make, advance };
}

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

Deno.test("typed calls: the contract's routes work and carry X-Client and the bearer token", async () => {
  const { http, seen, session } = await setup();
  const me = await http.api.me.get();
  assertEquals(me.displayName, "Ada");
  assertEquals(me.userId, session.userId);
  assertEquals(seen[0]!.authorization, `Bearer ${session.accessToken}`);
  assertEquals(seen[0]!.client, "test/1 (bundle 1)");
  // Reads carry no idempotency key.
  assertEquals(seen[0]!.key, null);
});

Deno.test("every mutation carries a UUIDv7 Idempotency-Key, and a caller can supply it", async () => {
  const { http, seen } = await setup();
  await http.api.me.update({ displayName: "Ada L." });
  await http.api.me.update({ displayName: "Ada Lovelace" });
  const [a, b] = seen.map((s) => s.key);
  assert(a !== null && UUID_V7.test(a));
  assert(b !== null && UUID_V7.test(b));
  assertNotEquals(a, b);

  const key = "01924f4e-0000-7000-8000-00000000abcd";
  await http.api.me.update({ displayName: "Ada" }, {
    context: { idempotencyKey: key },
  });
  assertEquals(seen.at(-1)!.key, key);
});

Deno.test("a retry after a lost answer reuses the key, so the server runs the call once", async () => {
  let failures = 1;
  const { http, seen } = await setup({
    wrap: (forward) => async (request) => {
      const response = await forward(request);
      if (request.method === "PATCH" && failures-- > 0) {
        // The server did the work and the answer never arrived.
        throw new TypeError("connection reset");
      }
      return response;
    },
  });
  const me = await http.api.me.update({ displayName: "Ada L." });
  assertEquals(me.displayName, "Ada L.");
  const patches = seen.filter((s) => s.method === "PATCH");
  assertEquals(patches.length, 2);
  assertEquals(patches[0]!.key, patches[1]!.key);
});

Deno.test("a 503 with Retry-After is retried with the same key; other errors are not", async () => {
  let unavailable = 2;
  const { http, seen } = await setup({
    wrap: (forward) => (request) => {
      if (request.method === "PATCH" && unavailable-- > 0) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: "/problems/server",
              status: 503,
              code: "server.unavailable",
              params: {},
              requestId: "r1",
            }),
            {
              status: 503,
              headers: {
                "content-type": "application/problem+json",
                "retry-after": "5",
              },
            },
          ),
        );
      }
      return forward(request);
    },
  });
  await http.api.me.update({ displayName: "Ada L." });
  const keys = seen.filter((s) => s.method === "PATCH").map((s) => s.key);
  assertEquals(
    keys.length,
    1,
    "the two refused attempts never reached the app",
  );
  assertEquals(unavailable, -1);
  const error = await assertRejects(
    () => http.api.me.update({ displayName: "" }),
    ApiProblemError,
  );
  assertEquals(error.code, "request.invalid");
  assertEquals(error.status, 422);
  assertEquals(error.problem.errors?.[0]?.pointer, "/displayName");
});

Deno.test("a 429 is waited out, unless the call asks to hear about it at once", async () => {
  let limited = 0;
  const { http } = await setup({
    wrap: (forward) => (request) => {
      if (request.method === "PATCH") {
        limited += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: "/problems/rate_limit",
              status: 429,
              code: "rate_limit.exceeded",
              params: { retryAfter: 42 },
              requestId: "r1",
            }),
            {
              status: 429,
              headers: { "content-type": "application/problem+json" },
            },
          ),
        );
      }
      return forward(request);
    },
  });
  await assertRejects(
    () => http.api.me.update({ displayName: "Ada L." }),
    ApiProblemError,
  );
  assertEquals(limited, 4, "every attempt was tried");
  limited = 0;
  const error = await assertRejects(
    () =>
      http.api.me.update({ displayName: "Ada L." }, {
        context: { retryRateLimit: false },
      }),
    ApiProblemError,
  );
  assertEquals(limited, 1, "the first 429 came straight back");
  assertEquals(error.code, "rate_limit.exceeded");
  assertEquals(error.problem.params["retryAfter"], 42);
});

Deno.test("when the network never answers the call fails with NetworkError after the attempts", async () => {
  let tries = 0;
  const { http } = await setup({
    wrap: () => () => {
      tries++;
      return Promise.reject(new TypeError("offline"));
    },
    maxAttempts: 3,
  });
  const error = await assertRejects(() => http.api.me.get());
  assert(error instanceof NetworkError);
  assertEquals(tries, 3);
});

Deno.test("without a session the server's 401 arrives as a problem", async () => {
  const { make } = await setup();
  const http = make({ tokens: memoryTokenStore() });
  const error = await assertRejects(() => http.api.me.get());
  assert(isApiProblem(error, "auth.unauthenticated"));
});

Deno.test("an access token about to expire is refreshed first, and the new pair is saved before it is used", async () => {
  const log: string[] = [];
  const { http, advance, tokens, session } = await setup({
    tokens: (initial) => {
      const inner = memoryTokenStore(initial);
      return {
        load: () => inner.load(),
        clear: () => inner.clear(),
        save: async (s) => {
          await inner.save(s);
          log.push(
            s.refreshAttemptKey === undefined
              ? `save ${s.accessToken === session.accessToken ? "old" : "new"}`
              : "save attempt",
          );
        },
      };
    },
    wrap: (forward) => (request) => {
      const path = new URL(request.url).pathname;
      const bearer = request.headers.get("authorization")?.slice(7);
      log.push(
        `${path} ${
          bearer === undefined
            ? "-"
            : bearer === session.accessToken
            ? "old"
            : "new"
        }`,
      );
      return forward(request);
    },
  });
  advance(minutes(14).add({ seconds: 45 }));
  const me = await http.api.me.get();
  assertEquals(me.displayName, "Ada");
  assertEquals(log, [
    "save attempt",
    "/v1/auth/refresh -",
    "save new",
    "/v1/me new",
  ]);
  const stored = (await tokens.load())!;
  assertNotEquals(stored.accessToken, session.accessToken);
  assertNotEquals(stored.refreshToken, session.refreshToken);
  assertEquals(stored.refreshAttemptKey, undefined);
});

Deno.test("a refresh whose answer was lost is retried with the same token and key and gets the same tokens", async () => {
  let drop = true;
  const { http, seen, advance, tokens, session } = await setup({
    wrap: (forward) => async (request) => {
      const response = await forward(request);
      if (new URL(request.url).pathname === "/v1/auth/refresh" && drop) {
        drop = false;
        throw new TypeError("connection reset");
      }
      return response;
    },
  });
  advance(minutes(16));
  assertEquals((await http.api.me.get()).displayName, "Ada");
  const refreshes = seen.filter((s) => s.path === "/v1/auth/refresh");
  assertEquals(refreshes.length, 2);
  assertEquals(refreshes[0]!.key, refreshes[1]!.key);
  assertEquals(refreshes[0]!.body, refreshes[1]!.body);
  assertEquals(
    (await tokens.load())!.refreshToken === session.refreshToken,
    false,
  );
  // The session survived: it was not treated as a reuse of a stolen token.
  advance(minutes(16));
  assertEquals((await http.api.me.get()).displayName, "Ada");
});

Deno.test("after a restart in the middle of a refresh, the stored key is reused", async () => {
  let drop = true;
  const { make, seen, advance, tokens } = await setup({
    wrap: (forward) => async (request) => {
      const response = await forward(request);
      if (new URL(request.url).pathname === "/v1/auth/refresh" && drop) {
        drop = false;
        throw new TypeError("app killed");
      }
      return response;
    },
    maxAttempts: 1,
  });
  const first = make();
  advance(minutes(16));
  await assertRejects(() => first.api.me.get(), NetworkError);
  const pending = (await tokens.load())!;
  assert(pending.refreshAttemptKey !== undefined);

  // A new process: same store, same old refresh token, same key.
  const second = make();
  assertEquals((await second.api.me.get()).displayName, "Ada");
  const refreshes = seen.filter((s) => s.path === "/v1/auth/refresh");
  assertEquals(refreshes.length, 2);
  assertEquals(refreshes[1]!.key, pending.refreshAttemptKey);
});

Deno.test("a token the server refuses triggers one refresh and the call is repeated with the same key", async () => {
  const { make, seen, tokens, session } = await setup({
    tokens: (initial) =>
      memoryTokenStore({ ...initial, accessToken: "not-a-token" }),
  });
  const http = make();
  const me = await http.api.me.update({ displayName: "Ada L." });
  assertEquals(me.displayName, "Ada L.");
  const patches = seen.filter((s) => s.method === "PATCH");
  assertEquals(patches.length, 2);
  assertEquals(patches[0]!.authorization, "Bearer not-a-token");
  assertEquals(patches[0]!.key, patches[1]!.key);
  assertNotEquals(patches[1]!.authorization, `Bearer ${session.accessToken}`);
  assertEquals((await tokens.load())!.accessToken !== "not-a-token", true);
});

Deno.test("a revoked session ends: the store is cleared and listeners hear it", async () => {
  const { http, t, advance, tokens, session } = await setup();
  await t.auth.sessions.logout(session.refreshToken);
  assertEquals((await http.auth.state()).kind, "signed_in");
  const states: string[] = [];
  http.auth.onChange((s) => states.push(s.kind));
  advance(minutes(16));
  const error = await assertRejects(() => http.api.me.get());
  assert(isApiProblem(error, "auth.refresh_invalid"));
  assertEquals(states, ["signed_out"]);
  assertEquals(await tokens.load(), null);
  assertEquals((await http.auth.state()).kind, "signed_out");
});

Deno.test("signOut ends the session on the server and on the device", async () => {
  const { http, make, tokens, session } = await setup();
  await http.signOut();
  assertEquals(await tokens.load(), null);
  // The refresh token no longer works.
  const again = make({ tokens: memoryTokenStore(storedOf(session)) });
  const error = await assertRejects(() => again.auth.refresh());
  assert(isApiProblem(error, "auth.refresh_invalid"));
});

Deno.test("clock sync over HTTP: the offset is a Temporal.Duration against the server's time", async () => {
  const { http, advance } = await setup({
    serverSkew: Temporal.Duration.from({ seconds: 5 }),
  });
  assertEquals(http.serverClock.status(), "unverified");
  await http.syncClock();
  assertEquals(http.serverClock.status(), "verified");
  const offset = http.serverClock.offset();
  assert(offset instanceof Temporal.Duration);
  assertEquals(offset.toString(), "PT5S");
  // The device clock keeps its own time; the estimate follows the monotonic clock.
  advance(Temporal.Duration.from({ seconds: 3 }));
  assertEquals(http.serverClock.offset().toString(), "PT5S");
});

// The client type is the contract's: this fails to compile if it drifts.
const _typed = (api: Api) => api.me.get();
void _typed;

Deno.test("a session whose refresh token is a cookie (null) sends no token in the body", async () => {
  const { seen, session, make } = await setup();
  const cookieSession = make({
    tokens: memoryTokenStore({ ...storedOf(session), refreshToken: null }),
  });
  // The server cannot see a cookie here, so the refresh is refused. What
  // matters is that the request carries no refresh token in its body.
  const error = await assertRejects(() => cookieSession.auth.refresh());
  assert(isApiProblem(error, "auth.refresh_invalid"));
  const refresh = seen.findLast((s) => s.path === "/v1/auth/refresh")!;
  assertEquals(JSON.parse(refresh.body), {});
  // And signing out still calls the server, with an empty body.
  await cookieSession.signOut();
  const logout = seen.findLast((s) => s.path === "/v1/auth/logout")!;
  assertEquals(JSON.parse(logout.body), {});
});

// CLI-08: after a sim-clock jump the outbox (through the HTTP client) and the
// realtime client find their token stale at the same moment.

/** Holds a request until `open` is called. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  let reached!: () => void;
  const arrived = new Promise<void>((resolve) => (reached = resolve));
  return { opened, open, arrived, reached };
}

Deno.test("a refresh run by a sibling while a call is on the way: the call follows the newer token", async () => {
  const held = gate();
  let holding = true;
  const { make, seen, tokens } = await setup({
    // The server's clock jumped: the stored access token is refused.
    tokens: (initial) =>
      memoryTokenStore({ ...initial, accessToken: "not-a-token" }),
    wrap: (forward) => async (request) => {
      const bearer = request.headers.get("authorization");
      if (
        request.method === "PATCH" && holding &&
        bearer !== "Bearer not-a-token"
      ) {
        // The repeat after the refresh, held until the sibling has run.
        holding = false;
        held.reached();
        await held.opened;
      }
      return forward(request);
    },
  });
  const http = make();
  const call = http.api.me.update({ displayName: "Ada L." });
  await held.arrived;
  // A sibling forces a refresh of its own, which revokes the held token.
  await http.auth.refresh();
  held.open();
  assertEquals((await call).displayName, "Ada L.");
  const patches = seen.filter((s) => s.method === "PATCH");
  assertEquals(patches.length, 3);
  assertEquals(new Set(patches.map((p) => p.key)).size, 1);
  assertEquals(
    patches[2]!.authorization,
    `Bearer ${(await tokens.load())!.accessToken}`,
  );
  assertEquals((await http.auth.state()).kind, "signed_in");
});

Deno.test("a reauth for a token a sibling already replaced sends no second refresh", async () => {
  const { make, seen, session, tokens } = await setup({
    tokens: (initial) =>
      memoryTokenStore({ ...initial, accessToken: "not-a-token" }),
  });
  const http = make();
  // The outbox's call: a 401 and a refresh.
  await http.api.me.update({ displayName: "Ada L." });
  const after = (await tokens.load())!;
  // The socket still holds the token it opened with.
  const renewed = await http.auth.refresh("not-a-token");
  assertEquals(renewed.accessToken, after.accessToken);
  assertEquals(seen.filter((s) => s.path === "/v1/auth/refresh").length, 1);
  // The pair the outbox got is still good.
  assertNotEquals(after.accessToken, session.accessToken);
  assertEquals((await http.api.me.get()).displayName, "Ada L.");
});

Deno.test("concurrent refreshes on one store share one request", async () => {
  const { make, seen, advance, tokens } = await setup();
  const outbox = make();
  const realtime = make();
  advance(minutes(16));
  const [a, b] = await Promise.all([
    outbox.api.me.get(),
    realtime.auth.accessToken(),
  ]);
  assertEquals(a.displayName, "Ada");
  assertEquals(seen.filter((s) => s.path === "/v1/auth/refresh").length, 1);
  assertEquals(b, (await tokens.load())!.accessToken);
});

Deno.test("a refresh refused because a sibling rotated first is not a sign-out", async () => {
  const { t, make, seen, advance, tokens } = await setup({
    wrap: (forward) => async (request) => {
      if (new URL(request.url).pathname !== "/v1/auth/refresh") {
        return forward(request);
      }
      // Another holder of the store (a second web view, another process)
      // rotates first and saves the new pair.
      const before = (await tokens.load())!;
      const sibling = (await t.auth.sessions.refresh(
        before.refreshToken!,
        {},
        "sibling-key",
      ))!;
      await tokens.save({
        userId: sibling.userId,
        deviceId: sibling.deviceId,
        accessToken: sibling.accessToken,
        accessExpiresAt: sibling.accessExpiresAt.toString(),
        refreshToken: sibling.refreshToken,
        refreshExpiresAt: sibling.refreshExpiresAt.toString(),
      });
      // This one is refused: its token is no longer the current one.
      return forward(
        new Request(request, {
          body: JSON.stringify({ refreshToken: "refresh_x.y" }),
        }),
      );
    },
  });
  const http = make();
  assertEquals((await http.auth.state()).kind, "signed_in");
  const states: string[] = [];
  http.auth.onChange((s) => states.push(s.kind));
  advance(minutes(16));
  assertEquals((await http.api.me.get()).displayName, "Ada");
  assertEquals(states, []);
  assertEquals((await http.auth.state()).kind, "signed_in");
  const stored = (await tokens.load())!;
  const me = seen.findLast((s) => s.path === "/v1/me")!;
  assertEquals(me.authorization, `Bearer ${stored.accessToken}`);
});

Deno.test("the web restore goes through the same single flight", async () => {
  const { make, seen } = await setup({ tokens: () => memoryTokenStore() });
  const http = make();
  // There is no cookie here: the restore is refused and the page stays
  // signed out, without throwing.
  await Promise.all([http.auth.restore(), http.auth.restore()]);
  assertEquals((await http.auth.state()).kind, "signed_out");
  assertEquals(seen.filter((s) => s.path === "/v1/auth/refresh").length, 1);
});

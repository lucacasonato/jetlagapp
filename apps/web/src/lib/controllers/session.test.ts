// Boot restore and the token store (CLI-07): a shell keeps the session in the
// Keychain or Keystore, and a relaunch picks it up, refreshing it first when
// the access token has expired.
import {
  createHttpClient,
  type LocalClock,
  type Random,
  SESSION_KEY,
  type StoredSession,
} from "@jetlag/client";
import { describe, expect, it } from "vitest";
import {
  leaveWhenSessionEnds,
  restoreSession,
  tokenStoreFor,
} from "./session.ts";

const now = Temporal.Instant.from("2026-12-27T10:00:00Z");
const local: LocalClock = {
  wall: () => now,
  mono: () => Temporal.Duration.from({ seconds: 1 }),
};
let seed = 0;
const random: Random = {
  fill: (bytes) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = (seed++ * 31 + i) & 0xff;
  },
  unit: () => 0.5,
};

const session = (accessExpiresAt: Temporal.Instant): StoredSession => ({
  userId: "u1",
  deviceId: "d1",
  accessToken: "access-1",
  accessExpiresAt: accessExpiresAt.toString(),
  refreshToken: "refresh-1",
  refreshExpiresAt: now.add({ hours: 24 * 30 }).toString(),
});

/** A shell bridge whose secure store is a map. */
function shell(capable = true) {
  const values = new Map<string, string>();
  return {
    values,
    bridge: {
      capabilities: new Set(capable ? ["secureStore.v1"] : []),
      secureStore: {
        get: (key: string) => Promise.resolve(values.get(key) ?? null),
        set: (key: string, value: string) => {
          values.set(key, value);
          return Promise.resolve();
        },
        delete: (key: string) => {
          values.delete(key);
          return Promise.resolve();
        },
      },
    },
  };
}

interface Refresh {
  body: unknown;
  key: string | null;
}

/** The api's refresh route, answering as the test says. */
function server(answer: (call: number) => Response | Promise<Response>) {
  const refreshes: Refresh[] = [];
  const fetch = async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== "/v1/auth/refresh") {
      return new Response("{}", { status: 404 });
    }
    refreshes.push({
      body: await request.clone().json(),
      key: request.headers.get("idempotency-key"),
    });
    return answer(refreshes.length);
  };
  return { refreshes, fetch };
}

const wireInstant = (instant: Temporal.Instant) =>
  instant.toString({ fractionalSecondDigits: 3 });

const fresh = () =>
  Response.json({
    userId: "u1",
    deviceId: "d1",
    accessToken: "access-2",
    accessExpiresAt: wireInstant(now.add({ minutes: 15 })),
    refreshToken: "refresh-2",
    refreshExpiresAt: wireInstant(now.add({ hours: 24 * 30 })),
  });

const refused = () =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      status: 401,
      code: "auth.refresh_invalid",
      params: {},
      requestId: "r1",
    }),
    { status: 401, headers: { "content-type": "application/problem+json" } },
  );

function client(
  bridge: ReturnType<typeof shell>["bridge"],
  fetch: (request: Request) => Promise<Response>,
) {
  return createHttpClient({
    baseUrl: "http://api.test",
    client: "test/1",
    tokens: tokenStoreFor(bridge),
    fetch,
    local,
    random,
    maxAttempts: 1,
  });
}

const restore = (http: ReturnType<typeof client>, timeoutMs = 1000) =>
  restoreSession(http, { stored: true, local, random, timeoutMs });

describe("tokenStoreFor", () => {
  it("uses the secure store when the shell has one", async () => {
    const { bridge, values } = shell();
    await tokenStoreFor(bridge).save(session(now.add({ minutes: 10 })));
    expect(values.has(SESSION_KEY)).toBe(true);
  });

  it("keeps the session in memory without one", async () => {
    const { bridge, values } = shell(false);
    const store = tokenStoreFor(bridge);
    await store.save(session(now.add({ minutes: 10 })));
    expect(values.size).toBe(0);
    expect((await store.load())?.accessToken).toBe("access-1");
  });
});

describe("restoreSession in a shell", () => {
  it("is signed in after a relaunch with a fresh token, without a request", async () => {
    const { bridge, values } = shell();
    values.set(SESSION_KEY, JSON.stringify(session(now.add({ minutes: 10 }))));
    const api = server(() => fresh());
    const http = client(bridge, api.fetch);
    await restore(http);
    expect(await http.auth.state()).toEqual({
      kind: "signed_in",
      userId: "u1",
      deviceId: "d1",
    });
    expect(api.refreshes).toEqual([]);
  });

  it("refreshes an expired token and keeps the new pair", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    const api = server(() => fresh());
    const http = client(bridge, api.fetch);
    await restore(http);
    expect(api.refreshes).toHaveLength(1);
    expect(api.refreshes[0]!.body).toEqual({ refreshToken: "refresh-1" });
    const stored = JSON.parse(values.get(SESSION_KEY)!) as StoredSession;
    expect(stored.accessToken).toBe("access-2");
    expect(stored.refreshToken).toBe("refresh-2");
    expect(stored.refreshAttemptKey).toBeUndefined();
    expect((await http.auth.state()).kind).toBe("signed_in");
  });

  it("retries a refresh the app died during with the stored key", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify({
        ...session(now.subtract({ hours: 2 })),
        refreshAttemptKey: "019b5b9c-0000-7000-8000-000000000001",
      }),
    );
    const api = server(() => fresh());
    const http = client(bridge, api.fetch);
    await restore(http);
    expect(api.refreshes[0]!.key).toBe("019b5b9c-0000-7000-8000-000000000001");
    expect((await http.auth.state()).kind).toBe("signed_in");
  });

  it("stores the attempt key before the refresh goes out", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    let seenStored: StoredSession | undefined;
    const api = server(() => {
      seenStored = JSON.parse(values.get(SESSION_KEY)!) as StoredSession;
      return Promise.reject(new TypeError("offline"));
    });
    const http = client(bridge, api.fetch);
    await restore(http);
    expect(seenStored?.refreshAttemptKey).toBe(api.refreshes[0]!.key);
    // No answer: the session stays, with its key, for the next try.
    expect((await http.auth.state()).kind).toBe("signed_in");
    const stored = JSON.parse(values.get(SESSION_KEY)!) as StoredSession;
    expect(stored.refreshAttemptKey).toBe(api.refreshes[0]!.key);
  });

  it("clears the store and signs out when the refresh is refused", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    const api = server(() => refused());
    const http = client(bridge, api.fetch);
    const states: string[] = [];
    http.auth.onChange((state) => states.push(state.kind));
    await restore(http);
    expect(values.has(SESSION_KEY)).toBe(false);
    expect((await http.auth.state()).kind).toBe("signed_out");
    expect(states).toEqual(["signed_in", "signed_out"]);
  });

  it("does not wait for a server that does not answer", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    const api = server(() => new Promise<Response>(() => {}));
    const http = client(bridge, api.fetch);
    await restore(http, 10);
    expect((await http.auth.state()).kind).toBe("signed_in");
  });

  it("starts signed out with nothing stored", async () => {
    const { bridge } = shell();
    const api = server(() => fresh());
    const http = client(bridge, api.fetch);
    await restore(http);
    expect((await http.auth.state()).kind).toBe("signed_out");
    expect(api.refreshes).toEqual([]);
  });

  it("sign-out clears the stored session", async () => {
    const { bridge, values } = shell();
    values.set(SESSION_KEY, JSON.stringify(session(now.add({ minutes: 10 }))));
    const http = client(bridge, server(() => fresh()).fetch);
    await restore(http);
    await http.signOut();
    expect(values.has(SESSION_KEY)).toBe(false);
    expect((await http.auth.state()).kind).toBe("signed_out");
  });
});

describe("restoreSession on the web", () => {
  it("trades the cookie for a session", async () => {
    const { bridge } = shell(false);
    const api = server(() => fresh());
    const http = client(bridge, api.fetch);
    await restoreSession(http, { stored: false, local, random });
    expect(api.refreshes[0]!.body).toEqual({});
    expect((await http.auth.state()).kind).toBe("signed_in");
  });

  it("starts signed out without a cookie", async () => {
    const { bridge } = shell(false);
    const http = client(bridge, server(() => refused()).fetch);
    expect(await restoreSession(http, { stored: false, local, random }))
      .toBe(false);
    expect((await http.auth.state()).kind).toBe("signed_out");
  });

  it("says when the api could not be reached", async () => {
    const { bridge } = shell(false);
    const http = client(
      bridge,
      server(() => Promise.reject(new TypeError("offline"))).fetch,
    );
    expect(await restoreSession(http, { stored: false, local, random }))
      .toBe(true);
    expect((await http.auth.state()).kind).toBe("signed_out");
  });
});

describe("leaveWhenSessionEnds", () => {
  it("goes to Welcome from a screen that needs an account", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    const http = client(bridge, server(() => refused()).fetch);
    await http.auth.state();
    const went: string[] = [];
    leaveWhenSessionEnds(http.auth, () => true, (path) => went.push(path));
    await http.auth.refresh().catch(() => {});
    expect(went).toEqual(["/welcome"]);
  });

  it("stays on a screen that does not need one", async () => {
    const { bridge, values } = shell();
    values.set(
      SESSION_KEY,
      JSON.stringify(session(now.subtract({ hours: 2 }))),
    );
    const http = client(bridge, server(() => refused()).fetch);
    await http.auth.state();
    const went: string[] = [];
    leaveWhenSessionEnds(http.auth, () => false, (path) => went.push(path));
    await http.auth.refresh().catch(() => {});
    expect(went).toEqual([]);
  });
});

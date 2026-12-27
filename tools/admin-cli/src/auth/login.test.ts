import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { AdminApiError, AdminClient } from "../unlock/client.ts";
import { login, logout } from "./login.ts";
import type { StoredLogin, TokenStore } from "./store.ts";

const URL_ = "https://staging.example.com";
const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const TOKEN = "jlat.ses_AAAAAAAAAAAAAAAAAAAAAA.secret-value-1234567890";
const DEVICE_CODE = "device-code-secret-0123456789";

type Reply = Response | Error;

function setup(replies: Record<string, Reply[]>) {
  let now = T0;
  const out: string[] = [];
  const err: string[] = [];
  const sleeps: number[] = [];
  const requests: { path: string; auth: string | null; body: unknown }[] = [];
  const saved = new Map<string, StoredLogin>();
  const tokens: TokenStore = {
    get: (server) => Promise.resolve(saved.get(server) ?? null),
    set: (server, value) => {
      saved.set(server, value);
      return Promise.resolve("keychain");
    },
    delete: (server) => {
      saved.delete(server);
      return Promise.resolve();
    },
  };
  const fetch: typeof globalThis.fetch = (input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push({
      path,
      auth: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(String(init?.body)),
    });
    const next = replies[path]?.shift();
    if (next === undefined) throw new Error(`no reply for ${path}`);
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  const deps = {
    tokens,
    now: () => now,
    sleep: (ms: number) => {
      sleeps.push(ms);
      now = now.add({ milliseconds: ms });
      return Promise.resolve();
    },
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
  };
  const client = (token?: string) =>
    new AdminClient({ baseUrl: URL_, fetch, ...(token ? { token } : {}) });
  return { deps, out, err, sleeps, requests, saved, client };
}

const problem = (code: string, status: number) =>
  Response.json({ code, params: {} }, { status });

const START = () =>
  Response.json({
    deviceCode: DEVICE_CODE,
    userCode: "BCDF-GHJK",
    expiresAt: "2026-12-23T10:10:00.000Z",
    interval: "PT5S",
  });

const GRANTED = () =>
  Response.json({
    accessToken: TOKEN,
    accessExpiresAt: "2026-12-23T14:00:00.000Z",
    scopes: ["unlock", "deploy"],
  });

Deno.test("login shows the code, polls at the interval, keeps the token and prints nothing secret", async () => {
  const t = setup({
    "/v1/auth/admin/device": [START()],
    "/v1/auth/admin/device/token": [
      problem("auth.device_pending", 400),
      problem("auth.device_slow_down", 429),
      problem("auth.device_pending", 400),
      GRANTED(),
    ],
  });
  assertEquals(await login(t.deps, t.client(), URL_), 0);
  // 5 s, then 5 s, then slowed down by 5 s for the rest.
  assertEquals(t.sleeps, [5000, 5000, 10000, 10000]);
  assert(t.out.some((l) => l.trim() === "BCDF-GHJK"));
  // It names the screen that approves it.
  assertMatch(t.out.join("\n"), /Profile > Admin sign-in \(\/profile\/admin\)/);
  assertMatch(t.out.join("\n"), /signed in with scopes unlock, deploy/);
  assertMatch(t.out.join("\n"), /OS keychain/);
  assertEquals(t.saved.get(URL_), {
    accessToken: TOKEN,
    accessExpiresAt: "2026-12-23T14:00:00Z",
    scopes: ["unlock", "deploy"],
  });
  const printed = [...t.out, ...t.err].join("\n");
  assertFalse(printed.includes(TOKEN));
  assertFalse(printed.includes("secret-value"));
  assertFalse(printed.includes(DEVICE_CODE));
  // The sign-in calls carry no credentials. The device code is the proof.
  assert(t.requests.every((r) => r.auth === null));
  assertEquals(t.requests[1]!.body, { deviceCode: DEVICE_CODE });
});

Deno.test("login stops when the code expires or the admin was switched off", async () => {
  // The server says so.
  const gone = setup({
    "/v1/auth/admin/device": [START()],
    "/v1/auth/admin/device/token": [problem("auth.device_expired", 410)],
  });
  assertEquals(await login(gone.deps, gone.client(), URL_), 1);
  assertMatch(gone.err.join("\n"), /expired/);
  assertEquals(gone.saved.size, 0);

  // Nobody approved in time: the CLI gives up by itself.
  const waiting = setup({
    "/v1/auth/admin/device": [START()],
    "/v1/auth/admin/device/token": Array.from(
      { length: 200 },
      () => problem("auth.device_pending", 400),
    ),
  });
  assertEquals(await login(waiting.deps, waiting.client(), URL_), 1);
  assertMatch(waiting.err.join("\n"), /code expired/);
  assertEquals(waiting.sleeps.length, 120);

  // Another problem is passed on.
  const odd = setup({
    "/v1/auth/admin/device": [START()],
    "/v1/auth/admin/device/token": [problem("rate_limit.exceeded", 429)],
  });
  let thrown: unknown;
  try {
    await login(odd.deps, odd.client(), URL_);
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof AdminApiError);
  assertEquals(thrown.code, "rate_limit.exceeded");
});

Deno.test("logout ends the session on the server and removes it here", async () => {
  const t = setup({
    "/admin/auth/logout": [Response.json({})],
  });
  t.saved.set(URL_, {
    accessToken: TOKEN,
    accessExpiresAt: "2026-12-23T14:00:00Z",
    scopes: ["unlock"],
  });
  assertEquals(await logout(t.deps, URL_, (token) => t.client(token)), 0);
  assertEquals(t.requests[0]!.auth, `Bearer ${TOKEN}`);
  assertEquals(t.saved.size, 0);
  assertEquals(t.out, ["signed out"]);
  assertFalse(t.out.join("\n").includes(TOKEN));

  // Nothing stored: nothing to do.
  assertEquals(await logout(t.deps, URL_, (token) => t.client(token)), 0);
  assertEquals(t.out.at(-1), "not signed in");
  assertEquals(t.requests.length, 1);
});

Deno.test("logout removes the local session even if the server cannot be reached", async () => {
  const t = setup({
    "/admin/auth/logout": [new TypeError("connection refused")],
  });
  t.saved.set(URL_, {
    accessToken: TOKEN,
    accessExpiresAt: "2026-12-23T14:00:00Z",
    scopes: ["unlock"],
  });
  assertEquals(await logout(t.deps, URL_, (token) => t.client(token)), 0);
  assertEquals(t.saved.size, 0);
  assertMatch(t.out.join("\n"), /ends on its own/);

  // A session that the server no longer knows is simply gone.
  const old = setup({
    "/admin/auth/logout": [problem("auth.unauthenticated", 401)],
  });
  old.saved.set(URL_, {
    accessToken: TOKEN,
    accessExpiresAt: "2026-12-23T14:00:00Z",
    scopes: ["unlock"],
  });
  assertEquals(await logout(old.deps, URL_, (token) => old.client(token)), 0);
  assertEquals(old.out, ["signed out"]);
});

// Email code and magic link sign-in, through the whole HTTP stack.
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import type { MemoryMailer } from "../drivers/mailer.ts";
import { DEFAULT_POLICY_LIMITS } from "./rate.ts";
import { REFRESH_GRACE } from "./sessions.ts";
import {
  lastMail,
  newKey,
  problemOf,
  sendBody,
  setup,
  startEmail,
  WEB_CLIENT,
  WEB_ORIGIN,
} from "./signin-testing.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

Deno.test("a code signs a new address in and creates the account", async () => {
  const h = setup();
  const mail = await startEmail(h, "Ada@Example.com");
  assertEquals(mail.start.expiresAt, "2026-12-23T10:10:00.000Z");
  assertEquals(
    h.t.mailer.sent[0]!.subject,
    `${mail.code} is your Jet Lag code`,
  );
  assertStringIncludes(mail.html, mail.code);

  const res = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  const session = await res.json();
  assertEquals(session.isNewUser, true);
  assertEquals(session.hasPasskey, false);
  assert(typeof session.refreshToken === "string");

  const me =
    await (await h.call("GET", "/v1/me", { token: session.accessToken }))
      .json();
  assertEquals(me.email, "ada@example.com");
  assertEquals(me.emailVerified, true);
  assertEquals(me.displayName, null);
  assertEquals(me.userId, session.userId);

  // The device comes from X-Client.
  const device = h.t.storage.main.prepare(
    "SELECT platform, native_build, bridge_version, locale FROM devices",
  ).get();
  assertEquals({ ...device }, {
    platform: "ios",
    native_build: "2026.12.3",
    bridge_version: "3.2",
    locale: "de-CH",
  });
});

Deno.test("a known address signs in to its account", async () => {
  const h = setup();
  const first = await startEmail(h, "ada@example.com");
  const created = await (await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: first.challengeId, code: first.code },
  })).json();

  h.t.clock.advance(minutes(30));
  const second = await startEmail(h, "ADA@example.com");
  const again = await (await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: second.challengeId, code: second.code },
  })).json();
  assertEquals(again.userId, created.userId);
  assertEquals(again.isNewUser, false);
  assertNotEquals(again.accessToken, created.accessToken);
});

Deno.test("known and unknown addresses get the same answer", async () => {
  const h = setup();
  const first = await startEmail(h, "ada@example.com");
  await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: first.challengeId, code: first.code },
  });
  h.t.clock.advance(minutes(30));

  const shape = (value: unknown) =>
    JSON.stringify(
      value,
      (_, v) =>
        typeof v === "string" ? v.replace(/vch_[A-Za-z0-9_-]{22}/g, "ID") : v,
    );
  const known = await startEmail(h, "ada@example.com");
  const unknown = await startEmail(h, "grace@example.com");
  // Same shape, and both got an email with a code and a link.
  assertEquals(
    shape({ ...known.start, expiresAt: "t" }),
    shape({ ...unknown.start, expiresAt: "t" }),
  );
  assertEquals(h.t.mailer.sent.length, 3);
});

Deno.test("codes are single use", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const body = { challengeId: mail.challengeId, code: mail.code };
  assertEquals(
    (await h.call("POST", "/v1/auth/email/verify", { body })).status,
    200,
  );
  const again = await h.call("POST", "/v1/auth/email/verify", { body });
  assertEquals(again.status, 422);
  assertEquals((await problemOf(again)).code, "auth.code_expired");
  // The link of the same challenge is spent as well.
  const link = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, linkToken: mail.linkToken },
  });
  assertEquals((await problemOf(link)).code, "auth.code_expired");
});

Deno.test("five wrong codes lock the challenge, even for the right code", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const wrong = mail.code === "000000" ? "111111" : "000000";
  for (let left = 4; left >= 0; left--) {
    const res = await h.call("POST", "/v1/auth/email/verify", {
      body: { challengeId: mail.challengeId, code: wrong },
    });
    assertEquals(res.status, 422);
    const problem = await problemOf(res);
    assertEquals(problem.code, "auth.code_invalid");
    assertEquals(problem.params, { attemptsLeft: left });
  }
  const locked = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals((await problemOf(locked)).code, "auth.code_expired");
  // The link still has its own, unguessable token, so it keeps working.
  const link = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, linkToken: mail.linkToken },
  });
  assertEquals(link.status, 200);
  const kinds = h.t.storage.main.prepare(
    "SELECT kind FROM security_audit WHERE kind LIKE 'email.%' ORDER BY at, rowid",
  ).all().map((r) => r.kind);
  assert(kinds.includes("email.locked"));
});

Deno.test("a code lasts ten minutes and a link fifteen", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  h.t.clock.advance(minutes(10));
  const late = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals((await problemOf(late)).code, "auth.code_expired");

  const preview = await h.call(
    "GET",
    `/v1/auth/email/link/${mail.linkToken}`,
  );
  assertEquals(preview.status, 200);
  h.t.clock.advance(minutes(5));
  const expired = await h.call(
    "GET",
    `/v1/auth/email/link/${mail.linkToken}`,
  );
  assertEquals(expired.status, 404);
  assertEquals((await problemOf(expired)).code, "auth.link_invalid");
});

Deno.test("a magic link is looked up without effect and then used once", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  // A mail scanner that opens the link twice changes nothing.
  for (let i = 0; i < 2; i++) {
    const res = await h.call("GET", `/v1/auth/email/link/${mail.linkToken}`);
    assertEquals(res.status, 200);
    assertEquals(await res.json(), { challengeId: mail.challengeId });
  }
  const res = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, linkToken: mail.linkToken },
  });
  assertEquals(res.status, 200);
  assertEquals((await res.json()).isNewUser, true);

  assertEquals(
    (await h.call("GET", `/v1/auth/email/link/${mail.linkToken}`)).status,
    404,
  );
  const reuse = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, linkToken: mail.linkToken },
  });
  assertEquals((await problemOf(reuse)).code, "auth.code_expired");
});

Deno.test("a link token of another challenge does not work", async () => {
  const h = setup();
  const a = await startEmail(h, "ada@example.com");
  const b = await startEmail(h, "grace@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: a.challengeId, linkToken: b.linkToken },
  });
  assertEquals((await problemOf(res)).code, "auth.code_expired");
  const forged = await h.call("GET", `/v1/auth/email/link/${a.challengeId}.x`);
  assertEquals(forged.status, 404);
});

Deno.test("verify takes either a code or a link token, not both", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  for (
    const body of [
      { challengeId: mail.challengeId },
      { challengeId: mail.challengeId, code: mail.code, linkToken: "x" },
      { challengeId: mail.challengeId, code: "12345" },
    ]
  ) {
    const res = await h.call("POST", "/v1/auth/email/verify", { body });
    assertEquals(res.status, 422, JSON.stringify(body));
  }
  const unknown = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: "vch_does_not_exist", code: "123456" },
  });
  assertEquals((await problemOf(unknown)).code, "auth.code_expired");
});

Deno.test("codes and links are stored as hashes", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const rows = JSON.stringify(
    h.t.storage.main.prepare("SELECT * FROM verification_challenges").all(),
  );
  assertFalse(rows.includes(mail.linkToken.split(".")[1]!));
  assertFalse(rows.includes(`"${mail.code}"`));
  const row = h.t.storage.main.prepare(
    "SELECT code_hash, link_token_hash FROM verification_challenges",
  ).get() as { code_hash: string; link_token_hash: string };
  assertEquals(row.code_hash.length, 64);
  assertEquals(row.link_token_hash.length, 64);
});

Deno.test("codes and addresses are never logged or audited in clear text", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada.secret@example.com");
  await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: "999999" },
  });
  await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  const audit = JSON.stringify(
    h.t.storage.main.prepare("SELECT * FROM security_audit").all(),
  );
  for (const text of [h.t.logs.join("\n"), audit]) {
    assertFalse(text.includes("ada.secret"));
    assertFalse(text.includes(mail.code));
    assertFalse(text.includes(mail.linkToken.split(".")[1]!));
  }
  assertStringIncludes(h.t.logs.join("\n"), "auth.sign_in");
});

Deno.test("sends are limited per address, per network and per device", async () => {
  const h = setup();
  const start = async (
    email: string,
    o: { ip?: string; deviceId?: string } = {},
  ) =>
    h.call("POST", "/v1/auth/email/start", {
      ip: o.ip ?? "192.0.2.10",
      body: {
        ...await sendBody(h, email, { ip: o.ip ?? "192.0.2.10" }),
        ...(o.deviceId ? { deviceId: o.deviceId } : {}),
      },
    });

  // 3 per address in 15 minutes.
  for (let i = 0; i < 3; i++) {
    assertEquals((await start("ada@example.com")).status, 200);
  }
  const limited = await start("ada@example.com");
  assertEquals(limited.status, 429);
  const problem = await problemOf(limited);
  assertEquals(problem.code, "rate_limit.exceeded");
  assertEquals(problem.params, { retryAfter: 900 });
  assertEquals(h.t.mailer.sent.length, 3);
  // Another spelling of the same address counts as the same address.
  assertEquals((await start("ADA@example.com")).status, 429);
  // 15 minutes later it works again, up to 10 a day.
  h.t.clock.advance(minutes(16));
  assertEquals((await start("ada@example.com")).status, 200);

  // 30 per network (/24) in an hour.
  const h2 = setup();
  const ipStart = async (n: number, ip: string) =>
    h2.call("POST", "/v1/auth/email/start", {
      ip,
      body: await sendBody(h2, `user${n}@example.com`, { ip }),
    });
  for (let i = 0; i < 30; i++) {
    assertEquals((await ipStart(i, `198.51.100.${i % 200}`)).status, 200);
  }
  assertEquals((await ipStart(99, "198.51.100.250")).status, 429);
  assertEquals((await ipStart(99, "203.0.113.1")).status, 200);

  // 10 per device in an hour.
  const h3 = setup();
  const device = "dev_AAAAAAAAAAAAAAAAAAAAAA";
  for (let i = 0; i < 10; i++) {
    const ip = `203.0.${i}.1`;
    const res = await h3.call("POST", "/v1/auth/email/start", {
      ip,
      body: {
        ...await sendBody(h3, `user${i}@example.com`, { ip }),
        deviceId: device,
      },
    });
    assertEquals(res.status, 200);
  }
  const res = await h3.call("POST", "/v1/auth/email/start", {
    ip: "203.0.99.1",
    body: {
      ...await sendBody(h3, "user99@example.com", { ip: "203.0.99.1" }),
      deviceId: device,
    },
  });
  assertEquals(res.status, 429);
});

Deno.test("verify attempts are limited per network", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  let status = 0;
  for (let i = 0; i < 31; i++) {
    const res = await h.call("POST", "/v1/auth/email/verify", {
      body: { challengeId: "vch_AAAAAAAAAAAAAAAAAAAAAA", code: "123456" },
    });
    status = res.status;
    await res.body?.cancel();
  }
  assertEquals(status, 429);
  // Another network is not affected.
  const ok = await h.call("POST", "/v1/auth/email/verify", {
    ip: "203.0.113.5",
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(ok.status, 200);
});

Deno.test("the route limits of the policies slow down a noisy client", async () => {
  const h = setup({ policyLimits: DEFAULT_POLICY_LIMITS });
  const status = (ip: string) => h.call("GET", "/v1/server/status", { ip });
  let last = 0;
  for (let i = 0; i < 121; i++) {
    const res = await status("192.0.2.77");
    last = res.status;
    await res.body?.cancel();
  }
  assertEquals(last, 429);
  assertEquals(
    (await problemOf(await status("192.0.2.77"))).code,
    "rate_limit.exceeded",
  );
  assertEquals((await status("203.0.113.9")).status, 200);
  // After the window the client is let in again.
  h.t.clock.advance(minutes(2));
  assertEquals((await status("192.0.2.77")).status, 200);
});

Deno.test("a mailer that fails gives 503 and leaves no challenge behind", async () => {
  const h = setup();
  const mailer = h.t.mailer as MemoryMailer;
  mailer.send = () => Promise.reject(new Error("smtp down"));
  const res = await h.call("POST", "/v1/auth/email/start", {
    body: await sendBody(h, "ada@example.com"),
  });
  assertEquals(res.status, 503);
  assertEquals((await problemOf(res)).code, "server.unavailable");
  const n = h.t.storage.main.prepare(
    "SELECT COUNT(*) AS n FROM verification_challenges",
  ).get() as { n: number };
  assertEquals(n.n, 0);
});

Deno.test("the email is in the user's language", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com", {
    body: { locale: "de-CH" } as never,
  });
  // Only English is shipped. Other locales fall back to it.
  assertStringIncludes(mail.text, "Enter this code in the app.");
  assertStringIncludes(mail.text, "10 minutes");
  assertStringIncludes(mail.text, "15 minutes");
  await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  const me = h.t.storage.main.prepare("SELECT locale FROM users").get();
  assertEquals(me!.locale, "de-CH");
});

Deno.test("sign-in routes need X-Client", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    client: null,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(res.status, 400);
  assertEquals((await problemOf(res)).code, "request.malformed");
});

Deno.test("web clients get the refresh token as an HttpOnly cookie", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const verify = {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    body: { challengeId: mail.challengeId, code: mail.code },
  };
  const res = await h.call("POST", "/v1/auth/email/verify", verify);
  assertEquals(res.status, 200);
  const session = await res.json();
  assertEquals(session.refreshToken, null);
  const cookie = res.headers.get("set-cookie")!;
  assert(cookie.startsWith("jl_refresh=jlrt."));
  for (
    const attribute of [
      "HttpOnly",
      "Secure",
      "SameSite=Strict",
      "Path=/v1/auth/refresh",
      "Max-Age=5184000",
    ]
  ) {
    assertStringIncludes(cookie, attribute);
  }
  const pair = cookie.split(";")[0]!;

  // Refresh with the cookie alone.
  h.t.clock.advance(minutes(20));
  const refreshed = await h.call("POST", "/v1/auth/refresh", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    cookie: pair,
    body: {},
  });
  assertEquals(refreshed.status, 200);
  const next = await refreshed.json();
  assertEquals(next.refreshToken, null);
  const nextPair = refreshed.headers.get("set-cookie")!.split(";")[0]!;
  assertNotEquals(nextPair, pair);
  assertEquals(
    (await h.call("GET", "/v1/me", { token: next.accessToken })).status,
    200,
  );

  // The old cookie is a reuse once the grace has passed: refused, cookie
  // cleared, session gone.
  h.t.clock.advance(REFRESH_GRACE.add({ seconds: 1 }));
  const reuse = await h.call("POST", "/v1/auth/refresh", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    cookie: pair,
    body: {},
  });
  assertEquals(reuse.status, 401);
  assertStringIncludes(reuse.headers.get("set-cookie")!, "Max-Age=0");
  assertEquals(
    (await h.call("GET", "/v1/me", { token: next.accessToken })).status,
    401,
  );
});

Deno.test("a cancelled web refresh is answered again with the same cookie, once", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  const pair = res.headers.get("set-cookie")!.split(";")[0]!;
  await res.body?.cancel();
  const refresh = () =>
    h.call("POST", "/v1/auth/refresh", {
      client: WEB_CLIENT,
      origin: WEB_ORIGIN,
      cookie: pair,
      body: {},
    });

  h.t.clock.advance(minutes(20));
  const first = await refresh();
  assertEquals(first.status, 200);
  const firstPair = first.headers.get("set-cookie")!.split(";")[0]!;
  const firstBody = await first.json();
  // The page was navigated away before it saw the answer. The next boot
  // presents the cookie it still has.
  h.t.clock.advance(Temporal.Duration.from({ seconds: 3 }));
  const again = await refresh();
  assertEquals(again.status, 200);
  assertEquals(again.headers.get("set-cookie")!.split(";")[0], firstPair);
  assertEquals(await again.json(), firstBody);
  assertEquals(
    (await h.call("GET", "/v1/me", { token: firstBody.accessToken })).status,
    200,
  );
  // A third try with the same cookie is theft: the session ends.
  const third = await refresh();
  assertEquals(third.status, 401);
  assertStringIncludes(third.headers.get("set-cookie")!, "Max-Age=0");
  assertEquals(
    (await h.call("GET", "/v1/me", { token: firstBody.accessToken })).status,
    401,
  );
});

Deno.test("the refresh cookie is only honoured for our own origin", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  const pair = res.headers.get("set-cookie")!.split(";")[0]!;
  await res.body?.cancel();

  for (
    const attempt of [
      { origin: "https://evil.example" },
      {},
      { origin: "null" },
    ]
  ) {
    const refused = await h.call("POST", "/v1/auth/refresh", {
      client: WEB_CLIENT,
      cookie: pair,
      body: {},
      ...attempt,
    });
    assertEquals(refused.status, 403, JSON.stringify(attempt));
    assertEquals((await problemOf(refused)).code, "auth.forbidden");
  }
  // No X-Client: not a web client by our rules, so no cookie is read.
  const noClient = await h.call("POST", "/v1/auth/refresh", {
    client: null,
    origin: WEB_ORIGIN,
    cookie: pair,
    body: {},
  });
  assertEquals(noClient.status, 401);
  // Signing in from a foreign origin sets no cookie either.
  const mail2 = await startEmail(h, "grace@example.com");
  const foreign = await h.call("POST", "/v1/auth/email/verify", {
    client: WEB_CLIENT,
    origin: "https://evil.example",
    body: { challengeId: mail2.challengeId, code: mail2.code },
  });
  assertEquals(foreign.status, 403);
  assertEquals(foreign.headers.get("set-cookie"), null);
});

Deno.test("native clients keep the token in the body and get no cookie", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(res.headers.get("set-cookie"), null);
  const session = await res.json();
  const refreshed = await h.call("POST", "/v1/auth/refresh", {
    body: { refreshToken: session.refreshToken },
  });
  assertEquals(refreshed.status, 200);
  assertEquals(refreshed.headers.get("set-cookie"), null);
  // A cookie is of no use to a native client.
  const nothing = await h.call("POST", "/v1/auth/refresh", {
    cookie: `jl_refresh=${session.refreshToken}`,
    body: {},
  });
  assertEquals(nothing.status, 401);
});

Deno.test("web logout ends the session of the access token and clears the cookie", async () => {
  const h = setup();
  const mail = await startEmail(h, "ada@example.com");
  const res = await h.call("POST", "/v1/auth/email/verify", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  const session = await res.json();
  const forbidden = await h.call("POST", "/v1/auth/logout", {
    client: WEB_CLIENT,
    token: session.accessToken,
    body: {},
  });
  assertEquals(forbidden.status, 403);
  const out = await h.call("POST", "/v1/auth/logout", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    token: session.accessToken,
    body: {},
  });
  assertEquals(out.status, 200);
  assertStringIncludes(out.headers.get("set-cookie")!, "Max-Age=0");
  assertEquals(
    (await h.call("GET", "/v1/me", { token: session.accessToken })).status,
    401,
  );
});

Deno.test("sign-in answers 503 when it is not configured", async () => {
  const h = setup();
  const { createApp } = await import("../server.ts");
  const { createAuth } = await import("./mod.ts");
  const app = createApp({
    logger: h.t.logger,
    auth: createAuth({ db: h.t.storage.main, clock: h.t.clock }),
  });
  const res = await app.handler(
    new Request("http://localhost/v1/auth/email/start", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": newKey(),
      },
      body: JSON.stringify({ email: "ada@example.com", purpose: "signin" }),
    }),
  );
  assertEquals(res.status, 503);
});

Deno.test("the e2e token skips the sign-in limits, and nothing else does", async () => {
  const token = "e2e-bypass-token-0000000000000000";
  const h = setup({
    policyLimits: DEFAULT_POLICY_LIMITS,
    e2eRateLimitBypass: token,
  });
  const signIn = async (email: string, headers: Record<string, string>) => {
    const started = await h.call("POST", "/v1/auth/email/start", {
      headers,
      body: await sendBody(h, email, { headers }),
    });
    if (started.status !== 200) return started.status;
    const { challengeId } = await started.json() as { challengeId: string };
    const verified = await h.call("POST", "/v1/auth/email/verify", {
      headers,
      body: { challengeId, code: lastMail(h.t, email).code },
    });
    await verified.body?.cancel();
    return verified.status;
  };
  // Far more sign-ins than any limit allows, from one address and one
  // network, without the clock moving.
  const bypass = { "x-e2e-rate-limit-bypass": token };
  for (let i = 0; i < 40; i++) {
    assertEquals(await signIn("e2e@jetlag.test", bypass), 200);
  }
  // A wrong token and no token are counted as before.
  const others: Record<string, string>[] = [
    { "x-e2e-rate-limit-bypass": "nope" },
    {},
  ];
  for (const headers of others) {
    const other = setup({ e2eRateLimitBypass: token });
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const res = await other.call("POST", "/v1/auth/email/start", {
        headers,
        body: await sendBody(other, "ada@example.com"),
      });
      statuses.push(res.status);
      await res.body?.cancel();
    }
    assertEquals(statuses, [200, 200, 200, 429]);
  }
});

Deno.test("without an e2e token the bypass header does nothing", async () => {
  const h = setup();
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const res = await h.call("POST", "/v1/auth/email/start", {
      headers: { "x-e2e-rate-limit-bypass": "" },
      body: await sendBody(h, "ada@example.com"),
    });
    statuses.push(res.status);
    await res.body?.cancel();
  }
  assertEquals(statuses, [200, 200, 200, 429]);
});

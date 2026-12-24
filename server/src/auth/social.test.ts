// Apple and Google sign-in: the service, the verifier and the routes. The
// dev issuer runs in the test and `jose` reaches it through an injected fetch,
// so nothing leaves the process (one test serves it on 127.0.0.1).
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import type { Problem } from "@jetlag/api";
import { FakeClock } from "@jetlag/time";
import { parseConfig } from "../config.ts";
import {
  DEV_CLIENT_IDS,
  type DevFixture,
  DevIssuer,
  devIssuerConfigs,
} from "../drivers/identity-dev.ts";
import {
  checkClaims,
  type IssuerConfig,
  JoseIdentityProvider,
} from "../drivers/identity-jose.ts";
import {
  IdentityError,
  type IdentityProviderName,
  IdentityUnavailableError,
} from "../drivers/identity.ts";
import { createIdentityProvider } from "../drivers/mod.ts";
import { createApp } from "../server.ts";
import { base64urlEncode } from "../drivers/push-crypto.ts";
import { SocialError } from "./social.ts";
import { createTestAuth, START, type TestAuth } from "./testing.ts";
import { hashSecret } from "./tokens.ts";

const BASE = "http://dev-idp.test";

const FIXTURES: DevFixture[] = [
  {
    id: "ada",
    provider: "google",
    sub: "g-ada",
    name: "Ada Lovelace",
    email: "Ada@Example.test",
    emailVerified: true,
  },
  {
    id: "una",
    provider: "google",
    sub: "g-una",
    email: "una@example.test",
    emailVerified: false,
  },
  {
    id: "grace",
    provider: "apple",
    sub: "a-grace",
    email: "grace@example.test",
    emailVerified: true,
  },
  // The same person at a later sign-in: Apple sends the email only once.
  { id: "grace-later", provider: "apple", sub: "a-grace" },
  {
    id: "relay",
    provider: "apple",
    sub: "a-relay",
    email: "x7k2@privaterelay.appleid.com",
    emailVerified: true,
    privateRelay: true,
  },
  { id: "bare", provider: "apple", sub: "a-bare" },
];

async function setup(
  options: { providers?: Partial<Record<IdentityProviderName, IssuerConfig>> } =
    {},
) {
  const ref: { issuer?: DevIssuer } = {};
  let calls = 0;
  let down = false;
  const t = createTestAuth({
    identity: (clock) =>
      new JoseIdentityProvider({
        clock,
        providers: options.providers ?? devIssuerConfigs(BASE),
        fetch: (url, init) => {
          calls++;
          if (down) return Promise.reject(new TypeError("offline"));
          return ref.issuer!.handler(new Request(url, init));
        },
        jwks: { cooldownDuration: 0 },
      }),
  });
  const issuer = await DevIssuer.create({
    clock: t.clock,
    baseUrl: BASE,
    fixtures: FIXTURES,
  });
  ref.issuer = issuer;
  const social = t.auth.social!;

  /** A nonce, and the token that the provider would sign for it. */
  async function token(
    fixture: string,
    options: { audience?: string; nonce?: string } = {},
  ) {
    const issued = await social.issueNonce();
    const hash = await hashSecret(options.nonce ?? issued.nonce);
    const idToken = await issuer.issue(fixture, hash, options);
    assert(idToken !== null);
    return { nonce: issued.nonce, idToken };
  }

  async function signIn(
    fixture: string,
    options: {
      platform?: "web" | "ios" | "android";
      audience?: string;
      displayName?: string;
    } = {},
  ) {
    const provider = FIXTURES.find((f) => f.id === fixture)!.provider;
    const { nonce, idToken } = await token(fixture, options);
    return await social.signIn(provider, {
      idToken,
      nonce,
      device: { platform: options.platform ?? "ios" },
      ...(options.displayName === undefined
        ? {}
        : { displayName: options.displayName }),
    });
  }
  return {
    t,
    issuer,
    social,
    token,
    signIn,
    fetchCalls: () => calls,
    goOffline: () => (down = true),
  };
}

function rows(t: TestAuth, sql: string): Record<string, unknown>[] {
  return t.storage.main.prepare(sql).all() as Record<string, unknown>[];
}

Deno.test("a new Google account is created with its verified email", async () => {
  const s = await setup();
  const result = await s.signIn("ada");
  assertEquals(result.isNewUser, true);
  assertEquals(result.emailVerified, true);

  const profile = s.t.auth.accounts.getProfile(result.session.userId)!;
  assertEquals(profile.displayName, "Ada Lovelace");
  assertEquals(profile.emailVerified, true);
  assertEquals(profile.email, "ada@example.test");
  assertEquals(
    rows(
      s.t,
      "SELECT provider, subject, is_private_relay FROM oauth_identities",
    ),
    [{ provider: "google", subject: "g-ada", is_private_relay: 0 }],
  );
  // The session is a normal one.
  const grant = await s.t.auth.sessions.authenticateAccess(
    result.session.accessToken,
  );
  assertEquals(grant?.userId, result.session.userId);
});

Deno.test("signing in again finds the same account", async () => {
  const s = await setup();
  const first = await s.signIn("ada");
  const again = await s.signIn("ada", { displayName: "Someone else" });
  assertEquals(again.isNewUser, false);
  assertEquals(again.session.userId, first.session.userId);
  assertEquals(
    s.t.auth.accounts.getProfile(first.session.userId)!.displayName,
    "Ada Lovelace",
  );
  assertEquals(rows(s.t, "SELECT id FROM users").length, 1);
});

Deno.test("an email of an existing account is not linked", async () => {
  const s = await setup();
  const existing = s.t.auth.accounts.createUser({
    displayName: "Real Ada",
    locale: "en",
    verified: true,
  });
  s.t.storage.main.prepare(
    `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
       verified_at, is_primary)
     VALUES ('con_x', ?, 'email', 'ada@example.test', ?, 1)`,
  ).run(existing, "2026-12-01T00:00:00.000Z");

  // The provider spells the address differently.
  const error = await assertRejects(() => s.signIn("ada"), SocialError);
  assertEquals(error.code, "email_in_use");
  assertEquals(rows(s.t, "SELECT id FROM users").length, 1);
  assertEquals(rows(s.t, "SELECT id FROM oauth_identities").length, 0);
  assertEquals(rows(s.t, "SELECT id FROM sessions").length, 0);
});

Deno.test("an email the provider does not vouch for is ignored", async () => {
  const s = await setup();
  const existing = s.t.auth.accounts.createUser({
    displayName: "Una",
    locale: "en",
    verified: true,
  });
  s.t.storage.main.prepare(
    `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
       verified_at, is_primary)
     VALUES ('con_y', ?, 'email', 'una@example.test', ?, 1)`,
  ).run(existing, "2026-12-01T00:00:00.000Z");

  const result = await s.signIn("una");
  assertEquals(result.isNewUser, true);
  assertEquals(result.emailVerified, false);
  assertFalse(result.session.userId === existing);
  assertEquals(rows(s.t, "SELECT id FROM user_contacts").length, 1);
  // The account can only reach the verification routes.
  const profile = s.t.auth.accounts.getProfile(result.session.userId)!;
  assertEquals(profile.emailVerified, false);
  assertEquals(profile.email, null);
});

Deno.test("Apple private relay emails count as verified", async () => {
  const s = await setup();
  const result = await s.signIn("relay");
  assertEquals(result.emailVerified, true);
  assertEquals(
    s.t.auth.accounts.getProfile(result.session.userId)!.email,
    "x7k2@privaterelay.appleid.com",
  );
  assertEquals(
    rows(s.t, "SELECT is_private_relay, email_verified FROM oauth_identities"),
    [{ is_private_relay: 1, email_verified: 1 }],
  );
});

Deno.test("a later Apple sign-in without email still works", async () => {
  const s = await setup();
  const first = await s.signIn("grace", { displayName: "Grace" });
  const later = await s.signIn("grace-later");
  assertEquals(later.isNewUser, false);
  assertEquals(later.session.userId, first.session.userId);
  assertEquals(later.emailVerified, true);
});

Deno.test("an account without a provider email starts unverified", async () => {
  const s = await setup();
  const result = await s.signIn("bare");
  assertEquals(result.isNewUser, true);
  assertEquals(result.emailVerified, false);
  assertEquals(
    s.t.auth.accounts.getProfile(result.session.userId)!.displayName,
    null,
  );
  const again = await s.signIn("bare");
  assertEquals(again.isNewUser, false);
  assertEquals(again.session.userId, result.session.userId);
});

Deno.test("a nonce works once", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  const input = { idToken, nonce, device: { platform: "web" as const } };
  await s.social.signIn("google", input);
  const error = await assertRejects(
    () => s.social.signIn("google", input),
    SocialError,
  );
  assertEquals(error.code, "identity_invalid");
});

Deno.test("a nonce expires", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  s.t.clock.advance(Temporal.Duration.from({ minutes: 10, seconds: 1 }));
  await assertRejects(
    () =>
      s.social.signIn("google", {
        idToken,
        nonce,
        device: { platform: "web" },
      }),
    Error,
  );
  assertEquals(rows(s.t, "SELECT id FROM users").length, 0);
});

Deno.test("a nonce the server did not issue is refused", async () => {
  const s = await setup();
  // The token is signed for it, but the server never handed it out.
  const nonce = base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const { idToken } = await s.token("ada", { nonce });
  const error = await assertRejects(
    () =>
      s.social.signIn("google", {
        idToken,
        nonce,
        device: { platform: "web" },
      }),
    SocialError,
  );
  assertEquals(error.code, "identity_invalid");
});

Deno.test("a token for another nonce is refused and the nonce is kept", async () => {
  const s = await setup();
  const other = await s.social.issueNonce();
  const { nonce, idToken } = await s.token("ada", { nonce: other.nonce });
  await assertRejects(
    () =>
      s.social.signIn("google", {
        idToken,
        nonce,
        device: { platform: "web" },
      }),
    IdentityError,
  );
  // A failed attempt does not burn the nonce.
  const right = await s.issuer.issue("ada", await hashSecret(nonce));
  const result = await s.social.signIn("google", {
    idToken: right!,
    nonce,
    device: { platform: "web" },
  });
  assertEquals(result.isNewUser, true);
});

Deno.test("a token for the wrong client id is refused", async () => {
  const s = await setup();
  await assertRejects(
    () => s.signIn("ada", { audience: "someone.elses.app" }),
    IdentityError,
  );
});

Deno.test("a token from the other provider is refused", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("grace");
  await assertRejects(
    () =>
      s.social.signIn("google", {
        idToken,
        nonce,
        device: { platform: "ios" },
      }),
    IdentityError,
  );
});

Deno.test("client ids are per platform", async () => {
  const config: IssuerConfig = {
    ...devIssuerConfigs(BASE).google,
    audiences: {
      ios: [DEV_CLIENT_IDS.google],
      android: [],
    },
  };
  const s = await setup({ providers: { google: config } });
  assertEquals((await s.signIn("ada", { platform: "ios" })).isNewUser, true);
  // Web has no client id configured: the provider is unavailable there.
  await assertRejects(
    () => s.signIn("ada", { platform: "web" }),
    IdentityUnavailableError,
  );
  await assertRejects(
    () => s.signIn("ada", { platform: "android" }),
    IdentityUnavailableError,
  );
});

Deno.test("a provider that is not configured is unavailable", async () => {
  const s = await setup({
    providers: { google: devIssuerConfigs(BASE).google },
  });
  await assertRejects(() => s.signIn("grace"), IdentityUnavailableError);
});

Deno.test("an expired token is refused, within the skew it is not", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  // exp is 10 minutes after issue. The skew is 60 seconds.
  s.t.clock.advance(Temporal.Duration.from({ minutes: 10, seconds: 30 }));
  // The nonce expires with the token, so only the token check is visible
  // through the verifier.
  const provider = new JoseIdentityProvider({
    clock: s.t.clock,
    providers: devIssuerConfigs(BASE),
    fetch: (url, init) => s.issuer.handler(new Request(url, init)),
  });
  await provider.verifyIdToken("google", idToken, {
    platform: "web",
    nonce: await hashSecret(nonce),
  });
  s.t.clock.advance(Temporal.Duration.from({ seconds: 31 }));
  await assertRejects(
    async () =>
      await provider.verifyIdToken("google", idToken, {
        platform: "web",
        nonce: await hashSecret(nonce),
      }),
    IdentityError,
  );
});

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");
const SKEW = Temporal.Duration.from({ seconds: 60 });
const seconds = (at: Temporal.Instant) =>
  Math.floor(at.epochMilliseconds / 1000);
const claims = (extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: "client",
  sub: "s",
  nonce: "n",
  iat: seconds(NOW),
  exp: seconds(NOW.add({ minutes: 5 })),
  ...extra,
});
const expected = {
  issuers: ["https://accounts.google.com", "accounts.google.com"],
  audiences: ["client"],
  nonce: "n",
  now: NOW,
  skew: SKEW,
};

Deno.test("checkClaims checks each claim", () => {
  checkClaims(claims(), expected);
  checkClaims(claims({ iss: "accounts.google.com" }), expected);
  checkClaims(claims({ aud: ["other", "client"] }), expected);
  const bad: Record<string, unknown>[] = [
    { iss: "https://evil.example" },
    { iss: undefined },
    { aud: "other" },
    { aud: [] },
    { aud: undefined },
    { sub: "" },
    { sub: undefined },
    { nonce: "m" },
    { nonce: undefined },
    // Expired more than the skew ago.
    { exp: seconds(NOW.subtract({ seconds: 61 })) },
    { exp: undefined },
    { exp: "soon" },
    // Issued in the future beyond the skew.
    { iat: seconds(NOW.add({ seconds: 61 })) },
    { iat: undefined },
    { nbf: seconds(NOW.add({ seconds: 61 })) },
  ];
  for (const change of bad) {
    let failed = false;
    try {
      checkClaims(claims(change), expected);
    } catch (error) {
      failed = error instanceof IdentityError;
    }
    assert(failed, JSON.stringify(change));
  }
  // Inside the skew.
  checkClaims(
    claims({ exp: seconds(NOW.subtract({ seconds: 59 })) }),
    expected,
  );
  checkClaims(claims({ iat: seconds(NOW.add({ seconds: 59 })) }), expected);
});

Deno.test("a rotated signing key is picked up", async () => {
  const s = await setup();
  await s.signIn("ada");
  const calls = s.fetchCalls();
  await s.signIn("ada");
  // The key set is cached.
  assertEquals(s.fetchCalls(), calls);

  const old = await s.token("ada");
  await s.issuer.rotateKey("google");
  // A token that names the new key makes the provider fetch the set again.
  const result = await s.signIn("ada");
  assertEquals(result.isNewUser, false);
  assert(s.fetchCalls() > calls);
  // The old key is gone from the provider's set.
  await assertRejects(
    () =>
      s.social.signIn("google", {
        ...old,
        device: { platform: "ios" },
      }),
    IdentityError,
  );
});

Deno.test("forged tokens are refused", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  const parts = idToken.split(".");
  const encode = (value: unknown) =>
    base64urlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const claimsOf = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob(parts[1]!.replaceAll("-", "+").replaceAll("_", "/")),
        (c) => c.charCodeAt(0),
      ),
    ),
  );
  const forged = [
    // alg none.
    `${encode({ alg: "none" })}.${parts[1]}.`,
    // Same claims, other subject: the signature no longer matches.
    `${parts[0]}.${encode({ ...claimsOf, sub: "g-admin" })}.${parts[2]}`,
    // A broken signature.
    `${parts[0]}.${parts[1]}.${"A".repeat(parts[2]!.length)}`,
    // HS256 signed with the public key's coordinates, a classic confusion.
    `${encode({ alg: "HS256", kid: "x" })}.${parts[1]}.${parts[2]}`,
    "not a token",
    "",
  ];
  for (const bad of forged) {
    await assertRejects(
      () =>
        s.social.signIn("google", {
          idToken: bad,
          nonce,
          device: { platform: "ios" },
        }),
      Error,
    );
  }
  // None of that burned the nonce.
  const result = await s.social.signIn("google", {
    idToken,
    nonce,
    device: { platform: "ios" },
  });
  assertEquals(result.isNewUser, true);
});

Deno.test("unreachable provider keys are unavailable, not invalid", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  s.goOffline();
  await assertRejects(
    () =>
      s.social.signIn("google", {
        idToken,
        nonce,
        device: { platform: "ios" },
      }),
    IdentityUnavailableError,
  );
});

Deno.test("logs and the audit trail hold no emails or tokens", async () => {
  const s = await setup();
  const { nonce, idToken } = await s.token("ada");
  const result = await s.social.signIn("google", {
    idToken,
    nonce,
    device: { platform: "ios" },
  });
  await assertRejects(() => s.signIn("una", { audience: "x" }), IdentityError);
  const text = s.t.logs.join("\n") +
    JSON.stringify(rows(s.t, "SELECT * FROM security_audit"));
  for (
    const secret of [
      "example.test",
      idToken,
      nonce,
      result.session.accessToken,
      result.session.refreshToken,
    ]
  ) {
    assertFalse(text.includes(secret), secret);
  }
  assert(text.includes("auth.social_sign_in"));
  assert(text.includes("auth.social_rejected"));
  assert(text.includes("social.sign_up"));
});

Deno.test("expired nonces are cleaned up", async () => {
  const s = await setup();
  await s.social.issueNonce();
  s.t.clock.advance(Temporal.Duration.from({ hours: 2 }));
  await s.social.issueNonce();
  assertEquals(rows(s.t, "SELECT * FROM social_nonces").length, 1);
});

// The routes.

async function call(
  app: ReturnType<typeof createApp>,
  path: string,
  body?: unknown,
  token?: string,
) {
  const headers = new Headers({
    "content-type": "application/json",
    "x-client": "ios/2026.12.3",
  });
  if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
  return await app.handler(
    new Request(`http://localhost${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

Deno.test("sign-in through the routes, with the dev issuer on a socket", async () => {
  // The server sees the issuer the way it does in the local stack: through
  // `IDP=dev` and `DEV_IDP_URL`.
  const clock = new FakeClock(START);
  const http = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    (request) => issuer.handler(request),
  );
  const base = `http://127.0.0.1:${http.addr.port}`;
  const issuer = await DevIssuer.create({ clock, baseUrl: base });
  const config = parseConfig({ APP_ENV: "test", DEV_IDP_URL: base });
  try {
    // Both clocks start at `START` and are not moved.
    const t = createTestAuth({
      identity: (serverClock) => createIdentityProvider(config, serverClock),
    });
    const app = createApp({
      logger: t.logger,
      auth: t.auth,
      api: { clock: t.clock },
    });

    const nonceResponse = await call(app, "/v1/auth/social/nonce", {});
    assertEquals(nonceResponse.status, 200);
    assertEquals(nonceResponse.headers.get("cache-control"), "no-store");
    const { nonce } = await nonceResponse.json() as { nonce: string };
    const hash = await hashSecret(nonce);

    // The account chooser lists the fixtures of the provider.
    const chooser = await fetch(
      `${base}/google/authorize?nonce=${hash}&state=s1&redirect_uri=${
        encodeURIComponent("jetlag://auth")
      }`,
    );
    const html = await chooser.text();
    assert(html.includes("Ada Lovelace"));
    assert(html.includes("jetlag://auth#id_token="));

    const tokenResponse = await fetch(`${base}/google/token`, {
      method: "POST",
      body: JSON.stringify({ fixture: "ada", nonce: hash }),
    });
    const { id_token: idToken } = await tokenResponse.json() as {
      id_token: string;
    };
    const signedIn = await call(app, "/v1/auth/google", {
      idToken,
      nonce,
    });
    assertEquals(signedIn.status, 200);
    assertEquals(signedIn.headers.get("cache-control"), "no-store");
    const session = await signedIn.json() as {
      accessToken: string;
      isNewUser: boolean;
      emailVerified: boolean;
    };
    assertEquals(session.isNewUser, true);
    assertEquals(session.emailVerified, true);
    const me = await call(app, "/v1/me", undefined, session.accessToken);
    assertEquals(me.status, 200);
    assertEquals(
      (await me.json() as { email: string }).email,
      "ada@example.test",
    );

    // The same token and nonce again.
    const replay = await call(app, "/v1/auth/google", { idToken, nonce });
    assertEquals(replay.status, 401);
    assertEquals(
      (await replay.json() as Problem).code,
      "auth.identity_invalid",
    );
    t.storage.close();
  } finally {
    await http.shutdown();
  }
});

Deno.test("the routes answer email_in_use and unverified accounts", async () => {
  const s = await setup();
  const app = createApp({
    logger: s.t.logger,
    auth: s.t.auth,
    api: { clock: s.t.clock },
  });
  const request = async (fixture: string) => {
    const nonce = await (await call(app, "/v1/auth/social/nonce", {}))
      .json() as {
        nonce: string;
      };
    const idToken = await s.issuer.issue(
      fixture,
      await hashSecret(nonce.nonce),
    );
    const provider = FIXTURES.find((f) => f.id === fixture)!.provider;
    return await call(app, `/v1/auth/${provider}`, {
      idToken,
      nonce: nonce.nonce,
    });
  };

  const unverified = await request("bare");
  assertEquals(unverified.status, 200);
  const body = await unverified.json() as {
    accessToken: string;
    emailVerified: boolean;
  };
  assertEquals(body.emailVerified, false);
  const me = await call(app, "/v1/me", undefined, body.accessToken);
  assertEquals((await me.json() as Problem).code, "auth.email_unverified");

  const existing = s.t.auth.accounts.createUser({
    displayName: "Real Grace",
    locale: "en",
    verified: true,
  });
  s.t.storage.main.prepare(
    `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
       verified_at, is_primary)
     VALUES ('con_z', ?, 'email', 'grace@example.test', ?, 1)`,
  ).run(existing, "2026-12-01T00:00:00.000Z");
  const refused = await request("grace");
  assertEquals(refused.status, 409);
  const problem = await refused.json() as Problem;
  assertEquals(problem.code, "auth.email_in_use");
  assertEquals(problem.params, { provider: "apple" });

  const invalid = await call(app, "/v1/auth/apple", {
    idToken: "nope",
    nonce: "x".repeat(43),
  });
  assertEquals(invalid.status, 401);
  assertEquals((await invalid.json() as Problem).code, "auth.identity_invalid");
});

Deno.test("the routes answer 503 without an identity provider", async () => {
  const t = createTestAuth();
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock },
  });
  const response = await call(app, "/v1/auth/social/nonce", {});
  assertEquals(response.status, 503);
});

Deno.test("only local and test runs trust the dev issuer", async () => {
  const clock = new FakeClock(START);
  // `IDP=dev` is accepted in staging (production refuses it), but trusts nothing.
  const config = parseConfig({
    APP_ENV: "staging",
    IDP: "dev",
    PUSH: "local",
    MAIL: "memory",
    BLOB: "fs",
  });
  const provider = createIdentityProvider(config, clock);
  await assertRejects(
    () =>
      provider.verifyIdToken("google", "x", { platform: "ios", nonce: "n" }),
    IdentityUnavailableError,
  );
});

Deno.test("a web sign-in needs the CSRF check, and a request without X-Client is refused", async () => {
  const s = await setup();
  const app = createApp({
    logger: s.t.logger,
    auth: s.t.auth,
    api: { clock: s.t.clock },
  });
  const body = JSON.stringify({ idToken: "x", nonce: "x".repeat(43) });
  const send = (headers: Record<string, string>) =>
    app.handler(
      new Request("http://localhost/v1/auth/google", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      }),
    );
  // No Origin: the CSRF check refuses a browser session before the token.
  const web = await send({ "x-client": "web/2026.12.3" });
  assertEquals((await web.json() as Problem).code, "auth.forbidden");
  const none = await send({});
  assertEquals((await none.json() as Problem).code, "request.malformed");
});

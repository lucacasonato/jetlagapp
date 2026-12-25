// The Apple refresh token (05 §5.6, §13 A5): kept sealed at sign-in, revoked
// before the identities are deleted. The dev issuer plays Apple, reached
// through an injected fetch, so nothing leaves the process.
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import { compactVerify, generateKeyPair } from "jose";
import { DEV_AUTH } from "../config.ts";
import {
  devAppleClient,
  type DevFixture,
  DevIssuer,
  devIssuerConfigs,
} from "../drivers/identity-dev.ts";
import { JoseIdentityProvider } from "../drivers/identity-jose.ts";
import {
  type IdentityProvider,
  IdentityRejectedError,
  IdentityUnavailableError,
} from "../drivers/identity.ts";
import { MemoryMailer } from "../drivers/mailer.ts";
import { createApp } from "../server.ts";
import { AccountData } from "./account-data.ts";
import { openAppleToken } from "./apple-token.ts";
import { REVOKE_ATTEMPTS } from "./deletion.ts";
import { createTestAuth, type TestAuth } from "./testing.ts";
import { hashSecret } from "./tokens.ts";

const BASE = "http://dev-idp.test";

const FIXTURES: DevFixture[] = [
  {
    id: "grace",
    provider: "apple",
    sub: "a-grace",
    email: "grace@example.test",
    emailVerified: true,
  },
  { id: "bare", provider: "apple", sub: "a-bare" },
  {
    id: "ada",
    provider: "google",
    sub: "g-ada",
    email: "ada@example.test",
    emailVerified: true,
  },
];

async function setup(
  options: { wrap?: (identity: IdentityProvider) => IdentityProvider } = {},
) {
  const ref: { issuer?: DevIssuer } = {};
  let identity!: IdentityProvider;
  const t: TestAuth = createTestAuth({
    identity: (clock) => {
      const provider = new JoseIdentityProvider({
        clock,
        providers: devIssuerConfigs(BASE),
        apple: devAppleClient(BASE),
        fetch: (url, init) => ref.issuer!.handler(new Request(url, init)),
      });
      identity = options.wrap?.(provider) ?? provider;
      return identity;
    },
  });
  const issuer = await DevIssuer.create({
    clock: t.clock,
    baseUrl: BASE,
    fixtures: FIXTURES,
  });
  ref.issuer = issuer;
  const sleeps: Temporal.Duration[] = [];
  const data = new AccountData({
    main: t.storage.main,
    ephemeral: t.storage.ephemeral,
    clock: t.clock,
    sessions: t.auth.sessions,
    mailer: new MemoryMailer(() => t.clock.now()),
    logger: t.logger,
    tempDir: await Deno.makeTempDir(),
    identity,
    tokenKey: DEV_AUTH.secret,
    sleep: (duration) => {
      sleeps.push(duration);
      return Promise.resolve();
    },
  });
  const social = t.auth.social!;

  async function signIn(
    fixture: string,
    options: { code?: string | null } = {},
  ) {
    const issued = await social.issueNonce();
    const idToken = await issuer.issue(fixture, await hashSecret(issued.nonce));
    assert(idToken !== null);
    const code = options.code === undefined
      ? issuer.issueAuthorizationCode(fixture)
      : options.code;
    const provider = FIXTURES.find((f) => f.id === fixture)!.provider;
    return await social.signIn(provider, {
      idToken,
      nonce: issued.nonce,
      ...(code === null ? {} : { authorizationCode: code }),
      device: { platform: "ios" },
    });
  }

  const identities = () =>
    t.storage.main.prepare(
      `SELECT id, provider, apple_refresh_token_sealed AS sealed,
         apple_client_id AS client FROM oauth_identities`,
    ).all() as {
      id: string;
      provider: string;
      sealed: string | null;
      client: string | null;
    }[];
  const audit = (kind: string) =>
    (t.storage.main.prepare(
      "SELECT user_id, details_json FROM security_audit WHERE kind = ?",
    ).all(kind) as { user_id: string; details_json: string }[]).map((r) => ({
      userId: r.user_id,
      details: JSON.parse(r.details_json),
    }));
  return { t, issuer, data, identity, signIn, sleeps, identities, audit };
}

Deno.test("sign-in with Apple keeps the refresh token sealed", async () => {
  const s = await setup();
  await s.signIn("grace");

  const [row] = s.identities();
  assertEquals(s.issuer.grants.length, 1);
  const grant = s.issuer.grants[0]!;
  assertEquals(row!.client, "dev.jetlag.apple");
  assertEquals(grant.clientId, "dev.jetlag.apple");
  assertEquals(grant.subject, "a-grace");
  // Not the token, and not readable without the key or for another row.
  assertNotEquals(row!.sealed, grant.refreshToken);
  assert(!row!.sealed!.includes(grant.refreshToken));
  assertEquals(
    await openAppleToken(DEV_AUTH.secret, row!.id, row!.sealed!),
    grant.refreshToken,
  );
  assertEquals(
    await openAppleToken("x".repeat(40), row!.id, row!.sealed!),
    null,
  );
  assertEquals(
    await openAppleToken(DEV_AUTH.secret, "idn_other", row!.sealed!),
    null,
  );
  // Nothing in the logs.
  assert(!s.t.logs.join("\n").includes(grant.refreshToken));
});

Deno.test("sign-in without a code, with Google or with a bad code keeps no token and still works", async () => {
  const s = await setup();
  await s.signIn("grace", { code: null });
  await s.signIn("ada", { code: "ignored" });
  assertEquals(s.issuer.grants.length, 0);
  assertEquals(s.identities().map((r) => r.sealed), [null, null]);

  // A code that Apple does not know: the person is signed in all the same.
  const result = await s.signIn("bare", { code: "made-up" });
  assertEquals(result.isNewUser, true);
  assertEquals(s.identities().filter((r) => r.provider === "apple").length, 2);
  assertEquals(s.identities().map((r) => r.sealed), [null, null, null]);
  assert(
    s.t.logs.some((l) =>
      l.includes("auth.apple_token_failed") && l.includes("rejected")
    ),
  );

  // A code works once.
  const code = s.issuer.issueAuthorizationCode("grace")!;
  await s.signIn("grace", { code });
  await s.signIn("grace", { code });
  assertEquals(s.issuer.grants.length, 1);
});

Deno.test("a later sign-in replaces the stored token", async () => {
  const s = await setup();
  await s.signIn("grace");
  const before = s.identities()[0]!.sealed;
  await s.signIn("grace");
  assertEquals(s.issuer.grants.length, 2);
  assertNotEquals(
    s.identities().find((r) => r.provider === "apple")!.sealed,
    before,
  );
  assertEquals(
    await openAppleToken(
      DEV_AUTH.secret,
      s.identities()[0]!.id,
      s.identities()[0]!.sealed!,
    ),
    s.issuer.grants[1]!.refreshToken,
  );
});

Deno.test("deleting the account revokes the token before the identity goes", async () => {
  const s = await setup();
  const { session } = await s.signIn("grace");
  await s.signIn("ada");
  const grant = s.issuer.grants[0]!;
  assertEquals(grant.revoked, false);

  const result = await s.data.deleteAccount(session.userId);
  assertNotEquals(result, null);

  assertEquals(grant.revoked, true);
  assertEquals(s.issuer.revokeCalls.length, 1);
  assertEquals(s.sleeps.length, 0);
  // The client secret the server sent names our team and the client.
  const claims = s.issuer.revokeCalls[0]!;
  assertEquals(claims["iss"], "DEVTEAM001");
  assertEquals(claims["sub"], "dev.jetlag.apple");
  assertEquals(claims["aud"], "https://appleid.apple.com");
  // The Apple identity is gone with its token. Google's belongs to someone else.
  assertEquals(s.identities().map((r) => r.provider), ["google"]);
  assertEquals(s.audit("account.apple_revoked"), [
    { userId: session.userId, details: { tokens: 1 } },
  ]);
  assertEquals(s.audit("account.apple_revoke_failed"), []);
  assertEquals(s.audit("account.deleted").length, 1);
});

Deno.test("an account without a stored token deletes without calling Apple", async () => {
  const s = await setup();
  const { session } = await s.signIn("grace", { code: null });
  assertNotEquals(await s.data.deleteAccount(session.userId), null);
  assertEquals(s.issuer.revokeCalls.length, 0);
  assertEquals(s.audit("account.apple_revoked"), []);
  assertEquals(s.audit("account.apple_revoke_failed"), []);
});

Deno.test("a revoke that fails once is tried again after a wait", async () => {
  const s = await setup();
  const { session } = await s.signIn("grace");
  s.issuer.failNextRevokes(1);

  assertNotEquals(await s.data.deleteAccount(session.userId), null);

  assertEquals(s.issuer.revokeCalls.length, 2);
  assertEquals(s.issuer.grants[0]!.revoked, true);
  assertEquals(s.sleeps.map((d) => d.total({ unit: "milliseconds" })), [500]);
  assertEquals(s.audit("account.apple_revoked").length, 1);
  assertEquals(s.audit("account.apple_revoke_failed"), []);
});

Deno.test("a revoke that keeps failing is recorded and deletion goes on", async () => {
  const s = await setup();
  const { session } = await s.signIn("grace");
  s.issuer.failNextRevokes(100);

  const result = await s.data.deleteAccount(session.userId);
  assertNotEquals(result, null);

  // Bounded: `REVOKE_ATTEMPTS` tries with growing waits, then on.
  assertEquals(s.issuer.revokeCalls.length, REVOKE_ATTEMPTS);
  assertEquals(
    s.sleeps.map((d) => d.total({ unit: "milliseconds" })),
    [500, 2000],
  );
  assertEquals(s.issuer.grants[0]!.revoked, false);
  assertEquals(s.audit("account.apple_revoke_failed"), [{
    userId: session.userId,
    details: { tokens: 1, reason: "unavailable", attempts: REVOKE_ATTEMPTS },
  }]);
  assertEquals(s.audit("account.apple_revoked"), []);
  // The account is gone all the same, and the token with it.
  assertEquals(s.identities(), []);
  assertNotEquals(
    s.t.storage.main.prepare("SELECT deleted_at FROM users WHERE id = ?").get(
      session.userId,
    )!.deleted_at,
    null,
  );
  assert(s.t.logs.some((l) => l.includes("account.apple_revoke_failed")));
  assert(!s.t.logs.join("\n").includes(s.issuer.grants[0]!.refreshToken));
});

Deno.test("a rejected revoke is not retried", async () => {
  const s = await setup({
    wrap: (identity) => ({
      verifyIdToken: (...a) => identity.verifyIdToken(...a),
      exchangeAuthorizationCode: (...a) =>
        identity.exchangeAuthorizationCode(...a),
      revoke: () => Promise.reject(new IdentityRejectedError()),
    }),
  });
  const { session } = await s.signIn("grace");
  assertNotEquals(await s.data.deleteAccount(session.userId), null);
  assertEquals(s.sleeps, []);
  assertEquals(s.audit("account.apple_revoke_failed"), [{
    userId: session.userId,
    details: { tokens: 1, reason: "rejected", attempts: 1 },
  }]);
});

Deno.test("a token that can't be opened or revoked is recorded, not fatal", async () => {
  // Another AUTH_SECRET than the one that sealed the token (a rotation).
  const s = await setup();
  const { session } = await s.signIn("grace");
  const other = new AccountData({
    main: s.t.storage.main,
    ephemeral: s.t.storage.ephemeral,
    clock: s.t.clock,
    sessions: s.t.auth.sessions,
    mailer: new MemoryMailer(() => s.t.clock.now()),
    tempDir: await Deno.makeTempDir(),
    identity: s.identity,
    tokenKey: "another-secret-another-secret-another",
  });
  assertNotEquals(await other.deleteAccount(session.userId), null);
  assertEquals(s.issuer.revokeCalls.length, 0);
  assertEquals(s.audit("account.apple_revoke_failed"), [{
    userId: session.userId,
    details: { tokens: 1, reason: "unreadable", attempts: 0 },
  }]);
});

Deno.test("deleting an account that does not exist asks Apple nothing", async () => {
  const s = await setup();
  assertEquals(await s.data.deleteAccount("usr_nobody"), null);
  assertEquals(s.issuer.revokeCalls.length, 0);
});

Deno.test("the client secret is a signed ES256 JWT for Apple", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const seen: URLSearchParams[] = [];
  const clock = createTestAuth().clock;
  const provider = new JoseIdentityProvider({
    clock,
    providers: {},
    apple: {
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      privateKey: () => Promise.resolve(privateKey),
    },
    fetch: async (url, init) => {
      assertEquals(url, "https://appleid.apple.com/auth/revoke");
      assertEquals(init.method, "POST");
      seen.push(new URLSearchParams(init.body as string));
      return await Promise.resolve(new Response(null, { status: 200 }));
    },
  });
  await provider.revoke("apple", "refresh-token", { clientId: "app.example" });

  const form = seen[0]!;
  assertEquals(form.get("client_id"), "app.example");
  assertEquals(form.get("token"), "refresh-token");
  assertEquals(form.get("token_type_hint"), "refresh_token");
  const { payload, protectedHeader } = await compactVerify(
    form.get("client_secret")!,
    publicKey,
  );
  assertEquals(protectedHeader, { alg: "ES256", kid: "KEY1234567" });
  const claims = JSON.parse(new TextDecoder().decode(payload));
  const issuedAt = Math.floor(clock.now().epochMilliseconds / 1000);
  assertEquals(claims, {
    iss: "TEAM123456",
    sub: "app.example",
    aud: "https://appleid.apple.com",
    iat: issuedAt,
    exp: issuedAt + 300,
  });
});

Deno.test("revoke tells apart what to retry and what is done", async () => {
  const answers = new Map<string, Response>();
  const provider = new JoseIdentityProvider({
    clock: createTestAuth().clock,
    providers: {},
    apple: devAppleClient(BASE),
    fetch: () => {
      const answer = answers.get("next");
      return answer === undefined
        ? Promise.reject(new TypeError("offline"))
        : Promise.resolve(answer.clone());
    },
  });
  const revoke = () => provider.revoke("apple", "t", { clientId: "c" });
  const answer = (status: number, error?: string) =>
    answers.set(
      "next",
      new Response(error === undefined ? null : JSON.stringify({ error }), {
        status,
      }),
    );

  await assertRejects(revoke, IdentityUnavailableError); // network
  answer(500);
  await assertRejects(revoke, IdentityUnavailableError);
  answer(429, "rate_limited");
  await assertRejects(revoke, IdentityUnavailableError);
  answer(400, "invalid_client");
  await assertRejects(revoke, IdentityRejectedError);
  // Apple no longer knows the token: nothing is left to revoke.
  answer(400, "invalid_grant");
  await revoke();
  answer(200);
  await revoke();
});

Deno.test("without Apple credentials the provider can't exchange or revoke", async () => {
  const provider = new JoseIdentityProvider({
    clock: createTestAuth().clock,
    providers: {},
  });
  await assertRejects(
    () => provider.revoke("apple", "t", { clientId: "c" }),
    IdentityUnavailableError,
  );
  await assertRejects(
    () =>
      provider.exchangeAuthorizationCode("apple", "c", {
        clientId: "c",
        subject: "s",
      }),
    IdentityUnavailableError,
  );
});

Deno.test("the Apple route passes the authorization code on, the Google route drops it", async () => {
  const s = await setup();
  const app = createApp({
    logger: s.t.logger,
    auth: s.t.auth,
    api: { clock: s.t.clock },
  });
  const post = async (path: string, body: unknown) =>
    await app.handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-client": "ios/2026.12.3",
        },
        body: JSON.stringify(body),
      }),
    );
  const attempt = async (fixture: string, provider: string) => {
    const nonce = await (await post("/v1/auth/social/nonce", {})).json() as {
      nonce: string;
    };
    return await post(`/v1/auth/${provider}`, {
      idToken: await s.issuer.issue(fixture, await hashSecret(nonce.nonce)),
      nonce: nonce.nonce,
      authorizationCode: s.issuer.issueAuthorizationCode("grace")!,
    });
  };
  assertEquals((await attempt("ada", "google")).status, 200);
  assertEquals(s.issuer.grants.length, 0);
  assertEquals((await attempt("grace", "apple")).status, 200);
  assertEquals(s.issuer.grants.length, 1);
  assertEquals(s.identities().filter((r) => r.sealed !== null).length, 1);
});

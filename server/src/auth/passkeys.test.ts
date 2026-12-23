// Passkey registration and sign-in, with a software authenticator.
import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import {
  newKey,
  problemOf,
  setup,
  WEB_CLIENT,
  WEB_ORIGIN,
} from "./signin-testing.ts";
import { signIn } from "./testing.ts";
import { VirtualAuthenticator } from "./virtual-authenticator.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

type Harness = ReturnType<typeof setup>;

/** The parts of the options that the tests read. */
interface Options extends Record<string, unknown> {
  challenge: string;
  rp: { id: string };
  rpId: string;
  attestation: string;
  authenticatorSelection: { residentKey: string; userVerification: string };
  excludeCredentials?: { id: string }[];
  allowCredentials?: unknown[];
}

function authenticator(): VirtualAuthenticator {
  return new VirtualAuthenticator({ rpId: "localhost", origin: WEB_ORIGIN });
}

async function registerOptions(h: Harness, token: string) {
  const res = await h.call("POST", "/v1/auth/passkey/register/options", {
    token,
  });
  assertEquals(res.status, 200, await res.clone().text());
  return await res.json() as {
    challengeId: string;
    options: Options;
  };
}

/** Registers a passkey for the user behind `token`. */
async function register(
  h: Harness,
  token: string,
  device: VirtualAuthenticator,
  name?: string,
) {
  const { challengeId, options } = await registerOptions(h, token);
  const response = await device.create(options);
  return await h.call("POST", "/v1/auth/passkey/register/verify", {
    token,
    body: { challengeId, response, ...(name === undefined ? {} : { name }) },
  });
}

async function authenticationOptions(h: Harness) {
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/options");
  assertEquals(res.status, 200);
  return await res.json() as {
    challengeId: string;
    options: Options;
  };
}

Deno.test("registration options ask for a discoverable credential on our domain", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const { options } = await registerOptions(h, s.accessToken);
  assertEquals(options.rp.id, "localhost");
  assertEquals(options.authenticatorSelection.residentKey, "required");
  assertEquals(options.authenticatorSelection.userVerification, "preferred");
  assertEquals(options.attestation, "none");
  assertEquals(options.excludeCredentials ?? [], []);
  assert(options.challenge.length >= 32);
});

Deno.test("a user registers a passkey and signs in with it", async () => {
  const h = setup();
  const s = await signIn(h.t, { displayName: "Ada" });
  const device = authenticator();
  const registered = await register(h, s.accessToken, device, "  Ada's phone ");
  assertEquals(registered.status, 200);
  const passkey = await registered.json();
  assertEquals(passkey.passkeyId, device.credentialId);
  assertEquals(passkey.name, "Ada's phone");
  assertEquals(passkey.createdAt, "2026-12-23T10:00:00.000Z");

  const row = h.t.storage.main.prepare("SELECT * FROM passkeys").get()!;
  assertEquals(row.user_id, s.userId);
  assertEquals(row.sign_count, 0);
  assert(row.public_key instanceof Uint8Array && row.public_key.length > 50);

  // Sign in on another install, with no username.
  h.t.clock.advance(minutes(1));
  const { challengeId, options } = await authenticationOptions(h);
  assertEquals(options.rpId, "localhost");
  assertEquals(options.allowCredentials ?? [], []);
  device.counter = 1;
  const response = await device.get(options, s.userId);
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    client: "android/2026.12.3 (bridge 3.2; locale en)",
    body: { challengeId, response },
  });
  assertEquals(res.status, 200, await res.clone().text());
  assertEquals(res.headers.get("cache-control"), "no-store");
  const session = await res.json();
  assertEquals(session.userId, s.userId);
  assertEquals(session.isNewUser, false);
  assertEquals(session.hasPasskey, true);
  assertEquals(
    (await h.call("GET", "/v1/me", { token: session.accessToken })).status,
    200,
  );
  assertNotSameDevice(session.deviceId, s.deviceId);

  const used = h.t.storage.main.prepare(
    "SELECT sign_count, last_used_at FROM passkeys",
  ).get()!;
  assertEquals(used.sign_count, 1);
  assertEquals(used.last_used_at, "2026-12-23T10:01:00.000Z");
});

function assertNotSameDevice(a: string, b: string) {
  assert(a !== b, "a new install gets a new device");
}

Deno.test("the passkey of a known user is excluded from new registrations", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();
  const { options } = await registerOptions(h, s.accessToken);
  assertEquals(
    options.excludeCredentials!.map((c) => c.id),
    [device.credentialId],
  );
  // The same credential cannot be stored twice.
  const again = await register(h, s.accessToken, device);
  assertEquals(again.status, 422);
  assertEquals((await problemOf(again)).code, "auth.passkey_invalid");
});

Deno.test("a challenge works once", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();

  const { challengeId, options } = await authenticationOptions(h);
  const response = await device.get(options, s.userId);
  const body = { challengeId, response };
  assertEquals(
    (await h.call("POST", "/v1/auth/passkey/authenticate/verify", { body }))
      .status,
    200,
  );
  const replay = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body,
  });
  assertEquals(replay.status, 422);
  assertEquals((await problemOf(replay)).code, "auth.passkey_invalid");
});

Deno.test("a challenge expires after five minutes", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();

  const { challengeId, options } = await authenticationOptions(h);
  const response = await device.get(options, s.userId);
  h.t.clock.advance(minutes(5));
  const late = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId, response },
  });
  assertEquals((await problemOf(late)).code, "auth.passkey_invalid");

  const old = await registerOptions(h, s.accessToken);
  const created = await device.create(old.options);
  h.t.clock.advance(minutes(6));
  const res = await h.call("POST", "/v1/auth/passkey/register/verify", {
    token: s.accessToken,
    body: { challengeId: old.challengeId, response: created },
  });
  assertEquals(res.status, 422);
});

Deno.test("an assertion for another challenge is refused", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();

  const first = await authenticationOptions(h);
  const second = await authenticationOptions(h);
  const response = await device.get(first.options, s.userId);
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId: second.challengeId, response },
  });
  assertEquals((await problemOf(res)).code, "auth.passkey_invalid");
});

Deno.test("an assertion from another origin or for another RP is refused", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();

  const phished = await authenticationOptions(h);
  const wrongOrigin = await device.get(phished.options, s.userId, {
    origin: "https://localhost.evil.example",
  });
  const refused = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId: phished.challengeId, response: wrongOrigin },
  });
  assertEquals((await problemOf(refused)).code, "auth.passkey_invalid");

  const other = new VirtualAuthenticator({
    rpId: "evil.example",
    origin: WEB_ORIGIN,
  });
  const registration = await registerOptions(h, s.accessToken);
  const res = await h.call("POST", "/v1/auth/passkey/register/verify", {
    token: s.accessToken,
    body: {
      challengeId: registration.challengeId,
      response: await other.create(registration.options),
    },
  });
  assertEquals(res.status, 422);
});

Deno.test("a credential that is not registered cannot sign in", async () => {
  const h = setup();
  const stranger = authenticator();
  const { challengeId, options } = await authenticationOptions(h);
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId, response: await stranger.get(options, null) },
  });
  assertEquals(res.status, 422);
  assertEquals((await problemOf(res)).code, "auth.passkey_invalid");
  const failed = h.t.storage.main.prepare(
    "SELECT COUNT(*) AS n FROM security_audit WHERE kind = 'passkey.failed'",
  ).get()!;
  assertEquals(failed.n, 1);
});

Deno.test("the user handle must name the owner of the credential", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const other = await signIn(h.t, { displayName: "Grace" });
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();
  const { challengeId, options } = await authenticationOptions(h);
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId, response: await device.get(options, other.userId) },
  });
  assertEquals(res.status, 422);
});

Deno.test("a counter that goes backwards is refused", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();

  for (const [counter, status] of [[5, 200], [9, 200], [9, 422], [3, 422]]) {
    device.counter = counter!;
    const { challengeId, options } = await authenticationOptions(h);
    const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
      body: { challengeId, response: await device.get(options, s.userId) },
    });
    assertEquals(res.status, status, `counter ${counter}`);
    await res.body?.cancel();
  }
  assertEquals(
    h.t.storage.main.prepare("SELECT sign_count FROM passkeys").get()!
      .sign_count,
    9,
  );
});

Deno.test("a counter of zero is allowed for passkeys that sync", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();
  for (let i = 0; i < 2; i++) {
    const { challengeId, options } = await authenticationOptions(h);
    const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
      body: { challengeId, response: await device.get(options, s.userId) },
    });
    assertEquals(res.status, 200);
    await res.body?.cancel();
  }
});

Deno.test("registration needs a verified signed-in user", async () => {
  const h = setup();
  const anonymous = await h.call("POST", "/v1/auth/passkey/register/options");
  assertEquals(anonymous.status, 401);
  const unverified = await signIn(h.t, { verified: false });
  const res = await h.call("POST", "/v1/auth/passkey/register/options", {
    token: unverified.accessToken,
  });
  assertEquals(res.status, 403);

  // A challenge made for one user cannot be used by another.
  const a = await signIn(h.t, { displayName: "Ada" });
  const b = await signIn(h.t, { displayName: "Grace" });
  const { challengeId, options } = await registerOptions(h, a.accessToken);
  const stolen = await h.call("POST", "/v1/auth/passkey/register/verify", {
    token: b.accessToken,
    body: { challengeId, response: await authenticator().create(options) },
  });
  assertEquals(stolen.status, 422);
});

Deno.test("a registration challenge cannot sign anybody in", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();
  const { challengeId, options } = await registerOptions(h, s.accessToken);
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    body: { challengeId, response: await device.get(options, s.userId) },
  });
  assertEquals(res.status, 422);
});

Deno.test("web passkey sign-in sets the refresh cookie", async () => {
  const h = setup();
  const s = await signIn(h.t);
  const device = authenticator();
  await (await register(h, s.accessToken, device)).body?.cancel();
  const { challengeId, options } = await authenticationOptions(h);
  const response = await device.get(options, s.userId);

  const forbidden = await h.call(
    "POST",
    "/v1/auth/passkey/authenticate/verify",
    {
      client: WEB_CLIENT,
      body: { challengeId, response },
    },
  );
  assertEquals(forbidden.status, 403);
  const ok = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    client: WEB_CLIENT,
    origin: WEB_ORIGIN,
    body: { challengeId, response },
  });
  // The failed attempt did not use up the challenge: it was refused before.
  assertEquals(ok.status, 200);
  assertEquals((await ok.json()).refreshToken, null);
  assertStringIncludes(ok.headers.get("set-cookie")!, "HttpOnly");
});

Deno.test("keys of passkey and email routes are required", async () => {
  const h = setup();
  const res = await h.call("POST", "/v1/auth/passkey/authenticate/verify", {
    key: null,
    body: { challengeId: "x", response: {} },
  });
  assertEquals(res.status, 400);
  assertFalse(newKey() === newKey());
});

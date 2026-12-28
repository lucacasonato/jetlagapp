// Admin roles, step-up and the device-code sign-in of the admin CLI (AUTH-06).
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import type {
  StoredLogin,
  TokenStore,
} from "../../../tools/admin-cli/src/auth/store.ts";
import { run as runCli } from "../../../tools/admin-cli/src/cli.ts";
import { runAdminOps } from "../admin-ops.ts";
import { instantToDb } from "../db/time.ts";
import {
  type Harness,
  newKey,
  problemOf,
  setup,
  startEmail,
} from "./signin-testing.ts";
import { signIn } from "./testing.ts";
import { VirtualAuthenticator } from "./virtual-authenticator.ts";
import { ADMIN_SESSION_TTL, DEVICE_CODE_TTL } from "./mod.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
const seconds = (n: number) => Temporal.Duration.from({ seconds: n });
const ADMIN_EMAIL = "admin@example.com";
const STATE = "/admin/unlock/editions/nope-1/state";

/** Signs in by email code, which is a strong authentication. */
async function emailSignIn(h: Harness, email: string) {
  const mail = await startEmail(h, email);
  const res = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(res.status, 200, await res.clone().text());
  const body = await res.json() as { userId: string; accessToken: string };
  return { userId: body.userId, token: body.accessToken };
}

/** A session of the user without a strong authentication, like a social one. */
async function weakSession(h: Harness, userId: string): Promise<string> {
  const session = await signIn(h.t, { userId, strongAuth: null });
  return session.accessToken;
}

async function ops(h: Harness, args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runAdminOps(args, {
    env: () => undefined,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    openMain: () => h.t.storage.main,
    clock: h.t.clock,
  });
  return { code, out, err };
}

/** A user who is an admin with the unlock scope. */
async function makeAdmin(h: Harness, email = ADMIN_EMAIL, scopes = "unlock") {
  const { userId } = await emailSignIn(h, email);
  const granted = await ops(h, ["grant", "--email", email, "--scopes", scopes]);
  assertEquals(granted.code, 0, granted.err.join("\n"));
  return userId;
}

/** Step-up with an emailed code, on the session behind `token`. */
async function stepUpByEmail(h: Harness, token: string, email: string) {
  const mail = await startEmail(h, email);
  return await h.call("POST", "/v1/auth/step-up/email", {
    token,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
}

async function registerPasskey(
  h: Harness,
  token: string,
  device: VirtualAuthenticator,
) {
  const options = await (await h.call(
    "POST",
    "/v1/auth/passkey/register/options",
    { token },
  )).json();
  const response = await device.create(options.options);
  const res = await h.call("POST", "/v1/auth/passkey/register/verify", {
    token,
    body: { challengeId: options.challengeId, response },
  });
  assertEquals(res.status, 200, await res.clone().text());
}

async function stepUpByPasskey(
  h: Harness,
  token: string,
  device: VirtualAuthenticator,
  userId: string,
) {
  const { challengeId, options } = await (await h.call(
    "POST",
    "/v1/auth/passkey/authenticate/options",
  )).json();
  device.counter += 1;
  const response = await device.get(options, userId);
  return await h.call("POST", "/v1/auth/step-up/passkey", {
    token,
    body: { challengeId, response },
  });
}

const auditKinds = (h: Harness) =>
  (h.t.storage.main.prepare(
    "SELECT kind FROM admin_audit ORDER BY at, rowid",
  ).all() as { kind: string }[]).map((r) => r.kind);

Deno.test("the operator makes, changes and switches off admins, and every change is audited", async () => {
  const h = setup();
  const { userId } = await emailSignIn(h, ADMIN_EMAIL);

  assertEquals((await ops(h, [])).code, 2);
  assertEquals((await ops(h, ["grant", "--email", ADMIN_EMAIL])).code, 2);
  const bad = await ops(h, [
    "grant",
    "--email",
    ADMIN_EMAIL,
    "--scopes",
    "root",
  ]);
  assertEquals(bad.code, 1);
  assertMatch(bad.err.join("\n"), /scopes must be/);
  const unknown = await ops(h, [
    "grant",
    "--email",
    "nobody@example.com",
    "--scopes",
    "unlock",
  ]);
  assertEquals(unknown.code, 1);
  assertMatch(unknown.err.join("\n"), /sign in once/);
  assertEquals(h.t.auth.admin.scopesOf(userId), []);

  assertEquals(
    (await ops(h, [
      "grant",
      "--email",
      " Admin@Example.com ",
      "--scopes",
      "unlock",
    ]))
      .code,
    0,
  );
  assertEquals(h.t.auth.admin.scopesOf(userId), ["unlock"]);
  assertEquals(
    (await ops(h, [
      "grant",
      "--email",
      ADMIN_EMAIL,
      "--scopes",
      "unlock, deploy",
    ]))
      .code,
    0,
  );
  assertEquals(h.t.auth.admin.scopesOf(userId), ["unlock", "deploy"]);
  // Who an alert for a scope goes to.
  assertEquals(h.t.auth.admin.userIdsWith("deploy"), [userId]);
  assertEquals(h.t.auth.admin.userIdsWith("release"), []);
  const listed = await ops(h, ["list"]);
  assertMatch(listed.out.join("\n"), /active unlock,deploy/);
  assertFalse(listed.out.join("\n").includes("example.com"));

  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 0);
  assertEquals(h.t.auth.admin.scopesOf(userId), []);
  assertEquals(h.t.auth.admin.userIdsWith("deploy"), []);
  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 1);
  assertMatch((await ops(h, ["list"])).out.join("\n"), /disabled/);
  // Granting again switches the same row back on.
  assertEquals(
    (await ops(h, [
      "grant",
      "--email",
      ADMIN_EMAIL,
      "--scopes",
      "entitlements",
    ])).code,
    0,
  );
  assertEquals(h.t.auth.admin.scopesOf(userId), ["entitlements"]);
  assertEquals(
    (h.t.storage.main.prepare("SELECT count(*) AS n FROM admin_users")
      .get() as {
        n: number;
      }).n,
    1,
  );

  assertEquals(auditKinds(h), [
    "admin.granted",
    "admin.scopes_set",
    "admin.disabled",
    "admin.scopes_set",
  ]);
  const dump = JSON.stringify(
    h.t.storage.main.prepare("SELECT * FROM admin_audit").all(),
  ) + JSON.stringify(
    h.t.storage.main.prepare(
      "SELECT * FROM security_audit WHERE kind LIKE 'admin.%'",
    ).all(),
  );
  assertFalse(dump.includes("example.com"));
});

Deno.test("admin routes need an active admin with the scope, and a fresh step-up", async () => {
  const h = setup();
  const userId = await makeAdmin(h);
  const token = await weakSession(h, userId);
  const key = newKey();
  const call = (t: string, k = newKey()) =>
    h.call("POST", STATE, { token: t, key: k, body: { active: true } });

  // Not an admin at all, and an admin with another scope.
  const { token: stranger } = await emailSignIn(h, "stranger@example.com");
  assertEquals((await problemOf(await call(stranger))).code, "auth.forbidden");
  const other = await makeAdmin(h, "deploy@example.com", "deploy");
  assertEquals(
    (await problemOf(await call(await weakSession(h, other)))).code,
    "auth.forbidden",
  );

  // The admin has no fresh sign-in. The problem says what to do.
  const first = await call(token, key);
  assertEquals(first.status, 403);
  const problem = await problemOf(first);
  assertEquals(problem.code, "auth.step_up_required");
  assertEquals(problem.params, { maxAge: "PT5M", methods: "passkey,email" });

  // An email code of the account makes the session fresh. The retry with the
  // same idempotency key goes through to the route (which finds no edition).
  const stepped = await stepUpByEmail(h, token, ADMIN_EMAIL);
  assertEquals(stepped.status, 200, await stepped.clone().text());
  assertEquals(
    (await stepped.json()).validUntil,
    instantToDb(h.t.clock.now().add(minutes(5))),
  );
  const retry = await call(token, key);
  assertEquals((await problemOf(retry)).code, "unlock.edition_not_found");

  // Five minutes later it is stale again.
  h.t.clock.advance(minutes(5));
  assertEquals(
    (await problemOf(await call(token))).code,
    "auth.step_up_required",
  );

  // A passkey of the account does it too.
  const device = new VirtualAuthenticator({
    rpId: "localhost",
    origin: "https://localhost:5173",
  });
  await registerPasskey(h, token, device);
  const byPasskey = await stepUpByPasskey(h, token, device, userId);
  assertEquals(byPasskey.status, 200, await byPasskey.clone().text());
  assertEquals(
    (await problemOf(await call(token))).code,
    "unlock.edition_not_found",
  );
  assertEquals(
    h.t.storage.main.prepare(
      "SELECT strong_auth_method AS m FROM sessions WHERE user_id = ? AND strong_auth_method = 'passkey'",
    ).get(userId)?.m,
    "passkey",
  );

  // Switching the admin off works at once, step-up or not.
  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 0);
  assertEquals((await problemOf(await call(token))).code, "auth.forbidden");
});

Deno.test("a step-up only takes the user's own passkey and email codes", async () => {
  const h = setup();
  const { userId, token } = await emailSignIn(h, "ada@example.com");
  const weak = await weakSession(h, userId);
  const mine = new VirtualAuthenticator({
    rpId: "localhost",
    origin: "https://localhost:5173",
  });
  await registerPasskey(h, weak, mine);

  // Someone else's passkey.
  const bob = await emailSignIn(h, "bob@example.com");
  const theirs = new VirtualAuthenticator({
    rpId: "localhost",
    origin: "https://localhost:5173",
  });
  await registerPasskey(h, bob.token, theirs);
  const wrongKey = await stepUpByPasskey(h, weak, theirs, bob.userId);
  assertEquals((await problemOf(wrongKey)).code, "auth.passkey_invalid");

  // A code that was sent to someone else's address is refused and not used up.
  const bobMail = await startEmail(h, "bob@example.com");
  const wrongMail = await h.call("POST", "/v1/auth/step-up/email", {
    token: weak,
    body: { challengeId: bobMail.challengeId, code: bobMail.code },
  });
  assertEquals((await problemOf(wrongMail)).code, "auth.code_expired");
  const bobIn = await h.call("POST", "/v1/auth/email/verify", {
    body: { challengeId: bobMail.challengeId, code: bobMail.code },
  });
  assertEquals(bobIn.status, 200);

  // A wrong code counts against the challenge. The session stays weak.
  const mail = await startEmail(h, "ada@example.com");
  const wrongCode = await h.call("POST", "/v1/auth/step-up/email", {
    token: weak,
    body: {
      challengeId: mail.challengeId,
      code: mail.code === "000000" ? "000001" : "000000",
    },
  });
  assertEquals((await problemOf(wrongCode)).code, "auth.code_invalid");
  assertEquals(
    h.t.storage.main.prepare(
      "SELECT strong_auth_at AS at FROM sessions WHERE user_id = ? AND strong_auth_at IS NULL",
    ).all(userId).length,
    1,
  );

  // The step-up works only on the session that asked, and a challenge is single use.
  const ok = await h.call("POST", "/v1/auth/step-up/email", {
    token: weak,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals(ok.status, 200);
  const again = await h.call("POST", "/v1/auth/step-up/email", {
    token,
    body: { challengeId: mail.challengeId, code: mail.code },
  });
  assertEquals((await problemOf(again)).code, "auth.code_expired");
  assertEquals(
    (await h.call("POST", "/v1/auth/step-up/email", {
      body: { challengeId: mail.challengeId, code: mail.code },
    })).status,
    401,
  );
});

/** The CLI against the real routes, with a clock that moves when it waits. */
function cliWorld(
  h: Harness,
  onWait: (n: number) => Promise<void> = () => Promise.resolve(),
) {
  const store = new Map<string, StoredLogin>();
  const out: string[] = [];
  const err: string[] = [];
  let waits = 0;
  const tokens: TokenStore = {
    get: (server) => Promise.resolve(store.get(new URL(server).origin) ?? null),
    set: (server, login) => {
      store.set(new URL(server).origin, login);
      return Promise.resolve("file");
    },
    delete: (server) => {
      store.delete(new URL(server).origin);
      return Promise.resolve();
    },
  };
  const run = (args: string[]) =>
    runCli(args, {
      env: () => undefined,
      readFile: () => Promise.reject(new Deno.errors.NotFound()),
      tokens,
      now: () => h.t.clock.now(),
      sleep: async (ms) => {
        h.t.clock.advance(Temporal.Duration.from({ milliseconds: ms }));
        await onWait(++waits);
      },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-forwarded-for", "192.0.2.77");
        return h.app.handler(new Request(input, { ...init, headers }));
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
  return { store, out, err, run, tokens };
}

const ARGS = ["--url", "https://localhost:8443"];

/**
 * An admin approves the code in the output, from a session that has just
 * signed in with a code (a new session is a fresh authentication).
 */
async function approve(h: Harness, userId: string, out: string[]) {
  const code = out.map((l) => /^\s+([A-Z]{4}-[A-Z]{4})$/.exec(l)?.[1]).find(
    Boolean,
  );
  assert(code, "the CLI shows a user code");
  const session = await signIn(h.t, { userId });
  return await h.call("POST", "/v1/auth/admin/device/approve", {
    token: session.accessToken,
    body: { userCode: code },
  });
}

Deno.test("the CLI signs in with a device code that an admin approves", async () => {
  const h = setup();
  const adminId = await makeAdmin(h);
  let approval: Response | undefined;
  const world = cliWorld(h, async (n) => {
    // The CLI has waited once: the code is pending. Then the admin approves.
    if (n === 2) approval = await approve(h, adminId, world.out);
  });

  assertEquals(await world.run(["login", ...ARGS]), 0, world.err.join("\n"));
  assertEquals(approval?.status, 200);
  assertMatch(world.out.join("\n"), /\n {2}[B-Z]{4}-[B-Z]{4}\n/);
  assertMatch(world.out.join("\n"), /signed in with scopes unlock/);

  const stored = world.store.get("https://localhost:8443")!;
  assertEquals(stored.scopes, ["unlock"]);
  assert(
    Temporal.Instant.from(stored.accessExpiresAt).equals(
      h.t.clock.now().add(ADMIN_SESSION_TTL),
    ),
  );
  // Nothing secret was printed or logged.
  const everything = [...world.out, ...world.err, ...h.t.logs].join("\n");
  assertFalse(everything.includes(stored.accessToken));
  assertFalse(everything.includes("jlat."));
  const dump = JSON.stringify(
    h.t.storage.main.prepare("SELECT * FROM admin_audit").all(),
  ) + JSON.stringify(
    h.t.storage.main.prepare("SELECT * FROM security_audit").all(),
  );
  assertFalse(dump.includes(stored.accessToken));
  assertFalse(dump.includes(stored.accessToken.split(".")[2]!));

  // The session works on admin routes and on nothing else.
  const token = stored.accessToken;
  const admin = await h.call("POST", STATE, {
    token,
    body: { active: true },
  });
  assertEquals((await problemOf(admin)).code, "unlock.edition_not_found");
  for (
    const [method, path] of [
      ["GET", "/v1/me"],
      ["GET", "/v1/me/devices"],
      ["GET", "/v1/unlock/editions"],
    ] as const
  ) {
    const res = await h.call(method, path, { token });
    assertEquals((await problemOf(res)).code, "auth.forbidden", path);
  }
  // It has no device and no way to refresh.
  const row = h.t.storage.main.prepare(
    "SELECT scope, device_id FROM sessions WHERE scope = 'admin'",
  ).get();
  assertEquals({ ...row }, { scope: "admin", device_id: null });

  // The CLI uses it, and the server stops it on logout.
  assertEquals(
    await world.run([
      "unlock",
      "retire",
      "--edition",
      "nope-1",
      "--whole",
      ...ARGS,
    ]),
    1,
  );
  assertMatch(world.err.join("\n"), /unlock.edition_not_found \(HTTP 404\)/);
  assertEquals(await world.run(["logout", ...ARGS]), 0);
  assertEquals(world.store.size, 0);
  assertEquals(
    (await problemOf(
      await h.call("POST", STATE, { token, body: { active: true } }),
    ))
      .code,
    "auth.unauthenticated",
  );
  assertEquals(await world.run(["logout", ...ARGS]), 0);
  assertMatch(world.out.join("\n"), /not signed in/);

  assertEquals(auditKinds(h), [
    "admin.granted",
    "admin.device_approved",
    "admin.session_issued",
    "admin.session_ended",
  ]);
});

Deno.test("only an admin with a fresh step-up approves a code", async () => {
  const h = setup();
  const userId = await makeAdmin(h);
  const start = await (await h.call("POST", "/v1/auth/admin/device")).json();
  const approveWith = (token: string, userCode: string) =>
    h.call("POST", "/v1/auth/admin/device/approve", {
      token,
      body: { userCode },
    });

  // Nobody is signed in, or a user who is no admin is.
  assertEquals((await approveWith("", start.userCode)).status, 401);
  const { token: stranger } = await emailSignIn(h, "stranger@example.com");
  assertEquals(
    (await problemOf(await approveWith(stranger, start.userCode))).code,
    "auth.forbidden",
  );
  // An admin without a fresh sign-in.
  const weak = await weakSession(h, userId);
  assertEquals(
    (await problemOf(await approveWith(weak, start.userCode))).code,
    "auth.step_up_required",
  );
  // A code that does not exist, typed with the wrong letters or no letters.
  const { accessToken: token } = await signIn(h.t, { userId });
  for (const typo of ["ABCD-EFGH", "AEIO-UAEI", "", "x"]) {
    assertEquals(
      (await problemOf(await approveWith(token, typo))).code,
      "auth.device_code_invalid",
      typo,
    );
  }
  // Still pending: none of this approved it.
  const poll = () =>
    h.call("POST", "/v1/auth/admin/device/token", {
      body: { deviceCode: start.deviceCode },
    });
  assertEquals((await problemOf(await poll())).code, "auth.device_pending");

  // The code can be typed in lower case and without the dash.
  const typed = start.userCode.replace("-", "").toLowerCase();
  assertEquals((await approveWith(token, typed)).status, 200);
  // An approved code cannot be approved again.
  assertEquals(
    (await problemOf(await approveWith(token, start.userCode))).code,
    "auth.device_code_invalid",
  );
});

Deno.test("a user can read whether they are an admin, without a step-up", async () => {
  const h = setup();
  const userId = await makeAdmin(h);
  const status = async (token: string) => {
    const res = await h.call("GET", "/v1/me/admin", { token });
    assertEquals(res.status, 200, await res.clone().text());
    return (await res.json() as { admin: boolean }).admin;
  };
  assertEquals((await h.call("GET", "/v1/me/admin")).status, 401);
  assert(await status(await weakSession(h, userId)));
  const { token: stranger } = await emailSignIn(h, "stranger@example.com");
  assertFalse(await status(stranger));
  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 0);
  assertFalse(await status(await weakSession(h, userId)));
});

Deno.test("polling: too fast is slowed down, the token is handed out once, codes expire", async () => {
  const h = setup();
  const admin = await makeAdmin(h);
  const poll = (deviceCode: string) =>
    h.call("POST", "/v1/auth/admin/device/token", { body: { deviceCode } });
  const code = async (res: Response) => (await problemOf(res)).code;

  const start = await (await h.call("POST", "/v1/auth/admin/device")).json();
  assertEquals(start.interval, "PT5S");
  assertEquals(
    start.expiresAt,
    instantToDb(h.t.clock.now().add(DEVICE_CODE_TTL)),
  );
  assertEquals(await code(await poll(start.deviceCode)), "auth.device_pending");
  assertEquals(
    await code(await poll(start.deviceCode)),
    "auth.device_slow_down",
  );
  // Every poll counts, also a refused one.
  h.t.clock.advance(seconds(4));
  assertEquals(
    await code(await poll(start.deviceCode)),
    "auth.device_slow_down",
  );
  h.t.clock.advance(seconds(5));
  assertEquals(await code(await poll(start.deviceCode)), "auth.device_pending");

  const approved = await approve(h, admin, [`  ${start.userCode}`]);
  assertEquals(approved.status, 200);
  h.t.clock.advance(seconds(5));
  const granted = await poll(start.deviceCode);
  assertEquals(granted.status, 200);
  assertEquals(granted.headers.get("cache-control"), "no-store");
  assertEquals((await granted.json()).scopes, ["unlock"]);
  h.t.clock.advance(seconds(5));
  assertEquals(await code(await poll(start.deviceCode)), "auth.device_expired");

  // Unknown, expired and approved-but-late codes all look the same.
  assertEquals(await code(await poll("x".repeat(43))), "auth.device_expired");
  const late = await (await h.call("POST", "/v1/auth/admin/device")).json();
  assertEquals((await approve(h, admin, [`  ${late.userCode}`])).status, 200);
  h.t.clock.advance(DEVICE_CODE_TTL);
  assertEquals(await code(await poll(late.deviceCode)), "auth.device_expired");
  const stale = await (await h.call("POST", "/v1/auth/admin/device")).json();
  h.t.clock.advance(DEVICE_CODE_TTL);
  // The admin gets to know that the code ran out.
  const expired = await approve(h, admin, [`  ${stale.userCode}`]);
  assertEquals((await problemOf(expired)).code, "auth.device_expired");
});

Deno.test("an admin who is switched off loses the approval and the sessions", async () => {
  const h = setup();
  const admin = await makeAdmin(h);
  const poll = (deviceCode: string) =>
    h.call("POST", "/v1/auth/admin/device/token", { body: { deviceCode } });

  // Approved, then switched off before the CLI asks.
  const a = await (await h.call("POST", "/v1/auth/admin/device")).json();
  assertEquals((await approve(h, admin, [`  ${a.userCode}`])).status, 200);
  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 0);
  h.t.clock.advance(seconds(5));
  assertEquals(
    (await problemOf(await poll(a.deviceCode))).code,
    "auth.device_expired",
  );

  // A running CLI session ends with the admin.
  await ops(h, ["grant", "--email", ADMIN_EMAIL, "--scopes", "unlock"]);
  const b = await (await h.call("POST", "/v1/auth/admin/device")).json();
  assertEquals((await approve(h, admin, [`  ${b.userCode}`])).status, 200);
  h.t.clock.advance(seconds(5));
  const token = (await (await poll(b.deviceCode)).json()).accessToken as string;
  const call = () => h.call("POST", STATE, { token, body: { active: true } });
  assertEquals(
    (await problemOf(await call())).code,
    "unlock.edition_not_found",
  );
  assertEquals((await ops(h, ["disable", "--email", ADMIN_EMAIL])).code, 0);
  assertEquals((await problemOf(await call())).code, "auth.unauthenticated");
});

Deno.test("an admin session ends after its lifetime, and a limit holds back code spam", async () => {
  const h = setup();
  const admin = await makeAdmin(h);
  const start = await (await h.call("POST", "/v1/auth/admin/device")).json();
  assertEquals((await approve(h, admin, [`  ${start.userCode}`])).status, 200);
  h.t.clock.advance(seconds(5));
  const token = (await (await h.call("POST", "/v1/auth/admin/device/token", {
    body: { deviceCode: start.deviceCode },
  })).json()).accessToken as string;
  const call = () => h.call("POST", STATE, { token, body: { active: true } });
  h.t.clock.advance(ADMIN_SESSION_TTL.subtract(minutes(1)));
  assertEquals(
    (await problemOf(await call())).code,
    "unlock.edition_not_found",
  );
  h.t.clock.advance(minutes(1));
  assertEquals((await problemOf(await call())).code, "auth.unauthenticated");

  // 20 codes can wait at once. The 21st is refused.
  const spam = setup();
  let last = 200;
  for (let i = 0; i < 21; i++) {
    last = (await spam.call("POST", "/v1/auth/admin/device")).status;
  }
  assertEquals(last, 429);
});

Deno.test("the operator can create an admin and approve the CLI's code from the server shell", async () => {
  const h = setup();
  // The address has never signed in, so there is no account to make an admin.
  const none = await ops(h, [
    "grant",
    "--email",
    ADMIN_EMAIL,
    "--scopes",
    "unlock",
  ]);
  assertEquals(none.code, 1);
  assertMatch(none.err.join("\n"), /--create/);
  const notAnAddress = await ops(h, [
    "grant",
    "--email",
    "nope",
    "--scopes",
    "unlock",
    "--create",
  ]);
  assertEquals(notAnAddress.code, 1);

  const created = await ops(h, [
    "grant",
    "--email",
    ADMIN_EMAIL,
    "--scopes",
    "unlock",
    "--create",
  ]);
  assertEquals(created.code, 0, created.err.join("\n"));
  const userId = / user (usr_\S+) /.exec(created.out.join("\n"))![1]!;
  assertEquals(h.t.auth.admin.scopesOf(userId), ["unlock"]);
  // Running it again changes the scopes of the same account.
  const again = await ops(h, [
    "grant",
    "--email",
    ADMIN_EMAIL,
    "--scopes",
    "unlock,deploy",
    "--create",
  ]);
  assertEquals(again.code, 0);
  assertEquals(
    (h.t.storage.main.prepare("SELECT count(*) AS n FROM users").get() as {
      n: number;
    }).n,
    1,
  );

  // The CLI shows a code. The operator approves it on the server.
  let approved: { code: number } | undefined;
  const world = cliWorld(h, async (n) => {
    if (n !== 2) return;
    const code = world.out.map((l) => /^\s+([A-Z]{4}-[A-Z]{4})$/.exec(l)?.[1])
      .find(Boolean)!;
    // Not an admin, and not a code.
    const stranger = await ops(h, [
      "approve",
      "--email",
      "x@example.com",
      "--code",
      code,
    ]);
    assertEquals(stranger.code, 1);
    const wrong = await ops(h, [
      "approve",
      "--email",
      ADMIN_EMAIL,
      "--code",
      "BCDF-GHJK",
    ]);
    assertEquals(wrong.code, 1);
    approved = await ops(h, [
      "approve",
      "--email",
      ADMIN_EMAIL,
      "--code",
      code,
    ]);
  });
  assertEquals(await world.run(["login", ...ARGS]), 0, world.err.join("\n"));
  assertEquals(approved?.code, 0);
  assertEquals(world.store.get("https://localhost:8443")?.scopes, [
    "unlock",
    "deploy",
  ]);

  // Later the same address signs in with an email code: the same account.
  assertEquals((await emailSignIn(h, ADMIN_EMAIL)).userId, userId);
  assertEquals(auditKinds(h), [
    "admin.granted",
    "admin.scopes_set",
    "admin.device_approved",
    "admin.session_issued",
  ]);
  const row = h.t.storage.main.prepare(
    "SELECT details_json AS d FROM admin_audit WHERE kind = 'admin.device_approved'",
  ).get() as { d: string };
  assertEquals(JSON.parse(row.d).by, "operator");
});

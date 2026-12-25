// CI credentials from GitHub Actions OIDC tokens (SEC-07): the exchange, the
// scopes, the replay check and the audit of the deploy and release routes.
// GitHub is a local key and a fake JWKS: no network.
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { SignJWT } from "jose";
import type { CiScope, Problem } from "@jetlag/api";
import { BundleService, BundleStore } from "../bundles/mod.ts";
import { instantToDb } from "../db/time.ts";
import { DeployState } from "../deploy/mod.ts";
import { createApp } from "../server.ts";
import {
  ciBearer,
  FakeGithub,
  TEST_CI_CONFIG,
  testCiAuth,
} from "./ci-testing.ts";
import { CI_TOKEN_TTL } from "./ci.ts";
import { createTestAuth, signIn } from "./testing.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

async function setup(
  options: { ci?: "on" | "off" | "unconfigured" } = {},
) {
  const t = createTestAuth();
  const github = await FakeGithub.create(t.clock);
  const mode = options.ci ?? "on";
  const ci = mode === "off" ? undefined : testCiAuth(github, {
    db: t.storage.main,
    clock: t.clock,
    logger: t.logger,
    config: mode === "unconfigured" ? undefined : TEST_CI_CONFIG,
  });
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    deploy: { state: new DeployState(), games: () => [] },
    ...(ci === undefined ? {} : { ci }),
    api: {
      clock: t.clock,
      bundles: new BundleService({
        store: new BundleStore(t.storage.main),
        clock: t.clock,
        logger: t.logger,
      }),
    },
  });
  const call = (
    method: string,
    path: string,
    o: { token?: string; body?: unknown } = {},
  ) =>
    app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          ...(o.token === undefined
            ? {}
            : { authorization: `Bearer ${o.token}` }),
          ...(o.body === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
      }),
    );
  const exchange = (idToken: string) =>
    call("POST", "/v1/auth/admin/ci/token", { body: { idToken } });
  const audit = () =>
    (t.storage.main.prepare(
      `SELECT principal, admin_user_id AS adminId, kind, details_json AS details
       FROM admin_audit WHERE kind LIKE '%.call' OR kind LIKE '%.token'
       ORDER BY at, rowid`,
    ).all() as {
      principal: string;
      adminId: string | null;
      kind: string;
      details: string;
    }[]).map((r) => ({ ...r, details: JSON.parse(r.details) }));
  const tokens = () =>
    (t.storage.main.prepare("SELECT COUNT(*) AS n FROM ci_tokens").get() as {
      n: number;
    }).n;
  /** An admin with these scopes whose session was (or was not) just stepped up. */
  async function admin(scopes: string[], strong: boolean) {
    const email = `ops-${crypto.randomUUID()}@example.com`;
    const { userId } = t.auth.admin.grant(email, scopes as never, {
      create: true,
    });
    const session = await signIn(t, {
      userId,
      strongAuth: strong ? "email" : null,
    });
    return { userId, token: session.accessToken };
  }
  return { t, github, app, call, exchange, audit, tokens, admin };
}

const problemOf = async (response: Response) =>
  await response.json() as Problem;

const READINESS = "/admin/deploy-readiness";
const CHANNEL = "/admin/app/channels/production";

Deno.test("a GitHub OIDC token of the deploy workflow trades for a short deploy credential", async () => {
  const s = await setup();
  const res = await s.exchange(await s.github.sign("deploy"));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assertEquals(body.scope, "deploy");
  assertMatch(body.accessToken, /^jlci\.cit_[\w-]{22}\.[\w-]{43}$/);
  assertEquals(
    body.accessExpiresAt,
    instantToDb(s.t.clock.now().add(CI_TOKEN_TTL)),
  );
  assertEquals(CI_TOKEN_TTL.total("minutes"), 45);

  // The secret is stored as a hash only.
  const stored = JSON.stringify(
    s.t.storage.main.prepare("SELECT * FROM ci_tokens").all(),
  );
  assertFalse(stored.includes(body.accessToken.split(".")[2]));
  assert(stored.includes("owner/jetlag"));

  const ok = await s.call("GET", READINESS, { token: body.accessToken });
  assertEquals(ok.status, 200);
  assertEquals((await ok.json()).quiet, true);
  // Nothing of the token reached the logs.
  assertFalse(s.t.logs.join("\n").includes(body.accessToken));
  assertFalse(s.t.logs.join("\n").includes("jlci."));
});

Deno.test("deploy and release are separate scopes: neither credential reaches the other's routes", async () => {
  const s = await setup();
  const deploy = await ciBearer(s.app.handler, s.github, "deploy");
  const release = await ciBearer(s.app.handler, s.github, "release");

  assertEquals((await s.call("GET", READINESS, { token: deploy })).status, 200);
  assertEquals((await s.call("GET", CHANNEL, { token: release })).status, 200);

  for (
    const [token, method, path, body] of [
      [release, "GET", READINESS, undefined],
      [release, "PUT", "/admin/deploy-pending", {
        expectedAt: "2026-12-23T10:02:00.000Z",
        expectedDowntime: "PT45S",
      }],
      [release, "DELETE", "/admin/deploy-pending", undefined],
      [deploy, "GET", CHANNEL, undefined],
      [deploy, "PUT", `${CHANNEL}/b1/rollout`, { rolloutPercent: 5 }],
      [deploy, "POST", `${CHANNEL}/b1/freeze`, undefined],
      [deploy, "DELETE", `${CHANNEL}/b1`, undefined],
    ] as const
  ) {
    const res = await s.call(method, path, {
      token,
      ...(body === undefined ? {} : { body }),
    });
    assertEquals(res.status, 403, `${method} ${path}`);
    assertEquals((await problemOf(res)).code, "auth.forbidden");
  }

  // Neither reaches the rest of the admin API or anything of a user.
  for (const token of [deploy, release]) {
    const errors = await s.call("GET", "/admin/errors", { token });
    assertEquals(errors.status, 403);
    await errors.body?.cancel();
    const logout = await s.call("POST", "/admin/auth/logout", { token });
    assertEquals(logout.status, 403);
    await logout.body?.cancel();
  }
});

const REJECTED: [string, CiScope, Record<string, unknown>][] = [
  ["a wrong issuer", "deploy", { iss: "https://evil.example" }],
  ["a wrong audience", "deploy", { aud: "someone-else" }],
  ["a wrong repository", "deploy", {
    repository: "evil/jetlag",
    job_workflow_ref:
      "evil/jetlag/.github/workflows/staging-deploy-gate.yml@refs/heads/main",
  }],
  ["a wrong branch", "deploy", {
    ref: "refs/heads/feature",
    job_workflow_ref:
      "owner/jetlag/.github/workflows/staging-deploy-gate.yml@refs/heads/feature",
  }],
  ["a tag for the deploy workflow", "deploy", {
    ref: "refs/tags/web-v1",
    job_workflow_ref:
      "owner/jetlag/.github/workflows/staging-deploy-gate.yml@refs/tags/web-v1",
  }],
  ["a branch for the release workflow", "release", {
    ref: "refs/heads/main",
    job_workflow_ref:
      "owner/jetlag/.github/workflows/web-release.yml@refs/heads/main",
  }],
  ["a tag with another prefix", "release", {
    ref: "refs/tags/v1",
    job_workflow_ref:
      "owner/jetlag/.github/workflows/web-release.yml@refs/tags/v1",
  }],
  ["the release environment in the deploy workflow", "deploy", {
    environment: "web-release",
  }],
  ["the deploy environment in the release workflow", "release", {
    environment: "staging-deploy",
  }],
  ["an unknown environment", "deploy", { environment: "production" }],
  ["no environment", "deploy", { environment: undefined }],
  ["another workflow file", "deploy", {
    job_workflow_ref: "owner/jetlag/.github/workflows/ci.yml@refs/heads/main",
  }],
  ["the release workflow in the deploy environment", "deploy", {
    job_workflow_ref:
      "owner/jetlag/.github/workflows/web-release.yml@refs/heads/main",
  }],
  ["a workflow file from another ref than the run", "deploy", {
    job_workflow_ref:
      "owner/jetlag/.github/workflows/staging-deploy-gate.yml@refs/heads/feature",
  }],
  ["no workflow", "deploy", { job_workflow_ref: undefined }],
  ["another repository id", "release", { repository_id: "9999" }],
  ["no jti", "deploy", { jti: undefined }],
  ["no run id", "deploy", { run_id: undefined }],
  ["no subject", "deploy", { sub: undefined }],
];

Deno.test("a token that does not match a grant gets nothing, and the answer does not say why", async () => {
  const s = await setup();
  const now = Math.floor(s.t.clock.now().epochMilliseconds / 1000);
  const cases: [string, string][] = [];
  for (const [name, scope, claims] of REJECTED) {
    cases.push([name, await s.github.sign(scope, claims)]);
  }
  cases.push(
    [
      "a token that is not valid yet",
      await s.github.sign("deploy", { nbf: now + 3600 }),
    ],
    [
      "an expired token",
      await s.github.sign("deploy", {}, {
        lifetimeSeconds: -300,
      }),
    ],
    [
      "a token that lives for two hours",
      await s.github.sign("deploy", {}, {
        lifetimeSeconds: 7200,
      }),
    ],
    [
      "a token from the future",
      await s.github.sign("deploy", {
        iat: now + 3600,
        exp: now + 3900,
      }),
    ],
    [
      "a token with another key",
      await s.github.sign("deploy", {}, {
        key: await s.github.strangerKey(),
      }),
    ],
    [
      "a token with a symmetric algorithm",
      await new SignJWT({
        iss: TEST_CI_CONFIG.issuer,
        aud: TEST_CI_CONFIG.audience,
        sub: "x",
        jti: "x",
      }).setProtectedHeader({ alg: "HS256" }).sign(new Uint8Array(32)),
    ],
    ["text that is no token", "not.a.jwt"],
    ["nothing", "x"],
  );
  for (const [name, idToken] of cases) {
    const res = await s.exchange(idToken);
    assertEquals(res.status, 401, name);
    const problem = await problemOf(res);
    assertEquals(problem.code, "auth.ci_token_invalid", name);
    assertEquals(problem.params, {}, name);
  }
  assertEquals(s.tokens(), 0);
  assertEquals(s.audit(), []);
  // The log says why, without the token.
  const reasons = s.t.logs.map((l) => JSON.parse(l)).filter((l) =>
    l.event === "ci.token_rejected"
  ).map((l) => l.reason);
  assertEquals(reasons.length, cases.length);
  assert(reasons.includes("grant"));
  assert(reasons.includes("claims"));
  assert(reasons.includes("signature"));
});

Deno.test("the same OIDC token can be traded once", async () => {
  const s = await setup();
  // Lives 50 minutes, so it outlasts the credential made from it.
  const token = await s.github.sign("deploy", {}, { lifetimeSeconds: 3000 });
  const first = await s.exchange(token);
  assertEquals(first.status, 200);
  await first.body?.cancel();
  const again = await s.exchange(token);
  assertEquals(again.status, 401);
  assertEquals((await problemOf(again)).code, "auth.ci_token_invalid");
  assertEquals(s.tokens(), 1);

  // The credential is gone after 45 minutes. The OIDC token still is not
  // good for a second one.
  s.t.clock.advance(minutes(46));
  const late = await s.exchange(token);
  assertEquals(late.status, 401);
  assertEquals(s.tokens(), 1);

  // Two runs of the same workflow each get their own.
  const a = await s.exchange(await s.github.sign("deploy"));
  const b = await s.exchange(await s.github.sign("deploy"));
  assertEquals([a.status, b.status], [200, 200]);
  await a.body?.cancel();
  await b.body?.cancel();
  assertEquals(s.tokens(), 3);
});

Deno.test("a credential works for 45 minutes and is not guessable", async () => {
  const s = await setup();
  const token = await ciBearer(s.app.handler, s.github, "deploy");
  s.t.clock.advance(minutes(44));
  assertEquals((await s.call("GET", READINESS, { token })).status, 200);
  s.t.clock.advance(minutes(2));
  const expired = await s.call("GET", READINESS, { token });
  assertEquals(expired.status, 401);
  await expired.body?.cancel();

  const fresh = await ciBearer(s.app.handler, s.github, "deploy");
  const [prefix, id] = fresh.split(".");
  for (
    const bad of [
      `${prefix}.${id}.${"A".repeat(43)}`,
      `${prefix}.cit_${"A".repeat(22)}.${"A".repeat(43)}`,
      `${prefix}.${id}`,
      "jlci.junk",
      `jlci.${id}.${"A".repeat(43)}.x`,
    ]
  ) {
    const res = await s.call("GET", READINESS, { token: bad });
    assertEquals(res.status, 401, bad);
    await res.body?.cancel();
  }
});

Deno.test("GitHub's keys are cached, and a rotated key is picked up", async () => {
  const s = await setup();
  await ciBearer(s.app.handler, s.github, "deploy");
  await ciBearer(s.app.handler, s.github, "deploy");
  assertEquals(s.github.jwksFetches, 1);

  const old = await s.github.sign("deploy");
  await s.github.rotate();
  // A token with an unknown key makes the server look again.
  assertEquals(
    (await s.exchange(await s.github.sign("deploy"))).status,
    200,
  );
  assertEquals(s.github.jwksFetches, 2);
  // The old key left the JWKS.
  s.t.clock.advance(Temporal.Duration.from({ seconds: 1 }));
  assertEquals((await s.exchange(old)).status, 401);
});

Deno.test("keys that cannot be fetched are our problem, not the caller's", async () => {
  const s = await setup();
  const broken = createApp({
    logger: s.t.logger,
    auth: s.t.auth,
    ci: new (await import("./ci.ts")).CiAuth({
      db: s.t.storage.main,
      clock: s.t.clock,
      config: TEST_CI_CONFIG,
      fetch: () => Promise.reject(new TypeError("offline")),
    }),
    api: { clock: s.t.clock },
  });
  const res = await broken.handler(
    new Request("http://localhost/v1/auth/admin/ci/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: await s.github.sign("deploy") }),
    }),
  );
  assertEquals(res.status, 503);
  assertEquals((await problemOf(res)).code, "server.unavailable");
});

Deno.test("without CI config nothing can be traded", async () => {
  const s = await setup({ ci: "unconfigured" });
  const res = await s.exchange(await s.github.sign("deploy"));
  assertEquals(res.status, 503);
  assertEquals((await problemOf(res)).code, "server.unavailable");
});

Deno.test("every call of a CI run is audited, with who made it, what it was and how it ended", async () => {
  const s = await setup();
  const deploy = await ciBearer(s.app.handler, s.github, "deploy");
  const release = await ciBearer(s.app.handler, s.github, "release");
  await (await s.call("GET", READINESS, { token: deploy })).body?.cancel();
  // Refused: the wrong scope.
  await (await s.call("GET", READINESS, { token: release })).body?.cancel();
  // Failed: no such bundle.
  const missing = await s.call("PUT", `${CHANNEL}/nope/rollout`, {
    token: release,
    body: { rolloutPercent: 5 },
  });
  assertEquals(missing.status, 404);
  assertEquals((await problemOf(missing)).code, "bundle.not_found");
  // Invalid input is a call too.
  await (await s.call("PUT", `${CHANNEL}/nope/rollout`, {
    token: release,
    body: { rolloutPercent: 500 },
  })).body?.cancel();

  const rows = s.audit();
  assertEquals(
    rows.map((r) => [r.kind, r.details["outcome"] ?? "-"]),
    [
      ["deploy.token", "-"],
      ["release.token", "-"],
      ["deploy.call", "ok"],
      ["deploy.call", "denied"],
      ["release.call", "error"],
      ["release.call", "error"],
    ],
  );
  for (const row of rows) {
    assertEquals([row.principal, row.adminId], ["ci", null]);
    assertEquals(row.details["repository"], "owner/jetlag");
    assertMatch(String(row.details["runId"]), /^\d+$/);
    // The run is named by what the credential holds, not by the route.
    const held = row.kind.startsWith("release") ||
        row.details["credentialScope"] === "release"
      ? "release"
      : "deploy";
    assertEquals(
      row.details["ref"],
      held === "deploy" ? "refs/heads/main" : "refs/tags/web-v1.2.3",
    );
    assertEquals(
      row.details["workflow"],
      held === "deploy"
        ? ".github/workflows/staging-deploy-gate.yml"
        : ".github/workflows/web-release.yml",
    );
    assertEquals(
      row.details["environment"],
      held === "deploy" ? "staging-deploy" : "web-release",
    );
  }
  assertEquals(rows[2]!.details["route"], "admin.deploy.readiness");
  assertEquals(rows[2]!.details["method"], "GET");
  // The refused call is by the release run, on the deploy route.
  assertEquals(rows[3]!.details["route"], "admin.deploy.readiness");
  assertEquals(rows[3]!.details["code"], "auth.forbidden");
  assertEquals(rows[3]!.details["credentialScope"], "release");
  assertEquals(rows[4]!.details["route"], "admin.app.rollout");
  assertEquals(rows[4]!.details["code"], "bundle.not_found");
  assertEquals(rows[5]!.details["code"], "request.invalid");
  // The audit never holds a credential.
  const dump = JSON.stringify(rows);
  assertFalse(dump.includes(deploy) || dump.includes(release));
  assertFalse(dump.includes("jlci."));
});

Deno.test("an admin on the same routes needs the scope and a step-up, and is audited by admin", async () => {
  const s = await setup();

  // Not an admin at all.
  const stranger = await signIn(s.t, {});
  const refused = await s.call("GET", READINESS, {
    token: stranger.accessToken,
  });
  assertEquals(refused.status, 403);
  assertEquals((await problemOf(refused)).code, "auth.forbidden");
  assertEquals(s.audit(), []);

  // An admin with another scope, even with a fresh step-up.
  const unlock = await s.admin(["unlock", "release"], true);
  assertEquals(
    (await s.call("GET", READINESS, { token: unlock.token })).status,
    403,
  );
  assertEquals(
    (await s.call("GET", CHANNEL, { token: unlock.token })).status,
    200,
  );

  // The deploy admin, without a fresh sign-in.
  const weak = await s.admin(["deploy"], false);
  const stale = await s.call("GET", READINESS, { token: weak.token });
  assertEquals(stale.status, 403);
  const problem = await problemOf(stale);
  assertEquals(problem.code, "auth.step_up_required");
  assertEquals(problem.params, { maxAge: "PT5M", methods: "passkey,email" });
  // ... and with one.
  const fresh = await s.admin(["deploy"], true);
  const ok = await s.call("GET", READINESS, { token: fresh.token });
  assertEquals(ok.status, 200);
  await ok.body?.cancel();
  // Five minutes later it is stale again.
  s.t.clock.advance(minutes(5));
  const later = await s.call("GET", READINESS, { token: fresh.token });
  assertEquals(later.status, 403);
  assertEquals((await problemOf(later)).code, "auth.step_up_required");
  // The deploy admin has no release scope.
  const noRelease = await s.call("GET", CHANNEL, { token: fresh.token });
  assertEquals(noRelease.status, 403);
  await noRelease.body?.cancel();

  const rows = s.audit();
  assert(rows.length >= 5);
  for (const row of rows) {
    assertEquals(row.principal, "admin");
    assert(row.adminId !== null);
    assertFalse("runId" in row.details);
  }
  const by = (adminId: string) => rows.filter((r) => r.adminId === adminId);
  assertEquals(
    by(s.t.auth.admin.list().find((a) => a.userId === fresh.userId)!.adminId)
      .map((r) => [r.kind, r.details["outcome"], r.details["code"]]),
    [
      ["deploy.call", "ok", undefined],
      ["deploy.call", "denied", "auth.step_up_required"],
      ["release.call", "denied", "auth.forbidden"],
    ],
  );
});

Deno.test("a CLI session of an admin passes without another step-up", async () => {
  const s = await setup();
  const { userId } = t_grant(s, ["release"]);
  const session = await s.t.auth.sessions.createAdminSession(userId);
  const res = await s.call("GET", CHANNEL, { token: session.accessToken });
  assertEquals(res.status, 200);
  await res.body?.cancel();
});

function t_grant(s: Awaited<ReturnType<typeof setup>>, scopes: string[]) {
  return s.t.auth.admin.grant(
    `cli-${crypto.randomUUID()}@example.com`,
    scopes as never,
    { create: true },
  );
}

Deno.test("a server without the audit does not serve the routes, even to an admin", async () => {
  const s = await setup({ ci: "off" });
  const admin = await s.admin(["deploy", "release"], true);
  for (const path of [READINESS, CHANNEL]) {
    const res = await s.call("GET", path, { token: admin.token });
    assertEquals(res.status, 503, path);
    assertEquals((await problemOf(res)).code, "server.unavailable");
  }
  // And nothing is traded.
  const github = await FakeGithub.create(s.t.clock);
  const res = await s.exchange(await github.sign("deploy"));
  assertEquals(res.status, 503);
  await res.body?.cancel();
});

Deno.test("a deleted or disabled admin loses the routes at once", async () => {
  const s = await setup();
  const admin = await s.admin(["deploy"], true);
  assertEquals(
    (await s.call("GET", READINESS, { token: admin.token })).status,
    200,
  );
  const email = (s.t.storage.main.prepare(
    `SELECT value_normalized AS email FROM user_contacts WHERE user_id = ?`,
  ).get(admin.userId) as { email: string }).email;
  assert(s.t.auth.admin.disable(email));
  const res = await s.call("GET", READINESS, { token: admin.token });
  assertEquals(res.status, 403);
  await res.body?.cancel();
});

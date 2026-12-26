import { oc } from "@orpc/contract";
import { expect, test } from "vitest";
import { z } from "zod";
import { zDuration, zInstant, zZoned } from "@jetlag/time";
import {
  assertPolicies,
  defineContract,
  listRoutes,
  MissingPolicyError,
  problemErrors,
  route,
  wireOutput,
} from "./contract.ts";
import { type Policy, zPolicy } from "./policy.ts";
import {
  isFieldErrorCode,
  PROBLEMS,
  problemTypeUri,
  zProblem,
} from "./problems.ts";
import { contract } from "./v1.ts";

test("a route without a policy fails to build", () => {
  const raw = oc.route({ method: "GET", path: "/v1/raw" });
  // The type check is the point: the next call must not compile without the
  // directive (`tsc` fails on an unused `@ts-expect-error`).
  expect(() =>
    // @ts-expect-error a procedure that was not made by route() has no policy
    defineContract({ raw })
  ).toThrow(MissingPolicyError);
});

test("defineContract throws for a procedure that has no policy at runtime", () => {
  const raw = oc.route({ method: "GET", path: "/v1/raw" }).meta({});
  expect(() => assertPolicies({ nested: { raw } })).toThrow(
    MissingPolicyError,
  );
  try {
    assertPolicies({ nested: { raw } });
  } catch (error) {
    expect((error as MissingPolicyError).routes).toEqual(["GET /v1/raw"]);
  }
});

test("a malformed policy is refused", () => {
  const bad = oc.route({ method: "GET", path: "/v1/bad" }).meta({
    policy: { kind: "public" } as never,
  });
  expect(() => assertPolicies({ bad })).toThrow(MissingPolicyError);
});

test("route() stores the policy and lists with method and path", () => {
  const c = defineContract({
    a: route({
      method: "POST",
      path: "/v1/a/{id}",
      summary: "A",
      tags: ["a"],
      policy: { kind: "admin", scope: "unlock" },
      output: z.object({ at: zInstant }),
    }),
  });
  expect(listRoutes(c).map((r) => [r.method, r.httpPath, r.policy])).toEqual([
    ["POST", "/v1/a/{id}", { kind: "admin", scope: "unlock" }],
  ]);
});

test("every route in the v1 contract has a valid policy", () => {
  const routes = listRoutes(contract);
  expect(routes.length).toBeGreaterThan(0);
  for (const r of routes) {
    expect(zPolicy.safeParse(r.policy).success, r.httpPath).toBe(true);
    // The admin API lives under /admin/ and only takes admin policies.
    if (r.httpPath.startsWith("/admin/")) {
      expect(r.policy?.kind, r.httpPath).toBe("admin");
    } else {
      expect(r.httpPath.startsWith("/v1/")).toBe(true);
      expect(r.policy?.kind, r.httpPath).not.toBe("admin");
    }
  }
});

test("public routes are on the reviewed allow-list", () => {
  const publicRoutes = listRoutes(contract)
    .filter((r) => r.policy?.kind === "public")
    .map((r) => `${r.method} ${r.httpPath}`)
    .sort();
  // Adding a public route means editing this list, which CODEOWNERS reviews.
  expect(publicRoutes).toEqual(PUBLIC_ROUTES);
});

// The auth routes prove themselves with a refresh token (body or cookie), an
// email code or link token, a passkey assertion or a provider ID token, or
// hand out a nonce. The device-code routes of the admin CLI prove themselves
// with a secret device code that only the CLI holds, and only hand out a
// session after an admin with a fresh step-up approved the user code.
// `GET /v1/app/bundle` is the live-update manifest: a shell asks it before
// anyone signs in, and it answers with the same public bundle to everyone.
const PUBLIC_ROUTES = [
  "GET /v1/app/bundle",
  "GET /v1/auth/email/link/{token}",
  "GET /v1/server/status",
  "POST /v1/auth/admin/ci/token",
  "POST /v1/auth/admin/device",
  "POST /v1/auth/admin/device/token",
  "POST /v1/auth/apple",
  "POST /v1/auth/email/challenge",
  "POST /v1/auth/email/start",
  "POST /v1/auth/email/verify",
  "POST /v1/auth/google",
  "POST /v1/auth/logout",
  "POST /v1/auth/passkey/authenticate/options",
  "POST /v1/auth/passkey/authenticate/verify",
  "POST /v1/auth/refresh",
  "POST /v1/auth/social/nonce",
  "POST /v1/telemetry/errors",
];

test("the Policy type and the runtime schema agree", () => {
  const policies: Policy[] = [
    { kind: "public", rateLimit: "public.default" },
    { kind: "user", verified: true, entitlement: "base" },
    { kind: "user", verified: true, stepUp: true },
    { kind: "admin", scope: "any" },
    { kind: "unverifiedUser", purpose: "verifyEmail" },
    { kind: "room", param: "roomId", role: "owner" },
    { kind: "game", param: "gameId", as: "currentSeeker" },
    { kind: "admin", scope: "deploy" },
    { kind: "admin", scope: "release", ci: true },
    { kind: "scopedToken", token: "courier", param: "gameId" },
  ];
  for (const p of policies) expect(zPolicy.parse(p)).toEqual(p);
  expect(zPolicy.safeParse({ kind: "user", verified: false }).success).toBe(
    false,
  );
  // A CI credential only has the deploy and release scopes.
  expect(
    zPolicy.safeParse({ kind: "admin", scope: "unlock", ci: true }).success,
  )
    .toBe(false);
  expect(zPolicy.safeParse({ kind: "admin", scope: "any", ci: true }).success)
    .toBe(false);
});

test("wireOutput encodes domain values to the canonical wire form", async () => {
  const schema = wireOutput(
    z.object({ at: zInstant, within: zDuration, zoned: zZoned }),
  );
  const result = await schema["~standard"].validate({
    at: Temporal.Instant.from("2026-12-23T10:00:00Z"),
    within: Temporal.Duration.from("PT90M"),
    zoned: Temporal.ZonedDateTime.from("2026-12-23T09:00[Europe/Zurich]"),
  });
  expect(result).toEqual({
    value: {
      at: "2026-12-23T10:00:00.000Z",
      within: "PT1H30M",
      zoned: "2026-12-23T09:00:00+01:00[Europe/Zurich]",
    },
  });
});

test("wireOutput refuses values that are not domain values", async () => {
  const schema = wireOutput(z.object({ at: zInstant }));
  const result = await schema["~standard"].validate({ at: "2026-12-23" });
  expect(result).toHaveProperty("issues");
});

test("problemErrors uses the registry status", () => {
  const map = problemErrors("auth.forbidden", "request.invalid");
  expect(map["auth.forbidden"].status).toBe(403);
  expect(map["request.invalid"].status).toBe(422);
});

test("problem codes are stable strings with a registry entry", () => {
  for (const [code, { status, type }] of Object.entries(PROBLEMS)) {
    expect(code).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    expect(status).toBeGreaterThanOrEqual(400);
    expect(type).toMatch(/^[a-z-]+$/);
  }
  expect(isFieldErrorCode("time.invalid_instant")).toBe(true);
  expect(isFieldErrorCode("nope")).toBe(false);
});

test("the problem schema has no title or detail", () => {
  expect(Object.keys(zProblem.shape)).not.toContain("title");
  expect(Object.keys(zProblem.shape)).not.toContain("detail");
  expect(
    zProblem.safeParse({
      type: "x",
      status: 400,
      code: "request.malformed",
      params: {},
      requestId: "r",
      title: "no",
    }).success,
  ).toBe(false);
});

test("problem type URIs join base and slug", () => {
  expect(problemTypeUri("request.invalid", "https://x.test/problems/")).toBe(
    "https://x.test/problems/validation",
  );
});

test("writes on a game keep their own answers or none, never the shared store", () => {
  const stored = listRoutes(contract)
    .filter((r) =>
      r.policy?.kind === "game" || r.policy?.kind === "scopedToken"
    )
    .filter((r) => !["GET", "HEAD", "OPTIONS"].includes(r.method))
    .filter((r) => {
      const meta = r.procedure["~orpc"].meta as {
        ownIdempotency?: boolean;
        noIdempotency?: boolean;
        secretOutput?: boolean;
      };
      return meta.ownIdempotency !== true && meta.noIdempotency !== true &&
        meta.secretOutput !== true;
    })
    .map((r) => `${r.method} ${r.httpPath}`);
  expect(stored).toEqual([]);
});

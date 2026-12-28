// Policy enforcement (05 §4.5). The policy of a route is data in the contract.
// `enforcePolicy` runs for every request before the route's own code, from the
// root middleware in `implement.ts`.
import {
  type AdminScope,
  type Policy,
  type PolicyKind,
  type RouteInfo,
  STEP_UP_MAX_AGE,
  STEP_UP_METHODS,
} from "@jetlag/api";
import { STEP_UP_WINDOW } from "../auth/sessions.ts";
import { constantTimeEqual } from "../auth/tokens.ts";
import {
  type ApiContext,
  type ApiServices,
  type Principal,
  userIdOf,
  type UserPrincipal,
} from "./context.ts";
import { problem } from "./problems.ts";

/** A policy that the configured services cannot enforce. Thrown at startup. */
export class PolicyConfigError extends Error {
  constructor(readonly routes: readonly string[]) {
    super(`policies the server cannot enforce yet: ${routes.join(", ")}`);
    this.name = "PolicyConfigError";
  }
}

/**
 * Fails startup if a route declares a policy whose lookups aren't wired. A
 * route must never fall back to "allowed" because a resolver is missing.
 */
export function assertPoliciesEnforceable(
  routes: readonly RouteInfo[],
  services: Pick<ApiServices, "access">,
): void {
  const missing: Record<PolicyKind, boolean> = {
    public: false,
    user: false,
    unverifiedUser: false,
    room: services.access.roomRole === undefined,
    game: services.access.gameRoles === undefined,
    admin: false,
    scopedToken: false,
  };
  const bad = routes
    .filter((r) => r.policy !== undefined && missing[r.policy.kind])
    .map((r) => `${r.method} ${r.httpPath} (${r.policy?.kind})`);
  if (bad.length > 0) throw new PolicyConfigError(bad);
}

function requireUser(
  principal: Principal | null,
  allowAdminSession = false,
): UserPrincipal {
  if (principal === null) throw problem("auth.unauthenticated");
  if (principal.kind !== "user") throw problem("auth.forbidden");
  // The admin CLI session reaches admin routes and nothing else.
  if (!allowAdminSession && principal.sessionScope === "admin") {
    throw problem("auth.forbidden");
  }
  return principal;
}

/**
 * Needs a passkey or email-code sign-in from the last `STEP_UP_MAX_AGE`. The
 * policy runs before the idempotency check, so the client can sign in again
 * and retry the request with the same key.
 */
function requireStepUp(user: UserPrincipal, now: Temporal.Instant): void {
  if (
    user.strongAuthAt !== null &&
    Temporal.Instant.compare(user.strongAuthAt.add(STEP_UP_WINDOW), now) > 0
  ) {
    return;
  }
  throw problem("auth.step_up_required", {
    params: { maxAge: STEP_UP_MAX_AGE, methods: STEP_UP_METHODS.join(",") },
  });
}

function requireVerifiedUser(
  principal: Principal | null,
  allowAdminSession = false,
): UserPrincipal {
  const user = requireUser(principal, allowAdminSession);
  if (!user.emailVerified) throw problem("auth.email_unverified");
  return user;
}

function requireEntitlement(
  user: UserPrincipal,
  entitlement: "base" | "exp1" | undefined,
): void {
  if (entitlement !== undefined && !user.entitlements.includes(entitlement)) {
    throw problem("auth.entitlement_required", { params: { entitlement } });
  }
}

function paramOf(input: unknown, name: string): string {
  const value = (input as Record<string, unknown> | null | undefined)?.[name];
  if (typeof value !== "string" || value === "") {
    // The contract's path has `{roomId}` or `{gameId}`, so this is a contract bug.
    throw problem("server.internal");
  }
  return value;
}

/** The header that carries `ApiServices.e2eRateLimitBypass`. */
export const E2E_RATE_LIMIT_BYPASS_HEADER = "x-e2e-rate-limit-bypass";

/**
 * The request comes from the e2e harness of a local stack: it carries the
 * token the stack was started with. Always false when no token is set, which
 * config makes sure of outside local and test runs.
 */
export function rateLimitExempt(context: ApiContext): boolean {
  const token = context.services.e2eRateLimitBypass;
  if (token === undefined) return false;
  const presented = context.http.headers.get(E2E_RATE_LIMIT_BYPASS_HEADER);
  return presented !== null && constantTimeEqual(presented, token);
}

async function checkRate(
  policy: Policy,
  context: ApiContext,
): Promise<void> {
  const key = "rateLimit" in policy ? policy.rateLimit : undefined;
  if (key === undefined || rateLimitExempt(context)) return;
  const subject = userIdOf(context.principal) ?? context.clientKey;
  if (!(await context.services.rateLimiter.allow(key, subject))) {
    throw problem("rate_limit.exceeded");
  }
}

function requireAdminScope(
  user: UserPrincipal,
  scope: AdminScope | "any",
  now: Temporal.Instant,
): void {
  const has = scope === "any"
    ? user.adminScopes.length > 0
    : user.adminScopes.includes(scope);
  if (!has) throw problem("auth.forbidden");
  // The CLI session was minted by an approval that was a step-up, and it
  // ends after a few hours.
  if (user.sessionScope === "user") requireStepUp(user, now);
}

/** Throws a problem unless the viewer may call a route with this policy. */
export async function enforcePolicy(
  policy: Policy | undefined,
  context: ApiContext,
  input: unknown,
): Promise<void> {
  // A missing policy is refused even if the startup check was skipped.
  if (policy === undefined) throw problem("server.internal");
  const { principal, services } = context;
  await checkRate(policy, context);
  switch (policy.kind) {
    case "public":
      return;
    case "user": {
      const user = requireVerifiedUser(principal);
      requireEntitlement(user, policy.entitlement);
      if (policy.stepUp === true) {
        requireStepUp(user, services.clock.now());
      }
      return;
    }
    case "unverifiedUser":
      requireUser(principal);
      return;
    case "room": {
      const user = requireVerifiedUser(principal);
      requireEntitlement(user, policy.entitlement);
      const role = await services.access.roomRole?.(
        user.userId,
        paramOf(input, policy.param),
      );
      if (role === undefined || role === null) throw problem("auth.forbidden");
      if (policy.role === "owner" && role !== "owner") {
        throw problem("auth.forbidden");
      }
      return;
    }
    case "game": {
      const user = requireVerifiedUser(principal);
      const roles = await services.access.gameRoles?.(
        user.userId,
        paramOf(input, policy.param),
      );
      if (roles === undefined || roles === null || !roles.member) {
        throw problem("auth.forbidden");
      }
      if (policy.as === "currentHider" && !roles.currentHider) {
        throw problem("auth.forbidden");
      }
      if (policy.as === "currentSeeker" && !roles.currentSeeker) {
        throw problem("auth.forbidden");
      }
      return;
    }
    case "admin": {
      // A CI credential holds one scope and only reaches the routes that
      // take it (SEC-07). It is no user, so every other policy refuses it.
      if (principal?.kind === "ci") {
        if (policy.ci === true && principal.scope === policy.scope) return;
        throw problem("auth.forbidden");
      }
      requireAdminScope(
        requireVerifiedUser(principal, true),
        policy.scope,
        services.clock.now(),
      );
      return;
    }
    case "scopedToken": {
      if (principal === null) throw problem("auth.unauthenticated");
      if (
        principal.kind !== "scopedToken" || principal.token !== policy.token ||
        principal.gameId !== paramOf(input, policy.param)
      ) {
        throw problem("auth.forbidden");
      }
      return;
    }
  }
}

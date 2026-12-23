// Policy enforcement (05 §4.5). The policy of a route is data in the contract.
// `enforcePolicy` runs for every request before the route's own code, from the
// root middleware in `implement.ts`.
import type { AdminScope, Policy, PolicyKind, RouteInfo } from "@jetlag/api";
import type {
  ApiContext,
  ApiServices,
  Principal,
  UserPrincipal,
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

function requireUser(principal: Principal | null): UserPrincipal {
  if (principal === null) throw problem("auth.unauthenticated");
  if (principal.kind !== "user") throw problem("auth.forbidden");
  return principal;
}

function requireVerifiedUser(principal: Principal | null): UserPrincipal {
  const user = requireUser(principal);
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

async function checkRate(
  policy: Policy,
  context: ApiContext,
): Promise<void> {
  const key = "rateLimit" in policy ? policy.rateLimit : undefined;
  if (key === undefined) return;
  const subject = context.principal?.userId ?? context.clientKey;
  if (!(await context.services.rateLimiter.allow(key, subject))) {
    throw problem("rate_limit.exceeded");
  }
}

function requireAdminScope(user: UserPrincipal, scope: AdminScope): void {
  if (!user.adminScopes.includes(scope)) throw problem("auth.forbidden");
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
      requireAdminScope(requireVerifiedUser(principal), policy.scope);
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

// Sign-in of the admin CLI with a device code (RFC 8628 style) and the admin
// session it gets (05 §5.4, §6.6). The CLI shows a short code. An admin who is
// signed in with a fresh passkey or email code approves it. The CLI then trades
// its secret device code for a short-lived access token that only reaches
// admin routes.
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { ADMIN_SCOPES, CI_SCOPES } from "./policy.ts";

export const zAdminDeviceStart = z.object({
  /** Secret. Only the CLI that asked for it can trade it for a token. */
  deviceCode: z.string(),
  /** Shown to the person, who types it where they approve. `ABCD-EFGH`. */
  userCode: z.string(),
  expiresAt: zInstant,
  /** The shortest time between two polls. */
  interval: zDuration,
});
export type AdminDeviceStart = z.infer<typeof zAdminDeviceStart>;

export const zAdminToken = z.object({
  accessToken: z.string(),
  accessExpiresAt: zInstant,
  scopes: z.array(z.enum(ADMIN_SCOPES)),
});
export type AdminToken = z.infer<typeof zAdminToken>;

export const zCiToken = z.object({
  accessToken: z.string(),
  accessExpiresAt: zInstant,
  /** The one scope of the credential. */
  scope: z.enum(CI_SCOPES),
});
export type CiToken = z.infer<typeof zCiToken>;

/**
 * Whether the signed-in user is an active admin, so a client knows to offer
 * the screen that approves a code of the admin CLI. The server checks the role
 * again on every admin action.
 */
export const zAdminStatus = z.object({ admin: z.boolean() });
export type AdminStatus = z.infer<typeof zAdminStatus>;

export const adminStatusRoute = route({
  method: "GET",
  path: "/v1/me/admin",
  summary: "Whether the signed-in user is an admin",
  tags: ["me"],
  policy: { kind: "user", verified: true },
  output: zAdminStatus,
});

export const adminAuthRoutes = {
  deviceStart: route({
    method: "POST",
    path: "/v1/auth/admin/device",
    summary: "Start a device-code sign-in for the admin CLI",
    tags: ["admin"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    secretOutput: true,
    output: zAdminDeviceStart,
    errors: problemErrors("rate_limit.exceeded", "server.unavailable"),
  }),
  deviceToken: route({
    method: "POST",
    path: "/v1/auth/admin/device/token",
    summary: "Poll for the admin session of an approved device code",
    tags: ["admin"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    secretOutput: true,
    input: z.object({ deviceCode: z.string().max(100) }),
    output: zAdminToken,
    errors: problemErrors(
      "auth.device_pending",
      "auth.device_slow_down",
      "auth.device_expired",
      "rate_limit.exceeded",
    ),
  }),
  deviceApprove: route({
    method: "POST",
    path: "/v1/auth/admin/device/approve",
    summary: "Approve the device code that the CLI shows",
    tags: ["admin"],
    // Only a signed-in admin who passed a step-up in the last 5 minutes.
    policy: {
      kind: "user",
      verified: true,
      stepUp: true,
      rateLimit: "user.default",
    },
    input: z.object({ userCode: z.string().max(40) }),
    output: z.object({ approved: z.literal(true) }),
    errors: problemErrors(
      "auth.step_up_required",
      "auth.forbidden",
      "auth.device_code_invalid",
      "auth.device_expired",
    ),
  }),
  /**
   * A CI run trades its GitHub Actions OIDC token for a short-lived credential
   * (SEC-07). The server checks the issuer, audience, repository, ref,
   * workflow and environment against its allow-list, and takes each token once.
   */
  ciToken: route({
    method: "POST",
    path: "/v1/auth/admin/ci/token",
    summary: "Trade a GitHub Actions OIDC token for a CI credential",
    tags: ["admin"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    secretOutput: true,
    input: z.object({ idToken: z.string().min(1).max(8000) }),
    output: zCiToken,
    errors: problemErrors(
      "auth.ci_token_invalid",
      "rate_limit.exceeded",
      "server.unavailable",
    ),
  }),
  logout: route({
    method: "POST",
    path: "/admin/auth/logout",
    summary: "End the admin session of the CLI",
    tags: ["admin"],
    policy: { kind: "admin", scope: "any" },
    output: z.object({}),
  }),
};

// Route policies (05 §4.5). Every route declares one. The server resolves the
// viewer and enforces it before the handler runs.
import { z } from "zod";

export const RATE_LIMIT_KEYS = [
  "public.default",
  "public.sensitive",
  "user.default",
] as const;
export type RateLimitKey = (typeof RATE_LIMIT_KEYS)[number];

export const ENTITLEMENTS = ["base", "exp1"] as const;
export type Entitlement = (typeof ENTITLEMENTS)[number];

export const ADMIN_SCOPES = [
  "unlock",
  "entitlements",
  "deploy",
  "release",
  "games",
  "maps",
  "errors",
] as const;
export type AdminScope = (typeof ADMIN_SCOPES)[number];

/**
 * The scopes a CI run can hold (SEC-07): the deploy gate and the live-update
 * release. A run gets exactly one, from the workflow and environment that its
 * GitHub OIDC token names.
 */
export const CI_SCOPES = ["deploy", "release"] as const;
export type CiScope = (typeof CI_SCOPES)[number];

/**
 * How long a passkey or email-code sign-in counts as fresh for the actions
 * that need a step-up (05 §5.4).
 */
export const STEP_UP_MAX_AGE = "PT5M";
/** The ways to prove a fresh sign-in. Social sign-in does not count. */
export const STEP_UP_METHODS = ["passkey", "email"] as const;
export type StepUpMethod = (typeof STEP_UP_METHODS)[number];

export type Policy =
  | { kind: "public"; rateLimit: RateLimitKey }
  | {
    kind: "user";
    verified: true;
    entitlement?: Entitlement;
    rateLimit?: RateLimitKey;
    /** A passkey or email-code sign-in within `STEP_UP_MAX_AGE`. */
    stepUp?: true;
  }
  /** Only the email verification routes (V2-7). */
  | { kind: "unverifiedUser"; purpose: "verifyEmail" }
  | {
    kind: "room";
    param: "roomId";
    role: "member" | "owner";
    entitlement?: Entitlement;
  }
  | {
    kind: "game";
    param: "gameId";
    as: "member" | "currentHider" | "currentSeeker";
  }
  /**
   * An active admin with the scope (`any`: with any scope). A session of a
   * signed-in user also needs a step-up. The session of the admin CLI is
   * minted by one and is short-lived, so it passes.
   *
   * `ci` also admits the credential of a CI run with exactly this scope
   * (SEC-07). Only `deploy` and `release` can have it.
   */
  | { kind: "admin"; scope: AdminScope | "any"; ci?: true }
  | { kind: "scopedToken"; token: "location" | "courier"; param: "gameId" };

export type PolicyKind = Policy["kind"];

const zRateLimitKey = z.enum(RATE_LIMIT_KEYS);
const zEntitlement = z.enum(ENTITLEMENTS);

/** Runtime check that mirrors `Policy`. Used at startup and in tests. */
export const zPolicy = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("public"), rateLimit: zRateLimitKey }).strict(),
  z.object({
    kind: z.literal("user"),
    verified: z.literal(true),
    entitlement: zEntitlement.optional(),
    rateLimit: zRateLimitKey.optional(),
    stepUp: z.literal(true).optional(),
  }).strict(),
  z.object({
    kind: z.literal("unverifiedUser"),
    purpose: z.literal("verifyEmail"),
  }).strict(),
  z.object({
    kind: z.literal("room"),
    param: z.literal("roomId"),
    role: z.enum(["member", "owner"]),
    entitlement: zEntitlement.optional(),
  }).strict(),
  z.object({
    kind: z.literal("game"),
    param: z.literal("gameId"),
    as: z.enum(["member", "currentHider", "currentSeeker"]),
  }).strict(),
  z.object({
    kind: z.literal("admin"),
    scope: z.enum([...ADMIN_SCOPES, "any"]),
    ci: z.literal(true).optional(),
  }).strict().refine(
    (p) =>
      p.ci === undefined || (CI_SCOPES as readonly string[]).includes(p.scope),
    "only the deploy and release scopes take a CI credential",
  ),
  z.object({
    kind: z.literal("scopedToken"),
    token: z.enum(["location", "courier"]),
    param: z.literal("gameId"),
  }).strict(),
]);

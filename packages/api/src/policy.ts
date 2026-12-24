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
  "games",
  "errors",
] as const;
export type AdminScope = (typeof ADMIN_SCOPES)[number];

export type Policy =
  | { kind: "public"; rateLimit: RateLimitKey }
  | {
    kind: "user";
    verified: true;
    entitlement?: Entitlement;
    rateLimit?: RateLimitKey;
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
  | { kind: "admin"; scope: AdminScope }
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
  z.object({ kind: z.literal("admin"), scope: z.enum(ADMIN_SCOPES) }).strict(),
  z.object({
    kind: z.literal("scopedToken"),
    token: z.enum(["location", "courier"]),
    param: z.literal("gameId"),
  }).strict(),
]);

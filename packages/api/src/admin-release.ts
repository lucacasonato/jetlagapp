// The routes that CI and the release CLI call (05 §10.4, §10.6): the deploy
// gate and the live-update release. Each takes a CI credential with the
// matching scope (`deploy` or `release`, from `POST /v1/auth/admin/ci/token`) or
// an interactive admin with that scope and a step-up. Every call is written to
// `admin_audit`. They take no `Idempotency-Key`: reading, setting a value and
// registering a bundle by its id are all safe to repeat.
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import {
  BUNDLE_CHANNELS,
  BUNDLE_ID,
  zBundleRelease,
  zRequiresNative,
} from "./bundle.ts";
import { problemErrors, route } from "./contract.ts";

const zChannel = z.enum(BUNDLE_CHANNELS);
const zBundleId = z.string().regex(BUNDLE_ID);

/** A game window that a restart would hurt (05 §10.4 step 1). */
const zCriticalWindow = z.object({
  gameId: z.string(),
  kind: z.string(),
  at: zInstant,
});

export const zDeployReadiness = z.object({
  /** No game has a critical window. */
  quiet: z.boolean(),
  checkedAt: zInstant,
  /** Loaded games checked. */
  games: z.int().min(0),
  /** Soonest first. */
  critical: z.array(zCriticalWindow),
  draining: z.boolean(),
  pending: z.object({
    expectedAt: zInstant,
    expectedDowntime: zDuration,
  }).optional(),
  lastOutage: z.object({
    from: zInstant,
    readyAt: zInstant,
    outage: zDuration,
    boot: zDuration,
  }).optional(),
});
export type DeployReadinessWire = z.input<typeof zDeployReadiness>;

export const zDeployPending = z.object({
  expectedAt: zInstant,
  expectedDowntime: zDuration,
});

/** One bundle on a channel, as the release routes list it. */
export const zChannelEntry = z.object({
  channel: zChannel,
  bundleId: zBundleId,
  sha256: z.string(),
  tag: z.string(),
  commit: z.string(),
  requiresNative: zRequiresNative,
  minServerApi: z.int(),
  rolloutPercent: z.int(),
  addedAt: z.string(),
  frozen: z.object({
    at: z.string(),
    reason: z.string().nullable(),
  }).nullable(),
  health: z.object({
    bundleId: z.string(),
    newFingerprints: z.int(),
    events: z.int(),
    firstWindowEvents: z.int(),
    /** Sessions of the bundle in the last hour. */
    sessions: z.int(),
  }).optional(),
});
export type ChannelEntryWire = z.infer<typeof zChannelEntry>;

const entryParams = z.object({ channel: zChannel, bundleId: zBundleId });
const entryErrors = problemErrors(
  "auth.forbidden",
  "bundle.not_found",
  "bundle.frozen",
  "server.unavailable",
);

export const adminDeployRoutes = {
  readiness: route({
    method: "GET",
    path: "/admin/deploy-readiness",
    summary: "Whether a restart would hurt a running game",
    tags: ["admin"],
    policy: { kind: "admin", scope: "deploy", ci: true },
    noIdempotency: true,
    output: zDeployReadiness,
    errors: problemErrors("auth.forbidden"),
  }),
  announce: route({
    method: "PUT",
    path: "/admin/deploy-pending",
    summary: "Announce a deploy to clients",
    tags: ["admin"],
    policy: { kind: "admin", scope: "deploy", ci: true },
    noIdempotency: true,
    input: zDeployPending,
    output: zDeployPending,
    errors: problemErrors("auth.forbidden"),
  }),
  clear: route({
    method: "DELETE",
    path: "/admin/deploy-pending",
    summary: "Clear the deploy announcement",
    tags: ["admin"],
    policy: { kind: "admin", scope: "deploy", ci: true },
    noIdempotency: true,
    output: z.object({}),
    errors: problemErrors("auth.forbidden"),
  }),
};

export const adminAppRoutes = {
  release: route({
    method: "POST",
    path: "/admin/app/bundles",
    summary: "Register an uploaded bundle and put it on a channel",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: zBundleRelease,
    output: z.object({ created: z.boolean(), entry: zChannelEntry }),
    errors: problemErrors(
      "auth.forbidden",
      "bundle.object_missing",
      "bundle.too_large",
      "bundle.sha_mismatch",
      "bundle.signature_invalid",
      "bundle.id_conflict",
      "server.unavailable",
    ),
  }),
  channel: route({
    method: "GET",
    path: "/admin/app/channels/{channel}",
    summary: "The bundles of a channel with their health",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: z.object({ channel: zChannel }),
    output: z.object({ channel: zChannel, entries: z.array(zChannelEntry) }),
    errors: problemErrors("auth.forbidden", "server.unavailable"),
  }),
  rollout: route({
    method: "PUT",
    path: "/admin/app/channels/{channel}/{bundleId}/rollout",
    summary: "Set the rollout percentage of a bundle",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: entryParams.extend({ rolloutPercent: z.int().min(0).max(100) }),
    output: zChannelEntry,
    errors: entryErrors,
  }),
  freeze: route({
    method: "POST",
    path: "/admin/app/channels/{channel}/{bundleId}/freeze",
    summary: "Freeze the rollout of a bundle",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: entryParams.extend({ reason: z.string().max(500).optional() }),
    output: zChannelEntry,
    errors: entryErrors,
  }),
  resume: route({
    method: "POST",
    path: "/admin/app/channels/{channel}/{bundleId}/resume",
    summary: "Resume a frozen rollout",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: entryParams,
    output: zChannelEntry,
    errors: entryErrors,
  }),
  withdraw: route({
    method: "DELETE",
    path: "/admin/app/channels/{channel}/{bundleId}",
    summary: "Take a bundle off a channel",
    tags: ["admin"],
    policy: { kind: "admin", scope: "release", ci: true },
    noIdempotency: true,
    input: entryParams,
    output: z.object({}),
    errors: entryErrors,
  }),
};

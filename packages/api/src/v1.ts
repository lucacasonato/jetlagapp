// The v1 contract. Resource routes (05 §4.2) are added by the tasks that own
// them.
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import {
  pushRegistration,
  zAccountDeletion,
  zDataExport,
  zDevice,
  zOpaqueToken,
  zProfile,
  zProfileUpdate,
  zSession,
  zSocialNonce,
  zSocialSession,
  zSocialSignIn,
} from "./account.ts";
import { adminGameRoutes } from "./admin-games.ts";
import { adminMapRoutes } from "./admin-maps.ts";
import { annotationRoutes } from "./annotations.ts";
import { zBundleOffer, zBundleQuery } from "./bundle.ts";
import { defineContract, problemErrors, route } from "./contract.ts";
import { curationRoutes } from "./curation.ts";
import { mapRoutes, mapVersionRoutes } from "./maps.ts";
import { zPage, zPageQuery } from "./pagination.ts";
import { feedRoutes } from "./feed.ts";
import { gameRoutes } from "./games.ts";
import { mediaRoutes } from "./media.ts";
import { zNotificationSettings, zNotificationTest } from "./notifications.ts";
import { zLocAck, zLocUpload, zStreamPage } from "./realtime.ts";
import { inviteRoutes, roomRoutes } from "./rooms.ts";
import { emailRoutes, passkeyRoutes, stepUpRoutes } from "./auth.ts";
import { adminAuthRoutes, adminStatusRoute } from "./admin-auth.ts";
import { adminAppRoutes, adminDeployRoutes } from "./admin-release.ts";
import {
  adminUnlockRoutes,
  entitlementRoutes,
  unlockRoutes,
} from "./unlock.ts";
import { REPORT_LIMITS } from "./scrub.ts";
import {
  zErrorBatch,
  zErrorBatchResult,
  zErrorDetail,
  zErrorSummary,
} from "./telemetry.ts";

export const contract = defineContract({
  server: {
    status: route({
      method: "GET",
      path: "/v1/server/status",
      summary: "Server version and time",
      tags: ["server"],
      policy: { kind: "public", rateLimit: "public.default" },
      output: z.object({
        version: z.string(),
        serverTime: zInstant,
        /** A deploy is announced: show "Brief server update" (05 §10.4). */
        deployPending: z.object({
          expectedAt: zInstant,
          expectedDowntime: zDuration,
        }).optional(),
      }),
    }),
  },
  media: mediaRoutes,
  rooms: roomRoutes,
  invites: inviteRoutes,
  maps: { ...mapRoutes, curation: curationRoutes },
  mapVersions: mapVersionRoutes,
  unlock: unlockRoutes,
  admin: {
    unlock: adminUnlockRoutes,
    games: adminGameRoutes,
    maps: adminMapRoutes,
    deploy: adminDeployRoutes,
    app: adminAppRoutes,
    errors: {
      list: route({
        method: "GET",
        path: "/admin/errors",
        summary: "Client error fingerprints, newest first",
        tags: ["admin"],
        policy: { kind: "admin", scope: "errors" },
        input: zPageQuery,
        output: zPage(zErrorSummary),
      }),
      get: route({
        method: "GET",
        path: "/admin/errors/{fingerprint}",
        summary: "One fingerprint with its resolved sample stack",
        tags: ["admin"],
        policy: { kind: "admin", scope: "errors" },
        input: z.object({ fingerprint: z.string().regex(/^[0-9a-f]{16}$/) }),
        output: zErrorDetail,
        errors: problemErrors("route.not_found"),
      }),
    },
    auth: adminAuthRoutes,
  },
  auth: {
    email: emailRoutes,
    passkey: passkeyRoutes,
    stepUp: stepUpRoutes,
    socialNonce: route({
      method: "POST",
      path: "/v1/auth/social/nonce",
      summary: "A single-use nonce for Apple or Google sign-in",
      tags: ["auth"],
      policy: { kind: "public", rateLimit: "public.sensitive" },
      secretOutput: true,
      output: zSocialNonce,
    }),
    apple: route({
      method: "POST",
      path: "/v1/auth/apple",
      summary: "Sign in or sign up with an Apple ID token",
      tags: ["auth"],
      policy: { kind: "public", rateLimit: "public.sensitive" },
      secretOutput: true,
      input: zSocialSignIn,
      output: zSocialSession,
      errors: problemErrors(
        "auth.identity_invalid",
        "auth.email_in_use",
        "rate_limit.exceeded",
        "server.unavailable",
      ),
    }),
    google: route({
      method: "POST",
      path: "/v1/auth/google",
      summary: "Sign in or sign up with a Google ID token",
      tags: ["auth"],
      policy: { kind: "public", rateLimit: "public.sensitive" },
      secretOutput: true,
      input: zSocialSignIn,
      output: zSocialSession,
      errors: problemErrors(
        "auth.identity_invalid",
        "auth.email_in_use",
        "rate_limit.exceeded",
        "server.unavailable",
      ),
    }),
    refresh: route({
      method: "POST",
      path: "/v1/auth/refresh",
      summary: "Trade a refresh token for a new pair of tokens",
      tags: ["auth"],
      policy: { kind: "public", rateLimit: "public.sensitive" },
      secretOutput: true,
      // Web clients leave the token out: it comes from the HttpOnly cookie.
      input: z.object({ refreshToken: zOpaqueToken.optional() }),
      output: zSession,
      errors: problemErrors("auth.refresh_invalid"),
    }),
    logout: route({
      method: "POST",
      path: "/v1/auth/logout",
      summary: "End the session of a refresh token",
      tags: ["auth"],
      policy: { kind: "public", rateLimit: "public.sensitive" },
      secretOutput: true,
      // Without a token the session of the access token ends (web clients).
      input: z.object({ refreshToken: zOpaqueToken.optional() }),
      output: z.object({}),
    }),
  },
  games: {
    ...gameRoutes,
    feed: feedRoutes,
    annotations: annotationRoutes,
    // The HTTP side of the realtime streams (05 §4.4). Same items as `evs`.
    streamPage: route({
      method: "GET",
      path: "/v1/games/{gameId}/streams/{stream}",
      summary: "Events of one viewer stream after a sequence number",
      tags: ["games"],
      policy: { kind: "game", param: "gameId", as: "member" },
      input: z.object({
        gameId: z.string().min(1),
        stream: z.string().min(1),
        from: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(1000).default(200),
      }),
      output: zStreamPage,
      errors: problemErrors("auth.forbidden", "stream.resync_required"),
    }),
    // TODO(NAT-04a): the scoped `location` token (05 §4.5) and `Content-Encoding: gzip` bodies.
    uploadLocations: route({
      method: "POST",
      path: "/v1/games/{gameId}/locations",
      summary: "Upload a batch of position fixes",
      tags: ["games"],
      policy: { kind: "game", param: "gameId", as: "member" },
      noIdempotency: true,
      input: zLocUpload,
      output: zLocAck,
      errors: problemErrors("auth.forbidden"),
    }),
  },
  app: {
    /**
     * The live-update manifest (05 §1.5). Public: a shell asks before anyone
     * signs in. The answer is the offer, or 204 when nothing newer fits.
     */
    bundle: route({
      method: "GET",
      path: "/v1/app/bundle",
      summary: "The newest web bundle this shell may run, or 204",
      tags: ["app"],
      policy: { kind: "public", rateLimit: "public.default" },
      input: zBundleQuery,
      output: zBundleOffer.nullable(),
      nullAs204: true,
      errors: problemErrors("rate_limit.exceeded", "server.unavailable"),
    }),
  },
  telemetry: {
    /**
     * Client error reports (05 §9.4). Public, because errors happen before
     * sign-in. The device and /24 limits live in the handler.
     */
    errors: route({
      method: "POST",
      path: "/v1/telemetry/errors",
      summary: "Report client errors",
      tags: ["telemetry"],
      policy: { kind: "public", rateLimit: "public.default" },
      input: zErrorBatch,
      output: zErrorBatchResult,
      successStatus: 202,
      maxBodyBytes: REPORT_LIMITS.bodyBytes,
      errors: problemErrors("request.too_large", "rate_limit.exceeded"),
    }),
  },
  me: {
    entitlements: entitlementRoutes,
    admin: adminStatusRoute,
    get: route({
      method: "GET",
      path: "/v1/me",
      summary: "The signed-in user",
      tags: ["me"],
      policy: { kind: "user", verified: true },
      output: zProfile,
    }),
    update: route({
      method: "PATCH",
      path: "/v1/me",
      summary: "Change the display name, avatar, locale or units",
      tags: ["me"],
      policy: { kind: "user", verified: true, rateLimit: "user.default" },
      input: zProfileUpdate,
      output: zProfile,
    }),
    delete: route({
      method: "DELETE",
      path: "/v1/me",
      summary: "Delete the account and its personal data",
      tags: ["me"],
      policy: {
        kind: "user",
        verified: true,
        rateLimit: "user.default",
        stepUp: true,
      },
      output: zAccountDeletion,
      errors: problemErrors("auth.step_up_required"),
    }),
    export: {
      request: route({
        method: "POST",
        path: "/v1/me/export",
        summary: "Start an export of the account's data",
        tags: ["me"],
        policy: { kind: "user", verified: true, rateLimit: "user.default" },
        output: zDataExport,
        errors: problemErrors("server.unavailable"),
      }),
      get: route({
        method: "GET",
        path: "/v1/me/export",
        summary: "State of the latest export, with a download link when ready",
        tags: ["me"],
        policy: { kind: "user", verified: true },
        output: zDataExport,
        errors: problemErrors("server.unavailable"),
      }),
    },
    notifications: {
      get: route({
        method: "GET",
        path: "/v1/me/notifications",
        summary: "The notification settings of the signed-in user",
        tags: ["me"],
        policy: { kind: "user", verified: true },
        output: zNotificationSettings,
      }),
      update: route({
        method: "PUT",
        path: "/v1/me/notifications",
        summary: "Replace the notification settings",
        tags: ["me"],
        policy: { kind: "user", verified: true, rateLimit: "user.default" },
        input: zNotificationSettings,
        output: zNotificationSettings,
      }),
      test: route({
        method: "POST",
        path: "/v1/me/notifications/test",
        summary: "Send a test notification to the devices of the user",
        tags: ["me"],
        policy: { kind: "user", verified: true, rateLimit: "user.default" },
        output: zNotificationTest,
      }),
    },
    devices: {
      list: route({
        method: "GET",
        path: "/v1/me/devices",
        summary: "Devices with an active session",
        tags: ["me"],
        policy: { kind: "user", verified: true },
        input: zPageQuery,
        output: zPage(zDevice),
      }),
      revoke: route({
        method: "DELETE",
        path: "/v1/me/devices/{deviceId}",
        summary: "Sign a device out",
        tags: ["me"],
        policy: { kind: "user", verified: true, rateLimit: "user.default" },
        input: z.object({ deviceId: z.string() }),
        output: z.object({ deviceId: z.string() }),
        errors: problemErrors("device.not_found"),
      }),
      registerPush: route({
        method: "PUT",
        path: "/v1/me/devices/{deviceId}/push",
        summary: "Register or refresh the push token of this device",
        tags: ["me"],
        policy: { kind: "user", verified: true, rateLimit: "user.default" },
        input: pushRegistration({ deviceId: z.string() }),
        output: z.object({ deviceId: z.string() }),
        errors: problemErrors("device.not_found", "push.invalid_registration"),
      }),
    },
  },
});

export type Contract = typeof contract;

export const OPENAPI_INFO = { title: "JetLag API", version: "1.0.0" } as const;

// Handlers for the v1 contract. Each task that adds routes to `@jetlag/api`
// adds their handlers here, or in a file next to this one.
import { contract } from "@jetlag/api";
import { AccountError, type Auth } from "../auth/mod.ts";
import { PushRegistrationError } from "../push/registry.ts";
import type { ApiContext, UserPrincipal } from "./context.ts";
import { implementApi, UUID_V7 } from "./implement.ts";
import { mediaRouter } from "./media.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

/** The auth services, or a 503 when this server was started without them. */
function authOf(context: ApiContext): Auth {
  const auth = context.services.auth;
  if (auth === undefined) throw problem("server.unavailable");
  return auth;
}

/** The policy guarantees a verified user. This only narrows the type. */
function userOf(context: ApiContext): UserPrincipal {
  const { principal } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  return principal;
}

/**
 * The `Idempotency-Key` of a token route. These routes skip the idempotency
 * store (their answers hold tokens), so the key is checked here. Refresh uses
 * it to recognise a retry of the same request.
 */
function requireKey(context: ApiContext): string {
  const key = context.http.idempotencyKey;
  if (key === null) throw problem("idempotency.key_missing");
  if (!UUID_V7.test(key)) throw problem("idempotency.key_invalid");
  return key;
}

/** A problem for a profile value that failed the checks in the service. */
function profileProblem(error: unknown): never {
  if (error instanceof AccountError) {
    throw problem("request.invalid", {
      errors: [{
        pointer: `/${error.field}`,
        code: "validation.invalid_value",
        params: {},
      }],
    });
  }
  throw error;
}

export const router = os.router({
  media: mediaRouter,
  server: {
    status: os.server.status.handler(({ context }) => ({
      version: context.services.version,
      serverTime: context.services.clock.now(),
    })),
  },
  auth: {
    // TODO(AUTH-02): the web client keeps the refresh token in an HttpOnly,
    // Secure, SameSite=Strict cookie scoped to this path (05 §5.4). Missing:
    // reading the cookie when the body has no token, the Set-Cookie header on
    // the response, and the CSRF check (Origin allow-list plus `X-Client`).
    refresh: os.auth.refresh.handler(async ({ context, input }) => {
      const key = requireKey(context);
      const issued = await authOf(context).sessions.refresh(
        input.refreshToken,
        {},
        key,
      );
      if (issued === null) throw problem("auth.refresh_invalid");
      return {
        userId: issued.userId,
        deviceId: issued.deviceId,
        accessToken: issued.accessToken,
        accessExpiresAt: issued.accessExpiresAt,
        refreshToken: issued.refreshToken,
        refreshExpiresAt: issued.refreshExpiresAt,
      };
    }),
    logout: os.auth.logout.handler(async ({ context, input }) => {
      requireKey(context);
      await authOf(context).sessions.logout(input.refreshToken);
      return {};
    }),
  },
  games: {
    streamPage: os.games.streamPage.handler(({ context, input }) => {
      const { principal, services } = context;
      // The policy guarantees a verified user. This only narrows the type.
      if (principal?.kind !== "user") throw problem("server.internal");
      if (services.catchup === undefined) throw problem("server.unavailable");
      return services.catchup.page({
        userId: principal.userId,
        gameId: input.gameId,
        stream: input.stream,
        from: input.from,
        limit: input.limit,
      });
    }),
    uploadLocations: os.games.uploadLocations.handler(
      ({ context, input }) => {
        const { services } = context;
        if (services.locations === undefined) {
          throw problem("server.unavailable");
        }
        const { gameId, ...batch } = input;
        return services.locations.upload({
          userId: userOf(context).userId,
          gameId,
          batch,
        });
      },
    ),
  },
  me: {
    get: os.me.get.handler(({ context }) => {
      const profile = authOf(context).accounts.getProfile(
        userOf(context).userId,
      );
      if (profile === null) throw problem("auth.unauthenticated");
      return profile;
    }),
    update: os.me.update.handler(({ context, input }) => {
      let profile;
      try {
        profile = authOf(context).accounts.updateProfile(
          userOf(context).userId,
          input,
        );
      } catch (error) {
        profileProblem(error);
      }
      if (profile === null) throw problem("auth.unauthenticated");
      return profile;
    }),
    devices: {
      list: os.me.devices.list.handler(({ context, input }) => {
        const user = userOf(context);
        const page = authOf(context).sessions.listDevices(user.userId, input);
        return {
          items: page.items.map((d) => ({
            ...d,
            current: d.deviceId === user.deviceId,
          })),
          nextCursor: page.nextCursor,
        };
      }),
      revoke: os.me.devices.revoke.handler(({ context, input }) => {
        const user = userOf(context);
        if (
          !authOf(context).sessions.revokeDevice(user.userId, input.deviceId)
        ) {
          throw problem("device.not_found");
        }
        return { deviceId: input.deviceId };
      }),
      registerPush: os.me.devices.registerPush.handler(
        ({ context, input }) => {
          const user = userOf(context);
          // A session registers push for its own device only. Otherwise a
          // token could be given to a device that is signed out.
          if (input.deviceId !== user.deviceId) {
            throw problem("device.not_found");
          }
          const { deviceId, ...registration } = input;
          let found: boolean;
          try {
            found = authOf(context).sessions.registerPush(
              user.userId,
              deviceId,
              registration,
            );
          } catch (error) {
            if (error instanceof PushRegistrationError) {
              throw problem("push.invalid_registration");
            }
            throw error;
          }
          if (!found) throw problem("device.not_found");
          return { deviceId };
        },
      ),
    },
  },
});

// Handlers for the v1 contract. Each task that adds routes to `@jetlag/api`
// adds their handlers here, or in a file next to this one.
import { contract, type ProblemCode, type SocialSignIn } from "@jetlag/api";
import {
  type AccountData,
  AccountDataError,
  AccountError,
  AdminError,
  type Auth,
  CiError,
  MailFailedError,
  PasskeyError,
  ProofError,
  RateLimitedError,
  SendsPausedError,
  type SignedInUser,
  SignInError,
  SocialError,
  type SocialService,
  UnlockError,
  type UnlockService,
} from "../auth/mod.ts";
import {
  type ClientHeader,
  deviceOf,
  parseClientHeader,
} from "../auth/client.ts";
import {
  clearedRefreshCookie,
  passesCsrfCheck,
  readCookie,
  REFRESH_COOKIE,
  refreshCookie,
} from "../auth/cookie.ts";
import { ipPrefix } from "../auth/ip.ts";
import type { ClientInfo, IssuedSession } from "../auth/sessions.ts";
import {
  IdentityError,
  type IdentityProviderName,
  IdentityUnavailableError,
} from "../drivers/identity.ts";
import { BundleError } from "../bundles/mod.ts";
import { entryJson } from "../bundles/admin.ts";
import { deployReadiness, readinessReport } from "../deploy/mod.ts";
import { AdminGameError, type AdminGamesService } from "../game/admin.ts";
import type { NotificationApi } from "../push/api.ts";
import { PushRegistrationError } from "../push/registry.ts";
import { AdminImportError } from "../maps/import.ts";
import { MapError } from "../maps/errors.ts";
import {
  type ApiContext,
  type DeployGate,
  userIdOf,
  type UserPrincipal,
} from "./context.ts";
import { implementApi, UUID_V7 } from "./implement.ts";
import { mapsRouter } from "./maps.ts";
import { annotationsRouter } from "./annotations.ts";
import { feedRouter } from "./feed.ts";
import { gamesRouter } from "./games.ts";
import { mediaRouter } from "./media.ts";
import { rateLimitExempt } from "./policy.ts";
import { problem } from "./problems.ts";
import { invitesRouter, roomsRouter } from "./rooms.ts";

const os = implementApi(contract);

/** The auth services, or a 503 when this server was started without them. */
function authOf(context: ApiContext): Auth {
  const auth = context.services.auth;
  if (auth === undefined) throw problem("server.unavailable");
  return auth;
}

/** The unlock service, or a 503 when the server has no unlock keys. */
function unlockOf(context: ApiContext): UnlockService {
  const unlock = authOf(context).unlock;
  if (unlock === undefined) throw problem("server.unavailable");
  return unlock;
}

/** The admin behind an admin route. A user without an admin row is refused. */
function adminOf(context: ApiContext): { unlock: UnlockService; id: string } {
  const unlock = unlockOf(context);
  const id = unlock.adminId(userOf(context).userId);
  if (id === null) throw problem("auth.forbidden");
  return { unlock, id };
}

/** The admin behind a game replay route, with the service. */
function gamesAdminOf(
  context: ApiContext,
): { games: AdminGamesService; id: string } {
  const games = context.services.adminGames;
  if (games === undefined) throw problem("server.unavailable");
  const id = games.adminId(userOf(context).userId);
  if (id === null) throw problem("auth.forbidden");
  return { games, id };
}

/** Turns the refusals of the game replay service into problems. */
async function gameRefusals<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminGameError) throw problem(error.code);
    throw error;
  }
}

/** Turns the refusals of a map import into problems. */
async function importRefusals<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminImportError) throw problem(error.code);
    if (error instanceof MapError) throw problem(error.code, error.params);
    throw error;
  }
}

/** Turns the refusals of the admin sign-in into problems. */
function adminProblem(error: unknown): never {
  if (error instanceof AdminError) {
    switch (error.code) {
      case "device_pending":
        throw problem("auth.device_pending");
      case "device_slow_down":
        throw problem("auth.device_slow_down");
      case "device_expired":
        throw problem("auth.device_expired");
      case "device_code_invalid":
        throw problem("auth.device_code_invalid");
      case "too_many_pending":
        throw problem("rate_limit.exceeded");
      default:
        throw problem("auth.forbidden");
    }
  }
  throw error;
}

/** The deploy gate, or a 503 when this server has none. */
function gateOf(context: ApiContext): DeployGate {
  const gate = context.services.deploy;
  if (gate === undefined) throw problem("server.unavailable");
  return gate;
}

/** The bundle service, or a 503 when live updates are off. */
function bundlesOf(context: ApiContext) {
  const bundles = context.services.bundles;
  if (bundles === undefined) throw problem("server.unavailable");
  return bundles;
}

/** Turns the refusals of the bundle service into problems. */
function bundleCall<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof BundleError) {
      throw problem(
        error.code === "bundle.unavailable"
          ? "server.unavailable"
          : error.code as ProblemCode,
      );
    }
    throw error;
  }
}

/** Turns the refusals of the unlock service into problems. */
async function refusals<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof UnlockError) {
      throw problem(
        error.code,
        Object.keys(error.params).length === 0 ? {} : { params: error.params },
      );
    }
    throw error;
  }
}

/** The deletion and export service, or a 503 when this server has none. */
function accountDataOf(context: ApiContext): AccountData {
  const data = context.services.accountData;
  if (data === undefined) throw problem("server.unavailable");
  return data;
}

/** The notification settings, or a 503 when this server has none. */
function notificationsOf(context: ApiContext): NotificationApi {
  const notifications = context.services.notifications;
  if (notifications === undefined) throw problem("server.unavailable");
  return notifications;
}

/** A job service that cannot run without the bucket answers 503. */
function unavailable(error: unknown): never {
  if (error instanceof AccountDataError) throw problem("server.unavailable");
  throw error;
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

/** The services behind the email and passkey routes, or a 503. */
function emailOf(context: ApiContext) {
  const email = authOf(context).email;
  if (email === undefined) throw problem("server.unavailable");
  return email;
}

function passkeysOf(context: ApiContext) {
  const passkeys = authOf(context).passkeys;
  if (passkeys === undefined) throw problem("server.unavailable");
  return passkeys;
}

/** The network of the client (an IPv4 /24 or IPv6 /48), for limits and audit. */
function networkOf(context: ApiContext): string | null {
  return ipPrefix(context.clientKey);
}

/** The `X-Client` header. Sign-in routes need it to know the platform. */
function clientHeaderOf(context: ApiContext): ClientHeader {
  const header = parseClientHeader(context.http.headers);
  if (header === null) throw problem("request.malformed");
  return header;
}

function clientInfoOf(context: ApiContext, header: ClientHeader): ClientInfo {
  const network = networkOf(context);
  return {
    userAgentSummary: `${header.platform} ${header.version}`,
    ...(network === null ? {} : { ipPrefix: network }),
  };
}

/**
 * Web clients get the refresh token as a cookie. A cross-site page must not be
 * able to start a sign-in in the visitor's browser, so the CSRF check applies.
 */
function guardWeb(context: ApiContext, header: ClientHeader | null): void {
  if (
    header?.platform === "web" &&
    !passesCsrfCheck(context.http.headers, authOf(context).webOrigins)
  ) {
    throw problem("auth.forbidden");
  }
}

function sessionBody(
  context: ApiContext,
  header: ClientHeader | null,
  issued: IssuedSession,
) {
  const web = header?.platform === "web";
  if (web) {
    context.state.setCookies.push(
      refreshCookie(
        issued.refreshToken,
        issued.refreshExpiresAt,
        context.services.clock,
      ),
    );
  }
  return {
    userId: issued.userId,
    deviceId: issued.deviceId,
    accessToken: issued.accessToken,
    accessExpiresAt: issued.accessExpiresAt,
    refreshToken: web ? null : issued.refreshToken,
    refreshExpiresAt: issued.refreshExpiresAt,
  };
}

function signedInBody(
  context: ApiContext,
  header: ClientHeader,
  result: SignedInUser,
) {
  return {
    ...sessionBody(context, header, result.session),
    isNewUser: result.isNewUser,
    hasPasskey: result.hasPasskey,
  };
}

/** Maps the errors of the sign-in services to problems. */
function signInProblem(error: unknown): never {
  if (error instanceof RateLimitedError) {
    throw problem("rate_limit.exceeded", {
      params: { retryAfter: Math.ceil(error.retryAfter.total("seconds")) },
    });
  }
  if (error instanceof SignInError) {
    if (error.code === "code_invalid") {
      throw problem("auth.code_invalid", {
        params: { attemptsLeft: error.attemptsLeft ?? 0 },
      });
    }
    if (error.code === "link_invalid") throw problem("auth.link_invalid");
    throw problem("auth.code_expired");
  }
  if (error instanceof ProofError) {
    throw problem(
      error.code === "proof_required"
        ? "auth.proof_required"
        : "auth.proof_invalid",
    );
  }
  if (error instanceof SendsPausedError) {
    throw problem("auth.sends_paused", {
      params: { retryAfter: Math.ceil(error.retryAfter.total("seconds")) },
    });
  }
  if (error instanceof MailFailedError) throw problem("server.unavailable");
  if (error instanceof PasskeyError) throw problem("auth.passkey_invalid");
  throw error;
}

/** Apple and Google sign-in, or a 503 without an identity provider. */
function socialOf(context: ApiContext): SocialService {
  const social = authOf(context).social;
  if (social === undefined) throw problem("server.unavailable");
  return social;
}

/** Signs in with an ID token. Every token problem is the same answer. */
async function socialSignIn(
  provider: IdentityProviderName,
  context: ApiContext,
  input: SocialSignIn,
) {
  const header = clientHeaderOf(context);
  guardWeb(context, header);
  try {
    const result = await socialOf(context).signIn(provider, {
      idToken: input.idToken,
      nonce: input.nonce,
      ...(provider === "apple" && input.authorizationCode !== undefined
        ? { authorizationCode: input.authorizationCode }
        : {}),
      device: deviceOf(header, input.deviceId),
      ...(input.displayName === undefined
        ? {}
        : { displayName: input.displayName }),
      ...(input.locale === undefined ? {} : { locale: input.locale }),
    }, clientInfoOf(context, header));
    return {
      ...signedInBody(context, header, result),
      emailVerified: result.emailVerified,
    };
  } catch (error) {
    if (error instanceof IdentityUnavailableError) {
      throw problem("server.unavailable");
    }
    if (error instanceof IdentityError) throw problem("auth.identity_invalid");
    if (error instanceof SocialError) {
      throw problem(
        error.code === "email_in_use"
          ? "auth.email_in_use"
          : "auth.identity_invalid",
        error.code === "email_in_use" ? { params: { provider } } : {},
      );
    }
    throw error;
  }
}

export const router = os.router({
  media: mediaRouter,
  rooms: roomsRouter,
  invites: invitesRouter,
  ...mapsRouter,
  unlock: {
    editions: os.unlock.editions.handler(({ context }) => {
      const unlock = unlockOf(context);
      const userId = userOf(context).userId;
      return {
        items: unlock.listEditions(userId),
        status: unlock.status(userId),
      };
    }),
    challenge: os.unlock.challenge.handler(({ context, input }) =>
      refusals(() =>
        unlockOf(context).issue(userOf(context).userId, input, {
          ipPrefix: ipPrefix(context.clientKey) ?? "unknown",
        })
      )
    ),
    answer: os.unlock.answer.handler(({ context, input }) =>
      refusals(() =>
        unlockOf(context).answer(
          userOf(context).userId,
          input.id,
          input.answer,
          { ipPrefix: ipPrefix(context.clientKey) ?? "unknown" },
        )
      )
    ),
  },
  app: {
    bundle: os.app.bundle.handler(async ({ input, context }) => {
      const bundles = context.services.bundles;
      if (bundles === undefined) throw problem("server.unavailable");
      try {
        return await bundles.offer(input);
      } catch (error) {
        if (error instanceof BundleError) throw problem("server.unavailable");
        throw error;
      }
    }),
  },
  telemetry: {
    errors: os.telemetry.errors.handler(async ({ input, context }) => {
      const { principal } = context;
      const accepted = await context.services.errors.ingest(input, {
        clientKey: context.clientKey,
        ...(userIdOf(principal) === undefined
          ? {}
          : { userId: userIdOf(principal)! }),
      });
      return { accepted };
    }),
  },
  admin: {
    deploy: {
      readiness: os.admin.deploy.readiness.handler(({ context }) => {
        const gate = gateOf(context);
        const report = deployReadiness(
          gate.games(),
          context.services.clock.now(),
        );
        return readinessReport(report, {
          draining: gate.draining(),
          pending: gate.state.pending,
          lastOutage: gate.state.lastOutage,
        });
      }),
      announce: os.admin.deploy.announce.handler(({ context, input }) => {
        const gate = gateOf(context);
        gate.state.announce(input);
        gate.onAnnounced(input);
        return input;
      }),
      clear: os.admin.deploy.clear.handler(({ context }) => {
        gateOf(context).state.clearPending();
        return {};
      }),
    },
    app: {
      release: os.admin.app.release.handler(async ({ context, input }) => {
        const bundles = bundlesOf(context);
        try {
          const { created, entry } = await bundles.release(input);
          return { created, entry: entryJson(entry) };
        } catch (error) {
          return bundleCall((): never => {
            throw error;
          });
        }
      }),
      channel: os.admin.app.channel.handler(({ context, input }) => ({
        channel: input.channel,
        entries: bundleCall(() => bundlesOf(context).list(input.channel))
          .map(({ entry, health }) => entryJson(entry, health)),
      })),
      rollout: os.admin.app.rollout.handler(({ context, input }) =>
        entryJson(
          bundleCall(() =>
            bundlesOf(context).setRollout(
              input.channel,
              input.bundleId,
              input.rolloutPercent,
            )
          ),
        )
      ),
      freeze: os.admin.app.freeze.handler(({ context, input }) =>
        entryJson(
          bundleCall(() =>
            bundlesOf(context).freeze(
              input.channel,
              input.bundleId,
              input.reason ?? "frozen by an admin",
            )
          ),
        )
      ),
      resume: os.admin.app.resume.handler(({ context, input }) =>
        entryJson(
          bundleCall(() =>
            bundlesOf(context).resume(input.channel, input.bundleId)
          ),
        )
      ),
      withdraw: os.admin.app.withdraw.handler(({ context, input }) => {
        bundleCall(() =>
          bundlesOf(context).withdraw(input.channel, input.bundleId)
        );
        return {};
      }),
    },
    auth: {
      ciToken: os.admin.auth.ciToken.handler(async ({ context, input }) => {
        const ci = context.services.ci;
        if (ci === undefined) throw problem("server.unavailable");
        try {
          return await ci.exchange(input.idToken);
        } catch (error) {
          if (error instanceof CiError) {
            throw problem(
              error.code === "invalid"
                ? "auth.ci_token_invalid"
                : "server.unavailable",
            );
          }
          throw error;
        }
      }),
      deviceStart: os.admin.auth.deviceStart.handler(async ({ context }) => {
        try {
          return await authOf(context).admin.startDevice();
        } catch (error) {
          adminProblem(error);
        }
      }),
      deviceToken: os.admin.auth.deviceToken.handler(
        async ({ context, input }) => {
          try {
            return await authOf(context).admin.pollDevice(input.deviceCode);
          } catch (error) {
            adminProblem(error);
          }
        },
      ),
      deviceApprove: os.admin.auth.deviceApprove.handler(
        async ({ context, input }) => {
          try {
            await authOf(context).admin.approveDevice(
              userOf(context).userId,
              input.userCode,
            );
            return { approved: true as const };
          } catch (error) {
            adminProblem(error);
          }
        },
      ),
      logout: os.admin.auth.logout.handler(({ context }) => {
        const user = userOf(context);
        authOf(context).admin.logout(user.userId, user.sessionId);
        return {};
      }),
    },
    unlock: {
      import: os.admin.unlock.import.handler(({ context, input }) => {
        const { unlock, id } = adminOf(context);
        return refusals(() => unlock.importBank(id, input));
      }),
      retire: os.admin.unlock.retire.handler(({ context, input }) => {
        const { unlock, id } = adminOf(context);
        return refusals(() => ({
          changed: unlock.retire(
            id,
            input.editionId,
            input.entries,
            input.reason,
          ),
        }));
      }),
      activate: os.admin.unlock.activate.handler(({ context, input }) => {
        const { unlock, id } = adminOf(context);
        return refusals(() => ({
          changed: unlock.activate(id, input.editionId, input.entries),
        }));
      }),
      setEdition: os.admin.unlock.setEdition.handler(({ context, input }) => {
        const { unlock, id } = adminOf(context);
        return refusals(() =>
          unlock.setEdition(id, input.editionId, input.active)
        );
      }),
      entries: os.admin.unlock.entries.handler(({ context, input }) => {
        const { unlock } = adminOf(context);
        return refusals(() =>
          unlock.entryStats(input.editionId, {
            cursor: input.cursor,
            limit: input.limit,
          })
        );
      }),
    },
    games: {
      get: os.admin.games.get.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() => games.game(id, input.gameId));
      }),
      events: os.admin.games.events.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() =>
          games.events(id, input.gameId, {
            cursor: input.cursor,
            limit: input.limit,
          })
        );
      }),
      state: os.admin.games.state.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() => games.state(id, input.gameId));
      }),
      seed: os.admin.games.seed.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() => games.seed(id, input.gameId));
      }),
      geo: os.admin.games.geo.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() => games.geo(id, input.gameId));
      }),
      endLoad: os.admin.games.endLoad.handler(({ context, input }) => {
        const { games, id } = gamesAdminOf(context);
        return gameRefusals(() => games.endLoad(id, input));
      }),
    },
    maps: {
      importFixture: os.admin.maps.importFixture.handler(
        ({ context, input }) => {
          const importer = context.services.maps?.importer;
          if (importer === undefined) throw problem("admin.import_unavailable");
          const userId = userOf(context).userId;
          const id = importer.adminId(userId);
          if (id === null) throw problem("auth.forbidden");
          return importRefusals(() =>
            importer.importFixture(id, userId, input)
          );
        },
      ),
    },
    // TODO(CLI-01): the `/admin/errors` page (list, resolved sample stack,
    // "resolved in release X" marker). There is no web app or admin area yet,
    // so only these endpoints exist. They are what the page will call.
    errors: {
      list: os.admin.errors.list.handler(({ input, context }) =>
        context.services.errors.list(input.limit, input.cursor)
      ),
      get: os.admin.errors.get.handler(async ({ input, context }) => {
        const { errors } = context.services;
        const row = await errors.detail(input.fingerprint);
        if (row === null) throw problem("route.not_found");
        return {
          ...errors.summary(row),
          sample: row.sample,
          symbolication: row.symbolication,
          stack: row.stack,
        };
      }),
    },
  },
  server: {
    status: os.server.status.handler(({ context }) => {
      const deployPending = context.services.deployPending?.();
      return {
        version: context.services.version,
        serverTime: context.services.clock.now(),
        ...(deployPending && { deployPending }),
      };
    }),
  },
  auth: {
    stepUp: {
      email: os.auth.stepUp.email.handler(async ({ context, input }) => {
        const user = userOf(context);
        try {
          const validUntil = await emailOf(context).stepUp({
            challengeId: input.challengeId,
            code: input.code,
            linkToken: input.linkToken,
            userId: user.userId,
            sessionId: user.sessionId,
          }, networkOf(context));
          return { validUntil };
        } catch (error) {
          signInProblem(error);
        }
      }),
      passkey: os.auth.stepUp.passkey.handler(async ({ context, input }) => {
        const user = userOf(context);
        try {
          const validUntil = await passkeysOf(context).stepUp({
            challengeId: input.challengeId,
            response: input.response,
            userId: user.userId,
            sessionId: user.sessionId,
          }, networkOf(context));
          return { validUntil };
        } catch (error) {
          signInProblem(error);
        }
      }),
    },
    email: {
      challenge: os.auth.email.challenge.handler(
        async ({ context, input }) => {
          try {
            return await emailOf(context).challenge(input.email);
          } catch (error) {
            signInProblem(error);
          }
        },
      ),
      start: os.auth.email.start.handler(async ({ context, input }) => {
        try {
          return await emailOf(context).start({
            email: input.email,
            locale: input.locale,
            deviceId: input.deviceId,
            ipPrefix: networkOf(context),
            // A missing or odd header counts as the web: the stricter proof.
            platform: parseClientHeader(context.http.headers)?.platform ??
              "web",
            proof: input.proof,
            rateLimitExempt: rateLimitExempt(context),
          });
        } catch (error) {
          signInProblem(error);
        }
      }),
      verify: os.auth.email.verify.handler(async ({ context, input }) => {
        requireKey(context);
        const header = clientHeaderOf(context);
        guardWeb(context, header);
        try {
          const result = await emailOf(context).verify({
            challengeId: input.challengeId,
            code: input.code,
            linkToken: input.linkToken,
            device: deviceOf(header, input.deviceId),
            client: clientInfoOf(context, header),
            rateLimitExempt: rateLimitExempt(context),
          }, networkOf(context));
          return signedInBody(context, header, result);
        } catch (error) {
          signInProblem(error);
        }
      }),
      link: os.auth.email.link.handler(async ({ context, input }) => {
        let found;
        try {
          found = await emailOf(context).lookupLink(
            input.token,
            networkOf(context),
          );
        } catch (error) {
          signInProblem(error);
        }
        if (found === null) throw problem("auth.link_invalid");
        return found;
      }),
    },
    passkey: {
      registerOptions: os.auth.passkey.registerOptions.handler(
        async ({ context }) => {
          try {
            return await passkeysOf(context).registrationOptions(
              userOf(context).userId,
            );
          } catch (error) {
            signInProblem(error);
          }
        },
      ),
      register: os.auth.passkey.register.handler(
        async ({ context, input }) => {
          try {
            return await passkeysOf(context).register(
              userOf(context).userId,
              input,
              networkOf(context),
            );
          } catch (error) {
            signInProblem(error);
          }
        },
      ),
      authenticateOptions: os.auth.passkey.authenticateOptions.handler(
        async ({ context }) => {
          try {
            return await passkeysOf(context).authenticationOptions();
          } catch (error) {
            signInProblem(error);
          }
        },
      ),
      authenticate: os.auth.passkey.authenticate.handler(
        async ({ context, input }) => {
          requireKey(context);
          const header = clientHeaderOf(context);
          guardWeb(context, header);
          try {
            const result = await passkeysOf(context).authenticate({
              challengeId: input.challengeId,
              response: input.response,
              device: deviceOf(header, input.deviceId),
              client: clientInfoOf(context, header),
            }, networkOf(context));
            return signedInBody(context, header, result);
          } catch (error) {
            signInProblem(error);
          }
        },
      ),
    },
    socialNonce: os.auth.socialNonce.handler(async ({ context }) =>
      await socialOf(context).issueNonce()
    ),
    apple: os.auth.apple.handler(async ({ context, input }) =>
      await socialSignIn("apple", context, input)
    ),
    google: os.auth.google.handler(async ({ context, input }) =>
      await socialSignIn("google", context, input)
    ),
    refresh: os.auth.refresh.handler(async ({ context, input }) => {
      const key = requireKey(context);
      const header = parseClientHeader(context.http.headers);
      const web = header?.platform === "web";
      let token = input.refreshToken;
      if (web) {
        // The browser attaches the cookie by itself, so the request has to
        // prove that our own page sent it (05 §5.6).
        guardWeb(context, header);
        token ??= readCookie(context.http.headers, REFRESH_COOKIE) ??
          undefined;
      }
      const issued = token === undefined
        ? null
        : await authOf(context).sessions.refresh(token, {}, key);
      if (issued === null) {
        if (web) context.state.setCookies.push(clearedRefreshCookie());
        throw problem("auth.refresh_invalid");
      }
      return sessionBody(context, header, issued);
    }),
    logout: os.auth.logout.handler(async ({ context, input }) => {
      requireKey(context);
      const auth = authOf(context);
      const header = parseClientHeader(context.http.headers);
      if (header?.platform === "web") {
        guardWeb(context, header);
        context.state.setCookies.push(clearedRefreshCookie());
      }
      if (input.refreshToken !== undefined) {
        await auth.sessions.logout(input.refreshToken);
      } else if (
        context.principal?.kind === "user" &&
        context.principal.deviceId !== null
      ) {
        // Web clients cannot send the cookie to this path. The access token
        // names the session instead.
        auth.sessions.revokeDevice(
          context.principal.userId,
          context.principal.deviceId,
        );
      }
      return {};
    }),
  },
  games: {
    ...gamesRouter,
    feed: feedRouter,
    annotations: annotationsRouter,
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
    entitlements: {
      list: os.me.entitlements.list.handler(({ context }) => ({
        items: authOf(context).entitlements.list(userOf(context).userId),
      })),
    },
    admin: os.me.admin.handler(({ context }) => ({
      admin: authOf(context).admin.scopesOf(userOf(context).userId).length > 0,
    })),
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
    delete: os.me.delete.handler(async ({ context }) => {
      // The policy has checked the step-up (a sign-in from the last 5 minutes).
      const user = userOf(context);
      const result = await accountDataOf(context).deleteAccount(user.userId);
      if (result === null) throw problem("auth.unauthenticated");
      return { deletedAt: result.deletedAt };
    }),
    export: {
      request: os.me.export.request.handler(async ({ context }) => {
        try {
          return await accountDataOf(context).requestExport(
            userOf(context).userId,
          );
        } catch (error) {
          unavailable(error);
        }
      }),
      get: os.me.export.get.handler(async ({ context }) => {
        try {
          return await accountDataOf(context).exportStatus(
            userOf(context).userId,
          );
        } catch (error) {
          unavailable(error);
        }
      }),
    },
    notifications: {
      get: os.me.notifications.get.handler(({ context }) =>
        notificationsOf(context).settings(userOf(context).userId)
      ),
      update: os.me.notifications.update.handler(({ context, input }) => {
        const user = userOf(context);
        const notifications = notificationsOf(context);
        if (!notifications.save(user.userId, input)) {
          throw problem("auth.unauthenticated");
        }
        return notifications.settings(user.userId);
      }),
      test: os.me.notifications.test.handler(({ context }) => ({
        devices: notificationsOf(context).test(userOf(context).userId),
      })),
    },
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

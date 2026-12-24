import type { DatabaseSync } from "node:sqlite";
import type { RateLimitKey } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { Authenticator, RateLimiter } from "../api/context.ts";
import type { AuthConfig } from "../config.ts";
import type { IdentityProvider } from "../drivers/identity.ts";
import type { Mailer } from "../drivers/mailer.ts";
import type { Logger } from "../log.ts";
import { AccountService } from "./accounts.ts";
import { EmailSignIn } from "./email.ts";
import { KeyedHasher } from "./keyed.ts";
import { PasskeyService } from "./passkeys.ts";
import {
  DEFAULT_POLICY_LIMITS,
  type Limit,
  RateWindows,
  WindowRateLimiter,
} from "./rate.ts";
import { SessionService } from "./sessions.ts";
import { SocialService } from "./social.ts";
import { bearerToken } from "./tokens.ts";

export {
  AccountError,
  AccountService,
  normalizeDisplayName,
} from "./accounts.ts";
export type { NewUser } from "./accounts.ts";
export { normalizeEmail } from "./email.ts";
export { NONCE_TTL, SocialError, SocialService } from "./social.ts";
export type { SocialSignInResult } from "./social.ts";
export {
  EmailSignIn,
  MailFailedError,
  RateLimitedError,
  SignInError,
} from "./email.ts";
export type { SignedInUser } from "./email.ts";
export { PasskeyError, PasskeyService } from "./passkeys.ts";
export { WindowRateLimiter } from "./rate.ts";
export {
  ACCESS_TTL,
  REFRESH_TTL,
  SESSION_MAX_AGE,
  SessionError,
  SessionService,
} from "./sessions.ts";
export type {
  AccessGrant,
  ClientInfo,
  DeviceInfo,
  DeviceSummary,
  IssuedSession,
  RevokedSession,
  RevokeListener,
  RevokeReason,
} from "./sessions.ts";

/** Accounts, sessions and the authenticator built on them. */
export interface Auth {
  accounts: AccountService;
  sessions: SessionService;
  /** Apple and Google sign-in. Absent without an identity provider. */
  social?: SocialService;
  authenticator: Authenticator;
  /** Email code and magic link. Unset when sign-in is not configured. */
  email?: EmailSignIn;
  passkeys?: PasskeyService;
  /** The limiter for the `rateLimit` of route policies, when sign-in is on. */
  rateLimiter?: RateLimiter;
  /** Origins of the web app (CSRF allow-list). Empty without sign-in. */
  webOrigins: readonly string[];
}

/** What email and passkey sign-in need besides the database. */
export interface SignInOptions {
  mailer: Mailer;
  config: AuthConfig;
  /** Limits of the route policies. `"off"` lets everything through (tests). */
  policyLimits?: Record<RateLimitKey, Limit> | "off";
}

export function createAuth(
  options: {
    db: DatabaseSync;
    clock: Clock;
    logger?: Logger;
    signIn?: SignInOptions;
    identity?: IdentityProvider;
  },
): Auth {
  const accounts = new AccountService(options);
  const sessions = new SessionService(options);
  const authenticator: Authenticator = {
    async authenticate(request) {
      const token = bearerToken(request);
      if (token === null) return null;
      const grant = await sessions.authenticateAccess(token);
      if (grant === null) return null;
      return {
        kind: "user",
        userId: grant.userId,
        sessionId: grant.sessionId,
        deviceId: grant.deviceId,
        emailVerified: grant.emailVerified,
        // TODO(AUTH-04): entitlements. TODO(ADM): admin scopes.
        entitlements: [],
        adminScopes: [],
      };
    },
  };
  const auth: Auth = {
    accounts,
    sessions,
    authenticator,
    webOrigins: options.signIn?.config.webOrigins ?? [],
  };
  const signIn = options.signIn;
  if (signIn !== undefined) {
    const { config } = signIn;
    const hasher = new KeyedHasher(config.secret);
    const windows = new RateWindows(options.db, options.clock);
    auth.email = new EmailSignIn({
      db: options.db,
      clock: options.clock,
      ...(options.logger && { logger: options.logger }),
      mailer: signIn.mailer,
      hasher,
      windows,
      accounts,
      sessions,
      linkOrigin: config.webOrigins[0]!,
    });
    auth.passkeys = new PasskeyService({
      db: options.db,
      clock: options.clock,
      ...(options.logger && { logger: options.logger }),
      accounts,
      sessions,
      rp: {
        id: config.rpId,
        name: config.rpName,
        origins: [...config.webOrigins, ...config.passkeyOrigins],
      },
    });
    if (signIn.policyLimits !== "off") {
      auth.rateLimiter = new WindowRateLimiter(
        windows,
        hasher,
        signIn.policyLimits ?? DEFAULT_POLICY_LIMITS,
      );
    }
  }
  if (options.identity !== undefined) {
    auth.social = new SocialService({
      db: options.db,
      clock: options.clock,
      ...(options.logger && { logger: options.logger }),
      identity: options.identity,
      accounts,
      sessions,
    });
  }
  return auth;
}

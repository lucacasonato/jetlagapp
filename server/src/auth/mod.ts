import type { DatabaseSync } from "node:sqlite";
import type { RateLimitKey } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { Authenticator, RateLimiter } from "../api/context.ts";
import type { AuthConfig, UnlockPeppers } from "../config.ts";
import type { IdentityProvider } from "../drivers/identity.ts";
import type { Mailer } from "../drivers/mailer.ts";
import type { Logger } from "../log.ts";
import { AccountService } from "./accounts.ts";
import { AdminService } from "./admin.ts";
import type { AttestationVerifier } from "./attestation.ts";
import { EmailSignIn } from "./email.ts";
import { EntitlementService } from "./entitlements.ts";
import { KeyedHasher } from "./keyed.ts";
import { PasskeyService } from "./passkeys.ts";
import {
  DEFAULT_POLICY_LIMITS,
  type Limit,
  RateWindows,
  WindowRateLimiter,
} from "./rate.ts";
import { SendGuard } from "./send-guard.ts";
import { SessionService } from "./sessions.ts";
import { ScopedTokens } from "./scoped.ts";
import { SocialService } from "./social.ts";
import { bearerToken } from "./tokens.ts";
import { UnlockService } from "./unlock.ts";

export { AccountData, AccountDataError } from "./account-data.ts";
export type { AccountDataOptions } from "./account-data.ts";
export {
  AccountError,
  AccountService,
  normalizeDisplayName,
} from "./accounts.ts";
export type { NewUser } from "./accounts.ts";
export {
  AdminError,
  AdminService,
  DEVICE_CODE_TTL,
  DEVICE_POLL_INTERVAL,
} from "./admin.ts";
export type { AdminSummary, AdminToken, DeviceStart } from "./admin.ts";
export { CI_TOKEN_TTL, CiAuth, CiError } from "./ci.ts";
export type { CiCall, IssuedCiToken } from "./ci.ts";
export {
  devAttestationToken,
  DevAttestationVerifier,
  rejectingAttestationVerifier,
} from "./attestation.ts";
export type { AttestationInput, AttestationVerifier } from "./attestation.ts";
export { normalizeEmail } from "./email.ts";
export {
  DEFAULT_SEND_GUARD,
  ProofError,
  SendGuard,
  SendsPausedError,
} from "./send-guard.ts";
export type { BreakerConfig, SendGuardConfig } from "./send-guard.ts";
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
  canEnableExpansion,
  checkRoomStart,
  EntitlementService,
} from "./entitlements.ts";
export type { StartCheck } from "./entitlements.ts";
export {
  ACCESS_TTL,
  ADMIN_SESSION_TTL,
  REFRESH_TTL,
  SESSION_MAX_AGE,
  SessionError,
  SessionService,
  STEP_UP_WINDOW,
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

export { LIMITS, UnlockError, UnlockService } from "./unlock.ts";
export { ScopedTokens } from "./scoped.ts";
export { sessionVerifier } from "./verifier.ts";

/** Accounts, sessions, entitlements and the authenticator built on them. */
export interface Auth {
  accounts: AccountService;
  sessions: SessionService;
  entitlements: EntitlementService;
  /** Admin roles and the device-code sign-in of the admin CLI. */
  admin: AdminService;
  /** Apple and Google sign-in. Absent without an identity provider. */
  social?: SocialService;
  /** Without peppers the unlock routes answer 503. */
  unlock?: UnlockService;
  authenticator: Authenticator;
  /** Tokens for the native courier. Absent without `AUTH_SECRET`. */
  scopedTokens?: ScopedTokens;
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
  /** Checks the tokens of App Attest and Play Integrity (SEC-02). */
  attestation: AttestationVerifier;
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
    /** Keys for the unlock hashes (`Config.unlock`). */
    unlock?: UnlockPeppers;
    /** `AUTH_SECRET`: the key of the scoped tokens. Without it there are none. */
    scopedSecret?: string;
  },
): Auth {
  const accounts = new AccountService(options);
  const sessions = new SessionService(options);
  const entitlements = new EntitlementService(options);
  const admin = new AdminService({ ...options, sessions, accounts });
  const unlock = options.unlock === undefined ? undefined : new UnlockService({
    ...options,
    peppers: options.unlock,
    entitlements,
  });
  const scopedTokens = options.scopedSecret === undefined
    ? undefined
    : new ScopedTokens({
      secret: options.scopedSecret,
      clock: options.clock,
      sessions,
    });
  const authenticator: Authenticator = {
    async authenticate(request) {
      const token = bearerToken(request);
      if (token === null) return null;
      if (token.startsWith("jlct.")) {
        return await scopedTokens?.verify(token) ?? null;
      }
      const grant = await sessions.authenticateAccess(token);
      if (grant === null) return null;
      return {
        kind: "user",
        userId: grant.userId,
        sessionId: grant.sessionId,
        deviceId: grant.deviceId,
        emailVerified: grant.emailVerified,
        entitlements: entitlements.products(grant.userId),
        // Read on every request, so disabling an admin works at once.
        adminScopes: admin.scopesOf(grant.userId),
        sessionScope: grant.scope,
        strongAuthAt: grant.strongAuthAt,
      };
    },
  };
  const auth: Auth = {
    accounts,
    sessions,
    entitlements,
    admin,
    authenticator,
    ...(scopedTokens && { scopedTokens }),
    webOrigins: options.signIn?.config.webOrigins ?? [],
    ...(unlock && { unlock }),
  };
  const signIn = options.signIn;
  if (signIn !== undefined) {
    const { config } = signIn;
    const hasher = new KeyedHasher(config.secret);
    const windows = new RateWindows(options.db, options.clock);
    const guard = new SendGuard({
      db: options.db,
      clock: options.clock,
      logger: options.logger,
      hasher,
      windows,
      attestation: signIn.attestation,
      config: config.sendGuard,
    });
    auth.email = new EmailSignIn({
      db: options.db,
      clock: options.clock,
      ...(options.logger && { logger: options.logger }),
      mailer: signIn.mailer,
      hasher,
      windows,
      guard,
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
      tokenKey: options.signIn?.config.secret,
    });
  }
  return auth;
}

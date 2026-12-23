import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import type { Authenticator } from "../api/context.ts";
import type { Logger } from "../log.ts";
import { AccountService } from "./accounts.ts";
import { SessionService } from "./sessions.ts";
import { bearerToken } from "./tokens.ts";

export {
  AccountError,
  AccountService,
  normalizeDisplayName,
} from "./accounts.ts";
export type { NewUser } from "./accounts.ts";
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
  authenticator: Authenticator;
}

export function createAuth(
  options: { db: DatabaseSync; clock: Clock; logger?: Logger },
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
  return { accounts, sessions, authenticator };
}

// The realtime gateway's view of sessions: an access token in, the account and
// the device out. It is the same check every HTTP request goes through, so a
// revoked session or a deleted account is refused at once.
import type { SessionVerifier, VerifiedSession } from "../realtime/session.ts";
import type { SessionService } from "./sessions.ts";

export function sessionVerifier(sessions: SessionService): SessionVerifier {
  return {
    async verify(token: string): Promise<VerifiedSession | null> {
      const grant = await sessions.authenticateAccess(token);
      // The admin CLI session reaches admin routes and nothing else.
      if (grant === null || grant.scope !== "user") return null;
      return {
        userId: grant.userId,
        sessionId: grant.sessionId,
        deviceId: grant.deviceId,
        emailVerified: grant.emailVerified,
        expiresAt: grant.accessExpiresAt,
      };
    },
  };
}

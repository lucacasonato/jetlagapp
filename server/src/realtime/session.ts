// How the gateway learns who a socket belongs to. AUTH-01 (accounts and
// sessions) provides the real verifier.

/** A valid access token, resolved. */
export interface VerifiedSession {
  userId: string;
  sessionId: string;
  /** The device behind the session. Presence for push suppression is per device. */
  deviceId: string | null;
  emailVerified: boolean;
  /** When the access token stops being valid. The gateway asks for `auth` before that. */
  expiresAt: Temporal.Instant;
}

export interface SessionVerifier {
  /** `null` for any token that is unknown, expired, revoked or malformed. Never throws for those. */
  verify(token: string): Promise<VerifiedSession | null>;
}

/**
 * Refuses every token, so a server without sessions accepts no sockets.
 * TODO(AUTH-01): replaced by the verifier over opaque access tokens and `sessions`.
 */
export const rejectingVerifier: SessionVerifier = {
  verify: () => Promise.resolve(null),
};

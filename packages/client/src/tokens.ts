// Where the session lives between runs. The real stores are the Keychain or
// Keystore (`bridge.secureStore`) in the shells (05 §4.6.2). On the web the
// refresh token is an HttpOnly cookie, so a web store keeps the access token
// in memory only. TODO(AUTH-02): the cookie transport.
//
// Everything in `StoredSession` is JSON: instants are strings.

export interface StoredSession {
  userId: string;
  deviceId: string;
  accessToken: string;
  /** Instant, canonical string. */
  accessExpiresAt: string;
  /** `null`: the refresh token is an HttpOnly cookie (web, AUTH-02). */
  refreshToken: string | null;
  refreshExpiresAt: string;
  /**
   * The `Idempotency-Key` of a refresh that was sent and not yet answered
   * (as far as the client knows). It is stored before the request is sent. If
   * the app dies and comes back, the retry presents the same refresh token with
   * the same key, so the server returns the tokens it already issued (05 §5.4)
   * instead of treating the old token as stolen.
   */
  refreshAttemptKey?: string;
}

export interface TokenStore {
  load(): Promise<StoredSession | null>;
  /** Resolves once the session is durable. Callers wait for it. */
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

/** Keeps the session for the life of the process. Tests, and the web before AUTH-02. */
export function memoryTokenStore(initial?: StoredSession): TokenStore {
  let current: StoredSession | null = initial ?? null;
  return {
    load: () => Promise.resolve(current === null ? null : { ...current }),
    save: (session) => {
      current = { ...session };
      return Promise.resolve();
    },
    clear: () => {
      current = null;
      return Promise.resolve();
    },
  };
}

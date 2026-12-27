// Where the session lives between runs. The real stores are the Keychain or
// Keystore (`bridge.secureStore`) in the shells (05 §4.6.2). On the web the
// refresh token is an HttpOnly cookie, so a web store keeps the access token
// in memory only.
//
// Everything in `StoredSession` is JSON: instants are strings.
import { z } from "zod";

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

/** The part of `bridge.secureStore` a token store needs. */
export interface SecureStrings {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** The `bridge.secureStore` key the shells keep the session under. */
export const SESSION_KEY = "session";

/**
 * Keeps the session in the shell's Keychain or Keystore (05 §4.6.2), as one
 * JSON value, so it outlives the process. A value that is not a session (an
 * older format, a damaged entry) reads as signed out and is removed.
 */
export function secureTokenStore(
  secure: SecureStrings,
  key = SESSION_KEY,
): TokenStore {
  return {
    async load() {
      const raw = await secure.get(key);
      if (raw === null) return null;
      const session = parseStored(raw);
      if (session === null) await secure.delete(key);
      return session;
    },
    save: (session) => secure.set(key, JSON.stringify(session)),
    clear: () => secure.delete(key),
  };
}

// Unknown fields are dropped.
const zStored = z.object({
  userId: z.string(),
  deviceId: z.string(),
  accessToken: z.string(),
  accessExpiresAt: z.string(),
  refreshToken: z.string().nullable(),
  refreshExpiresAt: z.string(),
  refreshAttemptKey: z.string().optional(),
});

function parseStored(raw: string): StoredSession | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = zStored.safeParse(value);
  if (!parsed.success) return null;
  const { refreshAttemptKey, ...session } = parsed.data;
  return refreshAttemptKey === undefined
    ? session
    : { ...session, refreshAttemptKey };
}

/** Keeps the session for the life of the process. Tests, and the web, where the refresh token is a cookie. */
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

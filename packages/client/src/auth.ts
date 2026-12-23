// The signed-in session: access and refresh tokens (05 §5.4).
//
// - The access token lives 15 minutes. It is renewed shortly before it
//   expires (by the server clock), and once when the server rejects it.
// - The refresh token is rotated on every use. The new pair is saved to the
//   store before anything uses it, and a refresh that may have been applied
//   is retried with the same refresh token and the same `Idempotency-Key`, so
//   the server answers with the tokens it already issued.
// - One refresh runs at a time. Everyone who needs a token waits for it.
import { type Session, zSession } from "@jetlag/api";
import { ApiProblemError, isApiProblem } from "./problems.ts";
import { uuidv7 } from "./ids.ts";
import { type LocalClock, type Random } from "./runtime.ts";
import type { ServerClock } from "./server-clock.ts";
import type { StoredSession, TokenStore } from "./tokens.ts";

export type AuthState =
  | { kind: "signed_out" }
  | { kind: "signed_in"; userId: string; deviceId: string };

/** Sends `POST /v1/auth/refresh`. The caller supplies the key and may retry with it. */
export type RefreshCall = (
  refreshToken: string,
  idempotencyKey: string,
) => Promise<unknown>;

export interface AuthOptions {
  store: TokenStore;
  serverClock: ServerClock;
  local: LocalClock;
  random: Random;
  refresh: RefreshCall;
  /** Renew the access token this long before it expires. Default 30 s. */
  refreshLead?: Temporal.Duration;
}

const DEFAULT_LEAD = Temporal.Duration.from({ seconds: 30 });

/** The wire form of a session, as returned by the sign-in and refresh routes. */
export type WireSession = {
  userId: string;
  deviceId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
};

export class AuthSession {
  readonly #o: AuthOptions;
  #loaded: Promise<StoredSession | null> | undefined;
  #session: StoredSession | null = null;
  #inflight: Promise<StoredSession> | undefined;
  readonly #listeners = new Set<(state: AuthState) => void>();

  constructor(options: AuthOptions) {
    this.#o = options;
  }

  async state(): Promise<AuthState> {
    return stateOf(await this.#current());
  }

  onChange(listener: (state: AuthState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Takes the session a sign-in route returned and keeps it. */
  async adopt(wire: WireSession): Promise<void> {
    await this.#save(toStored(zSession.parse(wire)));
  }

  /**
   * A token to put on a request, or `null` when signed out. `rejected` is the
   * token the server just refused: if it is still the current one, the
   * session is refreshed first.
   */
  async accessToken(rejected?: string): Promise<string | null> {
    let session = await this.#current();
    if (session === null) return null;
    if (rejected !== undefined && session.accessToken === rejected) {
      session = await this.refresh();
    } else if (this.#expiresSoon(session)) {
      try {
        session = await this.refresh();
      } catch (error) {
        // A refresh that failed for a reason other than the session ending
        // leaves a token that may still work for a little while.
        if (
          isApiProblem(error, "auth.refresh_invalid") || this.#expired(session)
        ) {
          throw error;
        }
      }
    }
    return session.accessToken;
  }

  /** Trades the refresh token for a new pair. Shares one request between callers. */
  refresh(): Promise<StoredSession> {
    this.#inflight ??= this.#refresh().finally(() => {
      this.#inflight = undefined;
    });
    return this.#inflight;
  }

  /** Forgets the session on this device. The server call is the caller's. */
  async end(): Promise<void> {
    await this.#o.store.clear();
    this.#loaded = Promise.resolve(null);
    this.#set(null);
  }

  /** The refresh token, for `POST /v1/auth/logout`. */
  async refreshToken(): Promise<string | null> {
    return (await this.#current())?.refreshToken ?? null;
  }

  async #refresh(): Promise<StoredSession> {
    let session = await this.#current();
    if (session === null) throw signedOut();
    // TODO(AUTH-02): on the web the refresh token is an HttpOnly cookie and
    // the request body carries none.
    if (session.refreshAttemptKey === undefined) {
      session = {
        ...session,
        refreshAttemptKey: uuidv7(this.#o.local, this.#o.random),
      };
      // Durable before it is sent, so a restart retries with the same key.
      await this.#o.store.save(session);
      this.#set(session);
    }
    const sent = session;
    let wire: unknown;
    try {
      wire = await this.#o.refresh(sent.refreshToken, sent.refreshAttemptKey!);
    } catch (error) {
      if (isApiProblem(error, "auth.refresh_invalid")) await this.end();
      throw error;
    }
    // The new tokens are saved before anything sends them.
    const next = toStored(zSession.parse(wire));
    await this.#save(next);
    return next;
  }

  async #current(): Promise<StoredSession | null> {
    this.#loaded ??= this.#o.store.load().then((s) => {
      this.#set(s);
      return s;
    });
    await this.#loaded;
    return this.#session;
  }

  async #save(session: StoredSession): Promise<void> {
    await this.#o.store.save(session);
    this.#loaded = Promise.resolve(session);
    this.#set(session);
  }

  #set(session: StoredSession | null): void {
    const before = stateOf(this.#session);
    this.#session = session;
    const after = stateOf(session);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    for (const listener of [...this.#listeners]) listener(after);
  }

  #expiresSoon(session: StoredSession): boolean {
    const lead = this.#o.refreshLead ?? DEFAULT_LEAD;
    const expiresAt = Temporal.Instant.from(session.accessExpiresAt);
    return Temporal.Instant.compare(
      this.#o.serverClock.now().add(lead),
      expiresAt,
    ) >= 0;
  }

  #expired(session: StoredSession): boolean {
    return Temporal.Instant.compare(
      this.#o.serverClock.now(),
      Temporal.Instant.from(session.accessExpiresAt),
    ) >= 0;
  }
}

function stateOf(session: StoredSession | null): AuthState {
  return session === null
    ? { kind: "signed_out" }
    : { kind: "signed_in", userId: session.userId, deviceId: session.deviceId };
}

function toStored(session: Session): StoredSession {
  return {
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    accessExpiresAt: session.accessExpiresAt.toString({
      fractionalSecondDigits: 3,
    }),
    // `null`: the web client's refresh token lives in an HttpOnly cookie
    // (AUTH-02). The cookie path is not in this client yet, so such a session
    // cannot refresh and signs out when its access token expires.
    // TODO(AUTH-02): refresh through the cookie.
    refreshToken: session.refreshToken ?? "",
    refreshExpiresAt: session.refreshExpiresAt.toString({
      fractionalSecondDigits: 3,
    }),
  };
}

function signedOut(): ApiProblemError {
  return new ApiProblemError({
    type: "about:blank",
    status: 401,
    code: "auth.unauthenticated",
    params: {},
    requestId: "",
  });
}

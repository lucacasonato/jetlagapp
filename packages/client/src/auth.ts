// The signed-in session: access and refresh tokens (05 §5.4).
//
// - The access token lives 15 minutes. It is renewed shortly before it
//   expires (by the server clock), and once when the server rejects it.
// - The refresh token is rotated on every use. The new pair is saved to the
//   store before anything uses it, and a refresh that may have been applied
//   is retried with the same refresh token and the same `Idempotency-Key`, so
//   the server answers with the tokens it already issued.
// - One refresh runs at a time per token store, so every caller in the
//   process (the HTTP client, the outbox through it, the realtime client)
//   waits for the same one. A caller names the token it found stale; if
//   someone else already replaced it, it gets the new pair and nothing is
//   sent. Two rotations in a row would revoke the access token the first one
//   handed out.
// - A refresh the server refuses ends the session, unless the store holds a
//   newer pair by then: a sibling rotated the token first.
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
  refreshToken: string | null,
  idempotencyKey: string,
  signal?: AbortSignal,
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
  refreshToken: string | null;
  refreshExpiresAt: string;
};

/**
 * The refresh in flight for each token store. Keyed by the store, not the
 * session object, so that two sessions on one store never rotate at once.
 */
const inflight = new WeakMap<TokenStore, Promise<StoredSession | null>>();

export class AuthSession {
  readonly #o: AuthOptions;
  #loaded: Promise<StoredSession | null> | undefined;
  #session: StoredSession | null = null;
  readonly #listeners = new Set<(state: AuthState) => void>();
  readonly #tokenListeners = new Set<(accessToken: string) => void>();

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

  /**
   * Called with each new access token: a refresh, a sign-in, or a newer pair
   * a sibling left in the store. The outbox lifts its hold on it, and the
   * socket passes the token on.
   */
  onTokens(listener: (accessToken: string) => void): () => void {
    this.#tokenListeners.add(listener);
    return () => this.#tokenListeners.delete(listener);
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
      session = await this.refresh(rejected);
    } else if (this.#expiresSoon(session)) {
      try {
        session = await this.refresh(session.accessToken);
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

  /**
   * Trades the refresh token for a new pair. Shares one request between
   * callers. `stale` is the access token the caller found wanting: when the
   * session has moved past it already, the current pair is returned as is.
   */
  async refresh(stale?: string): Promise<StoredSession> {
    const session = await this.#flight(() => this.#refresh(stale));
    if (session === null) throw signedOut();
    return session;
  }

  /**
   * On the web: trades the refresh cookie for a session when the page starts
   * signed out. Goes through the same single flight as every other refresh.
   * Never throws: with no cookie, or no server, the page stays signed out.
   * Returns `true` when the api could not be reached, so it is not known
   * whether there is a session; an answer of any kind, even a refusal, is
   * `false`.
   */
  async restore(signal?: AbortSignal): Promise<boolean> {
    if ((await this.#current()) !== null) return false;
    try {
      await this.#flight(() => this.#restore(signal));
    } catch (error) {
      // No cookie, an expired session or no connection: signed out for now.
      return !isApiProblem(error);
    }
    return false;
  }

  /** Joins the store's refresh in flight, or starts `run` as the one. */
  async #flight(
    run: () => Promise<StoredSession | null>,
  ): Promise<StoredSession | null> {
    const store = this.#o.store;
    let running = inflight.get(store);
    if (running === undefined) {
      running = run().finally(() => inflight.delete(store));
      inflight.set(store, running);
    }
    const session = await running;
    // Another session on the same store may have run it.
    if (session !== this.#session) this.#take(session);
    return session;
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

  async #refresh(stale?: string): Promise<StoredSession | null> {
    await this.#current();
    // The store is the truth: a sibling on it may have rotated already.
    let session = await this.#o.store.load();
    this.#take(session);
    if (session === null) return null;
    if (stale !== undefined && session.accessToken !== stale) return session;
    // On the web the refresh token is an HttpOnly cookie (`refreshToken` is
    // `null`) and the request body carries none; the browser sends the cookie.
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
      if (isApiProblem(error, "auth.refresh_invalid")) {
        // Refused because a sibling rotated first: its pair is in the store,
        // and the session goes on with it.
        const latest = await this.#o.store.load();
        if (latest !== null && !sameTokens(latest, sent)) {
          this.#take(latest);
          return latest;
        }
        await this.end();
      }
      throw error;
    }
    // The new tokens are saved before anything sends them.
    const next = toStored(zSession.parse(wire));
    await this.#save(next);
    return next;
  }

  async #restore(signal?: AbortSignal): Promise<StoredSession | null> {
    const wire = await this.#o.refresh(
      null,
      uuidv7(this.#o.local, this.#o.random),
      signal,
    );
    const next = toStored(zSession.parse(wire));
    await this.#save(next);
    return next;
  }

  /** Uses a session read from the store, without saving it again. */
  #take(session: StoredSession | null): void {
    this.#loaded = Promise.resolve(session);
    this.#set(session);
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
    const previous = this.#session;
    const before = stateOf(previous);
    this.#session = session;
    const after = stateOf(session);
    if (
      session !== null && session.accessToken !== previous?.accessToken
    ) {
      for (const listener of [...this.#tokenListeners]) {
        listener(session.accessToken);
      }
    }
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

function sameTokens(a: StoredSession, b: StoredSession): boolean {
  return a.accessToken === b.accessToken && a.refreshToken === b.refreshToken;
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
    refreshToken: session.refreshToken,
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

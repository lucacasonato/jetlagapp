// Where the session is kept and how boot gets it back (05 §4.6.2, §5.4).
//
// - In a shell that has `secureStore.v1` the whole session is in the Keychain
//   or Keystore. Boot loads it and, when the access token has expired,
//   refreshes it before the first screen asks. A refresh that was sent and
//   not answered before the app died is retried with the stored
//   `Idempotency-Key` (`AuthSession`).
// - On the web the refresh token is an HttpOnly cookie. The page keeps the
//   access token in memory, and boot trades the cookie for a new one.
//
// A refresh the server refuses (the token was reused or revoked) ends the
// session: `AuthSession` clears the store, and `leaveWhenSessionEnds` takes
// the person to Welcome.
import type { JetlagBridge } from "@jetlag/bridge";
import {
  type HttpClient,
  isApiProblem,
  memoryTokenStore,
  secureTokenStore,
  type TokenStore,
  uuidv7,
} from "@jetlag/client";
import type { LocalClock, Random } from "@jetlag/client";

/** Boot does not wait longer than this for a server that is down. */
export const RESTORE_TIMEOUT_MS = 3000;

/** The Keychain or Keystore when the shell has one, else memory. */
export function tokenStoreFor(
  bridge: Pick<JetlagBridge, "capabilities" | "secureStore">,
): TokenStore {
  return bridge.capabilities.has("secureStore.v1")
    ? secureTokenStore(bridge.secureStore)
    : memoryTokenStore();
}

export interface RestoreOptions {
  /** The session is in `bridge.secureStore` (a shell); else a web cookie. */
  stored: boolean;
  local: LocalClock;
  random: Random;
  timeoutMs?: number;
}

/**
 * Gets the session back before the first request. It never throws: with no
 * session, or no server, the app starts with what it has. Returns `true` when
 * the web cookie could not be tried because the api could not be reached, so it
 * is not known whether there is a session; an answer of any kind, even a
 * refusal, is `false`.
 */
export async function restoreSession(
  http: Pick<HttpClient, "auth" | "api">,
  options: RestoreOptions,
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? RESTORE_TIMEOUT_MS;
  if (options.stored) {
    if ((await http.auth.state()).kind !== "signed_in") return false;
    // A fresh token is returned at once. An expired one is refreshed; if the
    // server is out of reach the session stays and the refresh is tried again
    // on the first call. The refresh keeps running after the timeout, and
    // whoever needs a token next waits for it.
    await race(http.auth.accessToken(), timeoutMs).catch(() => {});
    return false;
  }
  if ((await http.auth.state()).kind === "signed_in") return false;
  try {
    const wire = await http.api.auth.refresh({}, {
      context: {
        auth: "none",
        idempotencyKey: uuidv7(options.local, options.random),
      },
      // The client would retry for several seconds. The page starts signed out.
      signal: AbortSignal.timeout(timeoutMs),
    });
    await http.auth.adopt(wire);
  } catch (error) {
    // No cookie, an expired session or no connection: signed out for now.
    return !isApiProblem(error);
  }
  return false;
}

async function race<T>(work: Promise<T>, ms: number): Promise<T | void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * When the session ends while a screen that needs an account is open (the
 * server refused a refresh), goes to Welcome. Signing out on purpose already
 * goes there. Returns the unsubscribe.
 */
export function leaveWhenSessionEnds(
  auth: Pick<HttpClient["auth"], "onChange">,
  needsAccount: () => boolean,
  go: (path: string) => unknown,
): () => void {
  return auth.onChange((state) => {
    if (state.kind === "signed_out" && needsAccount()) void go("/welcome");
  });
}

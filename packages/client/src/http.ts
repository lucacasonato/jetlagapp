// The HTTP client (05 §4.1, §4.3). The typed surface is the oRPC client of the
// contract in `@jetlag/api`: no codegen, no hand-written routes. This file
// adds what every request needs:
//
// - `Authorization` from the session, renewed before it expires and once
//   after a 401. A 401 on a token that a sibling caller has replaced since
//   is sent again with the new one (no second refresh);
// - an `Idempotency-Key` (UUIDv7) on every request that is not a read. The key
//   is made once per call (or passed in, for the outbox) and every retry of
//   that call, including the one after a token refresh, sends the same key;
// - retries with jittered backoff for the failures that cannot have changed
//   anything or that the key makes safe to repeat: no answer, 408, 429,
//   502/503/504 and `idempotency.in_progress`;
// - problem parsing: any error status becomes an `ApiProblemError`.
import { type Contract, contract } from "@jetlag/api";
import type { ContractRouterClient } from "@orpc/contract";
import { type ClientOptions, createORPCClient } from "@orpc/client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { AuthSession } from "./auth.ts";
import { uuidv7 } from "./ids.ts";
import {
  ApiProblemError,
  isApiProblem,
  NetworkError,
  problemOfResponse,
} from "./problems.ts";
import {
  backoffDelay,
  type BackoffOptions,
  DEFAULT_BACKOFF,
  type LocalClock,
  type Random,
  sleep,
  systemLocalClock,
  systemRandom,
  systemTimers,
  type Timers,
} from "./runtime.ts";
import { ServerClock } from "./server-clock.ts";
import { memoryTokenStore, type TokenStore } from "./tokens.ts";

/** Per-call options, passed as `{ context }` to any route. */
export interface CallContext {
  /**
   * Use this key instead of making one. The outbox stores the key with the
   * record so that a retry after a restart sends the same one.
   */
  idempotencyKey?: string;
  /** `"none"`: send no `Authorization` and never refresh (the refresh call itself). */
  auth?: "none";
  /** Filled with the monotonic readings around the answered attempt. */
  timing?: { sentAt?: Temporal.Duration; receivedAt?: Temporal.Duration };
  /**
   * `false`: a 429 fails at once instead of being waited out. For a call a
   * person is waiting on, who should be told about the limit straight away.
   */
  retryRateLimit?: false;
}

export type Api = ContractRouterClient<Contract, CallContext>;

export interface HttpClientOptions {
  /** The server origin, such as `https://api.example.com`. No path. */
  baseUrl: string;
  /** The `X-Client` header: `ios/2026.12.3 (bundle ...; bridge 3.2; os 27.3; locale de-CH)`. */
  client: string;
  tokens?: TokenStore;
  /** Defaults to the global `fetch`. */
  fetch?: (request: Request) => Promise<Response>;
  /** Sent with every request (the web refresh cookie, once AUTH-02 lands it). */
  credentials?: RequestCredentials;
  /** Total tries per call, first one included. Default 4. */
  maxAttempts?: number;
  backoff?: BackoffOptions;
  local?: LocalClock;
  timers?: Timers;
  random?: Random;
  serverClock?: ServerClock;
}

export interface HttpClient {
  api: Api;
  auth: AuthSession;
  serverClock: ServerClock;
  /** One `GET /v1/server/status` round trip as a clock sample. */
  syncClock(signal?: AbortSignal): Promise<void>;
  /** Ends the session on the server (best effort) and on this device. */
  signOut(): Promise<void>;
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const RETRY_STATUS = new Set([408, 429, 502, 503, 504]);
/** A server that asks for a longer wait than this is treated as down. */
const MAX_RETRY_AFTER = Temporal.Duration.from({ seconds: 30 });
/** How often one call follows a token that siblings keep replacing. */
const MAX_SUPERSEDED = 3;

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const local = options.local ?? systemLocalClock;
  const timers = options.timers ?? systemTimers;
  const random = options.random ?? systemRandom;
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  const maxAttempts = options.maxAttempts ?? 4;
  const baseFetch = options.fetch ?? ((request) => fetch(request));
  const serverClock = options.serverClock ?? new ServerClock(local);

  const auth = new AuthSession({
    store: options.tokens ?? memoryTokenStore(),
    serverClock,
    local,
    random,
    // `api` is defined below, before the first call.
    refresh: (refreshToken, idempotencyKey, signal) =>
      api.auth.refresh(refreshToken === null ? {} : { refreshToken }, {
        context: { auth: "none", idempotencyKey },
        ...(signal === undefined ? {} : { signal }),
      }),
  });

  async function transport(
    request: Request,
    _init: unknown,
    callOptions: ClientOptions<CallContext>,
  ): Promise<Response> {
    const context = callOptions.context ?? {};
    const isRead = READ_METHODS.has(request.method);
    const key = isRead
      ? undefined
      : context.idempotencyKey ?? uuidv7(local, random);
    const signal = request.signal;
    let refreshedFor: string | undefined;
    let superseded = 0;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        const wait = waitBefore(attempt - 1, lastError);
        await sleep(timers, wait, signal);
      }
      const token = context.auth === "none" ? null : await auth.accessToken(
        refreshedFor,
      );
      const attemptRequest = request.clone();
      attemptRequest.headers.set("x-client", options.client);
      if (key !== undefined) attemptRequest.headers.set("idempotency-key", key);
      if (token !== null) {
        attemptRequest.headers.set("authorization", `Bearer ${token}`);
      }

      const sentAt = local.mono();
      let response: Response;
      try {
        response = await baseFetch(
          options.credentials === undefined
            ? attemptRequest
            : new Request(attemptRequest, {
              credentials: options.credentials,
            }),
        );
      } catch (error) {
        if (signal.aborted) throw error;
        lastError = new NetworkError(error);
        continue;
      }
      const receivedAt = local.mono();

      if (response.ok) {
        if (context.timing !== undefined) {
          context.timing.sentAt = sentAt;
          context.timing.receivedAt = receivedAt;
        }
        return response;
      }
      const problem = await problemOfResponse(response);
      if (problem.status === 401 && token !== null) {
        if (refreshedFor === undefined) {
          // The token was refused: a revoked session, or a clock that ran
          // ahead of ours. Refresh once and send the same call again, same key.
          refreshedFor = token;
          lastError = problem;
          attempt--;
          continue;
        }
        if (
          superseded < MAX_SUPERSEDED &&
          (await auth.accessToken()) !== token
        ) {
          // A sibling refreshed while this was on the way, which revokes the
          // token it carried. Send it again with the newer one.
          superseded++;
          lastError = problem;
          attempt--;
          continue;
        }
      }
      if (
        isRetryable(problem) &&
        !(problem.status === 429 && context.retryRateLimit === false)
      ) {
        lastError = problem;
        continue;
      }
      throw problem;
    }
    throw lastError;
  }

  function waitBefore(retry: number, error: unknown): Temporal.Duration {
    const jittered = backoffDelay(backoff, retry, random);
    const asked = error instanceof ApiProblemError
      ? error.retryAfter
      : undefined;
    if (asked === undefined) return jittered;
    const capped = Temporal.Duration.compare(asked, MAX_RETRY_AFTER) > 0
      ? MAX_RETRY_AFTER
      : asked;
    return Temporal.Duration.compare(capped, jittered) > 0 ? capped : jittered;
  }

  const link = new OpenAPILink<CallContext>(contract, {
    url: options.baseUrl,
    fetch: transport,
  });
  const api = createORPCClient<Api>(link);

  return {
    api,
    auth,
    serverClock,
    async syncClock(signal) {
      const timing: NonNullable<CallContext["timing"]> = {};
      const status = await api.server.status(undefined, {
        context: { timing },
        ...(signal === undefined ? {} : { signal }),
      });
      if (timing.sentAt === undefined || timing.receivedAt === undefined) {
        return;
      }
      serverClock.addExchange(
        timing.sentAt,
        timing.receivedAt,
        Temporal.Instant.from(status.serverTime),
      );
    },
    async signOut() {
      const refreshToken = await auth.refreshToken();
      try {
        // A cookie session (`null`) logs out with an empty body.
        await api.auth.logout(refreshToken === null ? {} : { refreshToken }, {
          context: { auth: "none" },
        });
      } catch {
        // Offline or already revoked. The device forgets the session either way.
      }
      await auth.end();
    },
  };
}

function isRetryable(problem: ApiProblemError): boolean {
  return RETRY_STATUS.has(problem.status) ||
    isApiProblem(problem, "idempotency.in_progress");
}

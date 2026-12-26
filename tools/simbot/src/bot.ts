// One bot player: an account, a session and the calls a player makes. It uses
// the same HTTP client as the app (`@jetlag/client`), so every request has the
// same headers, idempotency keys and retries.
import type { LocBatch } from "@jetlag/api/realtime";
import {
  type Api,
  ApiProblemError,
  createHttpClient,
  type HttpClient,
  inlinePowSolver,
  NetworkError,
  powProver,
  requestEmailCode,
} from "@jetlag/client";
import type { Inbox } from "./inbox.ts";
import type { TimedFix } from "./routes.ts";

/** What the client hands back: the wire form, so times are strings. */
export type GameView = Awaited<ReturnType<Api["games"]["view"]>>;
export type RoomView = Awaited<ReturnType<Api["rooms"]["get"]>>;

/** Says which platform the bots pretend to be. `simbot` is not one. */
export const BOT_CLIENT = "android/0.0.0 (bridge 3.2; locale en-US)";

/** A request that failed, as the bots report it. */
export interface Failure {
  bot: string;
  call: string;
  status: number;
  code: string;
  /** Rule codes and the like, never positions. */
  params: Record<string, unknown>;
}

export interface BotOptions {
  name: string;
  email: string;
  apiUrl: string;
  fetch: typeof fetch;
  inbox: Inbox;
  /** Called for every failed request. */
  onFailure(failure: Failure): void;
}

/** The wire form of an instant in an intent payload. */
export const instantJson = (at: Temporal.Instant) => ({
  $instant: at.toString({ fractionalSecondDigits: 3 }),
});

export class Bot {
  readonly name: string;
  readonly email: string;
  readonly http: HttpClient;
  userId = "";
  /** Requests answered with a server error (5xx), per bot. */
  serverErrors = 0;
  readonly #inbox: Inbox;
  readonly #onFailure: (failure: Failure) => void;
  #batch = 0;

  constructor(options: BotOptions) {
    this.name = options.name;
    this.email = options.email;
    this.#inbox = options.inbox;
    this.#onFailure = options.onFailure;
    this.http = createHttpClient({
      baseUrl: options.apiUrl,
      client: BOT_CLIENT,
      fetch: (request) => options.fetch(request),
    });
  }

  get api(): Api {
    return this.http.api;
  }

  /** Email code sign-in, as the app does it. */
  async signIn(): Promise<void> {
    const known = await this.#inbox.known(this.email);
    const started = await this.call(
      "auth.email.start",
      () =>
        requestEmailCode(
          this.api.auth.email,
          { email: this.email, locale: "en" },
          powProver(inlinePowSolver),
        ),
    );
    const code = await this.#inbox.codeFor(this.email, known);
    const session = await this.call(
      "auth.email.verify",
      () =>
        this.api.auth.email.verify({
          challengeId: started.challengeId,
          code,
        }),
    );
    await this.http.auth.adopt(session);
    this.userId = session.userId;
    await this.http.syncClock();
  }

  /** Runs a request. A failure is recorded, then thrown. */
  async call<T>(name: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      this.#report(name, error);
      throw error;
    }
  }

  /** Like `call`, but a refusal by the rules is the answer. */
  async attempt<T>(
    name: string,
    run: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; code: string }> {
    try {
      return { ok: true, value: await run() };
    } catch (error) {
      if (
        error instanceof ApiProblemError && error.code === "game.rule_violation"
      ) {
        // The rules said no. That is an answer, not a failure.
        const rule = error.problem.params["rule"];
        return {
          ok: false,
          code: typeof rule === "string" ? `${error.code} ${rule}` : error.code,
        };
      }
      this.#report(name, error);
      throw error;
    }
  }

  #report(call: string, error: unknown): void {
    if (error instanceof ApiProblemError) {
      if (error.status >= 500) this.serverErrors++;
      this.#onFailure({
        bot: this.name,
        call,
        status: error.status,
        code: error.code,
        params: error.problem.params,
      });
    } else if (error instanceof NetworkError) {
      this.serverErrors++;
      this.#onFailure({
        bot: this.name,
        call,
        status: 0,
        code: "network",
        params: {},
      });
    }
  }

  // -- rooms ----------------------------------------------------------------

  createRoom(
    body: Parameters<Bot["api"]["rooms"]["create"]>[0],
  ): Promise<RoomView> {
    return this.call("rooms.create", () => this.api.rooms.create(body));
  }

  // -- the game ---------------------------------------------------------------

  view(gameId: string): Promise<GameView> {
    return this.call("games.view", () => this.api.games.view({ gameId }));
  }

  /** Sends one game action. A refusal by the rules comes back as `ok: false`. */
  intent(
    gameId: string,
    type: string,
    payload: Record<string, unknown> = {},
  ): Promise<{ ok: true; value: unknown } | { ok: false; code: string }> {
    return this.attempt(`intent.${type}`, () =>
      this.api.games.intent({
        gameId,
        type,
        payload: payload as Record<string, never>,
      }));
  }

  /** Uploads the fixes of one stretch of the walk in one batch. */
  async upload(
    gameId: string,
    fixes: readonly TimedFix[],
    start: Temporal.Instant,
  ): Promise<{ accepted: number; sharing: boolean }> {
    if (fixes.length === 0) return { accepted: 0, sharing: true };
    const batch: Omit<LocBatch, "game"> = {
      batchSeq: this.#batch++,
      fixes: fixes.map((fix) => ({
        at: start.add({ seconds: fix.offsetSeconds }).toString({
          fractionalSecondDigits: 3,
        }),
        lat: fix.lat,
        lng: fix.lon,
        acc: fix.accuracyM,
        spd: fix.speedMps,
        src: "fg" as const,
      })),
    };
    const ack = await this.call(
      "games.uploadLocations",
      () => this.api.games.uploadLocations({ gameId, ...batch }),
    );
    return { accepted: ack.accepted, sharing: ack.sharing };
  }
}

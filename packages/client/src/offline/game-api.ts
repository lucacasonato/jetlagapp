// The game routes of 05 §4.2 as the offline layer needs them: the sender the
// outbox calls, the `/view` loader a resync calls, and the courier's tokens
// and requests (05 §4.6.4).
//
// Intents are sent to `POST /v1/games/{id}/intents` with the record's id as
// `Idempotency-Key`. A refusal by the rules is a 409 `game.rule_violation`
// with the rule's code in `params.rule`; the outbox ends the record as
// rejected with that problem and the UI renders it from the catalog.
import type { IntentRequest } from "@jetlag/api";
import { z } from "zod";
import { zInstant, zSignedDuration, zZoned } from "@jetlag/time";
import type { Api } from "../http.ts";
import type { Cancel, Timers } from "../runtime.ts";
import { systemTimers } from "../runtime.ts";
import type { CourierBody } from "./courier.ts";
import type { JsonValue } from "./durable.ts";
import type { WireGameView } from "./game-sync.ts";
import type { Outbox, OutboxRecord, Send, SendResult } from "./outbox.ts";

/** The routes of `api.games` used here. */
export type GameRoutes = Pick<
  Api["games"],
  "view" | "intent" | "courierToken"
>;

const BAD_REQUEST: SendResult = {
  ok: false,
  problem: { code: "request.invalid", params: {} },
};

// -- payloads ----------------------------------------------------------------

/**
 * The storage form of an intent payload (05 §2.6.2): an Instant becomes
 * `{"$instant": "..."}`, a Duration `{"$duration": "..."}`, a zoned time
 * `{"$zoned": "..."}`. Build the payload you give `Outbox.submit` with this.
 * Throws a `TypeError` for anything with no JSON form.
 */
export function intentPayload(value: unknown): JsonValue {
  if (value === null) return null;
  switch (typeof value) {
    case "boolean":
    case "string":
      return value;
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("cannot encode a non-finite number");
      }
      return value;
    case "object":
      break;
    default:
      throw new TypeError(`cannot encode a ${typeof value}`);
  }
  if (value instanceof Temporal.Instant) {
    return { $instant: z.encode(zInstant, value) };
  }
  if (value instanceof Temporal.ZonedDateTime) {
    return { $zoned: z.encode(zZoned, value) };
  }
  if (value instanceof Temporal.Duration) {
    return { $duration: z.encode(zSignedDuration, value) };
  }
  if (Array.isArray(value)) return value.map(intentPayload);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError("cannot encode a non-plain object");
  }
  const out: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    if (key.startsWith("$")) {
      throw new TypeError(`keys starting with $ are reserved: ${key}`);
    }
    out[key] = intentPayload(item);
  }
  return out;
}

/** The request body both intent routes take. The game is in the path. */
function intentBody(
  record: Readonly<OutboxRecord>,
): Omit<IntentRequest, "gameId"> | null {
  const payload = record.payload;
  if (
    typeof payload !== "object" || payload === null || Array.isArray(payload)
  ) return null;
  return {
    type: record.type,
    payload: payload as IntentRequest["payload"],
    basedOnSeq: record.basedOnSeq,
  };
}

// -- sending -----------------------------------------------------------------

/**
 * The outbox's `send` for game intents. The HTTP client retries what is safe
 * to retry; anything it throws is the outbox's to sort (`classifyFailure`): a
 * 409 rule violation, a 403 or a 400 ends the record as rejected, no answer
 * and 5xx keep it queued.
 */
export function gameIntentSender(routes: Pick<GameRoutes, "intent">): Send {
  return async (record, context) => {
    const body = record.game === null ? null : intentBody(record);
    // Not an intent of a game: there is nowhere to send it.
    if (record.game === null || body === null) return BAD_REQUEST;
    const receipt = await routes.intent(
      { gameId: record.game, ...body },
      {
        context: { idempotencyKey: context.idempotencyKey },
        signal: context.signal,
      },
    );
    return {
      ok: true,
      receivedAt: Temporal.Instant.from(receipt.receivedAt),
      ...(receipt.streamSeq === null ? {} : {
        streamSeq: receipt.streamSeq.seq,
        stream: receipt.streamSeq.stream,
      }),
    };
  };
}

/** `loadView` for `LocalStore`: `GET /v1/games/{id}/view`. */
export function gameViewLoader(
  routes: Pick<GameRoutes, "view">,
): (gameId: string) => Promise<WireGameView> {
  return (gameId) => routes.view({ gameId });
}

// -- the courier -------------------------------------------------------------

/** A token is renewed once less than this is left of it. */
const RENEW_BELOW = Temporal.Duration.from({ hours: 13 });
/** The least life a token needs to be handed over: the courier's default window. */
const NEEDED = Temporal.Duration.from({ hours: 12 });

export interface CourierTokensOptions {
  /** `api.games.courierToken`. */
  routes: Pick<GameRoutes, "courierToken">;
  /** The server's time (`ServerClock.now`), not the device's. */
  now(): Temporal.Instant;
  /** Renewed once less than this is left. Default: 13 hours of the 24. */
  renewBelow?: Temporal.Duration;
  /** Handed over only with at least this left. Default: 12 hours. */
  needed?: Temporal.Duration;
  timers?: Timers;
}

interface Held {
  token: string;
  expiresAt: Temporal.Instant;
}

/**
 * Courier tokens (05 §4.6.4), one per game, kept in memory. A token lets the
 * native courier send that game's intents, and nothing else, for 24 hours as
 * long as the session lives. The app asks for one when it opens a game and
 * whenever a deadline-critical intent is queued, so that the hand-over (which
 * must not wait for the network) finds one.
 */
export class CourierTokens {
  readonly #o: CourierTokensOptions;
  readonly #timers: Timers;
  readonly #held = new Map<string, Held>();
  readonly #loading = new Map<string, Promise<string>>();

  constructor(options: CourierTokensOptions) {
    this.#o = options;
    this.#timers = options.timers ?? systemTimers;
  }

  /** A token with enough life left, or `undefined`. Never waits. */
  current(game: string): string | undefined {
    const held = this.#held.get(game);
    if (held === undefined) return undefined;
    const left = this.#o.now().until(held.expiresAt);
    return Temporal.Duration.compare(left, this.#o.needed ?? NEEDED) >= 0
      ? held.token
      : undefined;
  }

  /** A token with enough life left, fetching a new one if need be. */
  ensure(game: string): Promise<string> {
    const token = this.#fresh(game);
    if (token !== undefined) return Promise.resolve(token);
    let load = this.#loading.get(game);
    if (load === undefined) {
      load = this.#fetch(game).finally(() => this.#loading.delete(game));
      this.#loading.set(game, load);
    }
    return load;
  }

  /** Drops the tokens: sign-out, or the server said they are no good. */
  forget(game?: string): void {
    if (game === undefined) this.#held.clear();
    else this.#held.delete(game);
  }

  /**
   * Keeps a token ready for every game that has a deadline-critical intent
   * waiting in the outbox. A failure is not reported: the hand-over finds no
   * token, and the record stays with the outbox.
   */
  watch(outbox: Outbox): () => void {
    let timer: Cancel | undefined;
    const check = () => {
      const games = new Set<string>();
      for (const r of outbox.pending()) {
        if (r.critical && r.game !== null && r.status === "queued") {
          games.add(r.game);
        }
      }
      for (const game of games) void this.ensure(game).catch(() => undefined);
    };
    const off = outbox.onChange(check);
    // Tokens run out while the app waits: look again now and then.
    const tick = () => {
      check();
      timer = this.#timers.after(CHECK_EVERY, tick);
    };
    tick();
    return () => {
      off();
      timer?.();
    };
  }

  /**
   * `CourierHandoffOptions.request`: the request for a record, or null when it
   * has no game or no token yet. Pass `client` as the `X-Client` value.
   */
  request(
    client?: string,
  ): (record: Readonly<OutboxRecord>) => Promise<CourierBody | null> {
    return (record) => {
      if (record.game === null) return Promise.resolve(null);
      const token = this.current(record.game);
      return Promise.resolve(
        token === undefined ? null : courierRequest(record, token, client),
      );
    };
  }

  /** Fresh enough to hand over and not due for renewal. */
  #fresh(game: string): string | undefined {
    const held = this.#held.get(game);
    if (held === undefined) return undefined;
    const left = this.#o.now().until(held.expiresAt);
    return Temporal.Duration.compare(left, this.#o.renewBelow ?? RENEW_BELOW) >=
        0
      ? held.token
      : undefined;
  }

  async #fetch(game: string): Promise<string> {
    const issued = await this.#o.routes.courierToken({
      gameId: game,
    });
    this.#held.set(game, {
      token: issued.token,
      expiresAt: Temporal.Instant.from(issued.expiresAt),
    });
    return issued.token;
  }
}

const CHECK_EVERY = Temporal.Duration.from({ minutes: 30 });

/**
 * What the native courier is given for an intent: `POST
 * /v1/games/{id}/courier/intents` with the token as bearer. The courier adds
 * `Idempotency-Key`. The body is the one `/intents` takes.
 */
export function courierRequest(
  record: Readonly<OutboxRecord>,
  token: string,
  client?: string,
): CourierBody | null {
  const body = record.game === null ? null : intentBody(record);
  if (record.game === null || body === null) return null;
  return {
    method: "POST",
    path: `/v1/games/${record.game}/courier/intents`,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(client === undefined ? {} : { "x-client": client }),
    },
    body: JSON.stringify(body),
  };
}

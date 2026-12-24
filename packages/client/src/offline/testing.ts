// Fakes for the offline layer's tests: a server that judges intents by
// idempotency key, and a rig that wires the store to test clocks.
import { ApiProblemError, NetworkError } from "../problems.ts";
import { ServerClock } from "../server-clock.ts";
import type { Random } from "../runtime.ts";
import { ManualTime } from "../testing.ts";
import { Connectivity } from "./connectivity.ts";
import { type Durable, memoryDurable } from "./durable.ts";
import type { IntentClassifier } from "./intent-class.ts";
import {
  Outbox,
  type OutboxRecord,
  type ProblemInfo,
  type Send,
  type SendResult,
} from "./outbox.ts";

/** Distinct ids from a clock that stands still; jitter at its lower bound. */
export function countingRandom(): Random {
  let n = 0;
  return {
    unit: () => 0,
    fill: (bytes) => {
      n++;
      for (let i = 0; i < bytes.length; i++) bytes[i] = (n * 31 + i * 7) & 0xff;
      bytes[0] = n & 0xff;
      bytes[1] = (n >> 8) & 0xff;
    },
  };
}

/** The classes of 01 §8.6 for the intent types the tests use. */
export const classes: Record<string, ReturnType<IntentClassifier>> = {
  Chat: { class: "optimistic" },
  Answer: { class: "queued", critical: true },
  Pause: { class: "queued", critical: true, cancelable: false },
  Ask: { class: "queued" },
  CastCurse: { class: "online_only", reason: "curse_conditions" },
  Draw: { class: "online_only", reason: "server_draw" },
};

export const classify: IntentClassifier = (type) =>
  classes[type] ?? { class: "online_only", reason: "needs_connection" };

/**
 * A server that applies each intent once. A second send with the same key
 * returns the first outcome, as 01 §8.6 requires.
 */
export class FakeServer {
  /** Every attempt, applied or not, by key. */
  attempts: string[] = [];
  /** Intents the server applied, in order. */
  applied: { requestId: string; type: string; receivedAt: Temporal.Instant }[] =
    [];
  readonly #outcomes = new Map<string, SendResult>();
  /** While true, requests get no answer. */
  down = false;
  /** The next n requests are applied, but their answers are lost. */
  loseAnswers = 0;
  /** Types the server refuses, with the problem. */
  refuse = new Map<string, ProblemInfo>();
  /** Errors to throw for the next requests, before anything is applied. */
  errors: unknown[] = [];
  /** Held until released: lets a test look at the "sending" state. */
  hold: Promise<void> | undefined;
  streamSeq = 0;
  readonly now: () => Temporal.Instant;

  constructor(now: () => Temporal.Instant) {
    this.now = now;
  }

  readonly send: Send = async (record: Readonly<OutboxRecord>, context) => {
    this.attempts.push(context.idempotencyKey);
    if (this.hold !== undefined) await this.hold;
    if (this.down) throw new NetworkError(new TypeError("offline"));
    const error = this.errors.shift();
    if (error !== undefined) throw error;
    let outcome = this.#outcomes.get(context.idempotencyKey);
    if (outcome === undefined) {
      const refusal = this.refuse.get(record.type);
      if (refusal !== undefined) {
        outcome = { ok: false, problem: refusal };
      } else {
        const receivedAt = this.now();
        this.applied.push({
          requestId: context.idempotencyKey,
          type: record.type,
          receivedAt,
        });
        outcome = { ok: true, receivedAt, streamSeq: ++this.streamSeq };
      }
      this.#outcomes.set(context.idempotencyKey, outcome);
    }
    if (this.loseAnswers > 0) {
      this.loseAnswers--;
      throw new NetworkError(new TypeError("reset"));
    }
    return outcome;
  };

  /** Applied intents of one type. */
  count(type: string): number {
    return this.applied.filter((a) => a.type === type).length;
  }
}

export function httpError(status: number, code: string): ApiProblemError {
  return new ApiProblemError({
    type: "about:blank",
    status,
    code: code as never,
    params: {},
    requestId: "r",
  });
}

export interface OutboxRig {
  time: ManualTime;
  durable: Durable;
  clock: ServerClock;
  connectivity: Connectivity;
  server: FakeServer;
  outbox: Outbox;
  /** Opens another outbox on the same durable store: an app restart. */
  reopen(): Promise<Outbox>;
}

export async function outboxRig(
  options: { durable?: Durable; server?: FakeServer; time?: ManualTime } = {},
): Promise<OutboxRig> {
  const time = options.time ?? new ManualTime();
  const durable = options.durable ?? memoryDurable();
  const clock = new ServerClock(time);
  const connectivity = new Connectivity({ local: time, timers: time });
  const server = options.server ?? new FakeServer(() => clock.now());
  const open = () =>
    Outbox.open({
      durable,
      send: server.send,
      classify,
      serverClock: clock,
      connectivity,
      local: time,
      timers: time,
      random: countingRandom(),
    });
  return {
    time,
    durable,
    clock,
    connectivity,
    server,
    outbox: await open(),
    reopen: open,
  };
}

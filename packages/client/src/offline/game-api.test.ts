import { describe, expect, test } from "vitest";
import { ApiProblemError, NetworkError } from "../problems.ts";
import { ServerClock } from "../server-clock.ts";
import { flush, gameView, ManualTime, seconds, T0 } from "../testing.ts";
import { Connectivity } from "./connectivity.ts";
import { memoryDurable } from "./durable.ts";
import {
  courierRequest,
  CourierTokens,
  gameIntentSender,
  type GameRoutes,
  gameViewLoader,
  intentPayload,
} from "./game-api.ts";
import { Outbox, type OutboxRecord } from "./outbox.ts";
import { classify, countingRandom } from "./testing.ts";

type IntentCall = Parameters<GameRoutes["intent"]>;

function problem(status: number, code: string, params = {}) {
  return new ApiProblemError({
    type: "about:blank",
    status,
    code: code as never,
    params,
    requestId: "r",
  });
}

const record = (over: Partial<OutboxRecord> = {}): OutboxRecord => ({
  requestId: "req-1",
  game: "g1",
  type: "SendAnswer",
  payload: { questionId: "q1" },
  class: "queued",
  critical: true,
  cancelable: true,
  order: 1,
  createdAt: T0.toString(),
  basedOnSeq: 7,
  status: "queued",
  attempts: 0,
  ...over,
});

describe("intentPayload", () => {
  test("writes Temporal values in the storage form", () => {
    const fixAt = Temporal.Instant.from("2026-12-23T10:00:00Z");
    expect(intentPayload({
      how: "computed",
      answerFix: { lat: 1, lon: 2, accuracyM: 5, fixAt },
      after: Temporal.Duration.from("PT5M"),
      back: Temporal.Duration.from("-PT2M"),
      at: Temporal.ZonedDateTime.from(
        "2026-12-23T11:00:00+01:00[Europe/Paris]",
      ),
      list: [fixAt],
      skipped: undefined,
      nothing: null,
    })).toEqual({
      how: "computed",
      answerFix: {
        lat: 1,
        lon: 2,
        accuracyM: 5,
        fixAt: { $instant: "2026-12-23T10:00:00.000Z" },
      },
      after: { $duration: "PT5M" },
      back: { $duration: "-PT2M" },
      at: { $zoned: expect.stringContaining("[Europe/Paris]") },
      list: [{ $instant: "2026-12-23T10:00:00.000Z" }],
      nothing: null,
    });
  });

  test("refuses what has no JSON form", () => {
    expect(() => intentPayload({ d: new Date(0) })).toThrow(TypeError);
    expect(() => intentPayload({ n: Number.NaN })).toThrow(TypeError);
    expect(() => intentPayload({ $instant: "x" })).toThrow(TypeError);
    expect(() => intentPayload({ f: () => 1 })).toThrow(TypeError);
  });
});

describe("gameIntentSender", () => {
  const receipt = {
    requestId: "req-1",
    accepted: true as const,
    receivedAt: "2026-12-23T10:00:01.250Z",
    streamSeq: { stream: "seeker_side", seq: 12 },
  };

  test("posts the intent with its key and reads the receipt", async () => {
    const calls: IntentCall[] = [];
    const send = gameIntentSender({
      intent: ((...args: IntentCall) => {
        calls.push(args);
        return Promise.resolve(receipt);
      }) as GameRoutes["intent"],
    });
    const signal = new AbortController().signal;
    const result = await send(record(), { idempotencyKey: "req-1", signal });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toEqual({
      gameId: "g1",
      type: "SendAnswer",
      payload: { questionId: "q1" },
      basedOnSeq: 7,
    });
    expect(calls[0]![1]).toEqual({
      context: { idempotencyKey: "req-1" },
      signal,
    });
    expect(result).toEqual({
      ok: true,
      receivedAt: Temporal.Instant.from("2026-12-23T10:00:01.250Z"),
      streamSeq: 12,
      stream: "seeker_side",
    });
  });

  test("a receipt without a stream position has none", async () => {
    const send = gameIntentSender({
      intent: (() =>
        Promise.resolve({ ...receipt, streamSeq: null })) as GameRoutes[
          "intent"
        ],
    });
    const result = await send(record(), {
      idempotencyKey: "req-1",
      signal: new AbortController().signal,
    });
    expect(result).toEqual({
      ok: true,
      receivedAt: Temporal.Instant.from("2026-12-23T10:00:01.250Z"),
    });
  });

  test("an intent that is not a game's is refused without a request", async () => {
    let called = false;
    const send = gameIntentSender({
      intent: (() => {
        called = true;
        return Promise.resolve(receipt);
      }) as GameRoutes["intent"],
    });
    const context = {
      idempotencyKey: "k",
      signal: new AbortController().signal,
    };
    for (
      const bad of [
        record({ game: null }),
        record({ payload: "text" }),
        record({ payload: [1] }),
      ]
    ) {
      expect(await send(bad, context)).toEqual({
        ok: false,
        problem: { code: "request.invalid", params: {} },
      });
    }
    expect(called).toBe(false);
  });

  test("errors reach the outbox as they are", async () => {
    const refusal = problem(409, "game.rule_violation", { rule: "x" });
    const send = gameIntentSender({
      intent: (() => Promise.reject(refusal)) as GameRoutes["intent"],
    });
    await expect(
      send(record(), {
        idempotencyKey: "k",
        signal: new AbortController().signal,
      }),
    ).rejects.toBe(refusal);
  });
});

describe("the outbox over gameIntentSender", () => {
  async function rig(
    intent: (...args: IntentCall) => Promise<unknown>,
  ) {
    const time = new ManualTime();
    const clock = new ServerClock(time);
    const outbox = await Outbox.open({
      durable: memoryDurable(),
      send: gameIntentSender({ intent: intent as GameRoutes["intent"] }),
      classify,
      serverClock: clock,
      connectivity: new Connectivity({ local: time, timers: time }),
      local: time,
      timers: time,
      random: countingRandom(),
    });
    return { time, outbox };
  }

  test("a 409 rule violation ends as a rejected item the UI can show", async () => {
    const r = await rig(() =>
      Promise.reject(
        problem(409, "game.rule_violation", { rule: "error.too_late" }),
      )
    );
    const sent = await r.outbox.submit({
      game: "g1",
      type: "Ask",
      payload: { catalogId: "radar.r1" },
    });
    await flush();
    expect(r.outbox.deliveryState(sent.requestId)).toEqual({
      kind: "rejected",
      code: "game.rule_violation",
      params: { rule: "error.too_late" },
    });
    expect(r.outbox.summary().rejected).toBe(1);
    // Never sent again.
    r.outbox.flush();
    await flush();
    expect(r.outbox.get(sent.requestId)?.attempts).toBe(1);
  });

  test("no answer and 503 keep it queued, and the same key is sent again", async () => {
    const keys: (string | undefined)[] = [];
    let n = 0;
    const r = await rig((_, options) => {
      keys.push(options?.context?.idempotencyKey);
      n++;
      if (n === 1) return Promise.reject(new NetworkError(new TypeError("x")));
      if (n === 2) return Promise.reject(problem(503, "server.unavailable"));
      return Promise.resolve({
        requestId: "x",
        accepted: true,
        receivedAt: "2026-12-23T10:00:05.000Z",
        streamSeq: { stream: "seeker_side", seq: 3 },
      });
    });
    const sent = await r.outbox.submit({
      game: "g1",
      type: "Ask",
      payload: {},
    });
    await flush();
    expect(r.outbox.get(sent.requestId)?.status).toBe("queued");
    for (let i = 0; i < 4; i++) {
      r.time.advance(seconds(60));
      await flush();
    }
    const done = r.outbox.get(sent.requestId)!;
    expect(done.status).toBe("delivered");
    expect(done.stream).toBe("seeker_side");
    expect(done.streamSeq).toBe(3);
    expect(new Set(keys)).toEqual(new Set([sent.requestId]));
    expect(keys.length).toBe(3);
  });

  test("a 401 holds the queue instead of rejecting", async () => {
    const r = await rig(() =>
      Promise.reject(problem(401, "auth.unauthenticated"))
    );
    const sent = await r.outbox.submit({
      game: "g1",
      type: "Ask",
      payload: {},
    });
    await flush();
    expect(r.outbox.get(sent.requestId)?.status).toBe("queued");
  });
});

describe("gameViewLoader", () => {
  test("asks for the game's view", async () => {
    const asked: string[] = [];
    const view = gameView({ s: [] });
    const load = gameViewLoader({
      view: ((input: { gameId: string }) => {
        asked.push(input.gameId);
        return Promise.resolve(view);
      }) as unknown as GameRoutes["view"],
    });
    expect(await load("g1")).toBe(view);
    expect(asked).toEqual(["g1"]);
  });
});

describe("courierRequest", () => {
  test("is the courier route, the bearer token and the intent body", () => {
    const request = courierRequest(record(), "tok", "ios/1");
    expect(request).toEqual({
      method: "POST",
      path: "/v1/games/g1/courier/intents",
      headers: {
        authorization: "Bearer tok",
        "content-type": "application/json",
        "x-client": "ios/1",
      },
      body: JSON.stringify({
        type: "SendAnswer",
        payload: { questionId: "q1" },
        basedOnSeq: 7,
      }),
    });
  });

  test("an intent that is not a game's has no request", () => {
    expect(courierRequest(record({ game: null }), "tok")).toBeNull();
    expect(courierRequest(record({ payload: 3 }), "tok")).toBeNull();
  });
});

describe("CourierTokens", () => {
  const hours = (n: number) => Temporal.Duration.from({ hours: n });

  function rig() {
    const time = new ManualTime();
    const clock = new ServerClock(time);
    const issued: string[] = [];
    let fail = false;
    const tokens = new CourierTokens({
      routes: {
        courierToken: ((input: { gameId: string }) => {
          if (fail) return Promise.reject(new NetworkError(new TypeError("x")));
          const token = `t${issued.length + 1}-${input.gameId}`;
          issued.push(token);
          return Promise.resolve({
            token,
            expiresAt: clock.now().add({ hours: 24 }).toString(),
          });
        }) as GameRoutes["courierToken"],
      },
      now: () => clock.now(),
      timers: time,
    });
    return {
      time,
      clock,
      tokens,
      issued,
      failNext: (v: boolean) => (fail = v),
    };
  }

  test("fetches once, reuses the token and shares a request in flight", async () => {
    const r = rig();
    expect(r.tokens.current("g1")).toBeUndefined();
    const [a, b] = await Promise.all([
      r.tokens.ensure("g1"),
      r.tokens.ensure("g1"),
    ]);
    expect(a).toBe(b);
    expect(await r.tokens.ensure("g1")).toBe(a);
    expect(r.issued).toHaveLength(1);
    expect(r.tokens.current("g1")).toBe(a);
    expect(r.tokens.current("g2")).toBeUndefined();
  });

  test("is renewed once less than 13 hours are left, and hands over with 12", async () => {
    const r = rig();
    const first = await r.tokens.ensure("g1");
    r.time.advance(hours(10));
    // 14 hours left: still good for both.
    expect(await r.tokens.ensure("g1")).toBe(first);
    r.time.advance(hours(2));
    // 12 hours left: enough to hand over, due for renewal.
    expect(r.tokens.current("g1")).toBe(first);
    const second = await r.tokens.ensure("g1");
    expect(second).not.toBe(first);
    r.time.advance(hours(13));
    // The new one has 11 hours left: too little to hand over.
    expect(r.tokens.current("g1")).toBeUndefined();
  });

  test("forget drops the token", async () => {
    const r = rig();
    await r.tokens.ensure("g1");
    await r.tokens.ensure("g2");
    r.tokens.forget("g1");
    expect(r.tokens.current("g1")).toBeUndefined();
    expect(r.tokens.current("g2")).toBeDefined();
    r.tokens.forget();
    expect(r.tokens.current("g2")).toBeUndefined();
  });

  test("a failed fetch is thrown and can be tried again", async () => {
    const r = rig();
    r.failNext(true);
    await expect(r.tokens.ensure("g1")).rejects.toBeInstanceOf(NetworkError);
    r.failNext(false);
    expect(await r.tokens.ensure("g1")).toBe("t1-g1");
  });

  test("request builds the courier body only when a token is held", async () => {
    const r = rig();
    const build = r.tokens.request("ios/1");
    expect(await build(record())).toBeNull();
    await r.tokens.ensure("g1");
    const body = await build(record());
    expect(body?.headers["authorization"]).toBe("Bearer t1-g1");
    expect(body?.path).toBe("/v1/games/g1/courier/intents");
    expect(await build(record({ game: null }))).toBeNull();
  });

  test("watch keeps a token for games with a critical intent waiting", async () => {
    const time = new ManualTime();
    const clock = new ServerClock(time);
    const issued: string[] = [];
    const tokens = new CourierTokens({
      routes: {
        courierToken: ((input: { gameId: string }) => {
          issued.push(input.gameId);
          return Promise.resolve({
            token: `t-${input.gameId}`,
            expiresAt: clock.now().add({ hours: 24 }).toString(),
          });
        }) as GameRoutes["courierToken"],
      },
      now: () => clock.now(),
      timers: time,
    });
    const connectivity = new Connectivity({ local: time, timers: time });
    connectivity.setNetwork(false);
    const outbox = await Outbox.open({
      durable: memoryDurable(),
      send: () => Promise.reject(new NetworkError(new TypeError("x"))),
      classify,
      serverClock: clock,
      connectivity,
      local: time,
      timers: time,
      random: countingRandom(),
    });
    const stop = tokens.watch(outbox);
    await flush();
    // Nothing waiting, so no token.
    expect(issued).toEqual([]);
    await outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    // `Ask` is not deadline-critical.
    expect(issued).toEqual([]);
    await outbox.submit({ game: "g2", type: "Answer", payload: {} });
    await flush();
    expect(issued).toEqual(["g2"]);
    expect(tokens.current("g2")).toBe("t-g2");
    // A day later the timer renews it.
    time.advance(hours(12));
    await flush();
    time.advance(hours(1));
    await flush();
    expect(issued.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});

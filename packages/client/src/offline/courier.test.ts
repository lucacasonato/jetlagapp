import type { CourierRequest, CourierStatus } from "@jetlag/bridge";
import { describe, expect, test } from "vitest";
import { flush, seconds, T0 } from "../testing.ts";
import {
  COURIER_UNDELIVERED,
  CourierHandoff,
  type CourierPort,
} from "./courier.ts";
import { type OutboxRig, outboxRig } from "./testing.ts";

/** A shell that remembers what it was given and reports what a test says. */
class FakeShell implements CourierPort {
  enqueued: CourierRequest[] = [];
  results = new Map<string, CourierStatus>();
  refuse = false;
  statusFails = false;
  #delivered: ((e: { id: string; receivedAt: string }) => void)[] = [];
  #failed: ((e: { id: string; problemCode: string }) => void)[] = [];

  enqueue(request: CourierRequest): Promise<void> {
    if (this.refuse) return Promise.reject(new Error("refused"));
    this.enqueued.push(request);
    this.results.set(request.id, { id: request.id, state: "queued" });
    return Promise.resolve();
  }

  status(ids: string[]): Promise<CourierStatus[]> {
    if (this.statusFails) return Promise.reject(new Error("no answer"));
    return Promise.resolve(ids.flatMap((id) => this.results.get(id) ?? []));
  }

  addListener(event: "delivered", cb: never): { remove(): void };
  addListener(event: "failed", cb: never): { remove(): void };
  addListener(event: string, cb: never) {
    const list = (event === "delivered" ? this.#delivered : this.#failed) as {
      push(cb: never): void;
    };
    list.push(cb);
    return { remove: () => {} };
  }

  emitDelivered(id: string, receivedAt: string) {
    for (const cb of this.#delivered) cb({ id, receivedAt });
  }
  emitFailed(id: string, problemCode: string) {
    for (const cb of this.#failed) cb({ id, problemCode });
  }
}

function appEvents() {
  const listeners: ((e: { state: "active" | "background" }) => void)[] = [];
  return {
    addListener: (
      _: "stateChange",
      cb: (e: { state: "active" | "inactive" | "background" }) => void,
    ) => {
      listeners.push(cb as never);
      return { remove: () => {} };
    },
    emit: (state: "active" | "background") =>
      listeners.forEach((l) => l({ state })),
  };
}

async function rig(over: { takeBackAfter?: Temporal.Duration } = {}) {
  const r = await outboxRig();
  const shell = new FakeShell();
  const app = appEvents();
  const handoff = new CourierHandoff({
    outbox: r.outbox,
    courier: shell,
    app,
    request: (record) =>
      Promise.resolve({
        method: "POST",
        path: `/v1/games/${record.game}/intents`,
        headers: { authorization: "Bearer courier-token" },
        body: JSON.stringify({ type: record.type, payload: record.payload }),
      }),
    now: () => r.clock.now(),
    timers: r.time,
    ...over,
  });
  await handoff.start();
  return { ...r, shell, app, handoff };
}

async function offlineAnswer(r: OutboxRig) {
  r.connectivity.setNetwork(false);
  return await r.outbox.submit({
    game: "g1",
    type: "Answer",
    payload: { a: 1 },
    notAfter: T0.add(seconds(600)),
  });
}

describe("handing over", () => {
  test("hands queued critical records to the shell with their own key, and only those", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await r.outbox.submit({ game: "g1", type: "Chat", payload: {} });
    r.app.emit("background");
    await flush();

    expect(r.shell.enqueued).toHaveLength(1);
    const sent = r.shell.enqueued[0]!;
    expect(sent.id).toBe(answer.requestId);
    expect(sent.headers["idempotency-key"]).toBe(answer.requestId);
    expect(sent.headers["authorization"]).toBe("Bearer courier-token");
    expect(sent.path).toBe("/v1/games/g1/intents");
    expect(sent.notAfter).toBe(
      T0.add(seconds(600)).toString({
        fractionalSecondDigits: 3,
      }),
    );
    expect(r.outbox.get(answer.requestId)?.status).toBe("courier");
    expect(r.outbox.pending().map((p) => p.status)).toEqual([
      "courier",
      "queued",
      "queued",
    ]);
  });

  test("a record without notAfter gets a default window", async () => {
    const r = await rig();
    r.connectivity.setNetwork(false);
    await r.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    await r.handoff.handOver();
    expect(r.shell.enqueued[0]!.notAfter).toBe(
      T0.add({ hours: 12 }).toString({ fractionalSecondDigits: 3 }),
    );
  });

  test("a refused handover leaves the record in the outbox", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    r.shell.refuse = true;
    await r.handoff.handOver();
    expect(r.outbox.get(answer.requestId)?.status).toBe("queued");
  });

  test("a record the app can't build a request for stays queued", async () => {
    const r = await outboxRig();
    const shell = new FakeShell();
    const handoff = new CourierHandoff({
      outbox: r.outbox,
      courier: shell,
      request: () => Promise.resolve(null),
      now: () => r.clock.now(),
      timers: r.time,
    });
    r.connectivity.setNetwork(false);
    const a = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await handoff.handOver();
    expect(shell.enqueued).toEqual([]);
    expect(r.outbox.get(a.requestId)?.status).toBe("queued");
  });

  test("the outbox sends nothing for a record the courier holds", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    expect(r.server.attempts).toEqual([]);
    expect(r.outbox.deliveryState(answer.requestId)).toEqual({
      kind: "courier",
    });
  });
});

describe("on resume", () => {
  test("a delivered record settles with the courier's receipt time, with no second send", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    r.app.emit("background");
    await flush();
    const receivedAt = T0.add(seconds(42));
    r.shell.results.set(answer.requestId, {
      id: answer.requestId,
      state: "delivered",
      receivedAt: receivedAt.toString({ fractionalSecondDigits: 3 }) as never,
    });
    r.connectivity.setNetwork(true);
    r.app.emit("active");
    await flush();
    expect(r.outbox.deliveryState(answer.requestId)).toMatchObject({
      kind: "delivered",
      receivedAt,
    });
    expect(r.server.attempts).toEqual([]);
  });

  test("a refusal from the server settles as rejected", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.shell.results.set(answer.requestId, {
      id: answer.requestId,
      state: "failed",
      problemCode: "question.already_answered",
    });
    await r.handoff.reconcile();
    expect(r.outbox.deliveryState(answer.requestId)).toEqual({
      kind: "rejected",
      code: "question.already_answered",
      params: {},
    });
  });

  test("a record the courier gave up on is sent by the outbox with the same key", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.shell.results.set(answer.requestId, {
      id: answer.requestId,
      state: "failed",
      problemCode: COURIER_UNDELIVERED,
    });
    r.connectivity.setNetwork(true);
    await r.handoff.reconcile();
    await flush();
    expect(r.server.attempts).toEqual([answer.requestId]);
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
  });

  test("a courier token the server refused leaves the record to the outbox", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.shell.results.set(answer.requestId, {
      id: answer.requestId,
      state: "failed",
      problemCode: "auth.unauthenticated",
    });
    r.connectivity.setNetwork(true);
    await r.handoff.reconcile();
    await flush();
    expect(r.server.attempts).toEqual([answer.requestId]);
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
  });

  test("a record the shell has forgotten goes back to the outbox", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.shell.results.clear();
    r.connectivity.setNetwork(true);
    await r.handoff.reconcile();
    await flush();
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
    expect(r.server.count("Answer")).toBe(1);
  });

  test("a record the courier still holds waits, then the outbox takes it back", async () => {
    const r = await rig({ takeBackAfter: seconds(20) });
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.connectivity.setNetwork(true);
    await r.handoff.reconcile();
    await flush();
    expect(r.outbox.get(answer.requestId)?.status).toBe("courier");
    expect(r.server.attempts).toEqual([]);

    r.time.advance(seconds(21));
    await flush();
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
    expect(r.server.attempts).toEqual([answer.requestId]);
  });

  test("if the courier delivers inside the wait, nothing is sent twice", async () => {
    const r = await rig({ takeBackAfter: seconds(20) });
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    await r.handoff.reconcile();
    r.shell.emitDelivered(
      answer.requestId,
      T0.add(seconds(5)).toString({ fractionalSecondDigits: 3 }),
    );
    await flush();
    r.time.advance(seconds(60));
    await flush();
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
    expect(r.server.attempts).toEqual([]);
  });

  test("a status call that fails still ends with the outbox sending", async () => {
    const r = await rig({ takeBackAfter: seconds(20) });
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.shell.statusFails = true;
    r.connectivity.setNetwork(true);
    await r.handoff.reconcile();
    r.shell.statusFails = false;
    r.shell.results.clear();
    r.time.advance(seconds(21));
    await flush();
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
  });

  test("a fresh start reads what the courier did while the app was gone", async () => {
    const r = await rig();
    const answer = await offlineAnswer(r);
    await r.handoff.handOver();
    r.handoff.stop();

    // The app was killed and starts again on the same store.
    const outbox = await r.reopen();
    expect(outbox.get(answer.requestId)?.status).toBe("courier");
    r.shell.results.set(answer.requestId, {
      id: answer.requestId,
      state: "delivered",
      receivedAt: T0.add(seconds(9)).toString({
        fractionalSecondDigits: 3,
      }) as never,
    });
    const again = new CourierHandoff({
      outbox,
      courier: r.shell,
      request: () => Promise.resolve(null),
      now: () => r.clock.now(),
      timers: r.time,
    });
    await again.start();
    expect(outbox.get(answer.requestId)?.status).toBe("delivered");
  });
});

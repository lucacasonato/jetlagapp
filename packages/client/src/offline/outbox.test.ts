import { describe, expect, test } from "vitest";
import { flush, iso, seconds, T0 } from "../testing.ts";
import { UUID_V7 } from "../ids.ts";
import { OfflineRefusal } from "./intent-class.ts";
import { IntentRejectedError, type OutboxEvent } from "./outbox.ts";
import { FakeServer, httpError, outboxRig } from "./testing.ts";

describe("submitting", () => {
  test("stores the record before sending and delivers it once", async () => {
    const r = await outboxRig();
    const record = await r.outbox.submit({
      game: "g1",
      type: "Ask",
      payload: { q: "radar" },
    });
    expect(record.requestId).toMatch(UUID_V7);
    expect(record.class).toBe("queued");
    expect(record.createdAt).toBe(iso(T0));
    await flush();
    expect(r.server.count("Ask")).toBe(1);
    expect(r.outbox.deliveryState(record.requestId)).toEqual({
      kind: "delivered",
      receivedAt: T0,
      late: false,
    });
    // The key the server saw is the record's id.
    expect(r.server.attempts).toEqual([record.requestId]);
  });

  test("sends in order, one at a time, per game", async () => {
    const r = await outboxRig();
    let release!: () => void;
    r.server.hold = new Promise((resolve) => (release = resolve));
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: 1 });
    const b = await r.outbox.submit({ game: "g1", type: "Chat", payload: 2 });
    const other = await r.outbox.submit({
      game: "g2",
      type: "Ask",
      payload: 3,
    });
    await flush();
    // The first of each game is out; the second waits behind the first.
    expect(r.server.attempts).toEqual([a.requestId, other.requestId]);
    expect(r.outbox.deliveryState(b.requestId)).toEqual({ kind: "queued" });
    expect(r.outbox.deliveryState(a.requestId)).toEqual({ kind: "sending" });
    r.server.hold = undefined;
    release();
    await flush();
    expect(r.server.applied.map((x) => x.requestId)).toEqual([
      a.requestId,
      other.requestId,
      b.requestId,
    ]);
  });

  test("records basedOnSeq and the optional deadline fields", async () => {
    const r = await outboxRig();
    r.server.down = true;
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
      deadline: T0.add(seconds(600)),
      notAfter: T0.add(seconds(900)),
      subject: "q1",
    });
    expect(record.deadline).toBe(iso(T0.add(seconds(600))));
    expect(record.notAfter).toBe(iso(T0.add(seconds(900))));
    expect(record.subject).toBe("q1");
    expect(record.basedOnSeq).toBe(0);
  });
});

describe("offline", () => {
  test("a queued intent waits, survives a restart and is sent once on return", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: { a: "no" },
    });
    await flush();
    // Nothing is attempted while the OS says there is no network.
    expect(r.server.attempts).toEqual([]);
    expect(r.outbox.pending("g1").map((x) => x.requestId)).toEqual([
      record.requestId,
    ]);

    // The app restarts: the same durable store, a new outbox.
    r.outbox.stop();
    const reopened = await r.reopen();
    expect(reopened.pending("g1").map((x) => x.requestId)).toEqual([
      record.requestId,
    ]);

    r.connectivity.setNetwork(true);
    reopened.connectivityChanged();
    await flush();
    expect(r.server.count("Answer")).toBe(1);
    expect(reopened.get(record.requestId)?.status).toBe("delivered");
    reopened.stop();
  });

  test("no answer keeps the record queued and retries with the same key", async () => {
    const r = await outboxRig();
    r.server.down = true;
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await flush();
    expect(r.outbox.deliveryState(record.requestId)).toEqual({
      kind: "queued",
    });
    expect(r.connectivity.canReach()).toBe(false);

    r.time.advance(seconds(5));
    await flush();
    r.time.advance(seconds(5));
    await flush();
    expect(r.server.attempts.length).toBeGreaterThanOrEqual(3);
    expect(new Set(r.server.attempts)).toEqual(new Set([record.requestId]));

    r.server.down = false;
    r.time.advance(seconds(10));
    await flush();
    expect(r.server.count("Answer")).toBe(1);
    expect(r.outbox.get(record.requestId)?.status).toBe("delivered");
    expect(r.connectivity.canReach()).toBe(true);
  });

  test("critical intents retry faster than the rest", async () => {
    const r = await outboxRig();
    r.server.down = true;
    await r.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    await flush();
    // Many failures later the critical backoff is still at its 5 s cap.
    for (let i = 0; i < 8; i++) {
      r.time.advance(seconds(5));
      await flush();
    }
    const critical = r.server.attempts.length;

    const slow = await outboxRig();
    slow.server.down = true;
    await slow.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    for (let i = 0; i < 8; i++) {
      slow.time.advance(seconds(5));
      await flush();
    }
    expect(critical).toBeGreaterThan(slow.server.attempts.length);
  });

  test("a lost answer is not a duplicate: the retry returns the first outcome", async () => {
    const r = await outboxRig();
    r.server.loseAnswers = 1;
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await flush();
    expect(r.server.count("Answer")).toBe(1);
    r.time.advance(seconds(2));
    await flush();
    expect(r.server.attempts).toEqual([record.requestId, record.requestId]);
    expect(r.server.count("Answer")).toBe(1);
    expect(r.outbox.get(record.requestId)?.status).toBe("delivered");
  });

  test("an app killed mid-send sends the same key again", async () => {
    const r = await outboxRig();
    r.server.hold = new Promise(() => {});
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await flush();
    expect(r.outbox.get(record.requestId)?.status).toBe("sending");
    r.outbox.stop();

    r.server.hold = undefined;
    const reopened = await r.reopen();
    expect(reopened.get(record.requestId)?.status).toBe("queued");
    reopened.flush();
    await flush();
    expect(r.server.attempts).toEqual([record.requestId, record.requestId]);
    expect(r.server.count("Answer")).toBe(1);
    reopened.stop();
  });

  test("online-only intents are refused while offline, with the catalog key", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const refusal = await r.outbox.submit({ type: "CastCurse", payload: {} })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(OfflineRefusal);
    expect((refusal as OfflineRefusal).messageKey).toBe(
      "error.offline.curse_conditions",
    );
    const draw = await r.outbox.submit({ type: "Draw", payload: {} })
      .catch((e: unknown) => e);
    expect((draw as OfflineRefusal).messageKey).toBe(
      "error.offline.server_draw",
    );
    const unknown = await r.outbox.submit({ type: "Nope", payload: {} })
      .catch((e: unknown) => e);
    expect((unknown as OfflineRefusal).messageKey).toBe(
      "error.offline.needs_connection",
    );
    // Nothing was stored or sent.
    expect(r.outbox.records()).toEqual([]);
    expect(r.server.attempts).toEqual([]);
  });

  test("online-only intents go straight out when online, and are not stored", async () => {
    const r = await outboxRig();
    const record = await r.outbox.submit({ type: "CastCurse", payload: {} });
    expect(record.status).toBe("delivered");
    expect(r.server.count("CastCurse")).toBe(1);
    expect(r.outbox.records()).toEqual([]);
  });

  test("an online-only intent that gets no answer is refused, not queued", async () => {
    const r = await outboxRig();
    r.server.down = true;
    await expect(r.outbox.submit({ type: "CastCurse", payload: {} }))
      .rejects.toBeInstanceOf(OfflineRefusal);
    expect(r.outbox.records()).toEqual([]);
    // And the next one is refused without a request.
    r.server.attempts = [];
    await expect(r.outbox.submit({ type: "CastCurse", payload: {} }))
      .rejects.toBeInstanceOf(OfflineRefusal);
    expect(r.server.attempts).toEqual([]);
  });

  test("an online-only intent the server refuses throws its refusal", async () => {
    const r = await outboxRig();
    r.server.refuse.set("CastCurse", {
      code: "curse.seekers_too_close",
      params: { distance: 8000 },
    });
    const error = await r.outbox.submit({ type: "CastCurse", payload: {} })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IntentRejectedError);
    expect((error as IntentRejectedError).problem.code).toBe(
      "curse.seekers_too_close",
    );
  });
});

describe("rejection", () => {
  test("a refused intent is rejected once, never resent, and later ones still go", async () => {
    const r = await outboxRig();
    r.server.refuse.set("Ask", {
      code: "question.already_pending",
      params: { n: 1 },
    });
    const events: OutboxEvent[] = [];
    r.outbox.onEvent((e) => events.push(e));
    r.connectivity.setNetwork(false);
    const ask = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    const answer = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();

    expect(r.outbox.deliveryState(ask.requestId)).toEqual({
      kind: "rejected",
      code: "question.already_pending",
      params: { n: 1 },
    });
    expect(r.outbox.get(answer.requestId)?.status).toBe("delivered");
    r.time.advance(seconds(60));
    await flush();
    expect(r.server.attempts.filter((k) => k === ask.requestId)).toHaveLength(
      1,
    );
    expect(events.map((e) => e.kind)).toEqual([
      "rejected",
      "delivered",
      "flushed",
    ]);
    expect(events.at(-1)).toEqual({
      kind: "flushed",
      delivered: 1,
      rejected: 1,
    });
    expect(r.outbox.summary().rejected).toBe(1);
  });

  test("an HTTP 4xx problem is a rejection; 5xx and 429 are retried", async () => {
    const r = await outboxRig();
    r.server.errors = [httpError(503, "server.unavailable")];
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("queued");
    r.time.advance(seconds(5));
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("delivered");

    r.server.errors = [httpError(403, "auth.forbidden")];
    const b = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    expect(r.outbox.get(b.requestId)?.status).toBe("rejected");
    expect(r.outbox.get(b.requestId)?.problem?.code).toBe("auth.forbidden");
  });

  test("resubmit makes a new intent with a new key", async () => {
    const r = await outboxRig();
    r.server.refuse.set("Chat", { code: "chat.zipped_lip", params: {} });
    const first = await r.outbox.submit({
      game: "g1",
      type: "Chat",
      payload: "hi",
    });
    await flush();
    expect(r.outbox.get(first.requestId)?.status).toBe("rejected");
    r.server.refuse.clear();
    const again = await r.outbox.resubmit(first.requestId);
    await flush();
    expect(again?.requestId).not.toBe(first.requestId);
    expect(r.outbox.get(first.requestId)).toBeUndefined();
    expect(r.outbox.get(again!.requestId)?.status).toBe("delivered");
    expect(await r.outbox.resubmit(again!.requestId)).toBeUndefined();
  });

  test("an expired session holds the outbox until a sign-in", async () => {
    const r = await outboxRig();
    r.server.errors = [httpError(401, "auth.refresh_invalid")];
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    r.time.advance(seconds(60));
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("queued");
    expect(r.server.attempts).toHaveLength(1);
    r.outbox.authChanged(true);
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("delivered");
  });

  test("a 401 hold lifts when the session gets a new token", async () => {
    const r = await outboxRig();
    r.server.errors = [httpError(401, "auth.unauthenticated")];
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("queued");
    // The realtime client refreshed: the record goes, same key.
    r.outbox.tokensRenewed();
    await flush();
    expect(r.outbox.get(a.requestId)?.status).toBe("delivered");
    expect(r.server.attempts).toEqual([a.requestId, a.requestId]);
  });
});

describe("cancel and dismiss", () => {
  test("a queued intent can be cancelled; a pause cannot", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const ask = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    const pause = await r.outbox.submit({
      game: "g1",
      type: "Pause",
      payload: {},
    });
    expect(await r.outbox.cancel(pause.requestId)).toBe(false);
    expect(await r.outbox.cancel(ask.requestId)).toBe(true);
    expect(r.outbox.get(ask.requestId)).toBeUndefined();
    expect((await r.reopen()).get(ask.requestId)).toBeUndefined();
  });

  test("an intent that has been sent cannot be cancelled", async () => {
    const r = await outboxRig();
    r.server.hold = new Promise(() => {});
    const ask = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    expect(await r.outbox.cancel(ask.requestId)).toBe(false);
  });

  test("dismiss removes a settled record only", async () => {
    const r = await outboxRig();
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await flush();
    r.connectivity.setNetwork(false);
    const b = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await r.outbox.dismiss(b.requestId);
    expect(r.outbox.get(b.requestId)).toBeDefined();
    await r.outbox.dismiss(a.requestId);
    expect(r.outbox.get(a.requestId)).toBeUndefined();
  });
});

describe("delivery state hooks", () => {
  test("late: delivered after the deadline", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
      deadline: T0.add(seconds(60)),
    });
    r.time.advance(seconds(90));
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    const state = r.outbox.deliveryState(record.requestId);
    expect(state).toMatchObject({ kind: "delivered", late: true });
  });

  test("expired: past notAfter, still sent", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
      notAfter: T0.add(seconds(30)),
    });
    expect(r.outbox.deliveryState(record.requestId)).toEqual({
      kind: "queued",
    });
    r.time.advance(seconds(31));
    expect(r.outbox.deliveryState(record.requestId)).toEqual({
      kind: "expired",
    });
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    expect(r.server.count("Answer")).toBe(1);
  });

  test("deadlineRisk: only within two minutes of the deadline, and only until delivered", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
      deadline: T0.add(seconds(600)),
      subject: "q1",
    });
    expect(r.outbox.deadlineRisk("q1")).toBeUndefined();
    r.time.advance(seconds(500));
    const near = r.outbox.deadlineRisk("q1")!;
    expect(near.overdue).toBe(false);
    expect(near.delivered).toBe(false);
    expect(near.remaining.total({ unit: "second" })).toBe(100);
    r.time.advance(seconds(200));
    expect(r.outbox.deadlineRisk("q1")).toMatchObject({
      overdue: true,
      remaining: expect.objectContaining({ seconds: 0 }),
    });
    expect(r.outbox.deadlineRisk("other")).toBeUndefined();

    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    expect(r.outbox.deadlineRisk("q1")).toBeUndefined();
  });

  test("summary counts by class and names the oldest", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const a = await r.outbox.submit({ game: "g1", type: "Ask", payload: {} });
    await r.outbox.submit({ game: "g1", type: "Chat", payload: {} });
    await r.outbox.submit({ game: "g2", type: "Chat", payload: {} });
    const s = r.outbox.summary();
    expect(s.pending).toBe(3);
    expect(s.byClass).toEqual({ optimistic: 2, queued: 1 });
    expect(s.oldest?.requestId).toBe(a.requestId);
  });

  test("a record that went to the courier is not sent by the outbox; its result settles it", async () => {
    const r = await outboxRig();
    r.connectivity.setNetwork(false);
    const a = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    await r.outbox.markCourier([a.requestId]);
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    expect(r.server.attempts).toEqual([]);
    expect(r.outbox.deliveryState(a.requestId)).toEqual({ kind: "courier" });
    await r.outbox.settleFromCourier(a.requestId, {
      ok: true,
      receivedAt: T0.add(seconds(3)),
    });
    expect(r.outbox.deliveryState(a.requestId)).toMatchObject({
      kind: "delivered",
    });
    // A second report changes nothing.
    await r.outbox.settleFromCourier(a.requestId, {
      ok: false,
      problem: { code: "x", params: {} },
    });
    expect(r.outbox.get(a.requestId)?.status).toBe("delivered");
  });
});

describe("a flaky link", () => {
  test("many intents, drops and lost answers: every intent applied exactly once, in order", async () => {
    const r = await outboxRig({
      server: new FakeServer(() => T0),
    });
    const ids: string[] = [];
    r.server.down = true;
    for (let i = 0; i < 10; i++) {
      ids.push(
        (await r.outbox.submit({ game: "g1", type: "Chat", payload: i }))
          .requestId,
      );
    }
    r.server.down = false;
    r.server.loseAnswers = 3;
    for (let i = 0; i < 40; i++) {
      r.time.advance(seconds(6));
      await flush();
    }
    expect(r.server.applied.map((a) => a.requestId)).toEqual(ids);
    expect(r.outbox.pending()).toEqual([]);
  });
});

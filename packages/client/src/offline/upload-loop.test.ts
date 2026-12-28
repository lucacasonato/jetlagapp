// The voice message that never went (staging, 2026-12-28): the bucket
// refused the upload while the api answered. The outbox called the app
// offline, the app heard from the api again, the connection "came back", and
// that flushed the lane at once: `media.upload` and `server.status` in a
// tight loop, and the banner flipping between offline and online.
import { expect, test } from "vitest";
import { NetworkError } from "../problems.ts";
import { flush, ManualTime, seconds } from "../testing.ts";
import { ServerClock } from "../server-clock.ts";
import { Connectivity, type SyncState } from "./connectivity.ts";
import { memoryDurable } from "./durable.ts";
import { TransferError } from "./media-errors.ts";
import { Outbox, type Send, UPLOAD_FAILED } from "./outbox.ts";
import { classify, countingRandom } from "./testing.ts";

/**
 * An outbox wired as `LocalStore` wires it: a return from offline calls
 * `connectivityChanged`. `apiAnswers` stands for the rest of the app's
 * traffic (the socket, `server.status`): whenever the app is offline, the api
 * answers the next request it makes.
 */
async function rig(send: Send, options: { apiAnswers?: boolean } = {}) {
  const time = new ManualTime();
  const connectivity = new Connectivity({ local: time, timers: time });
  connectivity.setRealtime({ kind: "live" } as never);
  const states: SyncState["kind"][] = [];
  let probes = 0;
  const outbox = await Outbox.open({
    durable: memoryDurable(),
    send,
    classify,
    serverClock: new ServerClock(time),
    connectivity,
    local: time,
    timers: time,
    random: countingRandom(),
  });
  let last = connectivity.state().kind;
  connectivity.onChange((state) => {
    states.push(state.kind);
    if (last === "offline" && state.kind !== "offline") {
      outbox.connectivityChanged();
    }
    last = state.kind;
    if (state.kind === "offline" && options.apiAnswers === true) {
      probes++;
      queueMicrotask(() => connectivity.noteContact());
    }
  });
  return { time, connectivity, outbox, states, probes: () => probes };
}

const voice = { game: "g1", type: "Ask", payload: { kind: "voice" } };

test("a file the bucket refuses does not make the app offline, and backs off", async () => {
  let tries = 0;
  const r = await rig(() => {
    tries++;
    return Promise.reject(new TransferError("network"));
  }, { apiAnswers: true });
  const record = await r.outbox.submit(voice);
  await flush();
  expect(tries).toBe(1);
  expect(r.states).not.toContain("offline");
  expect(r.connectivity.canReach()).toBe(true);
  // Nothing happens before the backoff ends: no loop.
  for (let i = 0; i < 20; i++) await flush();
  expect(tries).toBe(1);
  expect(r.outbox.get(record.requestId)?.status).toBe("queued");
  r.time.advance(seconds(1));
  await flush();
  expect(tries).toBe(2);
});

test("after five failed uploads the message is failed, and a retry sends it again", async () => {
  let fail = true;
  let tries = 0;
  const r = await rig(() => {
    tries++;
    return fail
      ? Promise.reject(new TransferError("http.403", { fileId: "f1" }))
      : Promise.resolve({ ok: true, receivedAt: Temporal.Now.instant() });
  });
  const record = await r.outbox.submit(voice);
  for (let i = 0; i < 10; i++) {
    r.time.advance(seconds(30));
    await flush();
  }
  expect(tries).toBe(5);
  expect(r.outbox.get(record.requestId)).toMatchObject({
    status: "rejected",
    problem: {
      code: UPLOAD_FAILED,
      params: { reason: "http.403", file: "f1" },
    },
  });
  expect(r.outbox.deliveryState(record.requestId)).toMatchObject({
    kind: "rejected",
    code: UPLOAD_FAILED,
  });
  fail = false;
  const again = await r.outbox.resubmit(record.requestId);
  await flush();
  expect(r.outbox.get(again!.requestId)?.status).toBe("delivered");
});

test("a connection that flaps does not drive a lane in a tight loop", async () => {
  // The old failure mode: each send gets no answer, the app goes offline,
  // the api answers something else at once, the connection is back.
  let tries = 0;
  const r = await rig(() => {
    tries++;
    return Promise.reject(new NetworkError(new TypeError("Load failed")));
  }, { apiAnswers: true });
  await r.outbox.submit(voice);
  for (let i = 0; i < 50; i++) await flush();
  // The first try and one early retry when the connection came back. Then
  // the lane waits out its backoff.
  expect(tries).toBe(2);
  // Twenty seconds hold a handful of tries, not thousands.
  let elapsed = 0;
  while (elapsed < 20) {
    r.time.advance(seconds(1));
    elapsed++;
    for (let i = 0; i < 5; i++) await flush();
  }
  expect(tries).toBeLessThan(12);
  // Backoff grows and is capped (30 s): the gaps between tries get longer.
  const before = tries;
  r.time.advance(seconds(30));
  for (let i = 0; i < 5; i++) await flush();
  expect(tries - before).toBeLessThanOrEqual(4);
});

test("a lane waiting out a bucket backoff ignores a returning connection", async () => {
  let tries = 0;
  const r = await rig(() => {
    tries++;
    return Promise.reject(new TransferError("network"));
  });
  await r.outbox.submit(voice);
  await flush();
  expect(tries).toBe(1);
  r.connectivity.setNetwork(false);
  r.connectivity.setNetwork(true);
  r.connectivity.noteContact();
  r.outbox.connectivityChanged();
  for (let i = 0; i < 10; i++) await flush();
  expect(tries).toBe(1);
  // "Retry now" is the person's call: it goes at once.
  r.outbox.flush();
  await flush();
  expect(tries).toBe(2);
});

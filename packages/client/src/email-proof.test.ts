import { expect, test, vi } from "vitest";
import { verifyPow } from "@jetlag/api";
import {
  createWorkerPowSolver,
  inlinePowSolver,
  powProver,
  type PowWorkerLike,
  requestEmailCode,
} from "./email-proof.ts";
import { ApiProblemError } from "./problems.ts";

const proofInvalid = () =>
  new ApiProblemError({
    type: "x",
    status: 422,
    code: "auth.proof_invalid",
    params: {},
    requestId: "r",
  });

function fakeApi(startResults: Array<"ok" | "proof_invalid" | "paused">) {
  let n = 0;
  const challenge = vi.fn(() =>
    Promise.resolve({
      challenge: `challenge-${++n}`,
      difficulty: 6,
      expiresAt: "2026-12-23T10:02:00.000Z",
    })
  );
  const start = vi.fn((_input: unknown) => {
    const next = startResults.shift()!;
    if (next === "proof_invalid") return Promise.reject(proofInvalid());
    if (next === "paused") {
      return Promise.reject(
        new ApiProblemError({
          type: "x",
          status: 503,
          code: "auth.sends_paused",
          params: {},
          requestId: "r",
        }),
      );
    }
    return Promise.resolve({
      challengeId: "vch_x",
      expiresAt: "2026-12-23T10:10:00.000Z",
    });
  });
  return { challenge, start };
}

test("a code is asked for with a proof of work that solves the challenge", async () => {
  const api = fakeApi(["ok"]);
  const started = await requestEmailCode(
    api,
    { email: "ada@example.com", locale: "en" },
    powProver(inlinePowSolver),
  );
  expect(started.challengeId).toBe("vch_x");
  expect(api.challenge).toHaveBeenCalledWith({ email: "ada@example.com" });
  const sent = api.start.mock.calls[0]![0] as {
    email: string;
    purpose: string;
    locale: string;
    proof: { kind: string; challenge: string; answer: string };
  };
  expect(sent).toMatchObject({
    email: "ada@example.com",
    purpose: "signin",
    locale: "en",
  });
  expect(sent.proof.kind).toBe("pow");
  expect(verifyPow(sent.proof.challenge, sent.proof.answer, 6)).toBe(true);
});

test("a refused proof gets one new challenge and a second try", async () => {
  const api = fakeApi(["proof_invalid", "ok"]);
  await requestEmailCode(
    api,
    { email: "ada@example.com" },
    powProver(inlinePowSolver),
  );
  expect(api.challenge).toHaveBeenCalledTimes(2);
  const proofs = api.start.mock.calls.map((c) =>
    (c[0] as { proof: { challenge: string } }).proof.challenge
  );
  expect(proofs).toEqual(["challenge-1", "challenge-2"]);
});

test("a second refusal and other problems are thrown", async () => {
  const twice = fakeApi(["proof_invalid", "proof_invalid"]);
  await expect(
    requestEmailCode(
      twice,
      { email: "ada@example.com" },
      powProver(inlinePowSolver),
    ),
  ).rejects.toMatchObject({ code: "auth.proof_invalid" });
  expect(twice.challenge).toHaveBeenCalledTimes(2);

  const paused = fakeApi(["paused"]);
  await expect(
    requestEmailCode(
      paused,
      { email: "ada@example.com" },
      powProver(inlinePowSolver),
    ),
  ).rejects.toMatchObject({ code: "auth.sends_paused" });
  expect(paused.challenge).toHaveBeenCalledTimes(1);
});

test("the worker solver sends the challenge and ends the worker", async () => {
  const worker: PowWorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(message) {
      expect(message).toEqual({ challenge: "c", bits: 12 });
      queueMicrotask(() => worker.onmessage?.({ data: { answer: "77" } }));
    },
    terminate() {
      worker.terminated = true;
    },
  };
  const solver = createWorkerPowSolver(() => worker);
  await expect(solver.solve("c", 12)).resolves.toBe("77");
  expect(worker.terminated).toBe(true);
});

test("the worker solver fails when the worker fails and stops on abort", async () => {
  const failing: PowWorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage() {
      queueMicrotask(() => failing.onerror?.({}));
    },
    terminate() {
      failing.terminated = true;
    },
  };
  await expect(createWorkerPowSolver(() => failing).solve("c", 1)).rejects
    .toThrow();
  expect(failing.terminated).toBe(true);

  const silent: PowWorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage() {},
    terminate() {
      silent.terminated = true;
    },
  };
  const controller = new AbortController();
  const pending = createWorkerPowSolver(() => silent, controller.signal)
    .solve("c", 1);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(silent.terminated).toBe(true);
});

import { ApiProblemError, NetworkError } from "@jetlag/client";
import { expect, test } from "vitest";
import {
  afterProfilePath,
  isInvitePath,
  nextOf,
  skippedPath,
  type UnlockApi,
  UnlockController,
  unlockPath,
} from "./unlock.ts";

const NOW = Temporal.Instant.from("2026-12-24T10:00:00Z");

const problem = (code: string, params: Record<string, string> = {}) =>
  new ApiProblemError({
    type: "about:blank",
    status: 409,
    code,
    params,
    requestId: "req_1",
  } as never);

const edition = (id: string, product = "base", unlocked = false) => ({
  id,
  product,
  language: "en",
  printRunLabel: null,
  coverImage: null,
  unlocked,
});

const prompt = (page: number) => ({
  component: "rulebook",
  page,
  line: 2,
  word: 3,
  lineRule: "body_text_only",
});

interface Status {
  cooldownUntil: Temporal.Instant | null;
  lockedUntil: Temporal.Instant | null;
  skipsRemaining: number;
}

const calm: Status = {
  cooldownUntil: null,
  lockedUntil: null,
  skipsRemaining: 3,
};

interface Setup {
  editions?: ReturnType<typeof edition>[];
  status?: Status;
  owned?: string[];
  /** One entry per call of `challenge`: a challenge or an error. */
  issued?: (unknown | Error)[];
  /** One entry per call of `answer`. */
  answers?: (unknown | Error)[];
  listError?: Error;
}

function setup(options: Setup = {}) {
  const calls = {
    challenge: [] as unknown[],
    answer: [] as unknown[],
    navigated: [] as string[],
    timers: [] as { run: () => void; delay: Temporal.Duration }[],
  };
  const issued = [...options.issued ?? []];
  const answers = [...options.answers ?? []];
  const next = <T>(queue: (T | Error)[]): Promise<T> => {
    const value = queue.shift();
    if (value === undefined) throw new Error("no more answers queued");
    return value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value);
  };
  const api = {
    unlock: {
      editions: () =>
        options.listError !== undefined
          ? Promise.reject(options.listError)
          : Promise.resolve({
            items: options.editions ?? [edition("en-1")],
            status: options.status ?? calm,
          }),
      challenge: (input: unknown) => {
        calls.challenge.push(input);
        return next(issued);
      },
      answer: (input: unknown) => {
        calls.answer.push(input);
        return next(answers);
      },
    },
    me: {
      entitlements: {
        list: () =>
          Promise.resolve({
            items: (options.owned ?? []).map((product) => ({ product })),
          }),
      },
    },
  } as unknown as UnlockApi;
  const controller = new UnlockController({
    api,
    navigate: (path) => calls.navigated.push(path),
    product: "base",
    locale: "en-US",
    now: () => NOW,
    schedule: (run, delay) => {
      calls.timers.push({ run, delay });
      return () => {};
    },
    next: () => "/rooms/new",
  });
  return { controller, calls };
}

const challenge = (page: number, skips = 3) => ({
  challengeId: `chl_${page}`,
  prompt: prompt(page),
  expiresAt: "2026-12-24T10:15:00Z",
  skipsRemaining: skips,
});

const wrong = { ok: false, cooldownUntil: null, lockedUntil: null };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("one edition: the question is asked straight away", async () => {
  const { controller, calls } = setup({ issued: [challenge(4)] });
  await controller.start();
  expect(calls.challenge).toEqual([
    { product: "base", editionId: "en-1", skip: false },
  ]);
  expect(controller.model).toMatchObject({
    step: "challenge",
    phase: "idle",
    challenge: prompt(4),
    skipsRemaining: 3,
  });
});

test("a product the person has is not asked about again", async () => {
  const { controller, calls } = setup({ owned: ["base"] });
  await controller.start();
  expect(controller.model.step).toBe("already");
  expect(calls.challenge).toEqual([]);
});

test("no open edition says so", async () => {
  const { controller } = setup({ editions: [edition("x", "exp1")] });
  await controller.start();
  expect(controller.model.step).toBe("none");
});

test("several editions are asked about first", async () => {
  const { controller, calls } = setup({
    editions: [edition("en-1"), { ...edition("de-1"), language: "de" }],
    issued: [challenge(9)],
  });
  await controller.start();
  expect(controller.model.step).toBe("pick");
  expect(controller.model.editions.map((e) => e.id)).toEqual(["en-1", "de-1"]);
  controller.actions.onPickEdition("de-1");
  await settle();
  expect(calls.challenge).toEqual([
    { product: "base", editionId: "de-1", skip: false },
  ]);
  expect(controller.model.step).toBe("challenge");
});

test("a right word unlocks, and offers the expansion when it is open", async () => {
  const { controller, calls } = setup({
    editions: [edition("en-1"), edition("en-exp", "exp1")],
    issued: [challenge(4)],
    answers: [{ ok: true, cooldownUntil: null, lockedUntil: null }],
  });
  await controller.start();
  controller.actions.onSubmit("marble");
  await settle();
  expect(calls.answer).toEqual([{ id: "chl_4", answer: "marble" }]);
  expect(controller.model).toMatchObject({
    step: "success",
    offerExpansion: true,
  });
  controller.actions.onExpansion();
  controller.actions.onContinue();
  expect(calls.navigated).toEqual([
    "/unlock/expansion?next=%2Frooms%2Fnew",
    "/rooms/new",
  ]);
});

test("a wrong word asks a new question and says so", async () => {
  const { controller, calls } = setup({
    issued: [challenge(4), challenge(7)],
    answers: [wrong],
  });
  await controller.start();
  controller.actions.onSubmit("nope");
  await settle();
  expect(calls.challenge).toHaveLength(2);
  expect(controller.model).toMatchObject({
    step: "challenge",
    phase: "wrong",
    challenge: prompt(7),
  });
});

test("a cooldown after a wrong word shows its end, and a new question follows it", async () => {
  const until = NOW.add({ minutes: 15 });
  const { controller, calls } = setup({
    issued: [challenge(4), challenge(8)],
    answers: [{
      ok: false,
      cooldownUntil: until.toString(),
      lockedUntil: null,
    }],
  });
  await controller.start();
  controller.actions.onSubmit("nope");
  await settle();
  expect(controller.model).toMatchObject({
    step: "challenge",
    phase: "lockedOut",
    challenge: undefined,
  });
  expect(controller.model.blockedUntil?.toString()).toBe(until.toString());
  expect(calls.challenge).toHaveLength(1);
  expect(calls.timers[0]!.delay.total("minutes")).toBe(15);

  calls.timers[0]!.run();
  await settle();
  expect(controller.model).toMatchObject({
    phase: "idle",
    challenge: prompt(8),
    blockedUntil: undefined,
  });
});

test("a block that is already in force shows when the page opens", async () => {
  const until = NOW.add({ hours: 24 });
  const { controller, calls } = setup({
    status: { ...calm, lockedUntil: until },
  });
  await controller.start();
  expect(controller.model.phase).toBe("lockedOut");
  expect(controller.model.blockedUntil?.toString()).toBe(until.toString());
  expect(calls.challenge).toEqual([]);
});

test("a block that has ended does not show", async () => {
  const { controller } = setup({
    status: { ...calm, cooldownUntil: NOW.subtract({ minutes: 1 }) },
    issued: [challenge(2)],
  });
  await controller.start();
  expect(controller.model.phase).toBe("idle");
});

test("the server refusing a question because of a cooldown blocks the page", async () => {
  const until = NOW.add({ minutes: 9 });
  const { controller } = setup({
    issued: [problem("unlock.cooldown", { until: until.toString() })],
  });
  await controller.start();
  expect(controller.model.phase).toBe("lockedOut");
  expect(controller.model.blockedUntil?.toString()).toBe(until.toString());
});

test("a swap asks for a new question with skip, and counts down", async () => {
  const { controller, calls } = setup({
    issued: [challenge(4, 3), challenge(6, 2)],
  });
  await controller.start();
  controller.actions.onNewQuestion();
  await settle();
  expect(calls.challenge[1]).toEqual({
    product: "base",
    editionId: "en-1",
    skip: true,
  });
  expect(controller.model).toMatchObject({
    challenge: prompt(6),
    skipsRemaining: 2,
    swapping: false,
  });
});

test("no swaps left leaves the question and says so", async () => {
  const { controller } = setup({
    issued: [challenge(4, 0), problem("unlock.skip_limit")],
  });
  await controller.start();
  controller.actions.onNewQuestion();
  await settle();
  expect(controller.model.challenge).toEqual(prompt(4));
  expect(controller.model.skipsRemaining).toBe(0);
  expect(controller.model.failure).toEqual({ key: "error.unlock.skip_limit" });
});

test("a question that timed out is replaced", async () => {
  const { controller } = setup({
    issued: [challenge(4), challenge(5)],
    answers: [problem("unlock.challenge_expired")],
  });
  await controller.start();
  controller.actions.onSubmit("late");
  await settle();
  expect(controller.model).toMatchObject({
    step: "challenge",
    phase: "idle",
    challenge: prompt(5),
    failure: { key: "unlock.challenge.replaced" },
  });
});

test("an answer lost to the network keeps the question", async () => {
  const { controller } = setup({
    issued: [challenge(4)],
    answers: [new NetworkError(new Error("offline"))],
  });
  await controller.start();
  controller.actions.onSubmit("marble");
  await settle();
  expect(controller.model).toMatchObject({
    step: "challenge",
    phase: "idle",
    challenge: prompt(4),
    failure: { key: "error.offline.needs_connection" },
  });
});

test("a failed read can be retried", async () => {
  const { controller } = setup({ listError: new NetworkError(new Error("x")) });
  await controller.start();
  expect(controller.model.step).toBe("failed");
  expect(controller.model.failure).toEqual({
    key: "error.offline.needs_connection",
  });
});

test("the paths of the flow", () => {
  expect(unlockPath("base", undefined)).toBe("/unlock");
  expect(unlockPath("exp1", "/rooms/new?mapId=m1")).toBe(
    "/unlock/expansion?next=%2Frooms%2Fnew%3FmapId%3Dm1",
  );
  // Only a route of this app is carried.
  expect(unlockPath("base", "https://elsewhere.test")).toBe("/unlock");
  expect(nextOf("//elsewhere.test")).toBeUndefined();
  expect(nextOf("/rooms/new")).toBe("/rooms/new");
  expect(nextOf(null)).toBeUndefined();
});

test("after the name: an invite goes on, everyone else is asked", () => {
  expect(isInvitePath("/join/abc123")).toBe(true);
  expect(isInvitePath("/join?code=ABC123")).toBe(false);
  expect(afterProfilePath("/join/abc123")).toBe("/join/abc123");
  expect(afterProfilePath(undefined)).toBe("/sign-in/own");
  expect(afterProfilePath("/rooms/new")).toBe(
    "/sign-in/own?next=%2Frooms%2Fnew",
  );
  expect(skippedPath("/rooms/new")).toBe(
    "/sign-in/skipped?next=%2Frooms%2Fnew",
  );
});

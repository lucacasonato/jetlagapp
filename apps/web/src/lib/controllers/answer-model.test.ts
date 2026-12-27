import type { OutboxRecord } from "@jetlag/client";
import type { GeoAnswerResult, GeoPort, QuestionRecord } from "@jetlag/rules";
import { expect, test } from "vitest";
import {
  answerOf,
  answerViewOf,
  computeFor,
  locationStateOf,
  placeChoices,
  proposalOf,
  queuedAnswerOf,
  sendingAnswer,
  serverProposalOf,
} from "./answer-model.ts";

const at = Temporal.Instant.from("2026-06-01T12:00:00Z");
const fix = { lat: 43.73, lon: 7.42, accuracyM: 10, fixAt: at };

test("a computed place is named from the map, or by its id", () => {
  const named = answerViewOf(
    { kind: "place", featureId: "f1" },
    (id) => (id === "f1" ? "Casino" : undefined),
  );
  expect(named).toEqual({ kind: "place", name: { userText: "Casino" } });
  expect(answerViewOf({ kind: "place", featureId: "f2" }, () => undefined))
    .toEqual({ kind: "place", name: { userText: "f2" } });
  expect(answerViewOf({ kind: "yes" }, () => undefined)).toEqual({
    kind: "yes",
  });
});

test("an asserted answer goes to the rules as data, a place by its id", () => {
  const candidates = [{ id: "f1", name: "Casino" }, { id: "f2", name: "Port" }];
  expect(answerOf({ kind: "no" }, candidates)).toEqual({ kind: "no" });
  expect(answerOf(placeChoices(candidates)[1]!, candidates)).toEqual({
    kind: "place",
    featureId: "f2",
  });
  expect(placeChoices(candidates).at(-1)).toEqual({ kind: "not_within_reach" });
  // A place the seekers' facts do not list cannot be asserted.
  expect(
    answerOf(
      { kind: "place", name: { userText: "Nowhere" } } as never,
      candidates,
    ),
  ).toBeUndefined();
  // A photo and "cannot answer" are not choices of an asserted answer.
  expect(answerOf({ kind: "photo", photos: [] }, candidates)).toBeUndefined();
});

test("the hider's position is fresh, stale or missing by the rules' limits", () => {
  expect(locationStateOf(undefined, at)).toBe("missing");
  expect(locationStateOf(fix, at.add({ seconds: 30 }))).toBe("fresh");
  expect(locationStateOf(fix, at.add({ seconds: 90 }))).toBe("stale");
  expect(locationStateOf({ ...fix, accuracyM: 80 }, at)).toBe("stale");
  // A young fix from before the question was asked cannot answer it.
  const asked = at.add({ seconds: 10 });
  expect(locationStateOf(fix, at.add({ seconds: 20 }), asked)).toBe("stale");
  expect(
    locationStateOf({ ...fix, fixAt: asked }, at.add({ seconds: 20 }), asked),
  ).toBe("fresh");
});

test("the answer is computed from the question's own pins and the fix", () => {
  let seen: Parameters<GeoPort["computeAnswer"]>[0] | undefined;
  const geo = {
    computeAnswer: (input) => {
      seen = input;
      return {
        status: "answer",
        answer: { kind: "yes" },
        borderline: false,
        trace: null,
        basis: { fixAt: input.hider!.fixAt, accuracyM: 10 },
      } satisfies GeoAnswerResult;
    },
  } as GeoPort;
  const record = {
    catalogId: "radar.1km",
    askLocation: { ...fix, lat: 43.7 },
    thermometer: null,
    customRadius: null,
    routePattern: null,
  } as unknown as QuestionRecord;
  const result = computeFor(geo, record, "metric", fix, at);
  expect(seen?.question).toBe("radar.1km");
  expect(seen?.hider).toEqual(fix);
  expect(seen?.anchor.lat).toBe(43.7);
  expect(seen).not.toHaveProperty("thermometer");
  if (result.status !== "answer") throw new Error("expected an answer");
  const proposed = proposalOf(result, fix, "abc123", at, () => undefined);
  expect(proposed.answer).toEqual({ kind: "yes" });
  expect(proposed.view).toMatchObject({
    answer: { kind: "yes" },
    mapVersion: "abc123",
    fix: { at, accuracyM: 10 },
    borderline: false,
  });
});

test("the server's computation stands in when this phone has none", () => {
  const record = (computation: unknown) =>
    ({ computation }) as unknown as QuestionRecord;
  expect(serverProposalOf(record(null), "v", () => undefined)).toBeUndefined();
  expect(
    serverProposalOf(
      record({ status: "location_missing", answer: null }),
      "v",
      () => undefined,
    ),
  ).toBeUndefined();
  const proposed = serverProposalOf(
    record({
      status: "ok",
      computedAt: at,
      hiderFix: fix,
      answer: { kind: "no" },
      borderline: true,
    }),
    "v",
    () => undefined,
  );
  expect(proposed?.answer).toEqual({ kind: "no" });
  expect(proposed?.view.borderline).toBe(true);
  expect(proposed?.view.fix).toEqual({ at, accuracyM: 10 });
});

const outbox = (patch: Partial<OutboxRecord>): OutboxRecord => ({
  requestId: "r1",
  game: "g",
  type: "SendAnswer",
  payload: {},
  class: "queued",
  critical: true,
  cancelable: false,
  order: 1,
  createdAt: at.toString(),
  basedOnSeq: 0,
  subject: "q1",
  status: "queued",
  attempts: 0,
  ...patch,
});

test("the answer in the outbox is the one that is not delivered", () => {
  const sent = outbox({ requestId: "a", status: "delivered" });
  const waiting = outbox({ requestId: "b" });
  expect(sendingAnswer([sent, waiting], "q1")?.requestId).toBe("b");
  expect(sendingAnswer([sent], "q1")).toBeUndefined();
  expect(sendingAnswer([waiting], "q2")).toBeUndefined();
  expect(
    sendingAnswer([outbox({ type: "AskQuestion" })], "q1"),
  ).toBeUndefined();
});

test("a queued answer is shown as the hider's phone computed it", () => {
  const computed = outbox({
    payload: { how: "computed", clientAnswer: { kind: "yes" } },
  });
  expect(queuedAnswerOf(computed, () => undefined)).toEqual({ kind: "yes" });
  const asserted = outbox({
    payload: { how: "asserted", answer: { kind: "place", featureId: "f1" } },
  });
  expect(queuedAnswerOf(asserted, () => "Casino")).toEqual({
    kind: "place",
    name: { userText: "Casino" },
  });
  const photo = outbox({
    payload: { how: "human", answer: { kind: "photo", mediaIds: ["m"] } },
  });
  expect(queuedAnswerOf(photo, () => undefined)).toEqual({
    kind: "photo",
    photos: [],
  });
  // Nothing was computed on the phone: the panel falls back to its proposal.
  expect(
    queuedAnswerOf(outbox({ payload: { how: "computed" } }), () => undefined),
  ).toBeUndefined();
});

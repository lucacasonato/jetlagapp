import type { StreamItem } from "@jetlag/api/realtime";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { auditEntries } from "./audit-model.ts";
import type { RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_h",
  teams: [{ id: "tem_h", name: "Reds", color: "red" }],
  members: [
    {
      membershipId: "mbr_h",
      displayName: "Hana",
      teamId: "tem_h",
      isHost: true,
    },
  ],
  hidingOrder: ["tem_h"],
};

const at = (minutes: number) =>
  Temporal.Instant.from("2026-06-01T10:00:00Z").add({ minutes }).toString();

function item(
  type: string,
  minutes: number,
  data: unknown,
  patch: Partial<StreamItem> = {},
): StreamItem {
  return {
    seq: 1,
    at: at(minutes),
    type,
    view: "full",
    data: data as StreamItem["data"],
    ...patch,
  } as StreamItem;
}

const ctx = { facts, resolve: (r: { key: string }) => r.key };

test("every event the viewer holds is a line, oldest first, without the chat", () => {
  const entries = auditEntries([
    item("QuestionAnswered", 5, { questionId: "q1", answer: { kind: "yes" } }, {
      actor: "mbr_h",
    }),
    item("QuestionAsked", 1, { questionId: "q1" }),
    item("MessagePosted", 2, { text: "hello" }),
    item("SomethingNew", 3, {}),
  ], ctx);
  expect(entries.map((e) => e.type)).toEqual([
    "QuestionAsked",
    "SomethingNew",
    "QuestionAnswered",
  ]);
  expect(entries[0]!.label).toEqual({ key: "game.audit.event.questionAsked" });
  // An event with no line of its own is a game event, still named by its type.
  expect(entries[1]!.label).toEqual({ key: "game.audit.event.other" });
  expect(entries[2]!.actor).toEqual({ userText: "Hana" });
  expect(entries[2]!.detail).toEqual({
    key: "game.audit.detail.answer",
    params: { answer: "ask.answer.yes" },
  });
});

test("the same event from both side streams is one line, and a full copy beats a notice", () => {
  const entries = auditEntries([
    item("HidingPeriodEnded", 3, {}),
    item("HidingPeriodEnded", 3, {}),
    item("CorrectionProposed", 4, { scope: "hider_team" }, {
      view: "redacted",
    }),
    item("CorrectionProposed", 4, { scope: "hider_team", reason: "typo" }),
  ], ctx);
  expect(entries.map((e) => [e.type, e.redacted])).toEqual([
    ["HidingPeriodEnded", false],
    ["CorrectionProposed", false],
  ]);
  expect(entries[1]!.detail).toEqual({ userText: "typo" });
  expect(entries[1]!.group).toBe("correction");
});

test("a notice shows no contents, and a redacted copy shows what it carries", () => {
  const [bare, public_] = auditEntries([
    item("CorrectionProposed", 4, { scope: "hider_team" }, {
      view: "redacted",
    }),
    item("CorrectionProposed", 5, { scope: "public", reason: "typo" }, {
      view: "redacted",
    }),
  ], ctx);
  expect(bare).toMatchObject({ redacted: true, detail: undefined });
  // A correction of a public fact reaches the other side with its reason.
  expect(public_).toMatchObject({
    redacted: false,
    detail: { userText: "typo" },
  });
});

test("an event a correction took out stays, with the correction that did it", () => {
  const entries = auditEntries([
    item("QuestionAnswered", 2, { questionId: "q1", answer: { kind: "yes" } }, {
      logSeq: 12,
    }),
    item("CorrectionApplied", 9, {
      correctionId: "correction-4",
      targetSeqs: [12],
    }),
  ], ctx);
  expect(entries[0]).toMatchObject({
    type: "QuestionAnswered",
    supersededBy: "4",
  });
  expect(entries[1]!.supersededBy).toBeUndefined();
});

test("a time adjustment says by how much, in either direction", () => {
  const [credit, debit] = auditEntries([
    item("ClockAdjusted", 1, { delta: "PT5M" }),
    item("ClockAdjusted", 2, { delta: "-PT2M" }),
  ], ctx);
  expect(credit!.detail).toMatchObject({
    key: "game.corrections.change.credit",
  });
  expect(debit!.detail).toMatchObject({ key: "game.corrections.change.debit" });
});

test("a skipped hiding period is a testing line, next to the end it caused", () => {
  const entries = auditEntries([
    item("TestHidingSkipped", 3, { scheduledEndAt: at(30) }),
    item("HidingPeriodEnded", 3, {}),
  ], ctx);
  expect(entries.map((e) => [e.type, e.group])).toEqual([
    ["TestHidingSkipped", "testing"],
    ["HidingPeriodEnded", "play"],
  ]);
  expect(entries[0]!.label).toEqual({
    key: "game.audit.event.testHidingSkipped",
  });
});

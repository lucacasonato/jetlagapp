import { IntentRejectedError, OfflineRefusal } from "@jetlag/client";
import type { PlayState } from "@jetlag/rules";
import { expect, test } from "vitest";
import { CorrectionDesk } from "./correction-desk.ts";
import type { GameController } from "./game.ts";

const state = {
  runs: [{ id: "run_1", questions: [], curses: { instances: [] } }],
} as unknown as PlayState;

function desk(
  submit: (
    input: { type: string; subject?: string; payload: unknown },
  ) => Promise<unknown> = () => Promise.resolve({}),
) {
  const sent: { type: string; subject?: string; payload: unknown }[] = [];
  const game = {
    onChange: () => () => {},
    snapshot: () => ({ kind: "ready", state }),
    submit: (input: { type: string; subject?: string; payload: unknown }) => {
      sent.push(input);
      return submit(input);
    },
    cancel: () => Promise.resolve(),
  } as unknown as GameController;
  const connectivity = {
    state: () => ({ kind: "online" }) as never,
    onChange: () => () => {},
  };
  return { desk: new CorrectionDesk({ game, connectivity }), sent };
}

test("the sheet opens on the details of a kind that was asked for, and closes empty", () => {
  const { desk: d } = desk();
  d.open({ kind: "fix_answer", target: "q1" });
  expect(d.draft()).toMatchObject({
    open: true,
    step: 1,
    kind: "fix_answer",
    target: "q1",
  });
  d.set({ choice: "no" });
  expect(d.draft().choice).toBe("no");
  d.close();
  expect(d.draft()).toMatchObject({
    open: false,
    kind: undefined,
    choice: undefined,
  });
  // Without a preset it starts at the kind.
  d.open();
  expect(d.draft()).toMatchObject({ open: true, step: 0 });
});

test("a dispute opens the sheet on its subject, to settle it", () => {
  const { desk: d } = desk();
  d.openFor("dispute-1", { kind: "question", id: "q1" });
  expect(d.draft()).toMatchObject({
    kind: "fix_answer",
    target: "q1",
    dispute: "dispute-1",
    step: 1,
  });
  d.openFor("dispute-2", { kind: "found", id: "run_1" });
  expect(d.draft()).toMatchObject({
    kind: undefined,
    dispute: "dispute-2",
    step: 0,
  });
});

test("sending a request puts it in the outbox and closes the sheet", async () => {
  const { desk: d, sent } = desk();
  d.open({ kind: "adjust_clock", target: "run_1" });
  expect(await d.send()).toBe(false);
  d.set({ reason: "A late pause." });
  expect(await d.send()).toBe(true);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    type: "ProposeCorrection",
    subject: "proposal",
  });
  expect(d.draft().open).toBe(false);
});

test("approving, rejecting and disputing name the correction or the dispute", async () => {
  const { desk: d, sent } = desk();
  await d.approve("correction-1");
  await d.reject("correction-2");
  await d.openDispute({ kind: "question", id: "q1" });
  await d.withdrawDispute("dispute-1");
  expect(sent.map((s) => [s.type, s.subject])).toEqual([
    ["ApproveCorrection", "correction-1"],
    ["RejectCorrection", "correction-2"],
    ["OpenDispute", "dispute:question:q1"],
    ["WithdrawDispute", "dispute-1"],
  ]);
  expect(sent[0]!.payload).toEqual({ correctionId: "correction-1" });
});

test("the host's override says why it was refused, and asks for a connection offline", async () => {
  const early = desk(() =>
    Promise.reject(
      new IntentRejectedError({
        code: "game.rule_violation",
        params: { rule: "error.host_override_too_early" },
      } as never),
    )
  );
  await early.desk.override("correction-1");
  expect(early.desk.overrides().get("correction-1")).toEqual({
    sending: false,
    refused: { key: "game.corrections.refused.override" },
  });
  expect(early.sent[0]).toMatchObject({
    type: "ForceCorrection",
    payload: { correctionId: "correction-1", confirmed: true },
  });

  const offline = desk(() =>
    Promise.reject(new OfflineRefusal("ForceCorrection", "needs_connection"))
  );
  await offline.desk.override("correction-1");
  expect(offline.desk.overrides().get("correction-1")?.refused).toEqual({
    key: "error.offline.needs_connection",
  });

  const fine = desk();
  await fine.desk.override("correction-1");
  expect(fine.desk.overrides().has("correction-1")).toBe(false);
});

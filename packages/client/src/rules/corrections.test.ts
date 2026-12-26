import { gameState, stationPort } from "@jetlag/fixtures";
import { createPlayMachine, type PlayState } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import { playFold, type ViewedPlayEvent } from "./fold.ts";

const machine = createPlayMachine(stationPort());
const fixture = gameState("seeking");
const run = fixture.state.runs.at(-1)!;
const proposer = fixture.state.game.config.roster.members[0]!.id;

function fold(state: PlayState, events: readonly ViewedPlayEvent[]) {
  const f = playFold({ game: fixture.gameId, initial: () => state, machine });
  return events.reduce((s, e) => f.evolve(s, e), state);
}

let seq = 1000;
const event = (
  type: string,
  payload: object,
  view: ViewedPlayEvent["view"] = "full",
): ViewedPlayEvent =>
  ({
    seq: seq++,
    gameId: fixture.gameId,
    runId: run.id,
    type,
    at: Temporal.Instant.from("2026-12-24T11:00:00Z"),
    actor: proposer,
    payload,
    visibility: "public",
    view,
  }) as ViewedPlayEvent;

const clock = {
  type: "ClockAdjusted",
  runId: run.id,
  payload: {
    correctionId: "c1",
    runId: run.id,
    delta: Temporal.Duration.from("PT5M"),
  },
  visibility: "public",
};
const proposed = (targetSeqs: number[]) =>
  event("CorrectionProposed", {
    correctionId: "c1",
    kind: "adjust_clock",
    proposedBy: proposer,
    runId: run.id,
    targetSeqs,
    replacements: [clock],
    reason: "late pause",
    approvalPolicy: "both_sides",
    scope: "public",
    disputeId: null,
  });
const applied = (data: object, view: ViewedPlayEvent["view"] = "full") =>
  event(
    "CorrectionApplied",
    {
      correctionId: "c1",
      kind: "adjust_clock",
      via: "approvals",
      scope: "public",
      disputeId: null,
      ...data,
    },
    view,
  );

const adjusted = (state: PlayState) =>
  state.corrections.clockAdjustments[run.id]?.toString();

describe("replacements of an applied correction", () => {
  test("an untargeted correction adds its replacements", () => {
    const state = fold(fixture.state, [
      proposed([]),
      applied({ targetSeqs: [] }),
    ]);
    expect(adjusted(state)).toBe("PT5M");
    expect(state.corrections.corrections[0]!.status).toBe("applied");
  });

  test("a revealed copy adds them too", () => {
    const state = fold(fixture.state, [
      proposed([]),
      applied({ targetSeqs: [] }, "revealed"),
    ]);
    expect(adjusted(state)).toBe("PT5M");
  });

  test("a second copy of the item does not add them again", () => {
    const state = fold(fixture.state, [
      proposed([]),
      applied({ targetSeqs: [] }),
      applied({ targetSeqs: [] }, "revealed"),
    ]);
    expect(adjusted(state)).toBe("PT5M");
  });

  test("a targeted correction is left as the stream folded it", () => {
    const state = fold(fixture.state, [
      proposed([7]),
      applied({ targetSeqs: [7] }),
    ]);
    expect(adjusted(state)).toBeUndefined();
    expect(state.corrections.corrections[0]!.status).toBe("applied");
    expect(state.corrections.superseded["7"]).toBe("c1");
  });

  test("a redacted copy does not say whether it has targets, so adds nothing", () => {
    const state = fold(fixture.state, [
      proposed([]),
      applied({}, "redacted"),
    ]);
    expect(adjusted(state)).toBeUndefined();
    expect(state.corrections.corrections[0]!.status).toBe("applied");
  });

  test("an application without a proposal in the stream adds nothing", () => {
    expect(adjusted(fold(fixture.state, [applied({ targetSeqs: [] })])))
      .toBeUndefined();
  });
});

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

describe("a correction with targets, re-folded from the log", () => {
  const original = (logSeq?: number) =>
    ({
      ...event("ClockAdjusted", {
        correctionId: "c0",
        runId: run.id,
        delta: Temporal.Duration.from("PT5M"),
      }),
      ...(logSeq === undefined ? {} : { logSeq }),
    }) as ViewedPlayEvent;
  const replacement = {
    ...clock,
    payload: { ...clock.payload, delta: Temporal.Duration.from("PT2M") },
  };
  const proposal = (targetSeqs: number[], view: ViewedPlayEvent["view"]) =>
    event("CorrectionProposed", {
      correctionId: "c1",
      kind: "adjust_clock",
      proposedBy: proposer,
      runId: run.id,
      targetSeqs,
      replacements: [replacement],
      reason: "wrong",
      approvalPolicy: "both_sides",
      scope: "public",
      disputeId: null,
    }, view);
  const playFolded = () =>
    playFold({ game: fixture.gameId, initial: () => fixture.state, machine });
  const log = (...events: readonly ViewedPlayEvent[]): PlayState =>
    playFolded().foldLog!(events);
  const withSeq = (e: ViewedPlayEvent, logSeq: number): ViewedPlayEvent => ({
    ...e,
    logSeq,
  });

  test("the targets leave the fold and the replacements take their place", () => {
    const state = log(
      original(10),
      withSeq(proposal([10], "full"), 11),
      withSeq(applied({ targetSeqs: [10] }), 12),
    );
    expect(adjusted(state)).toBe("PT2M");
    expect(state.corrections.superseded["10"]).toBe("c1");
  });

  test("a viewer that cannot match a target leaves the stream as it folded", () => {
    // The seekers' full items have no log position.
    const state = log(
      original(),
      proposal([10], "full"),
      withSeq(applied({ targetSeqs: [10] }, "revealed"), 12),
    );
    expect(adjusted(state)).toBe("PT5M");
    expect(state.corrections.corrections[0]!.status).toBe("applied");
  });

  test("with one target unknown none is superseded", () => {
    const state = log(
      original(10),
      proposal([10, 99], "full"),
      applied({ targetSeqs: [10, 99] }),
    );
    expect(adjusted(state)).toBe("PT5M");
  });

  test("a redacted application does nothing", () => {
    const state = log(
      original(10),
      proposal([10], "full"),
      applied({}, "redacted"),
    );
    expect(adjusted(state)).toBe("PT5M");
  });

  test("an item without a position is never a target, whatever its stream seq", () => {
    const unplaced = { ...original(), seq: 10 } as ViewedPlayEvent;
    const state = log(
      unplaced,
      proposal([10], "full"),
      applied({ targetSeqs: [10] }),
    );
    expect(adjusted(state)).toBe("PT5M");
  });

  test("an untargeted correction gives the same state as the incremental fold", () => {
    const events = [proposed([]), applied({ targetSeqs: [] })];
    expect(log(...events)).toEqual(fold(fixture.state, events));
  });

  test("only a readable application with targets needs the log", () => {
    const f = playFolded();
    expect(f.needsLog!(applied({ targetSeqs: [7] }))).toBe(true);
    expect(f.needsLog!(applied({ targetSeqs: [] }))).toBe(false);
    expect(f.needsLog!(applied({}, "redacted"))).toBe(false);
    expect(f.needsLog!(proposed([7]))).toBe(false);
  });
});

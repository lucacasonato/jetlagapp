import { expect, test } from "vitest";
import {
  CANCEL_DISTANCE,
  IDLE,
  LOCK_DISTANCE,
  type RecorderEvent,
  type RecorderState,
  recorderStep,
} from "./recorder.ts";

const secs = (n: number) => Temporal.Duration.from({ seconds: n });

/** Runs events in order and gathers every effect. */
function run(events: readonly RecorderEvent[], from: RecorderState = IDLE) {
  let state = from;
  const effects: string[] = [];
  for (const event of events) {
    const step = recorderStep(state, event);
    state = step.state;
    for (const effect of step.effects) {
      effects.push(
        effect.type === "haptic"
          ? `haptic:${effect.kind}`
          : effect.type === "finish" || effect.type === "discard"
          ? `${effect.type}:${effect.reason}`
          : effect.type,
      );
    }
  }
  return { state, effects };
}

test("hold, then release after a few seconds: records and hands it over", () => {
  const { state, effects } = run([
    { type: "press" },
    { type: "started" },
    { type: "release", elapsed: secs(3) },
  ]);
  expect(state.phase).toBe("idle");
  expect(effects).toEqual(["start", "haptic:start", "finish:released"]);
});

test("a press under a second is dropped, and so is a send under a second", () => {
  const held = run([{ type: "press" }, { type: "started" }, {
    type: "release",
    elapsed: Temporal.Duration.from({ milliseconds: 700 }),
  }]);
  expect(held.effects.at(-1)).toBe("discard:tooShort");
  const locked = run([{ type: "tap" }, { type: "started" }, {
    type: "send",
    elapsed: Temporal.Duration.from({ milliseconds: 600 }),
  }]);
  expect(locked.effects.at(-1)).toBe("discard:tooShort");
});

test("a quick tap locks the recording, hands free", () => {
  const { state, effects } = run([
    { type: "press" },
    { type: "started" },
    { type: "release", elapsed: Temporal.Duration.from({ milliseconds: 150 }) },
  ]);
  expect(state.phase).toBe("locked");
  expect(effects).toContain("haptic:lock");
  expect(run([{ type: "send", elapsed: secs(5) }], state).effects).toEqual([
    "finish:send",
  ]);
});

test("the keyboard starts a locked recording", () => {
  const { state } = run([{ type: "tap" }, { type: "started" }]);
  expect(state.phase).toBe("locked");
});

test("sliding up locks, sliding to the cancel side cancels", () => {
  const locked = run([{ type: "press" }, { type: "started" }, {
    type: "move",
    dx: 0,
    dy: -LOCK_DISTANCE,
  }]);
  expect(locked.state.phase).toBe("locked");
  const cancelled = run([{ type: "press" }, { type: "started" }, {
    type: "move",
    dx: -CANCEL_DISTANCE,
    dy: 0,
  }]);
  expect(cancelled.state.phase).toBe("idle");
  expect(cancelled.effects.slice(-2)).toEqual([
    "haptic:cancel",
    "discard:cancelled",
  ]);
  const short = run([{ type: "press" }, { type: "started" }, {
    type: "move",
    dx: -10,
    dy: -10,
  }]);
  expect(short.state.phase).toBe("holding");
});

test("the limit stops the recording and hands it over", () => {
  const events: RecorderEvent[] = [{ type: "tap" }, { type: "started" }, {
    type: "elapsed",
    elapsed: secs(301),
  }];
  const { state, effects } = run(events);
  expect(state.phase).toBe("idle");
  expect(effects.at(-1)).toBe("finish:limit");
  expect(
    run(
      [{ type: "elapsed", elapsed: secs(299) }],
      run(events.slice(0, 2)).state,
    ).state.phase,
  ).toBe("locked");
});

test("a press that ends before the source is ready becomes hands free, a cancel before that discards", () => {
  expect(
    run([{ type: "press" }, { type: "release", elapsed: secs(0) }, {
      type: "started",
    }]).state.phase,
  ).toBe("locked");
  const gone = run([{ type: "press" }, { type: "cancel" }, {
    type: "started",
  }]);
  expect(gone.state.phase).toBe("idle");
  expect(gone.effects.at(-1)).toBe("discard:cancelled");
});

test("a failed start and a lost pointer go back to idle", () => {
  expect(run([{ type: "press" }, { type: "startFailed" }]).state.phase).toBe(
    "idle",
  );
  const lost = run([{ type: "press" }, { type: "started" }, {
    type: "interrupt",
  }]);
  expect(lost.state.phase).toBe("idle");
  expect(lost.effects.at(-1)).toBe("discard:interrupted");
});

test("events that do not apply change nothing", () => {
  expect(
    run([{ type: "release", elapsed: secs(5) }, { type: "cancel" }, {
      type: "move",
      dx: -999,
      dy: 0,
    }]).state,
  ).toEqual(IDLE);
});

import { expect, test } from "vitest";
import {
  CANCEL_DISTANCE,
  IDLE,
  LIVE_BARS,
  LIVE_MIN,
  LOCK_DISTANCE,
  pushLevel,
  type RecorderEvent,
  type RecorderState,
  recorderStep,
  slide,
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
  expect(effects).toEqual([
    "start",
    "haptic:start",
    "haptic:stop",
    "finish:released",
  ]);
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

test("a quick click with a mouse locks the recording, hands free", () => {
  const { state, effects } = run([
    { type: "press" },
    { type: "started" },
    { type: "release", elapsed: Temporal.Duration.from({ milliseconds: 150 }) },
  ]);
  expect(state.phase).toBe("locked");
  expect(effects).toContain("haptic:lock");
  expect(run([{ type: "send", elapsed: secs(5) }], state).effects).toEqual([
    "haptic:stop",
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

test("a tap with a finger records nothing and says to hold", () => {
  const quick = run([
    { type: "press", touch: true },
    { type: "started" },
    { type: "release", elapsed: Temporal.Duration.from({ milliseconds: 150 }) },
  ]);
  expect(quick.state).toEqual(IDLE);
  expect(quick.effects).toEqual([
    "start",
    "haptic:start",
    "discard:tap",
    "hint",
  ]);
  // Let go before the source was even ready: the same, once it is.
  const early = run([
    { type: "press", touch: true },
    { type: "release", elapsed: secs(0) },
    { type: "started" },
  ]);
  expect(early.state).toEqual(IDLE);
  expect(early.effects).toEqual(["start", "hint", "discard:tap"]);
  // A finger held past the tap limit records as usual.
  const held = run([
    { type: "press", touch: true },
    { type: "started" },
    { type: "release", elapsed: secs(2) },
  ]);
  expect(held.effects.at(-1)).toBe("finish:released");
});

test("a slide goes one way: the side it moved further toward", () => {
  const holding = run([{ type: "press" }, { type: "started" }]).state;
  const at = (dx: number, dy: number) =>
    slide(recorderStep(holding, { type: "move", dx, dy }).state);
  expect(at(-48, -10)).toEqual({ cancel: 0.5, lock: 0 });
  expect(at(-10, -32)).toEqual({ cancel: 0, lock: 0.5 });
  // Toward the mic's other side or down counts for nothing.
  expect(at(40, 30)).toEqual({ cancel: 0, lock: 0 });
  expect(slide(IDLE)).toEqual({ cancel: 0, lock: 0 });
});

test("a slide ticks at the halfway mark, out and back, then locks or cancels", () => {
  const { effects, state } = run([
    { type: "press" },
    { type: "started" },
    { type: "move", dx: 0, dy: -10 },
    { type: "move", dx: 0, dy: -(LOCK_DISTANCE / 2) },
    { type: "move", dx: 0, dy: -(LOCK_DISTANCE / 2 + 4) },
    { type: "move", dx: 0, dy: -10 },
    { type: "move", dx: -(CANCEL_DISTANCE / 2), dy: 0 },
    { type: "move", dx: -CANCEL_DISTANCE, dy: 0 },
  ]);
  expect(state).toEqual(IDLE);
  expect(effects).toEqual([
    "start",
    "haptic:start",
    "haptic:threshold",
    "haptic:threshold",
    "haptic:threshold",
    "haptic:cancel",
    "discard:cancelled",
  ]);
  // From one detent straight to the other ticks once.
  const across = run([
    { type: "press" },
    { type: "started" },
    { type: "move", dx: 0, dy: -40 },
    { type: "move", dx: -60, dy: 0 },
  ]);
  expect(across.effects.filter((e) => e === "haptic:threshold")).toHaveLength(
    2,
  );
});

test("each moment has its haptic: start, stop, lock, cancel", () => {
  const sent = run([{ type: "tap" }, { type: "started" }, {
    type: "send",
    elapsed: secs(3),
  }]);
  expect(sent.effects).toEqual([
    "start",
    "haptic:lock",
    "haptic:stop",
    "finish:send",
  ]);
  const limit = run([{ type: "press" }, { type: "started" }, {
    type: "elapsed",
    elapsed: secs(301),
  }]);
  expect(limit.effects.slice(-2)).toEqual(["haptic:stop", "finish:limit"]);
  const discarded = run([{ type: "tap" }, { type: "started" }, {
    type: "cancel",
  }]);
  expect(discarded.effects.slice(-2)).toEqual([
    "haptic:cancel",
    "discard:cancelled",
  ]);
  // Dropped presses are not felt.
  const short = run([{ type: "press" }, { type: "started" }, {
    type: "release",
    elapsed: Temporal.Duration.from({ milliseconds: 600 }),
  }]);
  expect(short.effects.at(-1)).toBe("discard:tooShort");
  expect(short.effects).not.toContain("haptic:stop");
});

test("the live waveform keeps the latest bars and lifts quiet speech", () => {
  let bars: number[] = [];
  for (let i = 0; i < LIVE_BARS + 5; i++) bars = pushLevel(bars, i / 100);
  expect(bars).toHaveLength(LIVE_BARS);
  // The oldest went first.
  expect(bars[0]).toBeCloseTo(Math.max(LIVE_MIN, Math.sqrt(0.05) * 1.4));
  expect(pushLevel([], 0)).toEqual([LIVE_MIN]);
  expect(pushLevel([], 1)).toEqual([1]);
  expect(pushLevel([], Number.NaN)).toEqual([LIVE_MIN]);
  expect(pushLevel([], -3)).toEqual([LIVE_MIN]);
  // A level of 0.1 (ordinary speech) reaches well past a tenth of the height.
  expect(pushLevel([], 0.1)[0]).toBeGreaterThan(0.4);
});

test("a locked recording pauses and resumes in place, and sends from either", () => {
  const locked = run([{ type: "tap" }, { type: "started" }]).state;
  const paused = run([{ type: "pause" }, { type: "pause" }], locked);
  expect(paused.state.paused).toBe(true);
  expect(paused.state.phase).toBe("locked");
  // A second pause does nothing.
  expect(paused.effects).toEqual(["pause"]);
  const resumed = run([{ type: "resume" }, { type: "resume" }], paused.state);
  expect(resumed.state.paused).toBe(false);
  expect(resumed.effects).toEqual(["resume"]);
  expect(
    run([{ type: "send", elapsed: secs(4) }], paused.state).effects,
  ).toEqual(["haptic:stop", "finish:send"]);
  expect(run([{ type: "cancel" }], paused.state).effects).toEqual([
    "haptic:cancel",
    "discard:cancelled",
  ]);
  // A held recording cannot pause.
  const held = run([{ type: "press" }, { type: "started" }, {
    type: "pause",
  }]);
  expect(held.state.paused).toBe(false);
  expect(held.effects).not.toContain("pause");
});

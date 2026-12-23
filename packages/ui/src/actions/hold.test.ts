import { expect, test } from "vitest";
import { createHold, type HoldState, type HoldTimers } from "./hold.ts";

/** A timer the test advances by hand. */
function fakeTimers() {
  let pending: { callback: () => void; at: number } | undefined;
  let now = 0;
  const timers: HoldTimers = {
    set(callback, ms) {
      pending = { callback, at: now + ms };
      return pending;
    },
    clear(handle) {
      if (pending === handle) pending = undefined;
    },
  };
  return {
    timers,
    advance(ms: number) {
      now += ms;
      if (pending !== undefined && pending.at <= now) {
        const { callback } = pending;
        pending = undefined;
        callback();
      }
    },
  };
}

function setup(durationMs = 600) {
  const fake = fakeTimers();
  const log: string[] = [];
  const states: HoldState[] = [];
  const hold = createHold({
    durationMs,
    timers: fake.timers,
    onConfirm: () => log.push("confirm"),
    onCancel: () => log.push("cancel"),
    onChange: (state) => states.push(state),
  });
  return { hold, fake, log, states };
}

test("a full hold confirms once", () => {
  const { hold, fake, log } = setup();
  hold.start();
  fake.advance(599);
  expect(log).toEqual([]);
  fake.advance(1);
  expect(log).toEqual(["confirm"]);
  expect(hold.state).toBe("confirmed");
  hold.release();
  expect(log).toEqual(["confirm"]);
  expect(hold.state).toBe("idle");
});

test("letting go early cancels and never confirms", () => {
  const { hold, fake, log, states } = setup();
  hold.start();
  fake.advance(300);
  hold.release();
  fake.advance(1000);
  expect(log).toEqual(["cancel"]);
  expect(states).toEqual(["holding", "cancelled"]);
});

test("a second start while holding does not restart the timer", () => {
  const { hold, fake, log } = setup();
  hold.start();
  fake.advance(400);
  hold.start();
  fake.advance(200);
  expect(log).toEqual(["confirm"]);
});

test("a release with nothing held does nothing", () => {
  const { hold, log, states } = setup();
  hold.release();
  expect(log).toEqual([]);
  expect(states).toEqual([]);
});

test("a new hold can follow a cancelled one", () => {
  const { hold, fake, log } = setup();
  hold.start();
  hold.release();
  hold.start();
  fake.advance(600);
  expect(log).toEqual(["cancel", "confirm"]);
});

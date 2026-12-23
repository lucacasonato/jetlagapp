// Tests the generic harness against a toy alarm machine. It has no game
// rules; real state machines come with later tasks.
import { FakeClock } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  accept,
  type Deadline,
  type DomainEvent,
  earliestDeadline,
  type Id,
  type Intent,
  type Machine,
  reject,
  replay,
  step,
} from "./harness.ts";
import { Simulation } from "./simulation.ts";

type AlarmState = {
  alarmAt: Temporal.Instant | null;
  period: Temporal.Duration | null;
  bumps: number;
  fired: number;
};
type AlarmEvent =
  | DomainEvent<
    "Armed",
    { at: Temporal.Instant; period: Temporal.Duration | null }
  >
  | DomainEvent<"Bumped", Record<string, never>>
  | DomainEvent<"AlarmFired", { scheduledAt: Temporal.Instant }>;
type AlarmIntent =
  | Intent<
    "Arm",
    { after: Temporal.Duration; period: Temporal.Duration | null }
  >
  | Intent<"Bump", Record<string, never>>;

const initial: AlarmState = { alarmAt: null, period: null, bumps: 0, fired: 0 };

const alarm: Machine<AlarmState, AlarmIntent, AlarmEvent> = {
  decide(state, intent, ctx) {
    if (intent.type === "ClockTick") {
      if (
        state.alarmAt === null ||
        Temporal.Instant.compare(intent.at, state.alarmAt) < 0
      ) {
        return reject("tick.not_due");
      }
      return accept<AlarmEvent>({
        type: "AlarmFired",
        payload: { scheduledAt: state.alarmAt },
        visibility: "public",
      });
    }
    if (intent.type === "Bump") {
      return accept<AlarmEvent>({
        type: "Bumped",
        payload: {},
        visibility: "actor_only",
      });
    }
    if (state.alarmAt !== null) return reject("alarm.already_armed", { n: 1 });
    return accept<AlarmEvent>({
      type: "Armed",
      payload: {
        at: ctx.now.add(intent.payload.after),
        period: intent.payload.period,
      },
      visibility: "public",
    });
  },
  evolve(state, event) {
    switch (event.type) {
      case "Armed":
        return {
          ...state,
          alarmAt: event.payload.at,
          period: event.payload.period,
        };
      case "Bumped":
        return { ...state, bumps: state.bumps + 1 };
      case "AlarmFired":
        return {
          ...state,
          fired: state.fired + 1,
          alarmAt: state.period === null
            ? null
            : event.payload.scheduledAt.add(state.period),
        };
    }
  },
  nextDeadlines(state): Deadline[] {
    return state.alarmAt === null ? [] : [{ at: state.alarmAt, kind: "alarm" }];
  },
};

const t0 = Temporal.Instant.from("2026-12-22T18:00:00.000Z");
const sec = (n: number) => Temporal.Duration.from({ seconds: n });
const arm = (
  after: number,
  period: number | null,
  intentId = "i1",
): AlarmIntent => ({
  type: "Arm",
  intentId,
  payload: { after: sec(after), period: period === null ? null : sec(period) },
});
const bump = (intentId = "b1"): AlarmIntent => ({
  type: "Bump",
  intentId,
  payload: {},
});
const gameId = "g1" as Id<"Game">;

describe("step", () => {
  test("stamps events and folds them into the state", () => {
    const ctx = { now: t0, actor: "m1" as Id<"Membership"> };
    const r = step(alarm, initial, arm(60, null, "key-1"), ctx, {
      gameId,
      nextSeq: 5,
    });
    if (!r.ok) throw new Error("rejected");
    expect(r.events).toHaveLength(1);
    const [e] = r.events;
    expect(e).toMatchObject({
      seq: 5,
      gameId,
      type: "Armed",
      actor: "m1",
      intentId: "key-1",
      visibility: "public",
    });
    expect(e?.at.equals(t0)).toBe(true);
    expect(r.state.alarmAt?.toString()).toBe("2026-12-22T18:01:00Z");
  });

  test("a rejection carries a code and params and changes nothing", () => {
    const armed = { ...initial, alarmAt: t0 };
    const r = step(alarm, armed, arm(1, null), { now: t0, actor: "system" }, {
      gameId,
      nextSeq: 1,
    });
    expect(r).toEqual({
      ok: false,
      error: { code: "alarm.already_armed", params: { n: 1 } },
    });
  });

  test("ticks carry no intent id", () => {
    const armed = { ...initial, alarmAt: t0 };
    const r = step(alarm, armed, { type: "ClockTick", at: t0 }, {
      now: t0,
      actor: "timer",
    }, {
      gameId,
      nextSeq: 1,
    });
    if (!r.ok) throw new Error("rejected");
    expect(r.events[0]).not.toHaveProperty("intentId");
    expect(r.events[0]?.actor).toBe("timer");
  });
});

describe("earliestDeadline", () => {
  test("picks the smallest instant", () => {
    const ds: Deadline[] = [
      { at: t0.add(sec(30)), kind: "b" },
      { at: t0.add(sec(10)), kind: "a" },
      { at: t0.add(sec(20)), kind: "c" },
    ];
    expect(earliestDeadline(ds)?.kind).toBe("a");
    expect(earliestDeadline([])).toBeUndefined();
  });
});

describe("Simulation", () => {
  test("fires a deadline at its own instant", () => {
    const clock = new FakeClock(t0);
    const sim = new Simulation(alarm, initial, clock);
    sim.submit(arm(60, null));
    sim.advance(sec(59));
    expect(sim.state.fired).toBe(0);
    sim.advance(sec(1));
    expect(sim.state.fired).toBe(1);
    const fired = sim.events.at(-1);
    expect(fired?.type).toBe("AlarmFired");
    expect(fired?.actor).toBe("timer");
    expect(fired?.at.toString()).toBe("2026-12-22T18:01:00Z");
    expect(sim.nextDeadline()).toBeUndefined();
  });

  test("a repeating alarm fires once per period", () => {
    const clock = new FakeClock(t0);
    const sim = new Simulation(alarm, initial, clock);
    sim.submit(arm(60, 60));
    sim.advance(sec(600));
    expect(sim.state.fired).toBe(10);
    expect(clock.now().toString()).toBe("2026-12-22T18:10:00Z");
  });

  test("advance fires deadlines before the clock reaches the target", () => {
    const clock = new FakeClock(t0);
    const sim = new Simulation(alarm, initial, clock);
    sim.submit(arm(10, null));
    sim.advance(sec(3600));
    expect(sim.events.at(-1)?.at.toString()).toBe("2026-12-22T18:00:10Z");
    expect(clock.now().toString()).toBe("2026-12-22T19:00:00Z");
  });

  test("a rejected intent leaves state and events alone", () => {
    const sim = new Simulation(alarm, initial, new FakeClock(t0));
    sim.submit(arm(10, null));
    const before = { state: sim.state, count: sim.events.length };
    const r = sim.submit(arm(10, null, "i2"));
    expect(r.ok).toBe(false);
    expect(sim.state).toBe(before.state);
    expect(sim.events).toHaveLength(before.count);
  });

  test("a deadline that never clears is reported, not looped on forever", () => {
    const stuck: Machine<null, never, AlarmEvent> = {
      decide: () =>
        accept<AlarmEvent>({
          type: "Bumped",
          payload: {},
          visibility: "public",
        }),
      evolve: (s) => s,
      nextDeadlines: () => [{ at: t0, kind: "stuck" }],
    };
    const sim = new Simulation(stuck, null, new FakeClock(t0));
    expect(() => sim.advance(sec(1))).toThrow(/stuck/);
  });

  test("a rejected tick is reported", () => {
    const broken: Machine<null, never, AlarmEvent> = {
      decide: () => reject("nope"),
      evolve: (s) => s,
      nextDeadlines: () => [{ at: t0, kind: "broken" }],
    };
    const sim = new Simulation(broken, null, new FakeClock(t0));
    expect(() => sim.advance(sec(1))).toThrow(/nope/);
  });
});

type Op =
  | { kind: "arm"; after: number; period: number | null }
  | { kind: "bump" }
  | { kind: "advance"; seconds: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant("arm" as const),
    after: fc.integer({ min: 1, max: 600 }),
    period: fc.option(fc.integer({ min: 30, max: 300 }), { nil: null }),
  }),
  fc.record({ kind: fc.constant("bump" as const) }),
  fc.record({
    kind: fc.constant("advance" as const),
    seconds: fc.integer({ min: 0, max: 1200 }),
  }),
);

function run(ops: readonly Op[]) {
  const sim = new Simulation(alarm, initial, new FakeClock(t0));
  ops.forEach((op, i) => {
    if (op.kind === "arm") sim.submit(arm(op.after, op.period, `i${i}`));
    else if (op.kind === "bump") sim.submit(bump(`i${i}`));
    else sim.advance(sec(op.seconds));
  });
  return sim;
}

describe("properties", () => {
  test("state equals a replay of the events", () => {
    fc.assert(fc.property(fc.array(opArb, { maxLength: 30 }), (ops) => {
      const sim = run(ops);
      expect(replay(alarm, initial, sim.events)).toEqual(sim.state);
    }));
  });

  test("seq is contiguous from 1 and time never goes backwards", () => {
    fc.assert(fc.property(fc.array(opArb, { maxLength: 30 }), (ops) => {
      const { events } = run(ops);
      events.forEach((e, i) => expect(e.seq).toBe(i + 1));
      for (let i = 1; i < events.length; i++) {
        expect(
          Temporal.Instant.compare(events[i - 1]!.at, events[i]!.at),
        ).toBeLessThanOrEqual(0);
      }
    }));
  });

  test("timers fire exactly at their scheduled instants", () => {
    fc.assert(fc.property(fc.array(opArb, { maxLength: 30 }), (ops) => {
      for (const e of run(ops).events) {
        if (e.type === "AlarmFired") {
          expect(e.at.equals(e.payload.scheduledAt)).toBe(true);
          expect(e.actor).toBe("timer");
        }
      }
    }));
  });

  test("advancing in pieces equals advancing at once", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 600 }),
      fc.option(fc.integer({ min: 30, max: 300 }), { nil: null }),
      fc.array(fc.integer({ min: 0, max: 900 }), { maxLength: 8 }),
      (after, period, steps) => {
        const pieces = new Simulation(alarm, initial, new FakeClock(t0));
        const once = new Simulation(alarm, initial, new FakeClock(t0));
        pieces.submit(arm(after, period));
        once.submit(arm(after, period));
        for (const s of steps) pieces.advance(sec(s));
        once.advance(sec(steps.reduce((a, b) => a + b, 0)));
        expect(pieces.state).toEqual(once.state);
        expect(pieces.events.map((e) => [e.type, e.at.toString()])).toEqual(
          once.events.map((e) => [e.type, e.at.toString()]),
        );
      },
    ));
  });

  test("a repeating alarm never skips or doubles a firing", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 600 }),
      fc.integer({ min: 30, max: 300 }),
      fc.integer({ min: 0, max: 3600 }),
      (after, period, total) => {
        const sim = new Simulation(alarm, initial, new FakeClock(t0));
        sim.submit(arm(after, period));
        sim.advance(sec(total));
        const expected = total < after
          ? 0
          : Math.floor((total - after) / period) + 1;
        expect(sim.state.fired).toBe(expected);
      },
    ));
  });

  test("rejected intents never change the stream", () => {
    fc.assert(fc.property(fc.array(opArb, { maxLength: 30 }), (ops) => {
      const sim = run(ops);
      const events = sim.events.length;
      const state = sim.state;
      if (state.alarmAt !== null) {
        expect(sim.submit(arm(5, null, "again")).ok).toBe(false);
        expect(sim.events).toHaveLength(events);
        expect(sim.state).toBe(state);
      }
    }));
  });
});

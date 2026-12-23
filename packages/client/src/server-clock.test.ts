import { describe, expect, test } from "vitest";
import { half } from "./runtime.ts";
import { SAMPLE_WINDOW, ServerClock } from "./server-clock.ts";
import { iso, ManualTime, seconds, T0 } from "./testing.ts";

const ms = (n: number) => Temporal.Duration.from({ milliseconds: n });

function setup() {
  const time = new ManualTime();
  return { time, clock: new ServerClock(time) };
}

/**
 * A request that takes `rtt`, answered by a server whose clock is `ahead` of
 * the device's and which stamped its answer at the midpoint.
 */
function exchange(
  time: ManualTime,
  clock: ServerClock,
  ahead: Temporal.Duration,
  rtt: Temporal.Duration,
) {
  const sent = time.mono();
  const stamp = time.wall().add(half(rtt)).add(ahead);
  time.advance(rtt);
  clock.addExchange(sent, time.mono(), stamp);
}

const within = (d: Temporal.Duration, want: Temporal.Duration, by: number) =>
  Math.abs(d.subtract(want).total({ unit: "millisecond" })) <= by;

describe("ServerClock", () => {
  test("knows nothing at first: device time, zero offset, unverified", () => {
    const { time, clock } = setup();
    expect(clock.now().equals(time.wall())).toBe(true);
    expect(clock.offset().toString()).toBe("PT0S");
    expect(clock.status()).toBe("unverified");
  });

  test("an exchange gives the offset as a Duration, taking the stamp at the midpoint", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(7), ms(200));
    expect(clock.offset()).toBeInstanceOf(Temporal.Duration);
    expect(clock.offset().toString()).toBe("PT7S");
    expect(clock.status()).toBe("verified");
  });

  test("the offset can be negative", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(-3), ms(100));
    expect(clock.offset().toString()).toBe("-PT3S");
  });

  test("of the recent samples the one with the shortest round trip wins", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(6), seconds(2));
    exchange(time, clock, seconds(7), ms(20));
    exchange(time, clock, seconds(5), ms(900));
    expect(clock.offset().toString()).toBe("PT7S");
  });

  test("only the last 8 samples count: a good sample ages out", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(7), ms(10));
    for (let i = 0; i < SAMPLE_WINDOW; i++) {
      exchange(time, clock, seconds(4), ms(300));
    }
    expect(clock.offset().toString()).toBe("PT4S");
  });

  test("changing the device clock or zone does not move the estimate", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(7), ms(10));
    const before = clock.now();
    time.advance(seconds(30));
    time.setWall(T0.subtract({ hours: 5 }));
    expect(clock.now().since(before).toString()).toBe("PT30S");
    // The offset is against the device clock, so it absorbs the change.
    expect(clock.offset().total({ unit: "hour" })).toBeGreaterThan(5);
  });

  test("a ping is corrected by half the shortest round trip", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(7), ms(40));
    time.advance(seconds(20));
    // The server stamped the ping 20 ms before it arrived.
    clock.addPing(time.mono(), time.wall().add(seconds(7)).subtract(ms(20)));
    expect(within(clock.offset(), seconds(7), 5)).toBe(true);
  });

  test("a ping follows a server whose time moved since the exchange", () => {
    const { time, clock } = setup();
    exchange(time, clock, seconds(7), ms(40));
    time.advance(seconds(20));
    // Server time ran 1 s fast over those 20 s.
    clock.addPing(time.mono(), time.wall().add(seconds(8)));
    expect(within(clock.offset(), seconds(8), 25)).toBe(true);
  });

  test("absurd round trips are ignored", () => {
    const { time, clock } = setup();
    const sent = time.mono();
    time.advance(seconds(30));
    clock.addExchange(sent, time.mono(), T0);
    expect(clock.status()).toBe("unverified");
  });

  test("a restored offset gives an estimate but stays unverified until a sample", () => {
    const { time, clock } = setup();
    clock.restore(Temporal.Duration.from("-PT0.84S"));
    expect(clock.offset().toString()).toBe("-PT0.84S");
    expect(clock.status()).toBe("unverified");
    exchange(time, clock, seconds(2), ms(10));
    expect(clock.status()).toBe("verified");
    expect(clock.offset().toString()).toBe("PT2S");
    clock.restore(seconds(99));
    expect(clock.offset().toString()).toBe("PT2S");
  });

  test("listeners hear about new samples", () => {
    const { time, clock } = setup();
    let calls = 0;
    const off = clock.onChange(() => calls++);
    exchange(time, clock, seconds(1), ms(10));
    off();
    exchange(time, clock, seconds(1), ms(10));
    expect(calls).toBe(1);
    expect(iso(clock.now())).toMatch(/Z$/);
  });
});

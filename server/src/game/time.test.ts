import { assert, assertEquals, assertThrows } from "@std/assert";
import { FakeClock, systemClock } from "@jetlag/time";
import { decodeJson, encodeJson } from "./codec.ts";
import { SimScheduler, SystemScheduler } from "./scheduler.ts";
import { createTimeSource, GuardedClock } from "./time-source.ts";

const at = (s: string) => Temporal.Instant.from(s);
const T0 = at("2026-12-23T10:00:00Z");

Deno.test("codec round-trips Temporal values without epoch numbers", () => {
  const value = {
    when: T0,
    local: T0.toZonedDateTimeISO("Europe/Zurich"),
    length: Temporal.Duration.from({ minutes: 90 }),
    list: [T0, null, "x", 3, true],
    nested: { a: { b: T0 } },
  };
  const json = encodeJson(value);
  assertEquals(
    JSON.stringify(json),
    '{"when":{"$instant":"2026-12-23T10:00:00.000Z"},' +
      '"local":{"$zoned":"2026-12-23T11:00:00+01:00[Europe/Zurich]"},' +
      '"length":{"$duration":"PT1H30M"},' +
      '"list":[{"$instant":"2026-12-23T10:00:00.000Z"},null,"x",3,true],' +
      '"nested":{"a":{"b":{"$instant":"2026-12-23T10:00:00.000Z"}}}}',
  );
  const back = decodeJson(json) as typeof value;
  assert(back.when.equals(T0));
  assert(back.local.equals(value.local));
  assertEquals(back.length.total("minutes"), 90);
  assertEquals(back.list.slice(1), [null, "x", 3, true]);
});

Deno.test("codec drops undefined fields and refuses the unrepresentable", () => {
  assertEquals(encodeJson({ a: 1, b: undefined }), { a: 1 });
  assertThrows(() => encodeJson(new Map()), TypeError);
  assertThrows(() => encodeJson(NaN), TypeError);
  assertThrows(() => encodeJson({ $instant: "x" }), TypeError);
  assertThrows(() => encodeJson(() => 1), TypeError);
});

Deno.test("sim scheduler fires timers in time order and moves the clock", async () => {
  const clock = new FakeClock(T0);
  const scheduler = new SimScheduler(clock);
  const seen: string[] = [];
  scheduler.at(T0.add({ minutes: 20 }), () => {
    seen.push(`b@${clock.now().toString()}`);
  });
  scheduler.at(T0.add({ minutes: 10 }), () => {
    seen.push(`a@${clock.now().toString()}`);
    // A timer armed by a callback still fires inside the same advance.
    scheduler.at(T0.add({ minutes: 15 }), () => {
      seen.push(`c@${clock.now().toString()}`);
    });
  });
  const cancelled = scheduler.at(T0.add({ minutes: 12 }), () => {
    seen.push("never");
  });
  cancelled();
  await scheduler.advanceTo(T0.add({ minutes: 30 }));
  assertEquals(seen, [
    "a@2026-12-23T10:10:00Z",
    "c@2026-12-23T10:15:00Z",
    "b@2026-12-23T10:20:00Z",
  ]);
  assertEquals(clock.now(), T0.add({ minutes: 30 }));
  assertEquals(scheduler.pending, 0);
});

Deno.test("system scheduler fires a due timer and honours cancel", async () => {
  const scheduler = new SystemScheduler(systemClock);
  const fired = Promise.withResolvers<void>();
  scheduler.at(
    systemClock.now().subtract({ seconds: 1 }),
    () => fired.resolve(),
  );
  await fired.promise;
  let ran = false;
  const cancel = scheduler.at(
    systemClock.now().add({ milliseconds: 20 }),
    () => {
      ran = true;
    },
  );
  cancel();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assertEquals(ran, false);
});

Deno.test("guarded clock follows the wall clock and ignores a jump", () => {
  const wall = new FakeClock(T0);
  let mono = 1000;
  const jumps: string[] = [];
  const clock = new GuardedClock(wall, () => mono, (d) => {
    jumps.push(d.toString());
  });

  // Normal running: both advance by 10 s.
  mono += 10_000;
  wall.advance(Temporal.Duration.from({ seconds: 10 }));
  assertEquals(clock.now(), T0.add({ seconds: 10 }));

  // The wall clock leaps an hour forward. The monotonic estimate wins.
  wall.advance(Temporal.Duration.from({ hours: 1 }));
  mono += 5_000;
  assertEquals(clock.now(), T0.add({ seconds: 15 }));
  mono += 5_000;
  assertEquals(clock.now(), T0.add({ seconds: 20 }));
  assertEquals(jumps.length, 1); // reported once per jump

  // The wall clock is corrected back; the guard follows it again.
  wall.set(T0.add({ seconds: 21 }));
  assertEquals(clock.now(), T0.add({ seconds: 21 }));
  mono += 1_000;
  wall.advance(Temporal.Duration.from({ seconds: 1 }));
  assertEquals(clock.now(), T0.add({ seconds: 22 }));
});

Deno.test("CLOCK=sim builds a sim time source, CLOCK=system a guarded one", () => {
  const sim = createTimeSource({ drivers: { clock: "sim" } } as never);
  assert(sim.sim !== undefined);
  assert(sim.scheduler instanceof SimScheduler);
  const system = createTimeSource({ drivers: { clock: "system" } } as never);
  assertEquals(system.sim, undefined);
  assert(system.clock instanceof GuardedClock);
  assert(system.scheduler instanceof SystemScheduler);
});

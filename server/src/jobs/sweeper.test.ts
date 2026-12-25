import { assertEquals } from "@std/assert";
import { SimTime } from "../game/time-source.ts";
import { Logger } from "../log.ts";
import { type Sweep, Sweeper } from "./sweeper.ts";

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const hours = (hours: number) => Temporal.Duration.from({ hours });

function setup(sweeps: Sweep[]) {
  const sim = new SimTime(T0);
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: sim.clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const sweeper = new Sweeper({
    clock: sim.clock,
    scheduler: sim.scheduler,
    logger,
    sweeps,
  });
  return { sim, lines, sweeper };
}

/** Lets the sweeps that were started finish their awaits. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

Deno.test("a sweep runs at start, then every interval of the injected clock", async () => {
  const ran: string[] = [];
  const { sim, sweeper } = setup([
    { name: "a", every: hours(1), run: () => (ran.push("a"), 0) },
    { name: "b", every: hours(3), run: () => (ran.push("b"), 0) },
  ]);
  sweeper.start();
  await settle();
  assertEquals(ran, ["a", "b"]);
  await sim.advance(hours(1));
  assertEquals(ran, ["a", "b", "a"]);
  await sim.advance(hours(2));
  assertEquals(ran, ["a", "b", "a", "a", "b", "a"]);
  await sweeper.stop();
});

Deno.test("logs name and count only, and nothing when no row went", async () => {
  let rows = 3;
  const { sim, lines, sweeper } = setup([
    {
      name: "security_audit",
      every: hours(1),
      run: () => {
        const n = rows;
        rows = 0;
        return n;
      },
    },
  ]);
  sweeper.start();
  await settle();
  await sim.advance(hours(1));
  assertEquals(lines.length, 1);
  assertEquals(lines[0]!.event, "retention.swept");
  assertEquals(lines[0]!.sweep, "security_audit");
  assertEquals(lines[0]!.count, 3);
  await sweeper.stop();
});

Deno.test("a failing sweep is logged by name and tried again later", async () => {
  let calls = 0;
  const { sim, lines, sweeper } = setup([
    {
      name: "client_errors",
      every: hours(1),
      run: () => {
        if (++calls === 1) throw new TypeError("secret detail");
        return 2;
      },
    },
  ]);
  sweeper.start();
  await settle();
  assertEquals(lines.map((l) => l.event), ["retention.sweep_failed"]);
  assertEquals(lines[0]!.errorName, "TypeError");
  assertEquals(JSON.stringify(lines).includes("secret detail"), false);
  await sim.advance(hours(1));
  assertEquals(calls, 2);
  assertEquals(lines.at(-1)!.event, "retention.swept");
  await sweeper.stop();
});

Deno.test("stop waits for a sweep that is running and arms nothing after it", async () => {
  let release!: () => void;
  let finished = false;
  const { sim, sweeper } = setup([
    {
      name: "slow",
      every: hours(1),
      run: async () => {
        await new Promise<void>((resolve) => release = resolve);
        finished = true;
        return 0;
      },
    },
  ]);
  sweeper.start();
  await settle();
  const stopped = sweeper.stop();
  assertEquals(finished, false);
  release();
  await stopped;
  assertEquals(finished, true);
  assertEquals(sim.scheduler.pending, 0);
});

Deno.test("no timer is left after stop, and nothing runs again", async () => {
  let calls = 0;
  const { sim, sweeper } = setup([
    { name: "a", every: hours(1), run: () => ++calls * 0 },
  ]);
  sweeper.start();
  await settle();
  assertEquals(sim.scheduler.pending, 1);
  await sweeper.stop();
  assertEquals(sim.scheduler.pending, 0);
  await sim.advance(hours(5));
  assertEquals(calls, 1);
});

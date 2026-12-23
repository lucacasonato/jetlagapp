import { assertEquals } from "@std/assert";
import {
  recordHttpDuration,
  recordTimerLateness,
  startEventLoopMonitor,
} from "./metrics.ts";

// Without `OTEL_DENO=true` there is no meter provider, so the instruments are
// no-ops. These tests check that recording never throws and that the monitor
// stops cleanly. Export itself is checked against a local OTLP receiver.

Deno.test("recording metrics without a provider is a no-op", () => {
  recordHttpDuration("unmatched", "GET", 404, 0.002);
  recordTimerLateness("rest_period_end", -0.5);
});

Deno.test("the event-loop monitor starts and stops", async () => {
  const stop = startEventLoopMonitor();
  await new Promise((resolve) => setTimeout(resolve, 250));
  stop();
  assertEquals(typeof stop, "function");
});

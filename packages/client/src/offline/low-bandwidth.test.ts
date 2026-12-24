import { describe, expect, test } from "vitest";
import { ManualTime, seconds } from "../testing.ts";
import {
  LowBandwidth,
  type LowBandwidthPolicy,
  policyFor,
} from "./low-bandwidth.ts";

const ms = (n: number) => Temporal.Duration.from({ milliseconds: n });

function rig(setting?: "auto" | "on" | "off") {
  const time = new ManualTime();
  const low = new LowBandwidth({
    local: time,
    timers: time,
    ...(setting === undefined ? {} : { setting }),
  });
  const seen: LowBandwidthPolicy[] = [];
  low.onChange((p) => seen.push(p));
  return { time, low, seen };
}

describe("low-bandwidth mode", () => {
  test("the policy says what each layer does", () => {
    const normal = policyFor(false);
    const low = policyFor(true);
    expect(normal).toMatchObject({
      low: false,
      thumbnailsOnly: false,
      videoAutoplay: true,
      deferMediaDownloads: false,
    });
    expect(low).toMatchObject({
      low: true,
      thumbnailsOnly: true,
      videoAutoplay: false,
      deferMediaDownloads: true,
    });
    expect(low.locationWindow.total({ unit: "second" })).toBe(15);
    expect(normal.locationWindow.total({ unit: "second" })).toBe(1);
  });

  test("the user toggle wins over measurements", () => {
    const { low, seen } = rig("on");
    expect(low.policy().low).toBe(true);
    low.set("off");
    expect(low.policy().low).toBe(false);
    low.set("auto");
    expect(low.policy().low).toBe(false);
    expect(seen.map((p) => p.low)).toEqual([false]);
  });

  test("a round trip over 1.5 s for 30 s turns it on, and good ones for 30 s turn it off", () => {
    const { time, low, seen } = rig();
    low.recordRoundTrip(ms(2000));
    time.advance(seconds(29));
    expect(low.policy().low).toBe(false);
    low.recordRoundTrip(ms(1800));
    time.advance(seconds(2));
    expect(low.policy().low).toBe(true);

    low.recordRoundTrip(ms(200));
    time.advance(seconds(29));
    expect(low.policy().low).toBe(true);
    time.advance(seconds(2));
    expect(low.policy().low).toBe(false);
    expect(seen.map((p) => p.low)).toEqual([true, false]);
  });

  test("a good measurement in between resets the slow run", () => {
    const { time, low } = rig();
    low.recordRoundTrip(ms(2000));
    time.advance(seconds(20));
    low.recordRoundTrip(ms(100));
    time.advance(seconds(20));
    low.recordRoundTrip(ms(2000));
    time.advance(seconds(20));
    expect(low.policy().low).toBe(false);
    time.advance(seconds(11));
    expect(low.policy().low).toBe(true);
  });

  test("throughput under 50 kbit/s counts; short or tiny transfers say nothing", () => {
    const { time, low } = rig();
    // 20 kB in 10 s is 16 kbit/s.
    low.recordTransfer(20_000, seconds(10));
    time.advance(seconds(31));
    expect(low.policy().low).toBe(true);
    low.recordTransfer(100, ms(900));
    low.recordTransfer(2_000, seconds(30));
    time.advance(seconds(60));
    expect(low.policy().low).toBe(true);
    // 1 MB in 2 s is 4 Mbit/s.
    low.recordTransfer(1_000_000, seconds(2));
    time.advance(seconds(31));
    expect(low.policy().low).toBe(false);
  });
});

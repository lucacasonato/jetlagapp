import { expect, test } from "vitest";
import { dstTransitionDays, fixtureClock, loadSmallMap } from "./index.ts";

test("the small map loads through the bundle reader", async () => {
  const map = await loadSmallMap();
  expect(map.preset).toBe("small");
  expect(map.index.stations.count).toBe(80);
  expect(map.index.primaryTimeZone).toBe("Europe/Zurich");
  expect(map.bundle.mapVersionId).toBe(map.manifest.mapVersionId);
  expect(map.index.lines.length).toBeGreaterThan(0);
});

test("the map is cached and the same on every load", async () => {
  expect(await loadSmallMap()).toBe(await loadSmallMap());
});

test("the clock starts at the fixture epoch and only moves by hand", () => {
  const clock = fixtureClock();
  expect(clock.now().toString()).toBe("2026-06-13T07:00:00Z");
  expect(clock.now().toString()).toBe("2026-06-13T07:00:00Z");
  clock.advance(Temporal.Duration.from("PT5M"));
  expect(clock.now().toString()).toBe("2026-06-13T07:05:00Z");
});

test("DST presets are on the transition days", () => {
  const { springForward, fallBack } = dstTransitionDays();
  expect(springForward.offset).toBe("+02:00");
  expect(springForward.subtract({ days: 1 }).offset).toBe("+01:00");
  expect(fallBack.offset).toBe("+01:00");
  expect(fallBack.subtract({ days: 1 }).offset).toBe("+02:00");
});

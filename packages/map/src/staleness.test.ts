import { beforeAll, expect, test } from "vitest";
import { loadTemporal } from "@jetlag/time";
import {
  ageMinutes,
  defaultThresholds,
  fixAge,
  stalenessTier,
} from "./staleness.ts";

beforeAll(async () => {
  await loadTemporal();
});

const at = (s: string) => Temporal.Instant.from(s);
const now = () => at("2026-12-24T12:10:00Z");
const ago = (seconds: number) => now().subtract({ seconds });

test("tiers follow the thresholds", () => {
  expect(stalenessTier(ago(0), now())).toBe("fresh");
  expect(stalenessTier(ago(30), now())).toBe("fresh");
  expect(stalenessTier(ago(31), now())).toBe("aging");
  expect(stalenessTier(ago(60), now())).toBe("aging");
  expect(stalenessTier(ago(61), now())).toBe("stale");
  expect(stalenessTier(ago(180), now())).toBe("stale");
  expect(stalenessTier(ago(181), now())).toBe("lost");
});

test("custom thresholds replace the defaults", () => {
  const thresholds = {
    ...defaultThresholds(),
    lostAfter: Temporal.Duration.from({ minutes: 10 }),
  };
  expect(stalenessTier(ago(400), now(), thresholds)).toBe("stale");
  expect(stalenessTier(ago(601), now(), thresholds)).toBe("lost");
});

test("a fix from the future counts as fresh", () => {
  const future = now().add({ seconds: 5 });
  expect(fixAge(future, now()).total({ unit: "second" })).toBe(0);
  expect(stalenessTier(future, now())).toBe("fresh");
});

test("the age chip counts whole minutes, at least one", () => {
  expect(ageMinutes(ago(35), now())).toBe(1);
  expect(ageMinutes(ago(119), now())).toBe(1);
  expect(ageMinutes(ago(125), now())).toBe(2);
});

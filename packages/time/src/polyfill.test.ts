import { expect, test } from "vitest";
import { loadTemporal } from "./polyfill.ts";

test("a global Temporal exists after the setup file ran", () => {
  expect(typeof Temporal.Instant.from).toBe("function");
});

test("loadTemporal reports where Temporal came from", async () => {
  const env = (globalThis as {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env;
  const forced = env?.["JETLAG_FORCE_TEMPORAL_POLYFILL"] === "1";
  const source = await loadTemporal();
  if (forced) expect(source).toBe("polyfill");
  else expect(["native", "polyfill"]).toContain(source);
});

test("loadTemporal can install the polyfill over a native Temporal", async () => {
  const original = (globalThis as { Temporal?: unknown }).Temporal;
  try {
    expect(await loadTemporal({ force: true })).toBe("polyfill");
    const i = Temporal.Instant.from("2026-12-22T18:11:00.123Z");
    expect(i.toString({ fractionalSecondDigits: 3 })).toBe(
      "2026-12-22T18:11:00.123Z",
    );
    expect(
      Temporal.Duration.from("PT90M").round({ largestUnit: "hour" }).toString(),
    ).toBe("PT1H30M");
  } finally {
    Object.defineProperty(globalThis, "Temporal", {
      value: original,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
});

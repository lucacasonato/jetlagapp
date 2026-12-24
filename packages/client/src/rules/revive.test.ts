import { describe, expect, test } from "vitest";
import { reviveString, reviveWire } from "./revive.ts";

describe("reviveString", () => {
  test("reads the three wire shapes", () => {
    const at = reviveString("2026-12-22T18:11:00.123Z");
    expect(at).toBeInstanceOf(Temporal.Instant);
    expect(at?.toString()).toBe("2026-12-22T18:11:00.123Z");
    const zoned = reviveString("2026-12-23T09:00:00+01:00[Europe/Zurich]");
    expect(zoned).toBeInstanceOf(Temporal.ZonedDateTime);
    const d = reviveString("PT2H10M") as Temporal.Duration;
    expect(d.hours).toBe(2);
    expect(d.minutes).toBe(10);
    expect((reviveString("-PT0.5S") as Temporal.Duration).sign).toBe(-1);
  });

  test("leaves other strings alone", () => {
    for (
      const text of [
        "PT",
        "P1D",
        "PT5M and more",
        "hello",
        "2026-12-22",
        "2026-12-22T18:11:00+01:00",
        "station-central",
        "",
      ]
    ) {
      expect(reviveString(text), text).toBeUndefined();
    }
  });
});

describe("reviveWire", () => {
  test("revives nested values and keeps the rest", () => {
    const out = reviveWire({
      at: "2026-12-22T18:11:00.000Z",
      list: ["PT5M", "text", 3, null, true],
      deep: { name: "PT5M?", wait: "PT1H" },
    }) as {
      at: Temporal.Instant;
      list: unknown[];
      deep: { name: string; wait: Temporal.Duration };
    };
    expect(out.at).toBeInstanceOf(Temporal.Instant);
    expect(out.list[0]).toBeInstanceOf(Temporal.Duration);
    expect(out.list.slice(1)).toEqual(["text", 3, null, true]);
    expect(out.deep.name).toBe("PT5M?");
    expect(out.deep.wait.hours).toBe(1);
  });
});

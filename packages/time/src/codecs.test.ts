import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  isTimeZoneId,
  zDuration,
  zInstant,
  zPlainTime,
  zSignedDuration,
  zTimeZone,
  zZoned,
} from "./codecs.ts";
import {
  durationArb,
  instantArb,
  plainTimeArb,
  zonedArb,
} from "./arbitraries.ts";

function issueCodes(
  r: { success: boolean; error?: { issues: { message: string }[] } },
): string[] {
  return r.success ? [] : (r.error?.issues.map((i) => i.message) ?? []);
}

describe("zInstant", () => {
  test("decodes and encodes the canonical form", () => {
    const i = zInstant.decode("2026-12-22T18:11:00.123Z");
    expect(i.toString()).toBe("2026-12-22T18:11:00.123Z");
    expect(zInstant.encode(i)).toBe("2026-12-22T18:11:00.123Z");
  });

  test("always writes three fractional digits", () => {
    const i = Temporal.Instant.from("2026-12-22T18:11:00Z");
    expect(zInstant.encode(i)).toBe("2026-12-22T18:11:00.000Z");
  });

  test.each([
    "2026-12-22T18:11:00Z",
    "2026-12-22T18:11:00.1Z",
    "2026-12-22T18:11:00.123456Z",
    "2026-12-22T18:11:00.123+01:00",
    "2026-12-22T18:11:00.123",
    "2026-02-30T18:11:00.123Z",
    "1766427060123",
    "",
  ])("rejects %j", (s) => {
    expect(zInstant.safeDecode(s).success).toBe(false);
  });

  test("property: round trip", () => {
    fc.assert(fc.property(instantArb, (i) => {
      const s = zInstant.encode(i);
      expect(s).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(zInstant.decode(s).equals(i)).toBe(true);
    }));
  });

  test("property: string order is time order", () => {
    fc.assert(fc.property(instantArb, instantArb, (a, b) => {
      const sa = zInstant.encode(a);
      const sb = zInstant.encode(b);
      expect(Math.sign(Temporal.Instant.compare(a, b))).toBe(
        sa < sb ? -1 : sa > sb ? 1 : 0,
      );
    }));
  });
});

describe("zDuration", () => {
  test("decodes and encodes", () => {
    expect(zDuration.encode(zDuration.decode("PT5M"))).toBe("PT5M");
    expect(zDuration.encode(zDuration.decode("PT0.5S"))).toBe("PT0.5S");
    expect(zDuration.encode(zDuration.decode("PT0S"))).toBe("PT0S");
  });

  test("balances to hours", () => {
    expect(zDuration.encode(zDuration.decode("PT90M"))).toBe("PT1H30M");
    expect(zDuration.encode(zDuration.decode("PT130M"))).toBe("PT2H10M");
    expect(zDuration.encode(zDuration.decode("PT3600S"))).toBe("PT1H");
    expect(zDuration.encode(Temporal.Duration.from({ hours: 30 }))).toBe(
      "PT30H",
    );
  });

  test.each(["P1D", "P1W", "P1M", "P1Y", "P1DT1H", "PT1H1D"])(
    "rejects calendar units: %s",
    (s) => {
      const r = zDuration.safeDecode(s);
      expect(r.success).toBe(false);
    },
  );

  test("calendar units get a code", () => {
    expect(issueCodes(zDuration.safeDecode("P1D"))).toContain(
      "time.duration_calendar_unit",
    );
  });

  test.each(["", "5M", "PT", "-PT5M", "PT-5M", "5 minutes"])(
    "rejects malformed %j",
    (s) => {
      expect(zDuration.safeDecode(s).success).toBe(false);
    },
  );

  test("refuses to encode a duration with a calendar unit", () => {
    expect(() => zDuration.encode(Temporal.Duration.from({ days: 1 })))
      .toThrow();
  });

  test("property: round trip, never a calendar unit", () => {
    fc.assert(fc.property(durationArb, (d) => {
      const s = zDuration.encode(d);
      expect(s).not.toMatch(/[YWD]/);
      expect(s.includes("M") && !s.includes("T")).toBe(false);
      expect(Temporal.Duration.compare(zDuration.decode(s), d)).toBe(0);
      expect(zDuration.encode(zDuration.decode(s))).toBe(s);
    }));
  });
});

describe("zSignedDuration", () => {
  test("round trips positive and negative offsets", () => {
    expect(zSignedDuration.encode(zSignedDuration.decode("-PT0.84S"))).toBe(
      "-PT0.84S",
    );
    expect(zSignedDuration.encode(zSignedDuration.decode("PT1.2S"))).toBe(
      "PT1.2S",
    );
  });

  test("rejects the PT-0.84S spelling and calendar units", () => {
    expect(zSignedDuration.safeDecode("PT-0.84S").success).toBe(false);
    expect(zSignedDuration.safeDecode("P1D").success).toBe(false);
  });
});

describe("zZoned", () => {
  const sample = "2026-12-23T09:00:00+01:00[Europe/Zurich]";

  test("decodes and encodes RFC 9557", () => {
    const z = zZoned.decode(sample);
    expect(z.timeZoneId).toBe("Europe/Zurich");
    expect(z.hour).toBe(9);
    expect(zZoned.encode(z)).toBe(sample);
  });

  test("a mismatched offset is time.offset_mismatch", () => {
    const r = zZoned.safeDecode("2026-12-23T09:00:00+02:00[Europe/Zurich]");
    expect(r.success).toBe(false);
    expect(issueCodes(r)).toContain("time.offset_mismatch");
  });

  test.each([
    "2026-12-23T09:00:00[Europe/Zurich]",
    "2026-12-23T09:00:00+01:00",
    "2026-12-23T09:00:00+01:00[Not/AZone]",
    "2026-12-23T09:00:00+01:00[Europe/Zurich][u-ca=hebrew]",
    "2026-12-23T09:00:00+01:00[+01:00]",
    "2026-12-23T09:00:00Z",
    "",
  ])("rejects %j", (s) => {
    expect(zZoned.safeDecode(s).success).toBe(false);
  });

  test("property: round trip across zones", () => {
    fc.assert(fc.property(zonedArb, (z) => {
      const s = zZoned.encode(z);
      const back = zZoned.decode(s);
      expect(back.equals(z)).toBe(true);
      expect(zZoned.encode(back)).toBe(s);
    }));
  });

  test("a DST gap resolves forward ('compatible')", () => {
    // 2026-03-29 02:30 does not exist in Zurich.
    const z = Temporal.PlainDateTime.from("2026-03-29T02:30")
      .toZonedDateTime("Europe/Zurich", { disambiguation: "compatible" });
    expect(z.hour).toBe(3);
    expect(zZoned.decode(zZoned.encode(z)).equals(z)).toBe(true);
  });
});

describe("zPlainTime", () => {
  test("accepts HH:MM and HH:MM:SS", () => {
    expect(zPlainTime.encode(zPlainTime.decode("22:00"))).toBe("22:00");
    expect(zPlainTime.encode(zPlainTime.decode("22:00:00"))).toBe("22:00");
    expect(zPlainTime.encode(zPlainTime.decode("22:00:05"))).toBe("22:00:05");
  });

  test.each(["24:00", "9:00", "22:60", "22:00:00.5", "22", ""])(
    "rejects %j",
    (s) => {
      expect(zPlainTime.safeDecode(s).success).toBe(false);
    },
  );

  test("property: round trip", () => {
    fc.assert(fc.property(plainTimeArb, (t) => {
      expect(zPlainTime.decode(zPlainTime.encode(t)).equals(t)).toBe(true);
    }));
  });
});

describe("zTimeZone", () => {
  test.each(["Europe/Zurich", "UTC", "America/Argentina/Buenos_Aires"])(
    "accepts %s",
    (id) => {
      expect(zTimeZone.safeParse(id).success).toBe(true);
      expect(isTimeZoneId(id)).toBe(true);
    },
  );

  test.each(["", "+01:00", "Not/AZone", "Europe/", "Europe Zurich", "../x"])(
    "rejects %j",
    (id) => {
      expect(zTimeZone.safeParse(id).success).toBe(false);
    },
  );

  test("rejects non-strings", () => {
    expect(zTimeZone.safeParse(1).success).toBe(false);
  });
});

// Test cases for the sample catalog: arguments per message, run in several
// contexts (locale, units, time zones, bidi isolation). Shared by the Deno
// and Vitest suites. Built by a function because Temporal is only available
// after the setup (or polyfill) ran.

import type { FormatContext } from "@jetlag/i18n";
import type { PairedLength } from "@jetlag/rules";
import type { TimeZoneId } from "@jetlag/time";

export interface GoldenCase {
  /** Unique, stable id: `key#n@context`. */
  readonly id: string;
  readonly key: string;
  readonly args: Record<string, unknown>;
  readonly ctx: FormatContext;
}

/**
 * Messages whose output doesn't depend on locale data for dates, durations,
 * units or number formats, so it is stable across ICU/CLDR versions. Only
 * these are compared with `golden.json`; every case is compared with the
 * reference runtime run in the same process.
 */
export const INTL_DATA_FREE: ReadonlySet<string> = new Set([
  "test.plain",
  "test.escapes",
  "test.answer",
  "test.count",
  "test.count.exact",
  "test.ordinal",
  "test.multi",
  "test.summary",
  "test.markup",
  "test.missing",
  "test.local",
]);

const zone = (id: string) => id as TimeZoneId;

export const CONTEXTS: Readonly<Record<string, FormatContext>> = {
  "en": {
    locale: "en",
    units: "imperial",
    timeZone: zone("Europe/Zurich"),
    deviceTimeZone: zone("America/Los_Angeles"),
  },
  "en-metric": {
    locale: "en",
    units: "metric",
    timeZone: zone("America/New_York"),
    deviceTimeZone: zone("Europe/Zurich"),
  },
  "de": {
    locale: "de",
    units: "metric",
    timeZone: zone("Europe/Zurich"),
    deviceTimeZone: zone("Asia/Tokyo"),
  },
  "ar": {
    locale: "ar",
    units: "metric",
    timeZone: zone("Asia/Dubai"),
    deviceTimeZone: zone("Europe/Zurich"),
  },
  "ar-XB": {
    locale: "ar-XB",
    units: "imperial",
    timeZone: zone("Asia/Dubai"),
    deviceTimeZone: zone("Europe/Zurich"),
  },
  "en-US-nogame": {
    locale: "en-US",
    deviceTimeZone: zone("Pacific/Auckland"),
  },
  "en-nobidi": {
    locale: "en",
    units: "metric",
    timeZone: zone("Europe/Zurich"),
    deviceTimeZone: zone("America/Los_Angeles"),
    bidiIsolation: "none",
  },
};

const paired = (
  imperial: PairedLength["imperial"],
  metric: PairedLength["metric"],
): PairedLength => ({ imperial, metric });

function argSets(): Record<string, Record<string, unknown>[]> {
  const durations = [
    "PT0S",
    "PT0.4S",
    "PT59.5S",
    "PT5M",
    "PT1H5M3.5S",
    "PT90M",
    "PT25H",
    "-PT2M30S",
  ].map((s) => Temporal.Duration.from(s));
  const dur = durations.map((d) => ({ d }));

  const distances: PairedLength[] = [
    paired({ unit: "mi", value: 0.25 }, { unit: "m", value: 500 }),
    paired({ unit: "mi", value: 0.5 }, { unit: "km", value: 1 }),
    paired({ unit: "mi", value: 1 }, { unit: "km", value: 1.6 }),
    paired({ unit: "mi", value: 5 }, { unit: "km", value: 8 }),
    paired({ unit: "mi", value: 1.75 }, { unit: "km", value: 2.4 }),
    paired({ unit: "ft", value: 150 }, { unit: "m", value: 50 }),
  ];
  const distance = [
    ...distances.map((distance) => ({ distance })),
    { distance: { unit: "mi", value: 0.5 } },
    { distance: { metres: 3200 } },
  ];
  const d = distance.map(({ distance }) => ({ d: distance }));

  const speed = [
    {
      speed: {
        imperial: { unit: "mph", value: 155 },
        metric: { unit: "km/h", value: 250 },
      },
    },
    {
      speed: {
        imperial: { unit: "mph", value: 124 },
        metric: { unit: "km/h", value: 200 },
      },
    },
    {
      speed: {
        imperial: { unit: "mph", value: 1 },
        metric: { unit: "km/h", value: 1.5 },
      },
    },
  ];

  const instants = [
    "2026-03-29T00:59:59Z",
    "2026-03-29T01:00:00Z",
    "2026-10-25T00:59:59Z",
    "2026-10-25T01:00:00Z",
    "2026-12-23T23:30:00Z",
  ].map((s) => Temporal.Instant.from(s));
  const moments: unknown[] = [
    ...instants,
    Temporal.ZonedDateTime.from("2026-12-23T09:00:00+01:00[Europe/Zurich]"),
    Temporal.PlainTime.from("09:05"),
  ];
  const counts = [0, 1, 2, 5, 21, 100, 1.5, 1000000];

  return {
    "test.plain": [{}],
    "test.escapes": [{}],
    "test.answer": [
      { answer: "yes" },
      { answer: "Zürich <b>" },
      { answer: "مرحبا" },
      {},
    ],
    "test.unannotated": [
      { a: 1, b: "x" },
      { a: 2.5, b: "y" },
      { a: 12345678, b: "" },
      { a: 5n, b: "z" },
    ],
    "test.literals": [{}],
    "test.deadline": durations.map((remaining) => ({ remaining })),
    "test.duration.long": dur,
    "test.duration.short": dur,
    "test.duration.digital": dur,
    "test.duration.minutes": dur,
    "test.cost": distance,
    "test.distance.value": d,
    "test.distance.long": d,
    "test.distance.away": [0, 85, 160.9, 161, 850, 999.6, 1000, 3200, 42195]
      .map((metres) => ({ d: { metres } })),
    "test.speed": speed,
    "test.speed.long": speed,
    "test.count": counts.map((count) => ({ count })),
    "test.count.exact": counts.map((count) => ({ count })),
    "test.ordinal": [1, 2, 3, 4, 11, 21, 22, 23, 101].map((n) => ({ n })),
    "test.multi": [1, 2, 5].flatMap((n) =>
      ["hider", "seeker", "other"].map((role) => ({ n, role }))
    ),
    "test.percent": [0.256, 0, 1, 1.5, -0.1].map((ratio) => ({ ratio })),
    "test.number.digits": [
      { x: 1234.5678, digits: 2 },
      { x: 0.5, digits: 0 },
      { x: 12345678.9, digits: 3 },
    ],
    "test.local": [0, 1, 41].map((n) => ({ n })),
    "test.local.number": [0.5, 0.123].map((ratio) => ({ ratio })),
    "test.starts": moments.map((start) => ({ start })),
    "test.starts.default": moments.map((at) => ({ at })),
    "test.starts.time": moments.map((at) => ({ at })),
    "test.starts.full": moments.slice(0, 6).map((at) => ({ at })),
    "test.summary": ["yes", "no", "maybe"].map((answer) => ({ answer })),
    "test.markup": [
      { name: "Ben", url: "/rules" },
      { name: "<i>x</i>", url: "https://example.com/?a=1&b=2" },
    ],
    "test.mixed": [
      {
        left: durations[4],
        radius: distances[0],
        since: instants[1],
      },
      {
        left: durations[3],
        radius: distances[3],
        since: Temporal.PlainTime.from("23:59"),
      },
    ],
    "test.missing": [{}, { nope: 3, nada: "x" }],
  };
}

/** Every (message, arguments, context) combination. */
export function goldenCases(): GoldenCase[] {
  const cases: GoldenCase[] = [];
  for (const [key, sets] of Object.entries(argSets())) {
    sets.forEach((args, n) => {
      for (const [name, ctx] of Object.entries(CONTEXTS)) {
        cases.push({ id: `${key}#${n}@${name}`, key, args, ctx });
      }
    });
  }
  return cases;
}

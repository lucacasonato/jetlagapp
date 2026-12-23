// SPK-S7: one deterministic workload that runs unchanged on Deno, iOS
// WKWebView and Android WebView. It produces lines of text per area and a
// SHA-256 digest of each area, so runtimes can be compared by digest first and
// by line when a digest differs.
//
//   rules     every fixture game state, built by replaying intents through the
//             real play machine; the events and final state are hashed
//   temporal  zone transitions, arithmetic and `toLocaleString` probes
//   i18n      every golden case of the sample catalog, formatted by the
//             compiled messages and by the `messageformat` reference runtime
//
// Temporal is loaded first (native when present, the polyfill otherwise, or
// the polyfill forced), then everything else is imported. Several packages
// build Temporal values at import time, so nothing that needs it is imported
// statically.

import { loadTemporal } from "../../../packages/time/src/polyfill.ts";
import { sha256 } from "./sha256.ts";

export interface Area {
  /** One line per item, `id<TAB>value`. Sorted by id. */
  readonly lines: readonly string[];
  readonly digest: string;
}

export interface Report {
  readonly env: Readonly<Record<string, string>>;
  readonly temporal: Area;
  /** `toLocaleString` probes: depend on the engine's ICU/CLDR data. */
  readonly temporalLocale: Area;
  readonly rules: Area;
  readonly i18nCompiled: Area;
  readonly i18nReference: Area;
  /** Compiled output of the messages that don't depend on locale data. */
  readonly i18nDataFree: Area;
  /** `true` when compiled output equalled reference output in this runtime. */
  readonly compiledEqualsReference: boolean;
  readonly mismatchedWithReference: readonly string[];
  /**
   * Digest over the areas that must be identical on every runtime: rules,
   * Temporal arithmetic and zone data, and messages without locale data.
   */
  readonly portableDigest: string;
  /** Digest over every area, including those that depend on ICU/CLDR data. */
  readonly digest: string;
}

function area(entries: Iterable<readonly [string, string]>): Area {
  const lines = Array.from(
    entries,
    ([id, value]) => `${id}\t${value.replace(/\n/g, "\\n")}`,
  );
  return { lines, digest: sha256(lines.join("\n")) };
}

function json(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === "bigint") return `${v}n`;
    if (v instanceof Map) return { map: Array.from(v) };
    if (v instanceof Set) return { set: Array.from(v) };
    if (v === undefined) return null;
    return v;
  });
}

function errorText(error: unknown): string {
  return `!ERR ${error instanceof Error ? error.name : "thrown"}`;
}

function guard(fn: () => string): string {
  try {
    return fn();
  } catch (error) {
    return errorText(error);
  }
}

// ---------------------------------------------------------------------------
// Rules

async function rulesArea(): Promise<Area> {
  const { ALL_GAME_STATES, gameState } = await import(
    "../../../packages/fixtures/src/games.ts"
  );
  const entries: [string, string][] = [];
  for (const name of Object.keys(ALL_GAME_STATES).sort()) {
    entries.push([
      name,
      guard(() => {
        const g = gameState(name as keyof typeof ALL_GAME_STATES);
        const events = json(g.events);
        const state = json(g.state);
        return `events=${g.events.length} now=${g.now.toString()} ` +
          `eventsHash=${sha256(events).slice(0, 16)} ` +
          `stateHash=${sha256(state).slice(0, 16)}`;
      }),
    ]);
  }
  return area(entries);
}

// ---------------------------------------------------------------------------
// Temporal and tz data

const ZONES = [
  "Europe/Zurich",
  "America/Los_Angeles",
  "America/New_York",
  "Asia/Tokyo",
  "Asia/Dubai",
  "Pacific/Auckland",
  "Australia/Lord_Howe",
  "Asia/Kolkata",
];

function temporalAreas(): { core: Area; locale: Area } {
  const entries: [string, string][] = [];
  const start = Temporal.Instant.from("2026-01-01T00:00:00Z");
  for (const zone of ZONES) {
    entries.push([
      `transitions:${zone}`,
      guard(() => {
        const out: string[] = [];
        let zdt = start.toZonedDateTimeISO(zone);
        for (let i = 0; i < 6; i++) {
          const next = zdt.getTimeZoneTransition("next");
          if (next === null) break;
          out.push(`${next.toInstant().toString()}${next.offset}`);
          zdt = next;
        }
        return out.join(" ");
      }),
    ]);
    entries.push([
      `arith:${zone}`,
      guard(() => {
        const z = Temporal.ZonedDateTime.from(
          `2026-03-28T02:30:00[${zone}]`,
        );
        const day = z.add({ days: 1 });
        const hour = z.add({ hours: 24 });
        const since = day.since(z, { largestUnit: "hours" });
        const rounded = z.round({ smallestUnit: "hour", roundingMode: "ceil" });
        return [
          z.toString(),
          day.toString(),
          hour.toString(),
          since.toString(),
          rounded.toString(),
          z.startOfDay().toString(),
          String(z.hoursInDay),
        ].join(" ");
      }),
    ]);
  }
  const instant = Temporal.Instant.from("2026-10-25T00:59:59.123Z");
  for (const locale of ["en", "de", "ar", "ja", "en-US", "de-CH"]) {
    for (const zone of ["Europe/Zurich", "America/Los_Angeles", "Asia/Dubai"]) {
      entries.push([
        `locale:${locale}:${zone}`,
        guard(() =>
          [
            instant.toZonedDateTimeISO(zone).toLocaleString(locale, {
              dateStyle: "full",
              timeStyle: "long",
            }),
            instant.toZonedDateTimeISO(zone).toLocaleString(locale, {
              weekday: "short",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
            }),
            instant.toLocaleString(locale, {
              timeZone: zone,
              dateStyle: "medium",
              timeStyle: "short",
            }),
          ].join(" | ")
        ),
      ]);
    }
  }
  entries.push([
    "duration:round",
    guard(() =>
      [
        Temporal.Duration.from("PT90M").round({ largestUnit: "hour" }),
        Temporal.Duration.from("PT25H").round({ largestUnit: "hour" }),
        Temporal.Duration.from("PT59.5S").round({ smallestUnit: "second" }),
        Temporal.Duration.from("-PT2M30S").abs(),
      ].map((d) => d.toString()).join(" ")
    ),
  ]);
  return {
    core: area(entries.filter(([id]) => !id.startsWith("locale:"))),
    locale: area(entries.filter(([id]) => id.startsWith("locale:"))),
  };
}

// ---------------------------------------------------------------------------
// i18n

type Message = (args: unknown, ctx: unknown) => string;

async function i18nAreas(): Promise<{
  compiled: Area;
  reference: Area;
  dataFree: Area;
  mismatched: string[];
}> {
  const [
    { goldenCases, INTL_DATA_FREE },
    compiledModule,
    { formatReference },
    catalog,
  ] = await Promise.all([
    import("../../../tools/i18n/fixtures/cases.ts"),
    import("../../../tools/i18n/fixtures/sample.generated.ts"),
    import("../../../packages/i18n/src/reference.ts"),
    import("../../../tools/i18n/fixtures/sample.en.json", {
      with: { type: "json" },
    }),
  ]);
  const messages = compiledModule as unknown as Record<string, Message>;
  const sources = catalog.default as Record<string, string>;
  const compiled: [string, string][] = [];
  const reference: [string, string][] = [];
  const dataFree: [string, string][] = [];
  const mismatched: string[] = [];
  for (const { id, key, args, ctx } of goldenCases()) {
    const exportName = key.replace(/[^A-Za-z0-9_$]/g, "_");
    const c = guard(() => messages[exportName]!(args, ctx));
    const r = guard(() => formatReference(sources[key]!, args, ctx));
    compiled.push([id, c]);
    reference.push([id, r]);
    if (INTL_DATA_FREE.has(key)) dataFree.push([id, c]);
    if (c !== r) mismatched.push(id);
  }
  compiled.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  reference.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    compiled: area(compiled),
    reference: area(reference),
    dataFree: area(dataFree.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    mismatched,
  };
}

// ---------------------------------------------------------------------------

type IntlWithDuration = typeof Intl & { DurationFormat?: unknown };

/** What the runtime says about itself. Not part of the digest. */
function environment(
  source: string,
  hadNative: boolean,
): Record<string, string> {
  const dtf = new Intl.DateTimeFormat().resolvedOptions();
  return {
    temporal: source,
    nativeTemporalPresent: String(hadNative),
    "Intl.DurationFormat": String(
      typeof (Intl as IntlWithDuration).DurationFormat === "function",
    ),
    "Intl.Locale.getTextInfo": String(
      typeof (new Intl.Locale("ar") as { getTextInfo?: unknown })
        .getTextInfo === "function",
    ),
    timeZoneCount: String(
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
        .supportedValuesOf?.("timeZone").length ?? -1,
    ),
    defaultLocale: dtf.locale,
    // Locale data samples: they show an ICU/CLDR difference even when the
    // workload happens to avoid it.
    sampleNumberAr: new Intl.NumberFormat("ar").format(1234.5),
    sampleNumberDeCH: new Intl.NumberFormat("de-CH").format(1234567.891),
    samplePluralAr: [0, 1, 2, 3, 11, 100].map((n) =>
      new Intl.PluralRules("ar").select(n)
    ).join(","),
    sampleUnit: new Intl.NumberFormat("de", {
      style: "unit",
      unit: "kilometer-per-hour",
      unitDisplay: "long",
    }).format(1.5),
    sampleListDe: new Intl.ListFormat("de", { type: "conjunction" }).format([
      "a",
      "b",
      "c",
    ]),
  };
}

export async function runWorkload(
  options: { forcePolyfill?: boolean } = {},
): Promise<Report> {
  const hadNative = "Temporal" in globalThis;
  const source = await loadTemporal({ force: options.forcePolyfill === true });
  const rules = await rulesArea();
  const temporal = temporalAreas();
  const i18n = await i18nAreas();
  return {
    env: environment(source, hadNative),
    temporal: temporal.core,
    temporalLocale: temporal.locale,
    rules,
    i18nCompiled: i18n.compiled,
    i18nReference: i18n.reference,
    i18nDataFree: i18n.dataFree,
    compiledEqualsReference: i18n.mismatched.length === 0,
    mismatchedWithReference: i18n.mismatched,
    portableDigest: sha256(
      [rules, temporal.core, i18n.dataFree].map((a) => a.digest).join("\n"),
    ),
    digest: sha256(
      [
        rules,
        temporal.core,
        temporal.locale,
        i18n.compiled,
        i18n.reference,
        i18n.dataFree,
      ].map((a) => a.digest).join("\n"),
    ),
  };
}

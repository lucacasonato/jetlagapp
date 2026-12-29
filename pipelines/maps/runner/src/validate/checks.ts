// The checks behind the validation codes (02 §1.11), in the order of the
// registry. Each reads the build's outputs, never the draft.
import {
  deltaDecode,
  e6ToDeg,
  type ValidationCode,
  type ValidationEntry,
} from "@jetlag/geo/format";
import { QUESTIONS } from "@jetlag/rules";
import { distanceM } from "../transit/geo.ts";
import { layerVerdicts, QUESTION_LAYERS } from "./availability.ts";
import { deckRecommendations } from "./deck.ts";
import type { BundleBody } from "./facts.ts";
import { entry, type ValidationCheck } from "./types.ts";

/** Stations with the same curated name this close are probably one (no case folding). */
const UNMERGED_M = 300;
/** Opening hours matter for these categories (Curious Explorer, Post Office). */
const HOURS_CATEGORIES = ["museum", "post_office"] as const;
const STALE_FEED_DAYS = 90;
/** A game level that covers less of the land inside the border has gaps (02 §1.11). */
const MIN_COVERAGE_PCT = 90;

const stationsOf = (b: BundleBody) => {
  const lon = deltaDecode(b.stations.lonE6).map(e6ToDeg);
  const lat = deltaDecode(b.stations.latE6).map(e6ToDeg);
  return b.stations.id.map((id, i) => ({
    id,
    name: b.strings[b.stations.name[i]!]!,
    tz: b.strings[b.stations.tz[i]!]!,
    lon: lon[i]!,
    lat: lat[i]!,
  }));
};

const stationChecks: ValidationCheck = {
  codes: ["NO_STATIONS"],
  run: ({ bundle }) =>
    bundle.stations.id.length === 0 ? [entry("NO_STATIONS")] : [],
};

const borderCheck: ValidationCheck = {
  codes: ["BORDER_INVALID"],
  // The shapes join to nothing (only cut-outs, or rings with under 3 points).
  run: ({ borderInvalid }) =>
    borderInvalid === true
      ? [entry("BORDER_INVALID", { reason: "empty" })]
      : [],
};

const placementCheck: ValidationCheck = {
  codes: ["STATION_OUTSIDE_BORDER", "STATION_IN_EXCLUSION"],
  run: ({ transit }) => {
    const out: ValidationEntry[] = [];
    // Counted after the drawn border: stations beyond the box never reach here.
    if ((transit.outsideBorder ?? 0) > 0) {
      out.push(
        entry("STATION_OUTSIDE_BORDER", { count: transit.outsideBorder! }),
      );
    }
    const excluded = transit.inExclusion ?? [];
    if (excluded.length > 0) {
      out.push(
        entry("STATION_IN_EXCLUSION", { count: excluded.length }, excluded),
      );
    }
    return out;
  },
};

const demCheck: ValidationCheck = {
  codes: ["DEM_MISSING"],
  // No GLO-30 tile covers the map: the DEM is flat sea level.
  run: ({ facts }) => facts.dem === "missing" ? [entry("DEM_MISSING")] : [],
};

const queueCheck: ValidationCheck = {
  codes: ["REVIEW_QUEUE_UNRESOLVED", "ORPHANED_DECISIONS"],
  run: ({ facts, transit }) => {
    const out: ValidationEntry[] = [];
    const count = transit.reviewQueue + facts.featureQueue +
      facts.coastlineReview + facts.waterReview;
    if (count > 0) {
      out.push(entry("REVIEW_QUEUE_UNRESOLVED", {
        count,
        stations: transit.reviewQueue,
        features: facts.featureQueue,
        coastline: facts.coastlineReview,
        water: facts.waterReview,
      }));
    }
    const orphans = transit.orphans + facts.orphanedFeatureDecisions;
    if (orphans > 0) {
      out.push(entry("ORPHANED_DECISIONS", {
        count: orphans,
        stations: transit.orphans,
        features: facts.orphanedFeatureDecisions,
      }));
    }
    return out;
  },
};

const availabilityCheck: ValidationCheck = {
  codes: ["CATEGORY_EMPTY", "QUESTION_DISABLED"],
  run: ({ bundle, facts, availability }) => {
    const out: ValidationEntry[] = [];
    // A layer with no features answers null, for the questions that need it.
    for (const [layer, v] of layerVerdicts(bundle, facts)) {
      if (v.state === "alwaysNull" && QUESTION_LAYERS.has(layer)) {
        out.push(entry("CATEGORY_EMPTY", { category: layer }));
      }
    }
    for (const q of QUESTIONS) {
      const a = availability[q.id];
      if (a?.state !== "disabled") continue;
      out.push(entry("QUESTION_DISABLED", {
        question: q.id,
        reason: a.reason!,
      }));
    }
    return out;
  },
};

const duplicateCheck: ValidationCheck = {
  codes: ["STATION_NAME_DUPLICATE", "UNMERGED_DUPLICATES"],
  run: ({ bundle }) => {
    const byName = new Map<string, ReturnType<typeof stationsOf>>();
    for (const s of stationsOf(bundle)) {
      byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
    }
    const unmerged = new Set<string>();
    const duplicate = new Set<string>();
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      for (const a of group) {
        const close = group.some((b) =>
          b !== a && distanceM(a.lon, a.lat, b.lon, b.lat) <= UNMERGED_M
        );
        (close ? unmerged : duplicate).add(a.id);
      }
    }
    const out: ValidationEntry[] = [];
    const list = (set: Set<string>) => [...set].sort();
    if (duplicate.size > 0) {
      out.push(entry(
        "STATION_NAME_DUPLICATE",
        { count: duplicate.size },
        list(duplicate),
      ));
    }
    if (unmerged.size > 0) {
      out.push(entry(
        "UNMERGED_DUPLICATES",
        { count: unmerged.size, distanceM: UNMERGED_M },
        list(unmerged),
      ));
    }
    return out;
  },
};

const patternCheck: ValidationCheck = {
  codes: ["STATION_NO_PATTERN", "STALE_SOURCE"],
  run: ({ bundle, snapshot }) => {
    const { patterns, stations } = bundle;
    const out: ValidationEntry[] = [];
    // A pass-through (flag 0) does not serve the station.
    const served = new Set<number>();
    patterns.station.forEach((list, p) =>
      list.forEach((s, i) => {
        if (patterns.stops[p]![i] === "1") served.add(s);
      })
    );
    const unserved = stations.id.filter((_, i) => !served.has(i));
    if (unserved.length > 0) {
      out.push(
        entry("STATION_NO_PATTERN", { count: unserved.length }, unserved),
      );
    }

    // Time is the data's: the extract's date, so the bundle stays reproducible.
    const at = Temporal.Instant.from(snapshot.osmReplicationAt);
    const today = at.toZonedDateTimeISO("UTC").toPlainDate();
    const gtfs = patterns.source.filter((s) => s === "gtfs").length;
    const expired =
      patterns.serviceEnd.filter((end) =>
        end !== null && Temporal.PlainDate.compare(end, today) < 0
      ).length;
    const old = snapshot.feeds.filter((f) =>
      Temporal.Instant.compare(
        Temporal.Instant.from(f.fetchedAt),
        at.subtract({ hours: STALE_FEED_DAYS * 24 }),
      ) < 0
    ).length;
    if (expired > 0 || old > 0) {
      out.push(entry("STALE_SOURCE", {
        expiredPatterns: expired,
        patterns: gtfs,
        oldFeeds: old,
        days: STALE_FEED_DAYS,
      }));
    }
    return out;
  },
};

const hoursCheck: ValidationCheck = {
  codes: ["OPENING_HOURS_UNKNOWN"],
  run: ({ bundle }) => {
    const out: ValidationEntry[] = [];
    for (const key of HOURS_CATEGORIES) {
      const f = bundle.categories.find((c) => c.key === key && c.enabled)
        ?.features;
      if (f === undefined) continue;
      const unknown = f.id.filter((_, i) => f.openingHours[i] === -1);
      if (unknown.length > 0) {
        out.push(entry(
          "OPENING_HOURS_UNKNOWN",
          { category: key, count: unknown.length },
          unknown,
        ));
      }
    }
    return out;
  },
};

const divisionCheck: ValidationCheck = {
  codes: ["ADMIN_LEVEL_GAPS"],
  run: ({ bundle }) =>
    bundle.divisions.filter((d) =>
      d.applicable && d.coveragePct < MIN_COVERAGE_PCT
    ).map((d) =>
      entry("ADMIN_LEVEL_GAPS", {
        level: d.level,
        coveragePct: Math.round(d.coveragePct),
      })
    ),
};

const timeZoneCheck: ValidationCheck = {
  codes: ["MULTI_TIMEZONE"],
  run: ({ bundle }) => {
    const zones = new Set(stationsOf(bundle).map((s) => s.tz));
    zones.add(bundle.primaryTimeZone);
    return zones.size > 1 && bundle.stations.id.length > 0
      ? [entry("MULTI_TIMEZONE", { count: zones.size })]
      : [];
  },
};

/** Deck advice: one entry per code, with the number of cards it advises to remove. */
const deckCheck: ValidationCheck = {
  codes: [
    "NO_BRIDGES",
    "NO_STREET_VIEW",
    "NO_COMMERCIAL_AIRPORT",
    "NO_POST_OFFICE",
    "NO_MUSEUM",
    "NO_WATER",
    "ASSERTED_ONLY_CURSE",
  ],
  run: ({ bundle, facts }) => {
    const byCode = new Map<ValidationCode, number>();
    for (const r of deckRecommendations(bundle, facts)) {
      byCode.set(r.reason, (byCode.get(r.reason) ?? 0) + 1);
    }
    return [...byCode].map(([code, cards]) =>
      entry(
        code,
        code === "NO_STREET_VIEW" && facts.country !== undefined
          ? { cards, country: facts.country }
          : { cards },
      )
    );
  },
};

export const CHECKS: readonly ValidationCheck[] = [
  borderCheck,
  stationChecks,
  placementCheck,
  demCheck,
  queueCheck,
  availabilityCheck,
  duplicateCheck,
  patternCheck,
  hoursCheck,
  divisionCheck,
  timeZoneCheck,
  deckCheck,
];

// Tag mapping and selection rules of the categories this step builds (02 §1.9).
//
// Each category says which OSM objects are worth exporting (`filters`), which
// options it has, and how an object's tags rate: high (included), medium
// (review queue) or low (suggestion), or null (never a candidate). Signals
// explain the rating. Everything that comes from outside OSM (Wikidata,
// Overture, OurAirports) is applied in `candidates.ts` and `signals.ts`.
import type { CategoryKey } from "@jetlag/geo/format";
import type {
  CategoryOptions,
  ClassifyContext,
  OsmFeature,
  SignalCode,
  Verdict,
} from "./types.ts";

export const FEATURE_CATEGORY_KEYS = [
  "commercial_airport",
  "high_speed_line",
  "rail_station",
  "mountain",
  "park",
  "amusement_park",
  "zoo",
  "aquarium",
  "golf_course",
  "museum",
  "movie_theater",
  "hospital",
  "library",
  "foreign_consulate",
  "post_office",
  "any_transit_stop",
  "bridge",
] as const satisfies readonly CategoryKey[];
export type FeatureCategoryKey = (typeof FEATURE_CATEGORY_KEYS)[number];

type Tags = Readonly<Record<string, string>>;

export interface CategoryDef {
  key: FeatureCategoryKey;
  /** Line categories keep exact geometry in a layer file (02 §1.9). */
  shape: "point" | "line";
  /** Option names with their defaults. Only these are read from the draft. */
  defaults: CategoryOptions;
  /** `osmium tags-filter` expressions, `nwr/key=value`. */
  filters: readonly string[];
  /** Also look for `disused:`, `abandoned:` and `was:` forms of the filters. */
  lifecycle: boolean;
  /** Same-name objects nearby are parts of one place (station platforms, bridge ways): merge without asking. */
  mergeDuplicates?: boolean;
  classify(tags: Tags, ctx: ClassifyContext): Verdict | null;
}

const LIFECYCLE_PREFIXES = ["disused:", "abandoned:", "was:"] as const;

const high = (...signals: SignalCode[]): Verdict => ({
  confidence: "high",
  signals,
});
const medium = (...signals: SignalCode[]): Verdict => ({
  confidence: "medium",
  signals,
});

export function nameOf(tags: Tags): string | undefined {
  const name = tags.name ?? tags.official_name ?? tags.int_name;
  const trimmed = name?.trim();
  return trimmed ? trimmed : undefined;
}

/** A number from a tag such as `250`, `250 km/h` or `155 mph`, in the tag's own unit. */
function number(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const m = /^\s*(-?\d+(?:[.,]\d+)?)/.exec(value);
  return m ? Number(m[1]!.replace(",", ".")) : undefined;
}

/** `maxspeed` in km/h. */
export function speedKmh(value: string | undefined): number | undefined {
  const n = number(value);
  if (n === undefined) return undefined;
  return /mph/i.test(value!) ? n * 1.609344 : n;
}

const opt = (o: CategoryOptions, key: string, fallback: number): number => {
  const v = o[key];
  return typeof v === "number" ? v : fallback;
};
const flag = (o: CategoryOptions, key: string, fallback: boolean): boolean => {
  const v = o[key];
  return typeof v === "boolean" ? v : fallback;
};

/** Named, or medium for an unnamed one. */
const byName = (tags: Tags, ...extra: SignalCode[]): Verdict =>
  nameOf(tags) !== undefined
    ? high("primary_tag_named", ...extra)
    : medium("name_missing", ...extra);

const HOSPITAL_NAME =
  /hospital|h[oô]pital|krankenhaus|spital|ospedale|hospitaal|szpital|sjukhus|sykehus|病院|医院/i;

const DEFS: CategoryDef[] = [
  {
    key: "commercial_airport",
    shape: "point",
    defaults: {},
    filters: ["nwr/aeroway=aerodrome"],
    lifecycle: true,
    classify(tags, { airports }) {
      if (tags.aeroway !== "aerodrome") return null;
      const iata = tags.iata?.trim().toUpperCase();
      // Heliports and airstrips without an IATA code never count.
      if (!iata) return null;
      const restricted = tags.military !== undefined ||
        tags.access === "private" || tags.access === "military" ||
        tags["aerodrome:type"] === "military" ||
        tags["aerodrome:type"] === "private";
      const base: SignalCode[] = restricted ? ["military_or_private"] : [];
      if (!airports) {
        return restricted ? medium(...base) : high("airport_unverified");
      }
      const record = airports.byIata.get(iata);
      if (!record) return medium(...base, "airport_not_in_ourairports");
      if (!record.scheduledService) {
        return medium(...base, "no_scheduled_service");
      }
      return restricted ? medium(...base) : high();
    },
  },
  {
    key: "high_speed_line",
    shape: "line",
    defaults: { minSpeedKmh: 250, minUpgradedSpeedKmh: 200 },
    filters: ["w/railway=rail"],
    lifecycle: false,
    classify(tags, { options }) {
      if (tags.railway !== "rail" || tags.service !== undefined) return null;
      if (tags.highspeed === "yes") return high();
      const speed = speedKmh(tags.maxspeed);
      if (speed === undefined) return null;
      if (speed >= opt(options, "minSpeedKmh", 250)) return high();
      if (speed >= opt(options, "minUpgradedSpeedKmh", 200)) {
        return medium("speed_upgraded");
      }
      return null;
    },
  },
  {
    key: "rail_station",
    shape: "point",
    // TODO(MAP-03): add every game station of a rail mode (merged GTFS + OSM).
    defaults: { tramsCount: false },
    filters: [
      "nwr/railway=station",
      "nwr/railway=halt",
      "nwr/railway=tram_stop",
      "nwr/public_transport=station",
    ],
    lifecycle: false,
    mergeDuplicates: true,
    classify(tags, { options }) {
      const railway = tags.railway;
      if (railway === "tram_stop") {
        return flag(options, "tramsCount", false)
          ? byName(tags, "kind_tram_stop")
          : medium("kind_tram_stop");
      }
      const isStation = railway === "station" || railway === "halt" ||
        (tags.public_transport === "station" &&
          (tags.train === "yes" || tags.subway === "yes" ||
            tags.light_rail === "yes"));
      if (!isStation) return null;
      if (tags.station === "miniature") return null;
      if (tags.station === "funicular" || tags.funicular === "yes") {
        return medium("kind_funicular");
      }
      if (
        tags["railway:historic"] !== undefined || tags.usage === "tourism" ||
        tags.heritage_railway !== undefined
      ) return medium("kind_heritage");
      return byName(tags);
    },
  },
  {
    key: "mountain",
    shape: "point",
    defaults: { minProminenceM: 100 },
    filters: ["nwr/natural=peak", "nwr/natural=volcano"],
    lifecycle: true,
    classify(tags, { options }) {
      if (tags.natural === "volcano") {
        return nameOf(tags) ? medium("volcano") : null;
      }
      if (tags.natural !== "peak" || !nameOf(tags)) return null;
      const prominence = number(tags.prominence);
      if (
        tags.wikidata !== undefined ||
        (prominence !== undefined &&
          prominence >= opt(options, "minProminenceM", 100))
      ) {
        return high("primary_tag_named");
      }
      return medium("peak_without_prominence");
    },
  },
  {
    key: "park",
    shape: "point",
    defaults: { minParkAreaHa: 0.5 },
    filters: [
      "nwr/leisure=park",
      "nwr/boundary=national_park",
      "nwr/leisure=garden",
      "nwr/boundary=protected_area",
    ],
    lifecycle: true,
    classify(tags, { options, areaHa }) {
      const privateAccess = tags.access === "private" || tags.access === "no";
      if (tags.boundary === "national_park") return byName(tags);
      if (tags.leisure === "park") {
        if (privateAccess) return null;
        if (!nameOf(tags)) return medium("name_missing");
        if (areaHa === undefined) return medium("area_unknown");
        return areaHa >= opt(options, "minParkAreaHa", 0.5)
          ? high("primary_tag_named")
          : medium("below_size_threshold");
      }
      if (tags.leisure === "garden") {
        // Private gardens never count.
        if (
          privateAccess || tags["garden:type"] === "residential" ||
          tags["garden:type"] === "private"
        ) return null;
        return medium("kind_garden");
      }
      if (tags.boundary === "protected_area") {
        return nameOf(tags) ? medium("kind_protected_area") : null;
      }
      return null;
    },
  },
  {
    key: "amusement_park",
    shape: "point",
    defaults: {},
    filters: ["nwr/tourism=theme_park", "nwr/leisure=water_park"],
    lifecycle: true,
    classify(tags) {
      if (tags.tourism === "theme_park") return byName(tags);
      if (tags.leisure === "water_park") return medium("kind_water_park");
      return null;
    },
  },
  {
    key: "zoo",
    shape: "point",
    defaults: {},
    filters: ["nwr/tourism=zoo"],
    lifecycle: true,
    classify(tags) {
      if (tags.tourism !== "zoo" || tags.zoo === "aquarium") return null;
      if (
        tags.zoo === "petting_zoo" || tags.zoo === "wildlife_park" ||
        tags.zoo === "enclosure"
      ) return medium("kind_petting_zoo");
      return byName(tags);
    },
  },
  {
    key: "aquarium",
    shape: "point",
    defaults: {},
    filters: ["nwr/tourism=aquarium", "nwr/tourism=zoo"],
    lifecycle: true,
    classify(tags) {
      if (
        tags.tourism === "aquarium" ||
        (tags.tourism === "zoo" && tags.zoo === "aquarium")
      ) return byName(tags);
      return null;
    },
  },
  {
    key: "golf_course",
    shape: "point",
    defaults: { minGolfAreaHa: 5 },
    filters: ["nwr/leisure=golf_course"],
    lifecycle: true,
    classify(tags, { options, areaHa }) {
      if (tags.leisure !== "golf_course") return null;
      if (tags.golf === "driving_range") return null;
      if (tags.golf === "pitch_and_putt") return medium("kind_pitch_and_putt");
      if (tags.indoor === "yes") return medium("indoor");
      if (areaHa === undefined) return medium("area_unknown");
      return areaHa >= opt(options, "minGolfAreaHa", 5)
        ? high()
        : medium("below_size_threshold");
    },
  },
  {
    key: "museum",
    shape: "point",
    defaults: { galleriesCount: false },
    filters: ["nwr/tourism=museum", "nwr/tourism=gallery"],
    lifecycle: true,
    classify(tags, { options }) {
      if (tags.tourism === "gallery") {
        return flag(options, "galleriesCount", false)
          ? byName(tags, "kind_gallery")
          : medium("kind_gallery");
      }
      if (tags.tourism !== "museum") return null;
      if (tags.shop !== undefined) return medium("conflicting_tags");
      return byName(tags);
    },
  },
  {
    key: "movie_theater",
    shape: "point",
    defaults: {},
    filters: ["nwr/amenity=cinema"],
    lifecycle: true,
    classify(tags) {
      if (tags.amenity !== "cinema") return null;
      if (
        tags.drive_in === "yes" || tags["cinema:drive_in"] === "yes" ||
        tags["cinema:type"] === "drive_in" ||
        tags["cinema:type"] === "open_air" || tags.seasonal !== undefined
      ) return medium("kind_drive_in");
      return byName(tags);
    },
  },
  {
    key: "hospital",
    shape: "point",
    defaults: {},
    filters: [
      "nwr/amenity=hospital",
      "nwr/healthcare=hospital",
      "nwr/amenity=clinic",
      "nwr/healthcare=clinic",
    ],
    lifecycle: true,
    classify(tags) {
      if (tags.amenity === "hospital" || tags.healthcare === "hospital") {
        return byName(tags);
      }
      const clinic = tags.amenity === "clinic" || tags.healthcare === "clinic";
      if (clinic && HOSPITAL_NAME.test(nameOf(tags) ?? "")) {
        return medium("kind_clinic_named_hospital");
      }
      return null;
    },
  },
  {
    key: "library",
    shape: "point",
    defaults: {},
    filters: ["nwr/amenity=library"],
    lifecycle: true,
    classify(tags) {
      if (tags.amenity !== "library") return null;
      if (
        tags.access === "private" || tags.access === "no" ||
        tags.access === "members" || tags["library:type"] === "toy_library" ||
        tags["library:type"] === "toy"
      ) return medium("access_restricted");
      return byName(tags);
    },
  },
  {
    key: "foreign_consulate",
    shape: "point",
    defaults: { embassiesCount: false },
    filters: ["nwr/diplomatic", "nwr/office=diplomatic", "nwr/amenity=embassy"],
    lifecycle: true,
    classify(tags, { options }) {
      const kind = tags.diplomatic;
      if (tags.office !== "diplomatic" && tags.amenity !== "embassy" && !kind) {
        return null;
      }
      // Honorary consulates never count.
      if (
        tags.consulate === "honorary_consul" || kind === "honorary_consulate" ||
        tags.honorary === "yes"
      ) return null;
      if (kind === "consulate" || kind === "consulate_general") {
        return tags.country === undefined && tags.target === undefined
          ? medium("country_missing")
          : byName(tags);
      }
      if (
        kind === "embassy" || (kind === undefined && tags.amenity === "embassy")
      ) {
        return flag(options, "embassiesCount", false)
          ? high("kind_embassy")
          : medium("kind_embassy");
      }
      return null;
    },
  },
  {
    key: "post_office",
    shape: "point",
    defaults: { postAgenciesCount: false },
    filters: ["nwr/amenity=post_office"],
    lifecycle: true,
    classify(tags, { options }) {
      if (tags.amenity !== "post_office") return null;
      const signals: SignalCode[] = tags.opening_hours === undefined
        ? ["opening_hours_unknown"]
        : [];
      if (tags.post_office === "post_partner") {
        return flag(options, "postAgenciesCount", false)
          ? high("kind_post_partner", ...signals)
          : medium("kind_post_partner", ...signals);
      }
      return high(...signals);
    },
  },
  {
    key: "any_transit_stop",
    shape: "point",
    // TODO(MAP-03): every stop of the selected transit sources, and `onlyGameStations`.
    defaults: { onlyGameStations: false, includeBusStops: false },
    filters: [
      "nwr/railway=station",
      "nwr/railway=halt",
      "nwr/railway=tram_stop",
      "nwr/public_transport=station",
      "nwr/amenity=ferry_terminal",
      "nwr/amenity=bus_station",
      "n/highway=bus_stop",
    ],
    lifecycle: false,
    mergeDuplicates: true,
    classify(tags, { options }) {
      const stop = tags.railway === "station" || tags.railway === "halt" ||
        tags.railway === "tram_stop" || tags.public_transport === "station" ||
        tags.amenity === "ferry_terminal" || tags.amenity === "bus_station" ||
        (tags.highway === "bus_stop" &&
          flag(options, "includeBusStops", false));
      if (!stop) return null;
      if (tags.station === "miniature") return null;
      return byName(tags);
    },
  },
  {
    key: "bridge",
    shape: "point",
    defaults: {},
    filters: ["w/bridge", "nwr/man_made=bridge"],
    lifecycle: false,
    mergeDuplicates: true,
    classify(tags) {
      if (tags.man_made === "bridge") return high();
      const bridge = tags.bridge;
      if (bridge === undefined || bridge === "no" || bridge === "culvert") {
        return null;
      }
      // Elevated structures that carry a path, road or railway only.
      if (tags.highway === undefined && tags.railway === undefined) return null;
      if (tags.highway === "construction" || tags.highway === "proposed") {
        return null;
      }
      if (tags.railway === "construction" || tags.railway === "proposed") {
        return null;
      }
      const layer = number(tags.layer);
      if (layer !== undefined && layer < 0) return null;
      return high();
    },
  },
];

export const CATEGORY_DEFS: Readonly<Record<FeatureCategoryKey, CategoryDef>> =
  Object.fromEntries(DEFS.map((d) => [d.key, d])) as Record<
    FeatureCategoryKey,
    CategoryDef
  >;

/** Resolved options: the category's defaults, overridden by the author's. */
export function resolveOptions(
  def: CategoryDef,
  overrides: CategoryOptions | undefined,
): Record<string, boolean | number> {
  const out: Record<string, boolean | number> = { ...def.defaults };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    // Unknown options are kept as the author set them: they are author data.
    out[key] = value;
  }
  return out;
}

/** The `osmium tags-filter` expressions that cover all categories, sorted. */
export function osmFilters(keys: readonly FeatureCategoryKey[]): string[] {
  const out = new Set<string>();
  for (const key of keys) {
    const def = CATEGORY_DEFS[key];
    for (const filter of def.filters) {
      out.add(filter);
      if (!def.lifecycle) continue;
      const slash = filter.indexOf("/");
      const type = filter.slice(0, slash);
      const tag = filter.slice(slash + 1);
      for (const prefix of LIFECYCLE_PREFIXES) {
        out.add(`${type}/${prefix}${tag}`);
      }
    }
  }
  return [...out].sort();
}

/** Adds `key=value` for every `disused:key=value` whose plain key is missing. */
function applyLifecycle(tags: Tags): Tags | null {
  let out: Record<string, string> | null = null;
  for (const [k, v] of Object.entries(tags)) {
    for (const prefix of LIFECYCLE_PREFIXES) {
      if (!k.startsWith(prefix)) continue;
      const plain = k.slice(prefix.length);
      if (plain === "" || tags[plain] !== undefined) continue;
      out ??= { ...tags };
      out[plain] = v;
    }
  }
  return out;
}

/**
 * Rates one OSM object for one category, including the lifecycle rules of
 * 02 §1.10: a `disused:` form, or tags saying the place is closed, never
 * leave an object high; it goes to the queue with "reject" suggested.
 */
export function classifyOsm(
  def: CategoryDef,
  feature: OsmFeature,
  ctx: ClassifyContext,
): Verdict | null {
  const tags = feature.tags;
  let verdict = def.classify(tags, ctx);
  let lifecycle = false;
  if (verdict === null && def.lifecycle) {
    const applied = applyLifecycle(tags);
    if (applied) {
      verdict = def.classify(applied, ctx);
      lifecycle = verdict !== null;
    }
  }
  if (verdict === null) return null;

  const gone = tags.disused === "yes" || tags.abandoned === "yes" ||
    tags.opening_hours === "closed" || tags.opening_hours === "off";
  if (gone) {
    // Rail stations and lines list disused objects under "always excluded".
    if (!def.lifecycle) return null;
    verdict = {
      ...verdict,
      confidence: "medium",
      signals: [...verdict.signals, "closed"],
      suggestReject: true,
    };
  }
  if (lifecycle) {
    verdict = {
      ...verdict,
      confidence: "medium",
      signals: [...verdict.signals, "lifecycle_prefix"],
      suggestReject: true,
    };
  }
  return verdict;
}

/** The first of the object's tags that a category filter matched, for display. */
export function primaryTag(def: CategoryDef, tags: Tags): string | undefined {
  for (const filter of def.filters) {
    const spec = filter.slice(filter.indexOf("/") + 1);
    const eq = spec.indexOf("=");
    const key = eq < 0 ? spec : spec.slice(0, eq);
    const value = eq < 0 ? undefined : spec.slice(eq + 1);
    const actual = tags[key];
    if (actual !== undefined && (value === undefined || actual === value)) {
      return `${key}=${actual}`;
    }
  }
  for (const prefix of LIFECYCLE_PREFIXES) {
    for (const [k, v] of Object.entries(tags)) {
      if (k.startsWith(prefix)) return `${k}=${v}`;
    }
  }
  return undefined;
}

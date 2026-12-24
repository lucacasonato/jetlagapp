// Question availability (02 §1.11): what the built map can answer, per
// question. The state of a question follows from the layers it needs, and the
// state of a layer from what the build produced:
//
//   available   the map has data for a correct answer
//   alwaysNull  the data says the answer is null (no feature inside the border)
//   disabled    the map cannot produce a correct answer
//
// The result holds for every game size and unit set. The checks look at map
// data, and the catalog already says which sizes a question exists in.
import {
  POINT_CATEGORY_KEYS,
  type QuestionAvailability,
  TRANSIT_MODES,
} from "@jetlag/geo/format";
import { MAP_LAYER_IDS, type MapLayerId, QUESTIONS } from "@jetlag/rules";
import { METRO_LINE_MODES } from "../transit/metro.ts";
import type { BuildFacts, BundleBody } from "./facts.ts";

type Verdict = QuestionAvailability;

const AVAILABLE: Verdict = { state: "available" };
const disabled = (
  reason: NonNullable<Verdict["reason"]>,
  params: NonNullable<Verdict["params"]>,
): Verdict => ({ state: "disabled", reason, params });

const RANK = { available: 0, alwaysNull: 1, disabled: 2 } as const;

/**
 * Game division levels that cover less of the land inside the border than
 * this are `disabled`. Sea does not count and foreign land inside the border
 * does, so a coastal map is not penalised for its water.
 */
export const MIN_DIVISION_COVERAGE_PCT = 50;

const POINT_LAYERS: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

/** Layers whose geometry is one layer file and that are empty when it has no feature. */
const FILE_LAYERS: ReadonlySet<string> = new Set([
  "coastline",
  "international_border",
  "admin_border_1",
  "admin_border_2",
  "high_speed_line",
  "body_of_water",
]);

/** Layers that some question needs. The others (bridges, any stop) only decks use. */
export const QUESTION_LAYERS: ReadonlySet<MapLayerId> = new Set(
  QUESTIONS.flatMap((q) => q.requiredLayers),
);

/** What the build says about one layer, for every layer of the catalog. */
export function layerVerdicts(
  bundle: BundleBody,
  facts: BuildFacts,
): ReadonlyMap<MapLayerId, Verdict> {
  const enabled = new Map(bundle.categories.map((c) => [c.key, c.enabled]));
  const count = (key: string) =>
    bundle.stats
      .featureCounts[key as keyof typeof bundle.stats.featureCounts] ??
      0;
  const status = (key: keyof BuildFacts["layers"]) =>
    facts.layers[key] ?? "not_built";
  const metroModes = METRO_LINE_MODES.map((m) => TRANSIT_MODES.indexOf(m));

  const verdict = (layer: MapLayerId): Verdict => {
    if (layer === "patterns") {
      return bundle.patterns.line.length > 0
        ? AVAILABLE
        : disabled("no_stop_patterns", { layer });
    }
    if (enabled.get(layer) === false) {
      return disabled("category_disabled", { layer });
    }
    const division = /^admin_division_([1-4])$/.exec(layer);
    if (division) {
      const d = bundle.divisions[Number(division[1]) - 1];
      if (d === undefined || !d.applicable) {
        return disabled("level_not_applicable", { layer });
      }
      return d.coveragePct < MIN_DIVISION_COVERAGE_PCT
        ? disabled("coverage_below_half", {
          layer,
          coveragePct: Math.round(d.coveragePct),
        })
        : AVAILABLE;
    }
    if (layer === "street") {
      const s = status("street");
      return s === "built"
        ? AVAILABLE
        : s === "empty"
        ? disabled("street_layer_empty", { layer })
        : disabled("layer_not_built", { layer });
    }
    if (layer === "elevation") {
      return facts.dem === "present" ? AVAILABLE : disabled(
        facts.dem === "missing" ? "dem_missing" : "layer_not_built",
        { layer },
      );
    }
    if (layer === "landmass") {
      // One landmass is still a valid map: the answer is always yes.
      return status("landmass") === "built"
        ? AVAILABLE
        : disabled("layer_not_built", { layer });
    }
    if (layer === "metro_line") {
      if (
        status("metro_line") === "empty" ||
        !bundle.lines.mode.some((m) => metroModes.includes(m))
      ) {
        return {
          state: "alwaysNull",
          reason: "category_empty",
          params: { layer },
        };
      }
      return status("metro_line") === "built"
        ? AVAILABLE
        : disabled("layer_not_built", { layer });
    }
    if (FILE_LAYERS.has(layer)) {
      const s = status(layer as keyof BuildFacts["layers"]);
      return s === "built"
        ? AVAILABLE
        : s === "empty"
        ? { state: "alwaysNull", reason: "category_empty", params: { layer } }
        : disabled("layer_not_built", { layer });
    }
    if (POINT_LAYERS.has(layer)) {
      return count(layer) === 0
        ? { state: "alwaysNull", reason: "category_empty", params: { layer } }
        : AVAILABLE;
    }
    return disabled("layer_not_built", { layer });
  };
  return new Map(MAP_LAYER_IDS.map((layer) => [layer, verdict(layer)]));
}

/** Availability of every question of the catalog. */
export function computeAvailability(
  bundle: BundleBody,
  facts: BuildFacts,
): Record<string, QuestionAvailability> {
  const layers = layerVerdicts(bundle, facts);
  const out: Record<string, QuestionAvailability> = {};
  for (const q of QUESTIONS) {
    const override = facts.questionOverrides[q.id];
    if (override !== undefined) {
      out[q.id] = {
        state: "disabled",
        reason: "author_disabled",
        authorReason: override.authorReason,
      };
      continue;
    }
    // Names of the curated stations need no layer: they come from the bundle.
    let worst: Verdict = AVAILABLE;
    if (q.computation?.kind !== "matching_station_name_length") {
      for (const layer of q.requiredLayers) {
        const v = layers.get(layer)!;
        if (RANK[v.state] > RANK[worst.state]) worst = v;
      }
    }
    out[q.id] = worst;
  }
  return out;
}

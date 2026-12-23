// Validation report and question availability (02 §1.11), as the clients, the
// server and the rules read them. The pipeline writes both into the bundle;
// this file holds the report view and the helpers that read them back.
import { z } from "zod";
import { type MapBundle, ValidationEntry } from "./bundle.ts";
import { CATEGORY_KEYS, TRANSIT_MODES } from "./keys.ts";
import type { CategoryKey } from "./keys.ts";
import type { QuestionAvailability } from "./primitives.ts";

/**
 * The validation report of a version (02 §1.11), frozen with it. Errors block
 * publishing, warnings need an acknowledgement, info entries are listed.
 */
export const ValidationReport = z.object({
  entries: z.array(ValidationEntry),
  errors: z.int().min(0),
  warnings: z.int().min(0),
  infos: z.int().min(0),
  /** At least one error. */
  blocksPublishing: z.boolean(),
});
export type ValidationReport = z.infer<typeof ValidationReport>;

export function validationReport(
  entries: readonly ValidationEntry[],
): ValidationReport {
  const count = (severity: ValidationEntry["severity"]) =>
    entries.filter((e) => e.severity === severity).length;
  const errors = count("error");
  return {
    entries: [...entries],
    errors,
    warnings: count("warning"),
    infos: count("info"),
    blocksPublishing: errors > 0,
  };
}

/** Layer ids of the question and card catalogs: the category keys and the pattern table. */
export type MapLayerKey = Exclude<CategoryKey, "world_countries"> | "patterns";

const STATE_RANK: Record<QuestionAvailability["state"], number> = {
  available: 0,
  alwaysNull: 1,
  disabled: 2,
};

/**
 * What the questions say about each layer: for every layer, the worst state of
 * the questions that need it (`disabled` over `alwaysNull` over `available`).
 * `layerAvailable(layer)` of the rules is `state !== "disabled"`: an
 * `alwaysNull` layer still lets the question be asked and answered null.
 *
 * A question the author disabled says nothing about its layers, so it is
 * skipped. The rules ban such a question by id. Layers that no question
 * needs are not in the result.
 */
export function layerStates(
  availability: Readonly<Record<string, QuestionAvailability>>,
  questions: readonly {
    readonly id: string;
    readonly requiredLayers: readonly string[];
  }[],
): ReadonlyMap<string, QuestionAvailability> {
  const out = new Map<string, QuestionAvailability>();
  for (const q of questions) {
    const a = availability[q.id];
    if (a === undefined || a.reason === "author_disabled") continue;
    for (const layer of q.requiredLayers) {
      const known = out.get(layer);
      if (
        known === undefined || STATE_RANK[a.state] > STATE_RANK[known.state]
      ) {
        out.set(layer, a);
      }
    }
  }
  return out;
}

type LayerParts = Pick<
  MapBundle,
  "stats" | "categories" | "divisions" | "lines" | "patterns"
>;

/**
 * Layers of the map that hold at least one feature (an enabled category with
 * features, a division level that covers some of the border, metro lines,
 * stop patterns).
 */
export function layersWithFeatures(bundle: LayerParts): MapLayerKey[] {
  const enabled = new Set(
    bundle.categories.filter((c) => c.enabled).map((c) => c.key),
  );
  const has = (key: string) =>
    bundle.stats.featureCounts[key as CategoryKey]! > 0;
  const metro = TRANSIT_MODES.indexOf("metro");
  const out: MapLayerKey[] = [];
  for (const key of CATEGORY_KEYS) {
    if (key === "world_countries" || !enabled.has(key)) continue;
    const division = /^admin_division_([1-4])$/.exec(key);
    const found = division
      ? bundle.divisions[Number(division[1]) - 1]?.applicable === true &&
        bundle.divisions[Number(division[1]) - 1]!.coveragePct > 0
      : key === "metro_line"
      ? bundle.lines.mode.includes(metro) || has(key)
      : has(key);
    if (found) out.push(key);
  }
  if (bundle.patterns.line.length > 0) out.push("patterns");
  return out;
}

/**
 * The input of the deck builder (`MapDeckInput` of `@jetlag/rules`) for a
 * version. Room creation passes it to `composeDeck`.
 */
export function mapDeckInputOf(
  bundle: LayerParts & Pick<MapBundle, "validation">,
): {
  readonly layersWithFeatures: readonly MapLayerKey[];
  readonly limitedStreetView: boolean;
} {
  return {
    layersWithFeatures: layersWithFeatures(bundle),
    limitedStreetView: bundle.validation.some((v) =>
      v.code === "NO_STREET_VIEW"
    ),
  };
}

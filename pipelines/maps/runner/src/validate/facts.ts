// What the build knows about its outputs, for the validation report and the
// question availability (02 §1.11). Everything here comes from what the steps
// actually produced, not from the draft.
import type { LayerFileKey, MapBundle } from "@jetlag/geo/format";
import type { BuildInputs } from "@jetlag/maps-protocol";
import type { FeatureStepResult } from "../features/step.ts";
import { unresolved } from "../physical/decisions.ts";
import type { PhysicalResult } from "../physical/mod.ts";

/**
 * `built`: the layer has a file. `empty`: the step ran and found nothing
 * inside the border, so there is no file by design. `not_built`: no step
 * produced the layer (yet).
 */
export type LayerStatus = "built" | "empty" | "not_built";

export interface BuildFacts {
  /** By layer file key; `street` is the street layer. A missing key is `not_built`. */
  layers: Readonly<Partial<Record<LayerFileKey | "street", LayerStatus>>>;
  dem: "present" | "missing" | "not_built";
  /** Items of the feature review queue that nobody decided. */
  featureQueue: number;
  /** Feature decisions of the author that matched nothing in this build. */
  orphanedFeatureDecisions: number;
  /** Stretches of coast the author has not decided (02 §2.3 step 5). */
  coastlineReview: number;
  /** Bodies of water the rules leave to the author (02 §1.9). */
  waterReview: number;
  /** ISO 3166-1 alpha-2 of the country the border centre lies in. */
  country?: string;
  /** Questions the author disabled, with their text. */
  questionOverrides: Readonly<
    Record<string, { disabled: true; authorReason: string }>
  >;
}

/** Facts of a bundle made without the layer steps (tests, tools). */
export const NO_FACTS: BuildFacts = {
  layers: {},
  dem: "not_built",
  featureQueue: 0,
  orphanedFeatureDecisions: 0,
  coastlineReview: 0,
  waterReview: 0,
  questionOverrides: {},
};

/** What the validation reads from the bundle: everything except what it produces. */
export type BundleBody = Omit<
  MapBundle,
  "questionAvailability" | "validation" | "deckRecommendations"
>;

/**
 * The facts of a build. A layer file is `built`; a layer the physical step
 * reports absent (no feature inside the border) is `empty`; a layer that no
 * step reports is `not_built`. The metro line layer comes from the transit
 * layer: `empty` when the map has no line of a metro mode.
 */
export function buildFacts(
  inputs: BuildInputs,
  features: FeatureStepResult,
  physical: PhysicalResult,
  featureQueue: number,
  metro: { layer: LayerFileKey } | null,
): BuildFacts {
  const layers: Partial<Record<LayerFileKey | "street", LayerStatus>> = {};
  for (const out of features.layers) layers[out.layer] = "built";
  for (const a of physical.artifacts) {
    if (a.role.role === "layer") layers[a.role.layer] = "built";
    else if (a.role.role === "streets") layers.street = "built";
  }
  for (const a of physical.absent) {
    if (a.id === "streets") layers.street = "empty";
    else if (a.id.startsWith("layer:")) {
      layers[a.id.slice("layer:".length) as LayerFileKey] = "empty";
    }
  }
  // The line category is always read; no file means no line inside the border.
  const hsl = features.categories.find((c) => c.key === "high_speed_line");
  if (hsl !== undefined && layers.high_speed_line === undefined) {
    layers.high_speed_line = "empty";
  }
  layers.metro_line = metro === null ? "empty" : "built";
  return {
    layers,
    dem: physical.demHasSource ? "present" : "missing",
    featureQueue,
    orphanedFeatureDecisions: features.orphans.length +
      physical.orphans.length,
    // Items the author accepted or rejected are answered.
    coastlineReview: physical.review.coastline.filter(unresolved).length,
    waterReview: physical.review.bodyOfWater.filter(unresolved).length,
    ...(features.country === undefined ? {} : { country: features.country }),
    questionOverrides: inputs.questionOverrides ?? {},
  };
}

// The area of a build: the border the author drew and the exclusion zones
// (02 §1.3, §1.4), from the inputs.
import { ClipArea } from "@jetlag/geo";
import type { BuildInputs } from "@jetlag/maps-protocol";

/**
 * Without drawn shapes (builds from before the editor kept them) the border
 * is the bounding box, and nothing is clipped differently than before.
 */
export function clipAreaOf(inputs: BuildInputs): ClipArea {
  return new ClipArea({
    bbox: inputs.border.bbox,
    shapes: inputs.border.shapes,
    exclusions: inputs.exclusions,
    featuresInExclusionsCount: inputs.featuresInExclusionsCount,
  });
}

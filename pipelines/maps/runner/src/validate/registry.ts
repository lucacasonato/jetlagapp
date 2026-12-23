// The registry of validation checks (02 §1.11). A check that adds codes goes
// in `CHECKS` (checks.ts) or is added here; `codesWithoutCheck` shows what is
// still open, and a test keeps that list honest.
import {
  type DeckRecommendation,
  type QuestionAvailability,
  VALIDATION_CODES,
  type ValidationCode,
  type ValidationEntry,
} from "@jetlag/geo/format";
import { computeAvailability } from "./availability.ts";
import { CHECKS } from "./checks.ts";
import { deckRecommendations } from "./deck.ts";
import type { ValidationCheck, ValidationInput } from "./types.ts";

export const VALIDATION_REGISTRY: readonly ValidationCheck[] = CHECKS;

/**
 * Codes that no check reports yet, because the pipeline has no input or output
 * for them: the border is a bounding box (BORDER_INVALID), there are no
 * exclusion zones (STATION_IN_EXCLUSION, ZONE_OVERLAPS_EXCLUSION) and no
 * author size (SIZE_MISMATCH), the zone radius depends on a size
 * (STATION_NEAR_BORDER, DENSE_CLUSTER), the OSM stop order is not kept
 * (PATTERN_ORDER_SUSPECT), and stations outside the border are dropped before
 * they are counted (STATION_OUTSIDE_BORDER).
 */
export function codesWithoutCheck(
  registry: readonly ValidationCheck[] = VALIDATION_REGISTRY,
): ValidationCode[] {
  const covered = new Set(registry.flatMap((c) => c.codes));
  return VALIDATION_CODES.filter((code) => !covered.has(code));
}

const ORDER = new Map(VALIDATION_CODES.map((code, i) => [code, i]));

/** Runs every check. Entries come back in the order of `VALIDATION_CODES`. */
export function runChecks(
  input: ValidationInput,
  registry: readonly ValidationCheck[] = VALIDATION_REGISTRY,
): ValidationEntry[] {
  const out: ValidationEntry[] = [];
  for (const check of registry) {
    for (const e of check.run(input)) {
      if (!check.codes.includes(e.code)) {
        throw new RangeError(`check reported undeclared code ${e.code}`);
      }
      out.push(e);
    }
  }
  // A stable sort keeps a check's own order within one code.
  return out.toSorted((a, b) => ORDER.get(a.code)! - ORDER.get(b.code)!);
}

export interface MapReport {
  questionAvailability: Record<string, QuestionAvailability>;
  validation: ValidationEntry[];
  deckRecommendations: DeckRecommendation[];
}

/** The validation report, question availability and deck advisories of a build. */
export function validateBuild(
  input: Omit<ValidationInput, "availability">,
): MapReport {
  const availability = computeAvailability(input.bundle, input.facts);
  return {
    questionAvailability: availability,
    validation: runChecks({ ...input, availability }),
    deckRecommendations: deckRecommendations(input.bundle, input.facts),
  };
}

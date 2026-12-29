// Types shared by the validation checks (02 §1.11).
import {
  type QuestionAvailability,
  type SourceSnapshot,
  VALIDATION_SEVERITY,
  type ValidationCode,
  type ValidationEntry,
} from "@jetlag/geo/format";
import type { BuildFacts, BundleBody } from "./facts.ts";

/** What a check reads. */
export interface ValidationInput {
  bundle: BundleBody;
  snapshot: SourceSnapshot;
  facts: BuildFacts;
  /** The transit layer's open items, which the bundle does not keep. */
  transit: {
    reviewQueue: number;
    orphans: number;
    /** Stations outside the drawn border, or in a cut-out (not in the bundle). */
    outsideBorder?: number;
    /** Ids of the stations an exclusion zone took out (not in the bundle). */
    inExclusion?: readonly string[];
  };
  /** The author drew a border that joins to nothing; the box was used. */
  borderInvalid?: boolean;
  availability: Readonly<Record<string, QuestionAvailability>>;
}

export interface ValidationCheck {
  /** Every code the check may report. The registry rejects any other. */
  codes: readonly ValidationCode[];
  run(input: ValidationInput): ValidationEntry[];
}

/** Entries list at most this many feature refs; `params.count` has the total. */
export const MAX_FEATURE_REFS = 100;

/** The severity of a code is fixed by the format. */
export function entry(
  code: ValidationCode,
  params: ValidationEntry["params"] = {},
  featureRefs: readonly string[] = [],
): ValidationEntry {
  return {
    code,
    severity: VALIDATION_SEVERITY[code],
    params,
    featureRefs: featureRefs.slice(0, MAX_FEATURE_REFS),
  };
}

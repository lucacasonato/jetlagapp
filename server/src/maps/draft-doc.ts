// The draft document (02 §1.1, §1.12): the working copy of the inputs of a
// build. It is the `BuildInputs` of the maps protocol with every field
// optional, so a draft can be saved at every step of the wizard. Author
// decisions (transit overrides, categories, question overrides) live in it.
import type { FieldError } from "@jetlag/api";
import { BuildInputs } from "@jetlag/maps-protocol";
import { fieldErrorFromIssue } from "../api/problems.ts";
import type { Json } from "./patch.ts";

export const DraftDocument = BuildInputs.partial();

/** Largest draft, as JSON. Imported custom polygons are the bulk of it. */
export const MAX_DRAFT_BYTES = 8 * 1024 * 1024;

export type Normalized =
  | { ok: true; doc: { [key: string]: Json } }
  | { ok: false; errors: FieldError[] };

/**
 * Checks a document and fills the defaults of the protocol. Unknown keys are
 * dropped, so the stored draft only holds what a build reads.
 */
export function normalizeDraft(doc: Json): Normalized {
  const size = new TextEncoder().encode(JSON.stringify(doc)).length;
  if (size > MAX_DRAFT_BYTES) {
    return {
      ok: false,
      errors: [{
        pointer: "",
        code: "validation.too_big",
        params: { maximum: MAX_DRAFT_BYTES },
      }],
    };
  }
  const parsed = DraftDocument.safeParse(doc);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.slice(0, 20).map((issue) =>
        fieldErrorFromIssue({ ...issue })
      ),
    };
  }
  return { ok: true, doc: parsed.data as { [key: string]: Json } };
}

/** The inputs of a build, or the fields that are still missing. */
export function buildInputsOf(
  doc: Json,
): { ok: true; inputs: BuildInputs } | { ok: false; errors: FieldError[] } {
  const parsed = BuildInputs.safeParse(doc);
  if (parsed.success) return { ok: true, inputs: parsed.data };
  return {
    ok: false,
    errors: parsed.error.issues.slice(0, 20).map((issue) =>
      fieldErrorFromIssue({ ...issue })
    ),
  };
}

/**
 * The draft as a build of it saw it: the region is the one the build picked
 * from the border (`RegionFinder`), not one stored in the draft. A build
 * matches the draft when the rest is the same: the same border gives the
 * same region.
 */
export function withBuildRegion(doc: Json, buildInputsJson: string): Json {
  let region: unknown;
  try {
    region = (JSON.parse(buildInputsJson) as { region?: unknown }).region;
  } catch {
    return doc;
  }
  if (
    typeof region !== "string" || doc === null || typeof doc !== "object" ||
    Array.isArray(doc)
  ) return doc;
  return { ...doc, region };
}

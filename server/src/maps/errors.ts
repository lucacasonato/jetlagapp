import type { FieldError, ProblemCode, ProblemParams } from "@jetlag/api";

/**
 * A refusal of the map services. The API layer turns it into the problem with
 * the same code (`mapProblem` in `api/maps.ts`).
 */
export class MapError extends Error {
  constructor(
    readonly code: Extract<
      ProblemCode,
      | `map.${string}`
      | "auth.forbidden"
      | "server.unavailable"
    >,
    readonly params: ProblemParams = {},
    readonly errors?: FieldError[],
  ) {
    super(code);
    this.name = "MapError";
  }
}

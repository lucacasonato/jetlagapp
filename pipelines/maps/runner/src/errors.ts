import type { BuildStep, FailureCode } from "@jetlag/maps-protocol";

/** A failure with a code the editor can show. Anything else becomes `internal`. */
export class BuildFailure extends Error {
  readonly code: FailureCode;
  readonly params: Record<string, string | number | boolean>;

  constructor(
    code: FailureCode,
    params: Record<string, string | number | boolean> = {},
    options?: { cause?: unknown },
  ) {
    super(code, options);
    this.name = "BuildFailure";
    this.code = code;
    this.params = params;
  }
}

/** The step that was running when a build failed. */
export class StepFailure extends Error {
  readonly step: BuildStep;
  readonly failure: BuildFailure;

  constructor(step: BuildStep, failure: BuildFailure) {
    super(`${step}: ${failure.code}`, { cause: failure });
    this.name = "StepFailure";
    this.step = step;
    this.failure = failure;
  }
}

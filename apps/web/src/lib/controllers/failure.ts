// What went wrong, as the screens need it (05 §4.3): a code and params from the
// server, or no answer at all. The text is the catalog's `error.<code>`; this
// file only picks the key.
import { isApiProblem, NetworkError } from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";

export type Failure =
  | {
    kind: "problem";
    code: string;
    params: Readonly<Record<string, unknown>>;
    retryAfter?: Temporal.Duration;
  }
  | { kind: "network" }
  | { kind: "unknown" };

export function failureOf(error: unknown): Failure {
  if (isApiProblem(error)) {
    return {
      kind: "problem",
      code: error.code,
      params: error.problem.params,
      ...(error.retryAfter === undefined
        ? {}
        : { retryAfter: error.retryAfter }),
    };
  }
  if (error instanceof NetworkError) return { kind: "network" };
  return { kind: "unknown" };
}

/** True for a problem with this code. */
export function isCode(failure: Failure, code: string): boolean {
  return failure.kind === "problem" && failure.code === code;
}

/**
 * The message for a failure. `has` says whether the catalog knows a key: a
 * code without text falls back to the general one.
 */
export function failureMessage(
  failure: Failure,
  has: (key: string) => boolean,
): MsgRef {
  if (failure.kind === "network") {
    return { key: "error.offline.needs_connection" };
  }
  if (failure.kind === "problem") {
    const key = `error.${failure.code}`;
    if (has(key)) {
      const params = Object.fromEntries(
        Object.entries(failure.params).filter(([, value]) =>
          typeof value === "string" || typeof value === "number"
        ),
      ) as MsgRef["params"];
      return params === undefined || Object.keys(params).length === 0
        ? { key }
        : { key, params };
    }
  }
  return { key: "error.web.unknown.body" };
}

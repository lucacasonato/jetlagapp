// Errors the clients throw. A problem is the RFC 9457 body the server sent
// (05 §4.3): a code and params, never text. UI renders `error.<code>` from the
// catalog.
import { type Problem, type ProblemCode, zProblem } from "@jetlag/api";

/** The server answered with an error status. */
export class ApiProblemError extends Error {
  readonly problem: Problem;
  /** From `Retry-After`, when the server sent one. */
  readonly retryAfter: Temporal.Duration | undefined;

  constructor(problem: Problem, retryAfter?: Temporal.Duration) {
    super(problem.code);
    this.name = "ApiProblemError";
    this.problem = problem;
    this.retryAfter = retryAfter;
  }

  get code(): ProblemCode {
    return this.problem.code;
  }

  get status(): number {
    return this.problem.status;
  }
}

/** No answer came: offline, a reset connection, or a timeout. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("network", { cause });
    this.name = "NetworkError";
  }
}

export function isApiProblem(
  error: unknown,
  code?: ProblemCode,
): error is ApiProblemError {
  return error instanceof ApiProblemError &&
    (code === undefined || error.code === code);
}

/**
 * Reads an error response. A body that is not a problem (a proxy's 502 page,
 * an old server) becomes a problem the client invents from the status, so
 * callers deal with one shape.
 */
export async function problemOfResponse(
  response: Response,
): Promise<ApiProblemError> {
  let problem: Problem | undefined;
  try {
    const parsed = zProblem.safeParse(JSON.parse(await response.text()));
    if (parsed.success) problem = parsed.data;
  } catch {
    // Not JSON: fall through to the synthesized problem.
  }
  problem ??= {
    type: "about:blank",
    status: response.status,
    code: fallbackCode(response.status),
    params: {},
    requestId: response.headers.get("x-request-id") ?? "",
  };
  return new ApiProblemError(problem, retryAfterOf(response));
}

function fallbackCode(status: number): ProblemCode {
  if (status === 401) return "auth.unauthenticated";
  if (status === 403) return "auth.forbidden";
  if (status === 429) return "rate_limit.exceeded";
  if (status === 502 || status === 503 || status === 504) {
    return "server.unavailable";
  }
  if (status >= 500) return "server.internal";
  return "request.malformed";
}

/** `Retry-After` in whole seconds. The HTTP-date form is not used by our server. */
function retryAfterOf(response: Response): Temporal.Duration | undefined {
  const value = response.headers.get("retry-after");
  if (value === null || !/^\d{1,5}$/.test(value)) return undefined;
  return Temporal.Duration.from({ seconds: Number(value) });
}

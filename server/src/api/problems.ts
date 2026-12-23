// RFC 9457 problems (05 §4.3). Handlers and middleware throw `problem(...)`.
// oRPC's own errors (validation, malformed requests) are mapped to codes here.
// Bodies carry codes and params only: never `title`, `detail` or a message.
import { ORPCError, ValidationError } from "@orpc/server";
import {
  type FieldError,
  type FieldErrorCode,
  isFieldErrorCode,
  isProblemCode,
  type Problem,
  type ProblemCode,
  type ProblemData,
  type ProblemParams,
  PROBLEMS,
  problemTypeUri,
} from "@jetlag/api";

export type ProblemError = ORPCError<ProblemCode, ProblemData>;

/** An error that becomes the problem `code` with the status from the registry. */
export function problem(
  code: ProblemCode,
  data: ProblemData = {},
): ProblemError {
  return new ORPCError(code, { status: PROBLEMS[code].status, data });
}

/** Status, code and details of a problem, before request-specific fields. */
export interface ProblemCore {
  code: ProblemCode;
  status: number;
  params: ProblemParams;
  errors?: FieldError[];
}

const CODE_LIKE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const SAFE_PARAMS = [
  "expected",
  "origin",
  "minimum",
  "maximum",
  "inclusive",
  "format",
  "multipleOf",
] as const;

interface Issue {
  message?: unknown;
  path?: readonly unknown[];
  [key: string]: unknown;
}

function pointer(path: readonly unknown[] | undefined): string {
  return (path ?? [])
    .map((segment) => {
      const key =
        typeof segment === "object" && segment !== null && "key" in segment
          ? (segment as { key: unknown }).key
          : segment;
      return "/" + String(key).replaceAll("~", "~0").replaceAll("/", "~1");
    })
    .join("");
}

/** A field error from a Standard Schema issue, as Zod reports it. */
export function fieldErrorFromIssue(issue: Issue): FieldError {
  const params: ProblemParams = {};
  const explicit = (issue["params"] as { code?: unknown } | undefined)?.code;
  let code: FieldErrorCode = "validation.custom";
  if (typeof explicit === "string" && isFieldErrorCode(explicit)) {
    code = explicit;
  } else if (
    typeof issue.message === "string" && CODE_LIKE.test(issue.message) &&
    isFieldErrorCode(issue.message)
  ) {
    code = issue.message;
  } else if (issue["code"] === "invalid_type") {
    // Zod doesn't keep the input on the issue. Only the message says so.
    code = typeof issue.message === "string" &&
        issue.message.endsWith("received undefined")
      ? "validation.required"
      : "validation.invalid_type";
  } else if (typeof issue["code"] === "string") {
    const candidate = `validation.${issue["code"]}`;
    if (isFieldErrorCode(candidate)) code = candidate;
  }
  for (const name of SAFE_PARAMS) {
    const value = issue[name];
    if (
      typeof value === "string" || typeof value === "number" ||
      typeof value === "boolean"
    ) {
      params[name] = value;
    } else if (typeof value === "bigint") {
      params[name] = value.toString();
    }
  }
  return { pointer: pointer(issue.path), code, params };
}

/** oRPC strips issues down to message and path. The original ones keep the Zod code. */
function issuesOf(error: ORPCError<string, unknown>): Issue[] | undefined {
  if (error.cause instanceof ValidationError) {
    return [...error.cause.issues] as Issue[];
  }
  const data = error.data as { issues?: unknown } | undefined;
  return Array.isArray(data?.issues) ? (data.issues as Issue[]) : undefined;
}

/** Maps any `ORPCError` to a problem. Unknown errors are `server.internal`. */
export function problemCoreOf(error: ORPCError<string, unknown>): ProblemCore {
  if (isProblemCode(error.code)) {
    const data = (error.data ?? {}) as ProblemData;
    return {
      code: error.code,
      status: PROBLEMS[error.code].status,
      params: data.params ?? {},
      ...(data.errors === undefined ? {} : { errors: data.errors }),
    };
  }
  switch (error.code) {
    case "BAD_REQUEST": {
      const issues = issuesOf(error);
      if (issues !== undefined) {
        return {
          code: "request.invalid",
          status: PROBLEMS["request.invalid"].status,
          params: {},
          errors: issues.map(fieldErrorFromIssue),
        };
      }
      return coreOf("request.malformed");
    }
    case "NOT_FOUND":
      return coreOf("route.not_found");
    case "METHOD_NOT_SUPPORTED":
      return coreOf("route.method_not_allowed");
    case "UNAUTHORIZED":
      return coreOf("auth.unauthenticated");
    case "FORBIDDEN":
      return coreOf("auth.forbidden");
    case "SERVICE_UNAVAILABLE":
      return coreOf("server.unavailable");
    default:
      return coreOf("server.internal");
  }
}

function coreOf(code: ProblemCode): ProblemCore {
  return { code, status: PROBLEMS[code].status, params: {} };
}

export function coreOfCode(
  code: ProblemCode,
  data: ProblemData = {},
): ProblemCore {
  return {
    ...coreOf(code),
    params: data.params ?? {},
    ...(data.errors === undefined ? {} : { errors: data.errors }),
  };
}

export interface ProblemRequestInfo {
  requestId: string;
  traceId?: string | undefined;
  instance: string;
  typeBase: string;
}

export function toProblem(
  core: ProblemCore,
  info: ProblemRequestInfo,
): Problem {
  return {
    type: problemTypeUri(core.code, info.typeBase),
    status: core.status,
    code: core.code,
    params: core.params,
    instance: info.instance,
    ...(info.traceId === undefined ? {} : { traceId: info.traceId }),
    requestId: info.requestId,
    ...(core.errors === undefined ? {} : { errors: core.errors }),
  };
}

export const PROBLEM_JSON = "application/problem+json";

export function problemResponse(
  core: ProblemCore,
  info: ProblemRequestInfo,
  headers: HeadersInit = {},
): Response {
  const response = new Response(JSON.stringify(toProblem(core, info)), {
    status: core.status,
    headers,
  });
  response.headers.set("content-type", PROBLEM_JSON);
  return response;
}

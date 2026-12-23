// The HTTP edge of the API: builds the request context, runs the oRPC
// OpenAPI handler and turns every error into an RFC 9457 problem response.
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { type ContractRouter, type Meta, ORPCError } from "@orpc/server";
import {
  assertPolicies,
  listRoutes,
  type ProblemCode,
  type RouteInfo,
  type RouteMeta,
} from "@jetlag/api";
import type { ApiContext, ApiServices, RequestState } from "./context.ts";
import { assertPoliciesEnforceable } from "./policy.ts";
import {
  coreOfCode,
  problemCoreOf,
  type ProblemRequestInfo,
  problemResponse,
} from "./problems.ts";
import { activeTraceId } from "../otel.ts";

export interface ApiResult {
  response: Response;
  /** Label for logs: the procedure (`server.status`) or `unmatched`. */
  route: string;
  userId?: string;
  /** The error behind a 5xx, for logging. Never sent to the client. */
  internalError?: unknown;
}

export interface ApiHandler {
  /** Answers any request: `/v1` routes, and a problem for everything else. */
  handle(request: Request): Promise<ApiResult>;
  /** A problem response without running any route, such as a 500. */
  problem(request: Request, code: ProblemCode): Response;
  routes: readonly RouteInfo[];
}

/** Anything the API owns. Other paths belong to the rest of the server. */
export function isApiPath(pathname: string): boolean {
  return pathname === "/v1" || pathname.startsWith("/v1/");
}

async function sha256Hex(
  parts: readonly (string | Uint8Array)[],
): Promise<string> {
  const encoder = new TextEncoder();
  const chunks = parts.map((p) =>
    typeof p === "string" ? encoder.encode(p) : p
  );
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  const digest = await crypto.subtle.digest("SHA-256", joined);
  return Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  )
    .join("");
}

function clientKeyOf(request: Request): string {
  // TODO(PLAT-04): trust only the proxy's header once Railway's hop count is known.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]
    ?.trim();
  return forwarded === undefined || forwarded === "" ? "unknown" : forwarded;
}

/** `/v1/rooms/{roomId}` as a matcher for paths. */
function pathMatcher(httpPath: string): RegExp {
  const source = httpPath.split("/").map((segment) =>
    /^\{\+?[^}]+\}$/.test(segment) ? "[^/]+" : escapeRegExp(segment)
  ).join("/");
  return new RegExp(`^${source}$`);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds the handler for a contract's router. Throws if a route has no policy
 * or a policy the services can't enforce, so a bad build never starts.
 */
export function createApiHandler(options: {
  contract: ContractRouter<Meta>;
  // deno-lint-ignore no-explicit-any
  router: any;
  services: ApiServices;
}): ApiHandler {
  const { contract, router, services } = options;
  assertPolicies(contract);
  const routes = listRoutes(contract);
  assertPoliciesEnforceable(routes, services);
  const secretRoutes = new Set(
    routes.filter((r) =>
      (r.procedure["~orpc"].meta as RouteMeta).secretOutput === true
    ).map((r) => r.path.join(".")),
  );
  const matchers = routes.map((r) => ({
    method: r.method,
    pattern: pathMatcher(r.httpPath),
  }));

  const handler = new OpenAPIHandler<ApiContext>(router, {
    customErrorResponseBodyEncoder: (error) => {
      const core = problemCoreOf(error);
      return {
        code: core.code,
        status: core.status,
        params: core.params,
        ...(core.errors === undefined ? {} : { errors: core.errors }),
      };
    },
    clientInterceptors: [
      async ({ next, context, path }) => {
        context.state.route = path.join(".");
        try {
          return await next();
        } catch (error) {
          if (!(error instanceof ORPCError) || error.status >= 500) {
            context.state.internalError = error;
          }
          throw error;
        }
      },
    ],
  });

  async function handle(request: Request): Promise<ApiResult> {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const info: ProblemRequestInfo = {
      requestId,
      traceId: activeTraceId(),
      instance: url.pathname,
      typeBase: services.problemTypeBase,
    };
    const finish = (response: Response, route: string, userId?: string) => {
      response.headers.set("x-request-id", requestId);
      return { response, route, ...(userId === undefined ? {} : { userId }) };
    };

    if (!isApiPath(url.pathname)) {
      return finish(
        problemResponse(coreOfCode("route.not_found"), info),
        "unmatched",
      );
    }

    const principal = await services.authenticator.authenticate(request)
      .catch(() => null);
    const readOnly = request.method === "GET" || request.method === "HEAD";
    const state: RequestState = {
      replayed: false,
      route: null,
      internalError: undefined,
    };
    const context: ApiContext = {
      services,
      requestId,
      principal,
      clientKey: clientKeyOf(request),
      http: {
        method: request.method,
        idempotencyKey: request.headers.get("idempotency-key"),
        fingerprint: readOnly ? null : await sha256Hex([
          `${request.method} ${url.pathname}${url.search}\n`,
          new Uint8Array(await request.clone().arrayBuffer()),
        ]),
      },
      state,
    };

    let result;
    try {
      result = await handler.handle(request, { context });
    } catch {
      return finish(
        problemResponse(coreOfCode("server.internal"), info),
        state.route ?? "unmatched",
        principal?.userId,
      );
    }

    if (!result.matched) {
      const allowed = matchers.filter((m) => m.pattern.test(url.pathname))
        .map((m) => m.method);
      if (allowed.length > 0) {
        return finish(
          problemResponse(coreOfCode("route.method_not_allowed"), info, {
            allow: [...new Set(allowed)].sort().join(", "),
          }),
          "unmatched",
        );
      }
      return finish(
        problemResponse(coreOfCode("route.not_found"), info),
        "unmatched",
      );
    }

    const route = state.route ?? "unmatched";
    let response = result.response;
    if (response.status >= 400) {
      const core = await response.json() as ReturnType<typeof problemCoreOf>;
      response = problemResponse(core, info);
    }
    if (state.replayed) response.headers.set("idempotency-replayed", "true");
    if (secretRoutes.has(route)) {
      response.headers.set("cache-control", "no-store");
    }
    return Object.assign(finish(response, route, principal?.userId), {
      internalError: state.internalError,
    });
  }

  function problemFor(request: Request, code: ProblemCode): Response {
    const response = problemResponse(coreOfCode(code), {
      requestId: crypto.randomUUID(),
      traceId: activeTraceId(),
      instance: new URL(request.url).pathname,
      typeBase: services.problemTypeBase,
    });
    return response;
  }

  return { handle, problem: problemFor, routes };
}

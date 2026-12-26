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
import {
  type ApiContext,
  type ApiServices,
  type RequestState,
  userIdOf,
} from "./context.ts";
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
  handle(request: Request, peer?: string): Promise<ApiResult>;
  /** A problem response without running any route, such as a 500. */
  problem(request: Request, code: ProblemCode): Response;
  routes: readonly RouteInfo[];
}

/**
 * Anything the API owns: `/v1` and the admin API under `/admin/`. Other paths
 * belong to the rest of the server.
 */
export function isApiPath(pathname: string): boolean {
  return pathname === "/v1" || pathname.startsWith("/v1/") ||
    pathname.startsWith("/admin/");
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

/**
 * The address of the client. `X-Forwarded-For` is a list that each proxy
 * extends with the address it received the request from, so the entries on
 * the left are whatever the client wrote and can be anything. Only the entry
 * `hops` places from the right was added by a proxy we trust. Without trusted
 * proxies, or when the list is shorter than that, the address of the socket
 * peer is used.
 */
export function clientKeyOf(
  headers: Headers,
  hops: number,
  peer: string | undefined,
): string {
  if (hops > 0) {
    const entries = (headers.get("x-forwarded-for") ?? "").split(",")
      .map((e) => e.trim());
    const entry = entries[entries.length - hops];
    if (entries.length >= hops && entry !== undefined && entry !== "") {
      return entry;
    }
  }
  return peer === undefined || peer === "" ? "unknown" : peer;
}

/**
 * The request body, or `null` if it is bigger than `max`. Reads from a clone,
 * so the handler can still read the original.
 */
async function readBody(
  request: Request,
  max: number | undefined,
): Promise<Uint8Array | null> {
  if (max === undefined) {
    return new Uint8Array(await request.clone().arrayBuffer());
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  const reader = request.clone().body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** `/v1/rooms/{roomId}` as a matcher for paths. */
/**
 * The path a request is fingerprinted under. The two routes that deliver a
 * game action (`/intents` and the courier's `/courier/intents`) are one
 * operation and either may arrive first, so one key means one action on both
 * (05 §4.6.4).
 */
export function fingerprintPath(pathname: string): string {
  return pathname.replace(
    /^(\/v1\/games\/[^/]+)\/courier\/intents$/,
    "$1/intents",
  );
}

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
  const nullAs204 = new Set(
    routes.filter((r) =>
      (r.procedure["~orpc"].meta as RouteMeta).nullAs204 === true
    ).map((r) => r.path.join(".")),
  );
  const cacheControl = new Map(
    routes.flatMap((r) => {
      const value = (r.procedure["~orpc"].meta as RouteMeta).cacheControl;
      return value === undefined ? [] : [[r.path.join("."), value] as const];
    }),
  );
  const matchers = routes.map((r) => ({
    method: r.method,
    pattern: pathMatcher(r.httpPath),
    maxBodyBytes: r.maxBodyBytes,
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

  async function handle(
    request: Request,
    peer?: string,
  ): Promise<ApiResult> {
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
    const limit = matchers.find((m) =>
      m.method === request.method && m.pattern.test(url.pathname)
    )?.maxBodyBytes;
    const body = readOnly ? null : await readBody(request, limit);
    if (!readOnly && body === null) {
      return finish(
        problemResponse(coreOfCode("request.too_large"), info),
        "unmatched",
      );
    }
    const state: RequestState = {
      replayed: false,
      route: null,
      internalError: undefined,
      setCookies: [],
    };
    const context: ApiContext = {
      services,
      requestId,
      principal,
      clientKey: clientKeyOf(
        request.headers,
        services.trustedProxyHops ?? 0,
        peer,
      ),
      http: {
        method: request.method,
        idempotencyKey: request.headers.get("idempotency-key"),
        headers: request.headers,
        fingerprint: body === null ? null : await sha256Hex([
          `${request.method} ${fingerprintPath(url.pathname)}${url.search}\n`,
          body,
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
        userIdOf(principal),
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
    // A nullable output that is `null` means "nothing to offer".
    if (
      nullAs204.has(route) && response.status === 200 &&
      (await response.clone().text()) === "null"
    ) {
      response = new Response(null, { status: 204, headers: response.headers });
      response.headers.delete("content-type");
      response.headers.delete("content-length");
    }
    if (state.replayed) response.headers.set("idempotency-replayed", "true");
    for (const cookie of state.setCookies) {
      response.headers.append("set-cookie", cookie);
    }
    if (secretRoutes.has(route)) {
      response.headers.set("cache-control", "no-store");
    } else if (response.status === 200 && cacheControl.has(route)) {
      response.headers.set("cache-control", cacheControl.get(route)!);
    }
    return Object.assign(finish(response, route, userIdOf(principal)), {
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

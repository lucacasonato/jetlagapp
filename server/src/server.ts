import { BuildInputs, BuildRequest } from "@jetlag/maps-protocol";
import type { DevRoutes } from "./dev.ts";
import type { MapBuilds } from "./maps/builds.ts";
import { systemClock } from "@jetlag/time";
import { contract } from "@jetlag/api";
import {
  anonymousAuthenticator,
  type ApiServices,
  createApiHandler,
  MemoryIdempotencyStore,
  router,
  unlimitedRateLimiter,
} from "./api/mod.ts";
import { inflateRequest } from "./api/gzip.ts";
import type { Auth } from "./auth/mod.ts";
import type { Logger } from "./log.ts";
import {
  isUpgrade,
  type RealtimeGateway,
  type StreamCatchup,
  upgradeToGateway,
} from "./realtime/mod.ts";
import { recordHttpDuration } from "./metrics.ts";

/** Throws if the dependency isn't usable. SRV-02 adds the SQLite checks. */
export interface ReadinessCheck {
  name: string;
  check(): Promise<void> | void;
}

export interface AppOptions {
  logger: Logger;
  readiness?: readonly ReadinessCheck[];
  /**
   * Dev-only stub that drives a map build end to end. Routes exist only when
   * this is set. TODO(MAP-06a): replaced by the maps API (drafts, publish,
   * versions) with auth and entitlement checks.
   */
  mapBuilds?: MapBuilds;
  /**
   * Accounts and sessions. Without it every request is anonymous and the
   * routes that need accounts answer 503.
   */
  auth?: Auth;
  /**
   * The realtime gateway (05 §4.4) and the HTTP catch-up that goes with it.
   * Without it `/v1/ws` does not exist and no game route admits anyone.
   */
  realtime?: { gateway: RealtimeGateway; catchup: StreamCatchup };
  /** Local stack and E2E routes under `/internal/dev/` (`dev.ts`). Never set in production. */
  dev?: DevRoutes | undefined;
  /** Overrides for the API layer. The defaults suit tests and the local stack. */
  api?: Partial<ApiServices>;
}

export interface App {
  /**
   * `info` is what `Deno.serve` passes: the socket peer, used as the client
   * address when no trusted proxy is configured.
   */
  handler(
    request: Request,
    info?: { remoteAddr?: { hostname?: string } },
  ): Promise<Response>;
  /** `/readyz` answers 503 from now on, so the router stops sending traffic (05 §10.4). */
  startDraining(): void;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

// TODO: credentialed CORS for the web origin (05 §4.3) is not implemented: the
// allow-list of `WEB_ORIGINS`, preflight answers, and `Access-Control-Allow-
// Credentials` for the refresh cookie. Web sign-in needs it. No owner yet.
export function createApp(options: AppOptions): App {
  const { logger } = options;
  const checks = options.readiness ?? [];
  const api = createApiHandler({
    contract,
    router,
    services: {
      clock: systemClock,
      version: "0.0.0-dev",
      authenticator: options.auth?.authenticator ?? anonymousAuthenticator,
      ...(options.auth === undefined ? {} : { auth: options.auth }),
      access: {
        // Without a gateway nobody is a member of any game.
        gameRoles: options.realtime
          ? (userId, gameId) =>
            options.realtime!.catchup.gameRoles(userId, gameId)
          : () => Promise.resolve(null),
      },
      ...(options.realtime ? { catchup: options.realtime.catchup } : {}),
      rateLimiter: options.auth?.rateLimiter ?? unlimitedRateLimiter,
      // TODO(SRV-02): the SQLite store.
      idempotency: new MemoryIdempotencyStore(),
      problemTypeBase: "/problems",
      ...options.api,
    },
  });
  let draining = false;

  async function readyz(): Promise<Response> {
    if (draining) return json({ status: "draining" }, 503);
    const results: Record<string, "ok" | "fail"> = {};
    for (const c of checks) {
      try {
        await c.check();
        results[c.name] = "ok";
      } catch (error) {
        results[c.name] = "fail";
        logger.warn("readiness.check_failed", {
          check: c.name,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
    }
    const ok = Object.values(results).every((r) => r === "ok");
    return json(
      { status: ok ? "ready" : "unavailable", checks: results },
      ok ? 200 : 503,
    );
  }

  /** Returns the route label for logs, or `null` for the health routes (not logged). */
  async function route(
    request: Request,
    peer?: string,
  ): Promise<
    {
      route: string | null;
      response: Response;
      userId?: string | undefined;
      internalError?: unknown;
    }
  > {
    const { pathname } = new URL(request.url);
    const readOnly = request.method === "GET" || request.method === "HEAD";
    if (pathname === "/healthz" || pathname === "/readyz") {
      if (!readOnly) {
        return {
          route: null,
          response: api.problem(request, "route.method_not_allowed"),
        };
      }
      return {
        route: null,
        response: pathname === "/healthz"
          ? json({ status: "ok" })
          : await readyz(),
      };
    }
    if (pathname === "/v1/ws" && options.realtime !== undefined) {
      const { gateway } = options.realtime;
      if (request.method !== "GET" || !isUpgrade(request)) {
        return {
          route: "realtime.ws",
          response: api.problem(request, "request.malformed"),
        };
      }
      if (draining || gateway.draining) {
        const response = api.problem(request, "server.unavailable");
        response.headers.set("retry-after", "5");
        return { route: "realtime.ws", response };
      }
      return {
        route: "realtime.ws",
        response: upgradeToGateway(request, gateway),
      };
    }
    if (options.dev && pathname.startsWith("/internal/dev/")) {
      const response = await options.dev.handle(request);
      if (response) return { route: "dev", response };
    }
    const builds = options.mapBuilds;
    if (builds && pathname.startsWith("/internal/map-builds")) {
      if (pathname === "/internal/map-builds" && request.method === "POST") {
        const body = await request.json().catch(() => null) as
          | { inputs?: unknown; previousVersion?: unknown }
          | null;
        const inputs = BuildInputs.safeParse(body?.inputs);
        const previous = BuildRequest.shape.previousVersion.safeParse(
          body?.previousVersion,
        );
        if (!inputs.success || !previous.success) {
          return {
            route: "map_builds.start",
            response: json({ code: "request.invalid" }, 400),
          };
        }
        const record = await builds.start(inputs.data, previous.data);
        return {
          route: "map_builds.start",
          response: json(
            {
              buildId: record.buildId,
              inputHash: record.inputHash,
              state: record.state,
            },
            202,
          ),
        };
      }
      const match = /^\/internal\/map-builds\/([^/]+)$/.exec(pathname);
      if (match && readOnly) {
        const record = builds.get(match[1]!);
        if (!record) {
          return {
            route: "map_builds.get",
            response: json({ code: "build.not_found" }, 404),
          };
        }
        const after = Number(
          new URL(request.url).searchParams.get("after") ?? 0,
        );
        return {
          route: "map_builds.get",
          response: json({
            buildId: record.buildId,
            inputHash: record.inputHash,
            state: record.state,
            result: record.result,
            events: record.events.filter((e) => e.seq > after),
          }),
        };
      }
    }
    // Position batches arrive gzipped (05 §4.4).
    const plain = await inflateRequest(request);
    if (plain === null) {
      return {
        route: "unmatched",
        response: api.problem(request, "request.malformed"),
      };
    }
    // Unmatched paths are labelled "unmatched" so tokens in URLs never reach logs.
    return await api.handle(plain, peer);
  }

  async function handler(
    request: Request,
    info?: { remoteAddr?: { hostname?: string } },
  ): Promise<Response> {
    const started = performance.now();
    let label: string | null = "unmatched";
    let response: Response;
    let userId: string | undefined;
    try {
      let internalError: unknown;
      ({ route: label, response, userId, internalError } = await route(
        request,
        info?.remoteAddr?.hostname,
      ));
      if (internalError !== undefined) {
        logger.error("http.error", {
          method: request.method,
          route: label ?? "unmatched",
          errorName: internalError instanceof Error
            ? internalError.name
            : "unknown",
        });
      }
    } catch (error) {
      logger.error("http.error", {
        method: request.method,
        route: label ?? "unmatched",
        errorName: error instanceof Error ? error.name : "unknown",
      });
      response = api.problem(request, "server.internal");
    }
    if (label !== null) {
      const elapsed = performance.now() - started;
      recordHttpDuration(
        label,
        request.method,
        response.status,
        elapsed / 1000,
      );
      const duration = Temporal.Duration.from({
        milliseconds: Math.round(elapsed),
      });
      logger.info("http.request", {
        method: request.method,
        route: label,
        status: response.status,
        duration: duration.toString(),
        ...(userId === undefined ? {} : { userId }),
      });
    }
    return response;
  }

  return {
    handler,
    startDraining() {
      draining = true;
      options.realtime?.gateway.drain();
    },
  };
}

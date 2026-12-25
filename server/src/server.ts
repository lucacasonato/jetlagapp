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
import { type CorsOptions, withCors } from "./cors.ts";
import type { Auth } from "./auth/mod.ts";
import { handleBundleAdmin } from "./bundles/admin.ts";
import type { BlobStore } from "./drivers/blob.ts";
import type { Logger } from "./log.ts";
import {
  isUpgrade,
  type RealtimeGateway,
  type StreamCatchup,
  upgradeToGateway,
} from "./realtime/mod.ts";
import {
  type ClientErrorStore,
  ErrorTelemetry,
  JsSymbolicator,
  MemoryClientErrorStore,
} from "./telemetry/mod.ts";
import { recordHttpDuration } from "./metrics.ts";
import {
  type DeadlineSource,
  deployReadiness,
  type DeployState,
  readinessJson,
} from "./deploy/mod.ts";
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";

/** What `Retry-After` says while the server drains (05 §10.4 step 3.1). */
const RETRY_AFTER_SECONDS = "5";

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
  /**
   * Origins that may call `/v1` from a browser (05 §4.3). Without it no CORS
   * header is sent, so browsers refuse cross-origin calls.
   */
  cors?: CorsOptions;
  /** Local stack and E2E routes under `/internal/dev/` (`dev.ts`). Never set in production. */
  dev?: DevRoutes | undefined;
  /** Where client error fingerprints go. Defaults to memory. */
  errorStore?: ClientErrorStore;
  /**
   * The private `symbols` bucket, for resolving JS stacks on the admin errors
   * page. Without it stacks stay unresolved.
   */
  symbols?: BlobStore;
  /** Overrides for the API layer. The defaults suit tests and the local stack. */
  api?: Partial<ApiServices>;
  /**
   * The deploy gate (05 §10.4). `games` lists what to check, `state` holds the
   * announcement and the last measured outage. Without a `token` the admin
   * routes do not exist.
   * TODO(AUTH-05): admin role and passkey step-up instead of a shared token.
   */
  deploy?: {
    state: DeployState;
    games(): Iterable<DeadlineSource>;
    token?: string | undefined;
  };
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
  /**
   * `/readyz` answers 503 from now on, so the router stops sending traffic.
   * Writes to `/v1` get `server.restarting` and new sockets are refused
   * (05 §10.4 step 3.1). Open sockets get the `drain` frame now, or later from
   * `gateway.drain()` when the caller sequences it (`announce: false`).
   */
  startDraining(options?: { announce?: boolean }): void;
  readonly draining: boolean;
}

const zPendingBody = z.object({
  expectedAt: zInstant,
  expectedDowntime: zDuration,
});

/** Constant-time comparison of two strings. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function createApp(options: AppOptions): App {
  const { logger } = options;
  const checks = options.readiness ?? [];
  const clock = options.api?.clock ?? systemClock;
  const api = createApiHandler({
    contract,
    router,
    services: {
      clock,
      version: "0.0.0-dev",
      authenticator: options.auth?.authenticator ?? anonymousAuthenticator,
      ...(options.auth === undefined ? {} : { auth: options.auth }),
      access: {
        // Without a room service nobody is in any room.
        roomRole: options.api?.rooms
          ? (userId, roomId) =>
            Promise.resolve(options.api!.rooms!.roleOf(userId, roomId))
          : () => Promise.resolve(null),
        // Without a gateway nobody is a member of any game.
        gameRoles: options.realtime
          ? (userId, gameId) =>
            options.realtime!.catchup.gameRoles(userId, gameId)
          : () => Promise.resolve(null),
      },
      ...(options.realtime ? { catchup: options.realtime.catchup } : {}),
      ...(options.deploy
        ? { deployPending: () => options.deploy!.state.pending }
        : {}),
      rateLimiter: options.auth?.rateLimiter ?? unlimitedRateLimiter,
      // Tests and the bare app use memory. `startServer` passes the SQLite
      // store, and sweeps it and the error store (`jobs/sweeper.ts`).
      idempotency: new MemoryIdempotencyStore(),
      // TODO(PLAT-11): run `symbolicatePending()` on a schedule (the
      // media-worker job in 05 §9.4). Until then stacks resolve when an admin
      // opens a fingerprint.
      errors: new ErrorTelemetry({
        clock,
        logger,
        store: options.errorStore ?? new MemoryClientErrorStore(),
        // New fingerprints per bundle can freeze a live-update rollout.
        onRecorded: (recorded) => {
          try {
            options.api?.bundles?.observeError({
              fingerprint: recorded.fingerprint,
              bundleId: recorded.report.release.bundleId,
              count: recorded.count,
              isNew: recorded.isNew,
              now: recorded.now,
            });
          } catch (error) {
            logger.error("bundle.observe_failed", {
              errorName: error instanceof Error ? error.name : "unknown",
            });
          }
        },
        ...(options.symbols === undefined
          ? {}
          : { symbolicator: new JsSymbolicator(options.symbols) }),
      }),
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

  /** The deploy gate's admin routes. Only called when a token is configured. */
  async function admin(
    request: Request,
    pathname: string,
  ): Promise<{ route: string; response: Response }> {
    const deploy = options.deploy!;
    const given = /^Bearer (.+)$/.exec(
      request.headers.get("authorization") ?? "",
    );
    if (given === null || !sameSecret(given[1]!, deploy.token!)) {
      return {
        route: "admin.denied",
        response: api.problem(request, "auth.unauthenticated"),
      };
    }
    if (pathname === "/admin/deploy-readiness" && request.method === "GET") {
      const report = deployReadiness(deploy.games(), clock.now());
      const { pending, lastOutage } = deploy.state;
      return {
        route: "admin.deploy_readiness",
        response: json(
          readinessJson(report, { draining, pending, lastOutage }),
        ),
      };
    }
    if (pathname === "/admin/deploy-pending") {
      if (request.method === "DELETE") {
        deploy.state.clearPending();
        return { route: "admin.deploy_pending", response: json({}) };
      }
      if (request.method === "PUT") {
        const body = zPendingBody.safeParse(
          await request.json().catch(() => null),
        );
        if (!body.success) {
          return {
            route: "admin.deploy_pending",
            response: api.problem(request, "request.invalid"),
          };
        }
        deploy.state.announce(body.data);
        logger.info("deploy.announced", {
          expectedAt: body.data.expectedAt,
          expectedDowntime: body.data.expectedDowntime,
        });
        return {
          route: "admin.deploy_pending",
          response: json({
            expectedAt: body.data.expectedAt.toString({
              fractionalSecondDigits: 3,
            }),
            expectedDowntime: body.data.expectedDowntime.toString(),
          }),
        };
      }
    }
    const bundleReply = await handleBundleAdmin(
      request,
      pathname,
      options.api?.bundles,
      () => api.problem(request, "request.invalid"),
    );
    if (bundleReply !== null) return bundleReply;
    return {
      route: "admin.unmatched",
      response: api.problem(request, "route.method_not_allowed"),
    };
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
    // The token routes: the deploy gate and the live-update release. The
    // other `/admin/` paths are the admin API with its own sign-in.
    if (
      options.deploy?.token &&
      (pathname === "/admin/deploy-readiness" ||
        pathname === "/admin/deploy-pending" ||
        pathname === "/admin/app/bundles" ||
        pathname.startsWith("/admin/app/channels/"))
    ) {
      return await admin(request, pathname);
    }
    if (
      draining && pathname.startsWith("/v1/") && !readOnly &&
      request.method !== "OPTIONS"
    ) {
      // Intents are refused with a retryable problem. The client keeps them
      // queued under their idempotency keys (05 §10.4).
      const response = api.problem(request, "server.restarting");
      response.headers.set("retry-after", RETRY_AFTER_SECONDS);
      return { route: "draining", response };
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
    const result = await api.handle(plain, peer);
    // The manifest is public and carries no credentials. The web view of a
    // shell loads from another origin (`capacitor://localhost`, 05 §1.5).
    if (result.route === "app.bundle") {
      result.response.headers.set("access-control-allow-origin", "*");
    }
    return result;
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
    // Nothing here is a page, so a browser must never guess a type.
    if (response.status !== 101) {
      response.headers.set("x-content-type-options", "nosniff");
    }
    return options.cors === undefined
      ? response
      : withCors(request, response, options.cors);
  }

  return {
    handler,
    startDraining({ announce = true } = {}) {
      draining = true;
      if (announce) options.realtime?.gateway.drain();
    },
    get draining() {
      return draining;
    },
  };
}

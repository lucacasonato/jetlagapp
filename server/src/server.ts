import type { Logger } from "./log.ts";

/** Throws if the dependency isn't usable. SRV-02 adds the SQLite checks. */
export interface ReadinessCheck {
  name: string;
  check(): Promise<void> | void;
}

export interface AppOptions {
  logger: Logger;
  readiness?: readonly ReadinessCheck[];
}

export interface App {
  handler(request: Request): Promise<Response>;
  /** `/readyz` answers 503 from now on, so the router stops sending traffic (05 §10.4). */
  startDraining(): void;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function createApp(options: AppOptions): App {
  const { logger } = options;
  const checks = options.readiness ?? [];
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
  ): Promise<{ route: string | null; response: Response }> {
    const { pathname } = new URL(request.url);
    const readOnly = request.method === "GET" || request.method === "HEAD";
    if (pathname === "/healthz" || pathname === "/readyz") {
      if (!readOnly) {
        return {
          route: null,
          response: json({ error: "method_not_allowed" }, 405),
        };
      }
      return {
        route: null,
        response: pathname === "/healthz"
          ? json({ status: "ok" })
          : await readyz(),
      };
    }
    // TODO(SRV-03): oRPC handler for /v1/*, RFC 9457 errors.
    // Unmatched paths are labelled "unmatched" so tokens in URLs never reach logs.
    return { route: "unmatched", response: json({ error: "not_found" }, 404) };
  }

  async function handler(request: Request): Promise<Response> {
    const started = performance.now();
    let label: string | null = "unmatched";
    let response: Response;
    try {
      ({ route: label, response } = await route(request));
    } catch (error) {
      logger.error("http.error", {
        method: request.method,
        route: label ?? "unmatched",
        errorName: error instanceof Error ? error.name : "unknown",
      });
      response = json({ error: "internal" }, 500);
    }
    if (label !== null) {
      const duration = Temporal.Duration.from({
        milliseconds: Math.round(performance.now() - started),
      });
      logger.info("http.request", {
        method: request.method,
        route: label,
        status: response.status,
        duration: duration.toString(),
      });
    }
    return response;
  }

  return {
    handler,
    startDraining() {
      draining = true;
    },
  };
}

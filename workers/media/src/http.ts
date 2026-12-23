// The worker's HTTP interface for the api, on the private network:
//   POST /v1/process   process one file and answer with the result
//   GET  /healthz      the process is up
//   GET  /readyz       the process takes work (503 while it drains)
import {
  type ProcessResult,
  zProcessRequest,
} from "../../../server/src/media/protocol.ts";
import type { Logger } from "../../../server/src/log.ts";
import { timingSafeEqual } from "node:crypto";
import { type JobDeps, runStep } from "./job.ts";

export interface HandlerOptions {
  deps: JobDeps;
  token: string;
  logger: Logger;
  /** Files processed at once. More are answered with 503. */
  concurrency: number;
  /** For tests: replaces the job. */
  run?: (
    request: Parameters<typeof runStep>[0],
    deps: JobDeps,
  ) => Promise<ProcessResult>;
}

export interface WorkerHandler {
  handle(request: Request): Promise<Response>;
  /** Refuses new work and resolves when the running jobs are done. */
  drain(): Promise<void>;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

async function authorized(request: Request, token: string): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const digest = async (text: string) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    );
  return timingSafeEqual(
    await digest(header.slice("Bearer ".length)),
    await digest(token),
  );
}

export function createHandler(options: HandlerOptions): WorkerHandler {
  const { deps, logger } = options;
  const run = options.run ?? runStep;
  let running = 0;
  let draining = false;

  return {
    async drain() {
      draining = true;
      while (running > 0) await new Promise((r) => setTimeout(r, 100));
    },

    async handle(request) {
      const { pathname } = new URL(request.url);
      const readOnly = request.method === "GET" || request.method === "HEAD";
      if (pathname === "/healthz" && readOnly) return json({ status: "ok" });
      if (pathname === "/readyz" && readOnly) {
        return draining
          ? json({ status: "draining" }, 503)
          : json({ status: "ready", running });
      }
      if (pathname !== "/v1/process") return json({ code: "not_found" }, 404);
      if (!await authorized(request, options.token)) {
        return json({ code: "unauthorized" }, 401);
      }
      if (request.method !== "POST") {
        return json({ code: "method_not_allowed" }, 405);
      }
      const parsed = zProcessRequest.safeParse(
        await request.json().catch(() => undefined),
      );
      if (!parsed.success) return json({ code: "input.invalid" }, 400);
      if (draining || running >= options.concurrency) {
        return new Response(JSON.stringify({ code: "busy" }), {
          status: 503,
          headers: { "content-type": "application/json", "retry-after": "5" },
        });
      }

      const job = parsed.data;
      running++;
      const started = performance.now();
      try {
        const result = await run(job, deps);
        logger.info("media.worker.job", {
          mediaId: job.mediaId,
          kind: job.kind,
          outcome: result.outcome,
          reason: result.outcome === "rejected" ? result.reason : undefined,
          duration: Temporal.Duration.from({
            milliseconds: Math.round(performance.now() - started),
          }),
        });
        return json(result);
      } catch (error) {
        logger.error("media.worker.job_failed", {
          mediaId: job.mediaId,
          kind: job.kind,
          errorName: error instanceof Error ? error.name : "unknown",
        });
        return json({ code: "internal" }, 500);
      } finally {
        running--;
      }
    },
  };
}

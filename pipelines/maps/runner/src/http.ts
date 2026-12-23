import { timingSafeEqual } from "node:crypto";
import { BuildRequest, computeInputHash } from "@jetlag/maps-protocol";
import { DrainingError, type JobManager } from "./jobs.ts";

export interface HandlerOptions {
  jobs: JobManager;
  token: string;
  keepAlive?: Temporal.Duration;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const problem = (status: number, code: string): Response =>
  json({ code }, status);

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

const HASH = /^[0-9a-f]{64}$/;

/** The pipeline's HTTP interface for the api (see `@jetlag/maps-protocol`). */
export function createHandler(
  options: HandlerOptions,
): (request: Request) => Promise<Response> {
  const { jobs } = options;

  return async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    const readOnly = request.method === "GET" || request.method === "HEAD";

    if (path === "/healthz" && readOnly) return json({ status: "ok" });
    if (path === "/readyz" && readOnly) {
      return jobs.draining
        ? json({ status: "draining" }, 503)
        : json({ status: "ready", running: jobs.running });
    }
    if (!path.startsWith("/v1/jobs")) return problem(404, "not_found");
    if (!await authorized(request, options.token)) {
      return problem(401, "unauthorized");
    }

    if (path === "/v1/jobs") {
      if (request.method !== "POST") return problem(405, "method_not_allowed");
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return problem(400, "input.invalid");
      }
      const parsed = BuildRequest.safeParse(body);
      if (!parsed.success) return problem(400, "input.invalid");
      if (
        await computeInputHash(parsed.data.inputs) !== parsed.data.inputHash
      ) {
        return problem(400, "input.hash_mismatch");
      }
      try {
        const { status, created } = jobs.submit(parsed.data);
        return json({ status, created }, created ? 202 : 200);
      } catch (error) {
        if (error instanceof DrainingError) {
          return problem(503, "draining");
        }
        throw error;
      }
    }

    const match = /^\/v1\/jobs\/([^/]+)(\/events)?$/.exec(path);
    if (!match || !HASH.test(match[1]!)) return problem(404, "not_found");
    if (!readOnly) return problem(405, "method_not_allowed");
    const hash = match[1]!;

    if (match[2] === undefined) {
      const status = jobs.status(hash);
      return status ? json(status) : problem(404, "job.not_found");
    }

    if (!jobs.status(hash)) return problem(404, "job.not_found");
    const afterParam = url.searchParams.get("after") ?? "0";
    if (!/^\d+$/.test(afterParam)) return problem(400, "input.invalid");
    // Not `request.signal`: Deno aborts it as soon as the response is returned.
    // The stream's own `cancel` is what tells us the client has gone.
    const gone = new AbortController();
    const iterator = jobs.events(hash, Number(afterParam), {
      signal: gone.signal,
      keepAlive: options.keepAlive,
    });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        // A blank line is the keep-alive.
        controller.enqueue(
          encoder.encode(value === null ? "\n" : `${JSON.stringify(value)}\n`),
        );
      },
      cancel() {
        gone.abort();
        return iterator.return(undefined).then(() => {});
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson",
        "cache-control": "no-store",
      },
    });
  };
}

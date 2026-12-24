// The relay between Deno's OTLP exporter and Railway's collector (PLAT-09).
// It fails closed: a body it can't read and clean, or can't deliver, is
// dropped and counted. Nothing is ever forwarded unscrubbed.
import { type Json, scrubOtlp } from "./scrub.ts";

export interface RelayOptions {
  /** Base URL of the real collector, without a signal path. */
  upstream: string;
  /** Headers the collector needs, such as its authorization. */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  /** Gets one JSON line per report of failures. Defaults to the console. */
  log?: (line: string) => void;
  now?: () => Temporal.Instant;
}

const SIGNALS = new Set(["/v1/traces", "/v1/metrics", "/v1/logs"]);

/** At most one `otlp_scrub.forward_failed` line per this long. */
export const LOG_INTERVAL = Temporal.Duration.from({ seconds: 60 });

export type FailureReason =
  | "unsupported_content_type"
  | "unreadable_body"
  | "upstream_status"
  | "upstream_unreachable";

async function readJson(request: Request): Promise<Json> {
  let body = request.body;
  if (body === null) return null;
  if (request.headers.get("content-encoding") === "gzip") {
    body = body.pipeThrough(new DecompressionStream("gzip"));
  }
  return JSON.parse(await new Response(body).text()) as Json;
}

export interface Relay {
  (request: Request): Promise<Response>;
  /** Failures since the relay started. */
  readonly failures: number;
}

export function createRelay(options: RelayOptions): Relay {
  const send = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.log(line));
  const now = options.now ?? (() => Temporal.Now.instant());
  const base = options.upstream.replace(/\/+$/, "");
  let failures = 0;
  let reported = 0;
  let lastLogged: Temporal.Instant | undefined;

  /** Counts every failure and logs at most one line a minute. */
  function failed(reason: FailureReason, path: string, status?: number): void {
    failures++;
    const at = now();
    if (
      lastLogged !== undefined &&
      Temporal.Duration.compare(at.since(lastLogged), LOG_INTERVAL) < 0
    ) return;
    log(JSON.stringify({
      message: "otlp_scrub.forward_failed",
      level: "error",
      timestamp: at.toString({ fractionalSecondDigits: 3 }),
      event: "otlp_scrub.forward_failed",
      reason,
      path,
      ...(status === undefined ? {} : { status }),
      failures: failures - reported,
      totalFailures: failures,
    }));
    reported = failures;
    lastLogged = at;
  }

  const handle = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (!SIGNALS.has(pathname) || request.method !== "POST") {
      await request.body?.cancel();
      return new Response(null, { status: 404 });
    }
    const type = request.headers.get("content-type") ?? "";
    if (!type.startsWith("application/json")) {
      // The exporter needs OTEL_EXPORTER_OTLP_PROTOCOL=http/json.
      await request.body?.cancel();
      failed("unsupported_content_type", pathname);
      return new Response(null, { status: 415 });
    }
    let payload: Json;
    try {
      payload = await readJson(request);
    } catch {
      failed("unreadable_body", pathname);
      return new Response(null, { status: 400 });
    }
    try {
      const response = await send(`${base}${pathname}`, {
        method: "POST",
        headers: { ...options.headers, "content-type": "application/json" },
        body: JSON.stringify(scrubOtlp(payload)),
      });
      await response.body?.cancel();
      if (response.status >= 400) {
        failed("upstream_status", pathname, response.status);
      }
      // The exporter retries on 429 and 5xx, so those pass through as they are.
      return new Response(null, { status: response.status });
    } catch {
      failed("upstream_unreachable", pathname);
      return new Response(null, { status: 502 });
    }
  };
  return Object.defineProperty(handle, "failures", {
    get: () => failures,
  }) as Relay;
}

/** `k1=v1,k2=v2` as in `OTEL_EXPORTER_OTLP_HEADERS`. Values may be URL encoded. */
export function parseHeaders(
  text: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (text ?? "").split(",")) {
    const i = pair.indexOf("=");
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

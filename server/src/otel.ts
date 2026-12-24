import { scrubText, scrubUrl } from "@jetlag/api/scrub";
import {
  type Attributes,
  type Span,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

/**
 * OTel setup (05 §9.1). Deno's built-in OTel is switched on by the
 * environment (`OTEL_DENO=true`, plus the `OTEL_EXPORTER_OTLP_*` variables
 * Railway injects), so there is nothing to register here. This module only
 * gives the rest of the server the pieces it needs:
 *
 * - `activeTraceId()` so log lines can carry `traceId`.
 * - `withSpan()` for custom spans, with geo attributes dropped and string
 *   values scrubbed. Deno doesn't take custom span processors, so the
 *   scrubbing happens when the span is created instead (05 §9.3).
 *
 * This does not reach Deno's own spans (`Deno.serve`, `fetch`), which record
 * `url.full` and `url.query`. `tools/otlp-scrub` cleans those: the exporter
 * points at it (see deploy/railway/observability.md).
 *
 * `OTEL_DENO_CONSOLE=ignore` belongs in the deployed environment, because
 * stdout is already captured as logs.
 */

const tracer = trace.getTracer("@jetlag/server");

const GEO_KEY =
  /(^|\.)(lat|lng|lon|latitude|longitude|coords?|coordinates)$|^geo\./i;

const URL_KEY = /^(url\.full|url\.path|http\.url|http\.target)$/;
const DROPPED_KEY = /^(url\.(query|fragment)|http\.query)$/;

function scrubValue(key: string, value: unknown): unknown {
  if (typeof value === "string") {
    return URL_KEY.test(key) ? scrubUrl(value) : scrubText(value);
  }
  if (Array.isArray(value)) return value.map((v) => scrubValue(key, v));
  return value;
}

/**
 * Drops attributes whose key looks like a coordinate or a query string, and
 * scrubs the text of the rest: tokens, emails, URLs with queries, coordinates.
 */
export function scrubAttributes(attributes: Attributes): Attributes {
  const out: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (GEO_KEY.test(key) || DROPPED_KEY.test(key)) continue;
    out[key] = scrubValue(key, value) as Attributes[string];
  }
  return out;
}

export function activeTraceId(): string | undefined {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && trace.isSpanContextValid(ctx) ? ctx.traceId : undefined;
}

export async function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T> | T,
): Promise<T> {
  return await tracer.startActiveSpan(
    name,
    { attributes: scrubAttributes(attributes) },
    async (span) => {
      try {
        return await fn(span);
      } catch (error) {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.name : "error",
        });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

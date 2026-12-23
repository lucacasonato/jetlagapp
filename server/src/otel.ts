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
 * - `withSpan()` for custom spans, with geo attributes scrubbed. Deno doesn't
 *   take custom span processors, so the scrubbing happens when the span is
 *   created instead (05 §9.3).
 *
 * `OTEL_DENO_CONSOLE=ignore` belongs in the deployed environment, because
 * stdout is already captured as logs.
 */

const tracer = trace.getTracer("@jetlag/server");

const GEO_KEY =
  /(^|\.)(lat|lng|lon|latitude|longitude|coords?|coordinates)$|^geo\./i;

/** Drops attributes whose key looks like a coordinate. */
export function scrubAttributes(attributes: Attributes): Attributes {
  const out: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!GEO_KEY.test(key)) out[key] = value;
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

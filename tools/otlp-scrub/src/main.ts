// Runs next to the api in the same container (deploy/railway/start-api.sh).
// Needs the collector's address in `OTLP_SCRUB_UPSTREAM` and optionally its
// headers in `OTLP_SCRUB_HEADERS` (same format as OTEL_EXPORTER_OTLP_HEADERS).
// This process must run with OTEL_DENO off, or it would trace itself.
import { createRelay, parseHeaders } from "./relay.ts";

if (import.meta.main) {
  const upstream = Deno.env.get("OTLP_SCRUB_UPSTREAM");
  if (upstream === undefined || upstream === "") {
    console.error("otlp-scrub: OTLP_SCRUB_UPSTREAM is not set");
    Deno.exit(1);
  }
  const port = Number(Deno.env.get("OTLP_SCRUB_PORT") ?? "4318");
  Deno.serve(
    { hostname: "127.0.0.1", port, onListen: () => {} },
    createRelay({
      upstream,
      headers: parseHeaders(Deno.env.get("OTLP_SCRUB_HEADERS")),
    }),
  );
}

import { loadTemporal } from "./polyfill.ts";

// Vitest setup file. Set JETLAG_FORCE_TEMPORAL_POLYFILL=1 to run a suite
// against the polyfill instead of the native Temporal.
const env = (globalThis as {
  process?: { env?: Record<string, string | undefined> };
}).process?.env;

await loadTemporal({ force: env?.["JETLAG_FORCE_TEMPORAL_POLYFILL"] === "1" });

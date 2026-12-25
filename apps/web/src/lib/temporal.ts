// Imported first by `hooks.client.ts`, so Temporal exists before any module
// that builds Temporal values when it loads. Imported by path: the package
// index would load before the polyfill is there (05 §2.6.6). Engines with
// Temporal never fetch the polyfill chunk.
import { loadTemporal } from "../../../../packages/time/src/polyfill.ts";

await loadTemporal();

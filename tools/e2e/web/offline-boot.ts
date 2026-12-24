// Entry of the offline page's bundle. Engines without Temporal get the
// polyfill before any module that builds Temporal values at import time loads.
import { loadTemporal } from "../../../packages/time/src/polyfill.ts";

await loadTemporal();
await import("./offline-page.ts");

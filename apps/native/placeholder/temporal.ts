// The client package builds Temporal values when it loads, and the shells'
// web views may not have Temporal yet. Imported first, so the polyfill is
// there before the rest loads (the app does the same, 05 §2.6). Imported by
// path: the package index builds Temporal values itself when it loads.
import { loadTemporal } from "../../../packages/time/src/polyfill.ts";

await loadTemporal();

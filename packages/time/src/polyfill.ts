export type TemporalSource = "native" | "polyfill";

let installed: TemporalSource | undefined;

/**
 * Makes sure a global `Temporal` exists. Call and await it once, before the
 * app (or any module that builds Temporal values at import time) loads.
 *
 * The polyfill is a separate lazy chunk, so engines with native Temporal
 * never download it. `force` installs the polyfill even when Temporal exists
 * (CI uses it to run the suites against both implementations).
 */
export async function loadTemporal(
  options: { force?: boolean } = {},
): Promise<TemporalSource> {
  const realm = globalThis as { Temporal?: unknown };
  if (options.force !== true) {
    if (installed !== undefined) return installed;
    if (realm.Temporal !== undefined) {
      installed = "native";
      return installed;
    }
  }
  const { Temporal } = await import("temporal-polyfill");
  Object.defineProperty(globalThis, "Temporal", {
    value: Temporal,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  installed = "polyfill";
  return installed;
}

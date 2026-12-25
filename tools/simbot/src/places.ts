// What the bots know of the map: the stations of the Monaco fixture, and the
// layers it lacks, read from the committed files (a phone has them in its map
// pack).
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
import type { Place } from "./routes.ts";

export async function monacoStations(): Promise<Place[]> {
  const { index } = await loadRealMapFromDisk("monaco");
  const stations = index.stations;
  const places: Place[] = [];
  for (let i = 0; i < stations.count; i++) {
    // A child of a parent station is the same stop for walking purposes.
    if (stations.parent[i]! >= 0) continue;
    places.push({
      id: stations.ids[i]!,
      name: stations.names[i]!,
      position: { lon: stations.lon[i]!, lat: stations.lat[i]! },
    });
  }
  return places;
}

/**
 * Layers the map does not have, by the ids that questions name: a layer file
 * the manifest lists as absent, or a point category that is switched off.
 */
export async function monacoMissingLayers(): Promise<Set<string>> {
  const { manifest, index } = await loadRealMapFromDisk("monaco");
  const missing = new Set<string>();
  for (const file of manifest.files) {
    if (file.role === "layer" && file.status !== "present") {
      missing.add(file.id.replace(/^layer:/, ""));
    }
  }
  for (const [key, category] of index.categories) {
    if (!category.enabled) missing.add(key);
  }
  return missing;
}

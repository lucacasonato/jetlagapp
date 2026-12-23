// `@jetlag/fixtures/node`: the real fixture maps read from disk, for Deno,
// Node and Vitest. The loader in `src/real-map.ts` takes the bytes from a
// `reader`; the gallery passes one that fetches through Vite, and this one
// reads `packages/fixtures/maps/<name>/`. Kept out of `src/` because it
// imports `node:fs`.
import { readFile } from "node:fs/promises";
import {
  loadRealMap,
  type RealFixtureMap,
  type RealMapName,
  type RealMapReader,
} from "../src/real-map.ts";

/** Reads the files of `maps/<name>/` next to this package. */
export function fsReader(name: RealMapName): RealMapReader {
  const dir = new URL(`../maps/${name}/`, import.meta.url);
  return async (file) => new Uint8Array(await readFile(new URL(file, dir)));
}

const cache = new Map<RealMapName, Promise<RealFixtureMap>>();

/** A real fixture map (default: Monaco) from disk. Cached per name. */
export function loadRealMapFromDisk(
  name: RealMapName = "monaco",
): Promise<RealFixtureMap> {
  let map = cache.get(name);
  if (map === undefined) {
    map = loadRealMap({ name, reader: fsReader(name) });
    cache.set(name, map);
  }
  return map;
}

// The official stations of the pinned map version, for the hider's choice
// (03 §5.2), and the map pack they come from. The pack is the version's
// files, which the same code verifies on every platform (`loadMapPack` hashes
// every file against the manifest). The seekers read the same pack for the
// "This question uses" block (03 §2.9.3).
//
// TODO(SCR-08): the map tab draws the stations and ranks them by the hider's
// fix. Until then the list is plain and sorted by name.
import { loadMapPack, type MapPack, type MapPackSource } from "@jetlag/client";
import { byName, type Station } from "../station-list.ts";

/** Where the stations of a map version come from. */
export interface StationSource {
  /** Throws when the version's files cannot be read. */
  stations(mapVersionId: string): Promise<readonly Station[]>;
}

/** Where the map packs come from. */
export interface MapSource {
  /** Throws when the version's files cannot be read. */
  pack(mapVersionId: string): Promise<MapPack>;
}

/**
 * Reads packs from files served at `base`: `<base>/<versionId>/manifest` is
 * the version's manifest and `<base>/file/<path>` a file it lists. The
 * production base is the presigned map access of the room (05 §4.6.6);
 * TODO(SCR-08): switch to it when the access route exists.
 */
export function fetchedMaps(options: {
  base: string;
  fetch?: typeof fetch;
}): MapSource {
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  const base = options.base.replace(/\/$/, "");
  const bytesAt = async (url: string): Promise<Uint8Array | null> => {
    const response = await fetcher(url);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`map file ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const cache = new Map<string, Promise<MapPack>>();
  return {
    pack(mapVersionId) {
      let found = cache.get(mapVersionId);
      if (found === undefined) {
        found = (async () => {
          const manifest = await bytesAt(
            `${base}/${encodeURIComponent(mapVersionId)}/manifest`,
          );
          if (manifest === null) throw new Error("no manifest");
          const source: MapPackSource = {
            manifest,
            read: (path) => bytesAt(`${base}/file/${path}`),
          };
          return await loadMapPack(source);
        })();
        found.catch(() => cache.delete(mapVersionId));
        cache.set(mapVersionId, found);
      }
      return found;
    },
  };
}

/** The stations of the packs a source reads. */
export function stationsOf(maps: MapSource): StationSource {
  return {
    async stations(mapVersionId) {
      const pack = await maps.pack(mapVersionId);
      return stationsOfPack(pack.geoMap.prepared.index.stations);
    },
  };
}

/** The columns of a bundle's station set as a list. */
export function stationsOfPack(set: {
  readonly count: number;
  readonly ids: readonly string[];
  readonly names: readonly string[];
  readonly lat: ArrayLike<number>;
  readonly lon: ArrayLike<number>;
}): readonly Station[] {
  const list: Station[] = [];
  for (let i = 0; i < set.count; i++) {
    list.push({
      id: set.ids[i]!,
      name: set.names[i]!,
      lat: set.lat[i]!,
      lon: set.lon[i]!,
    });
  }
  return list.sort(byName);
}

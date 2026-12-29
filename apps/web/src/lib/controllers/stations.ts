// The official stations of the pinned map version, for the hider's choice
// (03 §5.2), and the map pack they come from. The pack is the version's
// files, which the same code verifies on every platform (`loadMapPack` hashes
// every file against the manifest). The seekers read the same pack for the
// "This question uses" block (03 §2.9.3), and the Map tab draws it (SCR-08).
//
// The files come from the room's map access (05 §4.6.6): short-lived links,
// the same for everyone on a UTC day, kept until they expire.
import {
  type Api,
  loadMapPack,
  type MapPack,
  type MapPackSource,
} from "@jetlag/client";
import { byName, type Station } from "../station-list.ts";

/** Where the stations of a map version come from. */
export interface StationSource {
  /** Throws when the version's files cannot be read. */
  stations(mapVersionId: string, roomId?: string): Promise<readonly Station[]>;
}

/** The basemap archive of a version, read over HTTP with ranges. */
export interface BasemapFile {
  readonly url: string;
  readonly maxZoom: number;
}

/** Where the map packs come from. */
export interface MapSource {
  /**
   * Throws when the version's files cannot be read. `roomId` names a room
   * that pins the version: its members may read it whatever the map's
   * sharing.
   */
  pack(mapVersionId: string, roomId?: string): Promise<MapPack>;
  /** `null` when the version has no basemap file. Throws when it cannot be read. */
  basemap(mapVersionId: string, roomId?: string): Promise<BasemapFile | null>;
}

export type MapAccess = Awaited<ReturnType<Api["mapVersions"]["access"]>>;

/** A source that lets go of what it kept when the account changes. */
export interface ResettableMapSource extends MapSource {
  /**
   * Forgets the links and the packs they opened: they were granted to the
   * account that asked, and another one must ask for its own.
   */
  reset(): void;
}

/** Links are renewed this long before they stop working. */
const RENEW_EARLY_MS = 60_000;

/**
 * Reads packs through `mapVersions.access`. A link may be relative to the api
 * (the local stack serves the files itself), so each one is resolved against
 * `apiBase`. An access answer is kept until shortly before its `expiresAt`, a
 * pack for as long as the page lives: a version never changes.
 */
export function accessedMaps(options: {
  access: Api["mapVersions"]["access"];
  apiBase: string;
  now: () => Temporal.Instant;
  fetch?: typeof fetch;
}): ResettableMapSource {
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  const resolve = (url: string) => new URL(url, options.apiBase).href;
  const bytesAt = async (url: string): Promise<Uint8Array | null> => {
    const response = await fetcher(resolve(url));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`map file ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };

  const accesses = new Map<
    string,
    { access: Promise<MapAccess>; until?: Temporal.Instant }
  >();
  const accessOf = (versionId: string, roomId: string | undefined) => {
    const key = `${versionId}|${roomId ?? ""}`;
    const kept = accesses.get(key);
    if (
      kept !== undefined &&
      (kept.until === undefined ||
        Temporal.Instant.compare(options.now(), kept.until) < 0)
    ) return kept.access;
    const entry: { access: Promise<MapAccess>; until?: Temporal.Instant } = {
      access: options.access({
        versionId,
        ...(roomId === undefined ? {} : { roomId }),
      }),
    };
    accesses.set(key, entry);
    entry.access.then((access) => {
      entry.until = Temporal.Instant.from(String(access.expiresAt))
        .subtract({ milliseconds: RENEW_EARLY_MS });
    }, () => {
      if (accesses.get(key) === entry) accesses.delete(key);
    });
    return entry.access;
  };

  const manifests = new Map<string, Promise<Uint8Array>>();
  const manifestOf = (versionId: string, access: MapAccess) => {
    let found = manifests.get(versionId);
    if (found === undefined) {
      found = bytesAt(access.manifest.url).then((bytes) => {
        if (bytes === null) throw new Error("no manifest");
        return bytes;
      });
      const mine = found;
      found.catch(() => {
        if (manifests.get(versionId) === mine) manifests.delete(versionId);
      });
      manifests.set(versionId, found);
    }
    return found;
  };

  const packs = new Map<string, Promise<MapPack>>();
  return {
    reset() {
      accesses.clear();
      manifests.clear();
      packs.clear();
    },
    pack(mapVersionId, roomId) {
      let found = packs.get(mapVersionId);
      if (found === undefined) {
        found = (async () => {
          const access = await accessOf(mapVersionId, roomId);
          const urls = new Map(access.files.map((f) => [f.path, f.url]));
          const source: MapPackSource = {
            manifest: await manifestOf(mapVersionId, access),
            manifestSha256: access.manifest.sha256,
            read: async (path) => {
              const url = urls.get(path);
              if (url === undefined) return null;
              // Each file is decoded as it comes in. A task boundary between
              // files lets the page handle input and timers in between,
              // instead of one long task for the whole map.
              await new Promise((resolve) => setTimeout(resolve, 0));
              return await bytesAt(url);
            },
          };
          return await loadMapPack(source);
        })();
        const mine = found;
        found.catch(() => {
          if (packs.get(mapVersionId) === mine) packs.delete(mapVersionId);
        });
        packs.set(mapVersionId, found);
      }
      return found;
    },
    async basemap(mapVersionId, roomId) {
      const access = await accessOf(mapVersionId, roomId);
      const file = access.files.find((f) => f.role === "basemap");
      if (file === undefined) return null;
      // The access list has no zoom range; the manifest has.
      const manifest = JSON.parse(
        new TextDecoder().decode(await manifestOf(mapVersionId, access)),
      ) as { files?: readonly { role?: string; maxZoom?: number }[] };
      const entry = manifest.files?.find((f) => f.role === "basemap");
      return { url: resolve(file.url), maxZoom: entry?.maxZoom ?? 15 };
    },
  };
}

/** The stations of the packs a source reads. */
export function stationsOf(maps: MapSource): StationSource {
  return {
    async stations(mapVersionId, roomId) {
      const pack = await maps.pack(mapVersionId, roomId);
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

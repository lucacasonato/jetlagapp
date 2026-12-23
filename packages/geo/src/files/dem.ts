// The DEM sampler (02 §4.2.2): Terrarium PNG tiles in a PMTiles archive, read
// at zoom 13 and interpolated bilinearly between the four pixel centres around
// the point. It returns exactly what the pipeline's reference reader
// (`physical/verify.ts`, `demElevationAt`) returns: same pixel grid, same
// operation order.
//
// The pipeline stores elevations in steps of 0.25 m (`DEM_STEP_M`). The
// stored values are what Terrarium decodes to, so there is nothing to undo.

import type { Dem } from "../answer/types.ts";
import { PmtilesArchive } from "./pmtiles.ts";
import { decodePngRgb } from "./png.ts";

/** Canonical zoom of the DEM (02 §2.2). */
export const DEM_CANONICAL_ZOOM = 13;
const TILE_SIZE = 256;
/** Decoded tiles kept: 128 tiles of 256 KiB. */
const CACHE_TILES = 128;
/** The PMTiles tile type of PNG. */
const TILE_TYPE_PNG = 2;

export class DemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemError";
  }
}

/** Terrarium: elevation = R * 256 + G + B / 256 - 32768 (metres). */
function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Opens a DEM archive. Reading throws `DemError` for a position without
 * tiles around it; the border plus 2 km is covered by the pipeline.
 */
export function createDem(
  bytes: Uint8Array,
  options: { cacheTiles?: number } = {},
): Dem {
  const cacheTiles = options.cacheTiles ?? CACHE_TILES;
  const archive = new PmtilesArchive(bytes);
  if (archive.tileType !== TILE_TYPE_PNG) {
    throw new DemError("the DEM archive does not hold PNG tiles");
  }
  if (
    archive.minZoom > DEM_CANONICAL_ZOOM || archive.maxZoom < DEM_CANONICAL_ZOOM
  ) {
    throw new DemError("the DEM archive has no tiles at the canonical zoom");
  }
  const z = DEM_CANONICAL_ZOOM;
  const n = 2 ** z;
  // Elevations of decoded tiles, least recently used first. Float32 holds
  // every Terrarium value (24 bits over 256) exactly.
  const cache = new Map<number, Float32Array | null>();

  const tileAt = (tileX: number, tileY: number): Float32Array | null => {
    if (tileX < 0 || tileY < 0 || tileX >= n || tileY >= n) return null;
    const key = tileY * n + tileX;
    const hit = cache.get(key);
    if (hit !== undefined) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const png = archive.tile(z, tileX, tileY);
    let tile: Float32Array | null = null;
    if (png !== null) {
      const { width, height, rgb } = decodePngRgb(png);
      if (width !== TILE_SIZE || height !== TILE_SIZE) {
        throw new DemError("DEM tile is not 256 by 256");
      }
      tile = new Float32Array(TILE_SIZE * TILE_SIZE);
      for (let i = 0; i < tile.length; i++) {
        tile[i] = decodeTerrarium(
          rgb[i * 3]!,
          rgb[i * 3 + 1]!,
          rgb[i * 3 + 2]!,
        );
      }
    }
    cache.set(key, tile);
    if (cache.size > cacheTiles) cache.delete(cache.keys().next().value!);
    return tile;
  };

  const pixel = (px: number, py: number): number => {
    const tileX = Math.floor(px / TILE_SIZE);
    const tileY = Math.floor(py / TILE_SIZE);
    const tile = tileAt(tileX, tileY);
    if (tile === null) throw new DemError("no DEM tile at this position");
    return tile[
      (py - tileY * TILE_SIZE) * TILE_SIZE + (px - tileX * TILE_SIZE)
    ]!;
  };

  return {
    elevationM(lon: number, lat: number): number {
      const fx = ((lon + 180) / 360) * n * TILE_SIZE - 0.5;
      const rad = lat * Math.PI / 180;
      const fy =
        ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
          n * TILE_SIZE - 0.5;
      if (!Number.isFinite(fx) || !Number.isFinite(fy)) {
        throw new DemError("position outside the DEM");
      }
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const a = pixel(x0, y0);
      const b = pixel(x0 + 1, y0);
      const c = pixel(x0, y0 + 1);
      const d = pixel(x0 + 1, y0 + 1);
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    },
  };
}

/**
 * `createDem` for the `dem` field of the elimination worker's load request
 * (`HostOptions.createDem`): the spec is the bytes of the map's DEM file.
 */
export function createDemFromSpec(spec: unknown): Dem {
  if (!(spec instanceof Uint8Array)) {
    throw new TypeError("the DEM spec must be the bytes of the DEM file");
  }
  return createDem(spec);
}

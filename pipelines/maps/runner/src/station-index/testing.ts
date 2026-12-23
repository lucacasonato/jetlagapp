// Test helpers of the feature index: a DEM archive of a known surface.
import { DEM_CANONICAL_ZOOM } from "../physical/constants.ts";
import { encodeTerrarium, TILE_SIZE } from "../physical/dem.ts";
import { encodePng } from "../physical/png.ts";
import { buildPmtiles, type Tile } from "../physical/pmtiles.ts";

/** Two by two tiles of zoom 13 around Monaco: the corner pixel of the block is `ORIGIN`. */
export const TILE_X0 = 4264;
export const TILE_Y0 = 2987;
export const ORIGIN_PX = [TILE_X0 * TILE_SIZE, TILE_Y0 * TILE_SIZE] as const;

/**
 * A DEM archive whose elevation at global pixel `(px, py)` is
 * `elevation(px, py)`, over the 2 x 2 tiles from `(TILE_X0, TILE_Y0)`.
 * Values are stored with the DEM's precision, so use steps of 1/256 m or more.
 */
export async function demOf(
  elevation: (px: number, py: number) => number,
): Promise<Uint8Array> {
  const tiles: Tile[] = [];
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const rgb = new Uint8Array(TILE_SIZE * TILE_SIZE * 3);
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          const px = (TILE_X0 + tx) * TILE_SIZE + x;
          const py = (TILE_Y0 + ty) * TILE_SIZE + y;
          rgb.set(encodeTerrarium(elevation(px, py)), 3 * (y * TILE_SIZE + x));
        }
      }
      tiles.push({
        z: DEM_CANONICAL_ZOOM,
        x: TILE_X0 + tx,
        y: TILE_Y0 + ty,
        data: await encodePng(TILE_SIZE, TILE_SIZE, rgb),
      });
    }
  }
  return await buildPmtiles(tiles, {
    tileType: "png",
    bounds: [7.4, 43.7, 7.5, 43.8],
    metadata: {},
  });
}

/** Longitude and latitude of the centre of global pixel `(px, py)` at zoom 13. */
export function lonLatOfPixel(px: number, py: number): [number, number] {
  const world = 2 ** DEM_CANONICAL_ZOOM * TILE_SIZE;
  const lon = (px + 0.5) / world * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (py + 0.5) / world))) *
    180 / Math.PI;
  return [lon, lat];
}

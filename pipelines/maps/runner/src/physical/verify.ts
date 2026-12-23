// Reads back what the physical step wrote, for tests and the self-test. The
// DEM reader here is the reference for the geo side's reader (02 §4.2.2: zoom
// 13, bilinear, decimetres): pick the pixel grid of the zoom 13 tiles and
// interpolate between the four pixels around the point.
import { DEM_CANONICAL_ZOOM } from "./constants.ts";
import { decodeTerrarium, TILE_SIZE } from "./dem.ts";
import { decodePng } from "./png.ts";
import type { PmtilesReader } from "./pmtiles.ts";

/** Elevation in metres at a position, from the DEM archive. NaN when the tile is missing. */
export async function demElevationAt(
  dem: PmtilesReader,
  lon: number,
  lat: number,
): Promise<number> {
  const z = DEM_CANONICAL_ZOOM;
  const n = 2 ** z;
  const fx = ((lon + 180) / 360) * n * TILE_SIZE - 0.5;
  const rad = lat * Math.PI / 180;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      n * TILE_SIZE - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;

  const cache = new Map<string, Uint8Array | null>();
  const pixel = async (px: number, py: number): Promise<number> => {
    const tileX = Math.floor(px / TILE_SIZE);
    const tileY = Math.floor(py / TILE_SIZE);
    const key = `${tileX}/${tileY}`;
    if (!cache.has(key)) {
      const png = await dem.tile(z, tileX, tileY);
      cache.set(key, png ? (await decodePng(png)).rgb : null);
    }
    const rgb = cache.get(key);
    if (!rgb) return NaN;
    const at =
      ((py - tileY * TILE_SIZE) * TILE_SIZE + (px - tileX * TILE_SIZE)) *
      3;
    return decodeTerrarium(rgb[at]!, rgb[at + 1]!, rgb[at + 2]!);
  };
  const [a, b, c, d] = await Promise.all([
    pixel(x0, y0),
    pixel(x0 + 1, y0),
    pixel(x0, y0 + 1),
    pixel(x0 + 1, y0 + 1),
  ]);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

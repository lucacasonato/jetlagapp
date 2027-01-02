// The quadtree the filtered planet is cut into (02 §2.2.1). Tiles are the
// slippy-map tiles of Web Mercator, but the top and bottom rows reach the
// poles, so that the tiles of a zoom level cover every object.

export interface Tile {
  z: number;
  x: number;
  y: number;
}

export type Box = [number, number, number, number];

export const tileId = (t: Tile): string => `${t.z}/${t.x}/${t.y}`;

export function parseTileId(id: string): Tile {
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(id);
  if (!m) throw new Error(`bad tile id ${id}`);
  return { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
}

function latOf(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

/** `[minLon, minLat, maxLon, maxLat]` of the tile, rounded to 1e-7 degrees. */
export function tileBox(t: Tile): Box {
  const n = 2 ** t.z;
  const round = (v: number) => Math.round(v * 1e7) / 1e7;
  return [
    round((t.x / n) * 360 - 180),
    t.y === n - 1 ? -90 : round(latOf(t.y + 1, t.z)),
    round(((t.x + 1) / n) * 360 - 180),
    t.y === 0 ? 90 : round(latOf(t.y, t.z)),
  ];
}

/** The tiles `dz` levels below `t` that it is made of. */
export function childrenOf(t: Tile, dz: number): Tile[] {
  const k = 2 ** dz;
  const out: Tile[] = [];
  for (let y = 0; y < k; y++) {
    for (let x = 0; x < k; x++) {
      out.push({ z: t.z + dz, x: t.x * k + x, y: t.y * k + y });
    }
  }
  return out;
}

/**
 * How many levels a tile of zoom `z` is split by at once: one (its four
 * children). `osmium extract` holds about 4 GB of id sets per box of the
 * planet (the node ids span the whole id range in every box), so a pass
 * cannot write many boxes.
 */
export function splitStep(z: number, maxZoom: number): number {
  return Math.min(1, maxZoom - z);
}

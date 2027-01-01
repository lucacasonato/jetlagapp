// The DEM artifact (02 §2.2, §2.5): Copernicus GLO-30 turned into Terrarium
// PNG tiles in a PMTiles archive. Zoom 13 (about 19 m per pixel at the
// equator) is the canonical zoom that answers read; zoom 8 to 12 are
// overviews for shading.
import type { BBoxDeg } from "@jetlag/maps-protocol";
import {
  COPERNICUS_ATTRIBUTION,
  DEM_CANONICAL_ZOOM,
  DEM_MARGIN_M,
  DEM_MIN_ZOOM,
  DEM_SNAPSHOT_ID,
  DEM_STEP_M,
} from "./constants.ts";
import { expandBbox } from "./geometry.ts";
import { encodePng } from "./png.ts";
import { buildPmtiles, type Tile } from "./pmtiles.ts";
import { BuildFailure } from "../errors.ts";
import { download } from "../sources.ts";
import type { ObjectStore } from "../store.ts";
import type { ElevationRequest, Tools } from "../tools.ts";

export const TILE_SIZE = 256;

const EARTH_RADIUS_M = 6_378_137;
const WORLD_M = 2 * Math.PI * EARTH_RADIUS_M;

/** Terrarium: elevation = R * 256 + G + B / 256 - 32768 (metres). */
export function encodeTerrarium(elevationM: number): [number, number, number] {
  const v = Math.min(
    0xffffff,
    Math.max(0, Math.round((elevationM + 32768) * 256)),
  );
  return [v >> 16, (v >> 8) & 255, v & 255];
}

export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function lonToTileX(z: number, lon: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

export function latToTileY(z: number, lat: number): number {
  const rad = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  return Math.floor(y * 2 ** z);
}

/** Web Mercator extent of the tiles `x0..x1` in row `y`, `[minX, minY, maxX, maxY]`. */
export function mercatorExtent(
  z: number,
  x0: number,
  x1: number,
  y: number,
): [number, number, number, number] {
  const size = WORLD_M / 2 ** z;
  const origin = -WORLD_M / 2;
  return [
    origin + x0 * size,
    -origin - (y + 1) * size,
    origin + (x1 + 1) * size,
    -origin - y * size,
  ];
}

export interface TileRange {
  z: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Tiles of zoom `z` that cover the border plus the DEM margin. */
export function tileRange(bbox: BBoxDeg, z: number): TileRange {
  const [minLon, minLat, maxLon, maxLat] = expandBbox(bbox, DEM_MARGIN_M);
  const last = 2 ** z - 1;
  const clamp = (v: number) => Math.min(last, Math.max(0, v));
  return {
    z,
    x0: clamp(lonToTileX(z, minLon)),
    x1: clamp(lonToTileX(z, maxLon)),
    y0: clamp(latToTileY(z, maxLat)),
    y1: clamp(latToTileY(z, minLat)),
  };
}

// ---- Source tiles ----

const ns = (lat: number) =>
  `${lat < 0 ? "S" : "N"}${String(Math.abs(lat)).padStart(2, "0")}`;
const ew = (lon: number) =>
  `${lon < 0 ? "W" : "E"}${String(Math.abs(lon)).padStart(3, "0")}`;

/** Name of the 1 degree GLO-30 tile whose south-west corner is `lat`, `lon`. */
export function glo30Name(lat: number, lon: number): string {
  return `Copernicus_DSM_COG_10_${ns(lat)}_00_${ew(lon)}_00_DEM`;
}

/** The 1 degree cells that touch the border plus the margin. */
export function glo30Cells(bbox: BBoxDeg): { lat: number; lon: number }[] {
  const [minLon, minLat, maxLon, maxLat] = expandBbox(bbox, DEM_MARGIN_M);
  const cells: { lat: number; lon: number }[] = [];
  for (let lat = Math.floor(minLat); lat <= Math.floor(maxLat); lat++) {
    for (let lon = Math.floor(minLon); lon <= Math.floor(maxLon); lon++) {
      cells.push({ lat, lon });
    }
  }
  return cells;
}

/**
 * The GLO-30 tiles that exist for the map. The dataset has no tiles over open
 * ocean, which is sea level. `base` is a URL or a directory (fixtures).
 */
export async function findDemSources(
  base: string,
  bbox: BBoxDeg,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const found: string[] = [];
  for (const { lat, lon } of glo30Cells(bbox)) {
    const name = glo30Name(lat, lon);
    const location = `${base}/${name}/${name}.tif`;
    if (base.startsWith("/")) {
      try {
        await Deno.stat(location);
        found.push(location);
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      continue;
    }
    let response: Response;
    try {
      response = await fetchFn(location, { method: "HEAD" });
    } catch (error) {
      throw new BuildFailure("source.unavailable", { source: "dem" }, {
        cause: error,
      });
    }
    await response.body?.cancel();
    if (response.ok) found.push(location);
    else if (response.status !== 404) {
      throw new BuildFailure("source.unavailable", {
        source: "dem",
        status: response.status,
      });
    }
  }
  return found;
}

/** A GLO-30 tile is about 40 MB; anything far larger is not one. */
const DEM_TILE_MAX_BYTES = 256 * 1024 * 1024;

/** Bucket key of a cached GLO-30 tile. The dataset release names it. */
export function demTileKey(name: string): string {
  return `sources/dem/${DEM_SNAPSHOT_ID}/${name}.tif`;
}

/**
 * The GLO-30 tiles of the map as local files in `dir`, in the order of
 * `glo30Cells`: from the bucket, or once from the source and then kept in
 * the bucket. A directory `base` (fixtures) is read in place.
 */
export async function fetchDemSources(options: {
  base: string;
  bbox: BBoxDeg;
  store: ObjectStore;
  dir: string;
  fetchFn?: typeof fetch | undefined;
}): Promise<string[]> {
  const { base, bbox, store, dir } = options;
  if (base.startsWith("/")) return await findDemSources(base, bbox);
  await Deno.mkdir(dir, { recursive: true });
  const names = glo30Cells(bbox).map(({ lat, lon }) => glo30Name(lat, lon));
  const local = await Promise.all(names.map(async (name, i) => {
    const path = `${dir}/dem-source-${i}.tif`;
    return await store.downloadTo(demTileKey(name), path) ? path : null;
  }));
  if (local.every((p) => p !== null)) return local;
  // Open ocean has no tile: those the bucket lacks are looked up at the source.
  const found = new Set(
    await findDemSources(base, bbox, options.fetchFn).then((urls) =>
      urls.map((u) => u.split("/").at(-2)!)
    ),
  );
  await Promise.all(names.map(async (name, i) => {
    if (local[i] !== null || !found.has(name)) return;
    const path = `${dir}/dem-source-${i}.tif`;
    await download(`${base}/${name}/${name}.tif`, path, {
      maxBytes: DEM_TILE_MAX_BYTES,
      source: "dem",
      ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    });
    await store.putFile(demTileKey(name), path, "image/tiff");
    local[i] = path;
  }));
  return local.filter((p) => p !== null);
}

// ---- Tiles ----

export interface DemResult {
  archive: Uint8Array;
  tileCount: number;
  /** Tiles per zoom level. */
  zooms: Record<number, number>;
  minElevationM: number;
  maxElevationM: number;
  /** False when no source tile covers the map and the DEM is flat sea level. */
  hasSource: boolean;
}

export interface DemOptions {
  bbox: BBoxDeg;
  sources: readonly string[];
  tools: Pick<Tools, "elevation">;
  scratchDir: string;
  /** Called after each zoom level. */
  onZoom?: (z: number, tiles: number) => void;
}

/** Strips sampled at the same time: each is a gdalwarp that mostly waits on the network. */
const DEM_PARALLEL_STRIPS = 4;

/**
 * Samples the strips, `DEM_PARALLEL_STRIPS` at a time, in request order.
 * The first strip of a build sets up the source list, so it runs alone.
 */
async function sampleStrips(
  tools: Pick<Tools, "elevation">,
  requests: readonly ElevationRequest[],
  firstOfBuild: boolean,
): Promise<Float32Array[]> {
  const out: Float32Array[] = new Array(requests.length);
  let next = 0;
  if (firstOfBuild && requests.length > 0) {
    out[0] = await tools.elevation(requests[0]!);
    next = 1;
  }
  const worker = async () => {
    while (next < requests.length) {
      const i = next++;
      out[i] = await tools.elevation(requests[i]!);
    }
  };
  await Promise.all(
    Array.from({ length: DEM_PARALLEL_STRIPS }, worker),
  );
  return out;
}

/** Cuts the map's DEM into Terrarium tiles and packs them as PMTiles. */
export async function buildDem(options: DemOptions): Promise<DemResult> {
  const { bbox, sources, tools, scratchDir } = options;
  const tiles: Tile[] = [];
  const zooms: Record<number, number> = {};
  let min = Infinity;
  let max = -Infinity;

  for (let z = DEM_CANONICAL_ZOOM; z >= DEM_MIN_ZOOM; z--) {
    const range = tileRange(bbox, z);
    const columns = range.x1 - range.x0 + 1;
    const width = columns * TILE_SIZE;
    const requests: ElevationRequest[] = [];
    for (let y = range.y0; y <= range.y1; y++) {
      requests.push({
        sources,
        extent: mercatorExtent(z, range.x0, range.x1, y),
        width,
        height: TILE_SIZE,
        // Bilinear at the canonical zoom (02 §4.2.2); averaging when the
        // pixels are larger than the source's.
        resampling: z === DEM_CANONICAL_ZOOM ? "bilinear" : "average",
        scratchDir,
      });
    }
    const strips = await sampleStrips(
      tools,
      requests,
      z === DEM_CANONICAL_ZOOM,
    );
    for (let i = 0; i < requests.length; i++) {
      const y = range.y0 + i;
      const strip = strips[i]!;
      if (strip.length !== width * TILE_SIZE) {
        throw new BuildFailure("internal", { what: "dem.strip" });
      }
      for (let c = 0; c < columns; c++) {
        const rgb = new Uint8Array(TILE_SIZE * TILE_SIZE * 3);
        for (let row = 0; row < TILE_SIZE; row++) {
          for (let col = 0; col < TILE_SIZE; col++) {
            const raw = strip[row * width + c * TILE_SIZE + col]!;
            // Nothing below sea level is expected from GLO-30 over water; gaps are sea level.
            const e = Number.isFinite(raw) && raw > -1000
              ? Math.round(raw / DEM_STEP_M) * DEM_STEP_M
              : 0;
            if (z === DEM_CANONICAL_ZOOM) {
              if (e < min) min = e;
              if (e > max) max = e;
            }
            const [r, g, b] = encodeTerrarium(e);
            const at = (row * TILE_SIZE + col) * 3;
            rgb[at] = r;
            rgb[at + 1] = g;
            rgb[at + 2] = b;
          }
        }
        tiles.push({
          z,
          x: range.x0 + c,
          y,
          data: await encodePng(TILE_SIZE, TILE_SIZE, rgb),
        });
        zooms[z] = (zooms[z] ?? 0) + 1;
      }
    }
    options.onZoom?.(z, zooms[z] ?? 0);
  }

  const archive = await buildPmtiles(tiles, {
    tileType: "png",
    bounds: expandBbox(bbox, DEM_MARGIN_M),
    metadata: {
      name: "Elevation (Terrarium)",
      format: "png",
      encoding: "terrarium",
      tileSize: TILE_SIZE,
      minzoom: DEM_MIN_ZOOM,
      maxzoom: DEM_CANONICAL_ZOOM,
      description:
        "Ground elevation in metres: R * 256 + G + B / 256 - 32768, in steps of 0.25 m. Zoom 13 is canonical.",
      elevationStepM: DEM_STEP_M,
      attribution: COPERNICUS_ATTRIBUTION,
    },
  });
  return {
    archive,
    tileCount: tiles.length,
    zooms,
    minElevationM: min === Infinity ? 0 : min,
    maxElevationM: max === -Infinity ? 0 : max,
    hasSource: sources.length > 0,
  };
}

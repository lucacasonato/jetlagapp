// Cuts the filtered planet into the pieces builds read (02 §2.2.1): a
// quadtree whose leaves are at most `maxBytes`, or at `maxZoom`. A tile
// over the limit is cut into its four children, `boxesPerPass` of them per
// `osmium extract` pass (each box costs about 4 GB of memory on the planet),
// and the children that hold nothing are dropped. Each piece is a `smart` extract, so multipolygons and boundaries
// that touch it are whole in it, and the pieces a build's frame touches hold
// everything the frame's own extract would.
import { childrenOf, splitStep, type Tile, tileBox, tileId } from "./tiles.ts";
import type { Fields } from "../log.ts";
import type { MirrorHeader, MirrorTools } from "./tools.ts";

/** The relation types every piece keeps whole: those of the build's cuts. */
export const COMPLETE_RELATIONS = ["multipolygon", "boundary"] as const;

export interface CutOptions {
  maxBytes: number;
  maxZoom: number;
  /** Boxes one `osmium extract` writes at once. Default 4. */
  boxesPerPass?: number;
}

export interface Leaf {
  tile: Tile;
  path: string;
  bytes: number;
}

/** Files below this size are checked for objects; larger ones have some. */
const MAYBE_EMPTY_BYTES = 4096;

export async function cutPieces(
  input: string,
  dir: string,
  options: CutOptions,
  tools: MirrorTools,
  header: MirrorHeader,
  log: (event: string, data: Fields) => void = () => {},
): Promise<Leaf[]> {
  await Deno.mkdir(dir, { recursive: true });
  const queue: { tile: Tile; path: string; owned: boolean }[] = [
    { tile: { z: 0, x: 0, y: 0 }, path: input, owned: false },
  ];
  const leaves: Leaf[] = [];
  while (queue.length > 0) {
    const item = queue.shift()!;
    const bytes = (await Deno.stat(item.path)).size;
    const step = splitStep(item.tile.z, options.maxZoom);
    if (bytes <= options.maxBytes || step <= 0) {
      leaves.push({ tile: item.tile, path: item.path, bytes });
      continue;
    }
    const outputs = childrenOf(item.tile, step).map((tile) => ({
      tile,
      box: tileBox(tile),
      path: `${dir}/${tileId(tile).replaceAll("/", "-")}.osm.pbf`,
    }));
    const started = performance.now();
    const per = Math.max(1, options.boxesPerPass ?? 4);
    for (let i = 0; i < outputs.length; i += per) {
      await tools.extractBoxes(
        item.path,
        outputs.slice(i, i + per),
        COMPLETE_RELATIONS,
        header,
      );
    }
    log("mirror.cut.split", {
      tile: tileId(item.tile),
      bytes,
      children: outputs.length,
      ms: Math.round(performance.now() - started),
    });
    if (item.owned) await Deno.remove(item.path);
    for (const o of outputs) {
      const size = (await Deno.stat(o.path)).size;
      if (size < MAYBE_EMPTY_BYTES && await tools.isEmpty(o.path)) {
        await Deno.remove(o.path);
        continue;
      }
      queue.push({ tile: o.tile, path: o.path, owned: true });
    }
  }
  return leaves.sort((a, b) =>
    a.tile.z - b.tile.z || a.tile.y - b.tile.y || a.tile.x - b.tile.x
  );
}

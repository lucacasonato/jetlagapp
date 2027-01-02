// What a build reads from the mirror (02 §2.2.1): the current version's
// manifest, the pieces its frame touches, merged into one extract.
import { createHash } from "node:crypto";
import {
  type BBoxDeg,
  type MirrorPiece,
  PiecesManifest,
  selectPieces,
} from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import type { ObjectStore } from "../store.ts";
import { exec } from "../tools.ts";
import { readCurrent } from "./update.ts";

export interface MirrorSelection {
  sequence: number;
  timestamp: Temporal.Instant;
  pieces: MirrorPiece[];
  bytes: number;
}

/** The pieces of the current version that `frame` touches. */
export async function selectFromMirror(
  store: ObjectStore,
  frame: BBoxDeg,
): Promise<MirrorSelection> {
  const current = await readCurrent(store);
  if (current === undefined) {
    throw new BuildFailure("source.unavailable", { source: "osm" });
  }
  const bytes = await store.get(current.manifest.key);
  const manifest = bytes &&
    PiecesManifest.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
  if (!manifest || !manifest.success) {
    throw new BuildFailure("source.unavailable", { source: "osm" });
  }
  const pieces = selectPieces(manifest.data, frame);
  return {
    sequence: manifest.data.sequence,
    timestamp: Temporal.Instant.from(manifest.data.timestamp),
    pieces,
    bytes: pieces.reduce((s, p) => s + p.bytes, 0),
  };
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Downloads the pieces (four at once: our own bucket) and checks them, then
 * writes them to `output` as one file: `osmium merge` keeps an object that
 * is in several pieces once. One piece is used as it is.
 */
export async function fetchPieces(
  store: ObjectStore,
  selection: MirrorSelection,
  dir: string,
  output: string,
  merge: (inputs: string[], output: string) => Promise<void> = osmiumMerge,
): Promise<void> {
  if (selection.pieces.length === 0) {
    throw new BuildFailure("source.unavailable", { source: "osm" });
  }
  await Deno.mkdir(dir, { recursive: true });
  const paths = selection.pieces.map((_, i) => `${dir}/piece-${i}.osm.pbf`);
  let next = 0;
  const worker = async () => {
    while (next < selection.pieces.length) {
      const i = next++;
      const piece = selection.pieces[i]!;
      const ok = await store.downloadTo(piece.key, paths[i]!) &&
        (await Deno.stat(paths[i]!)).size === piece.bytes &&
        await sha256File(paths[i]!) === piece.sha256;
      if (!ok) {
        throw new BuildFailure("source.unavailable", { source: "osm" });
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(4, paths.length) }, worker),
  );
  if (paths.length === 1) {
    await Deno.rename(paths[0]!, output);
    return;
  }
  await merge(paths, output);
  for (const p of paths) await Deno.remove(p);
}

async function osmiumMerge(inputs: string[], output: string): Promise<void> {
  await exec("osmium", ["merge", "--overwrite", "-o", output, ...inputs]);
}

/** The cache name of a build's cut of the mirror: by sequence. */
export const mirrorFileName = (sequence: number) => `planet-${sequence}`;

// SPIKE S2 (throwaway). Builds the test pack as the object store would hold it:
// maps/pm/{mapVersionId}/{sha256}.{ext} plus the pack manifest (MAP-07 format).
//
//   deno run -A spikes/s2/build-pack.ts <basemap.pmtiles> <out-dir>
//
// The basemap is a real Protomaps extract. The map manifest, the bundle and the
// FlatGeobuf layer are stand-ins (the layer is seeded noise): this spike tests
// transport, verification and serving, not map content.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  artifactKey,
  encodePackManifest,
  PACK_CHUNK_BYTES,
  type PackFile,
  PackManifest,
  sha256Hex,
} from "../../packages/geo/src/format/index.ts";

const [basemapPath, outDir] = Deno.args;
if (!basemapPath || !outDir) {
  console.error("usage: build-pack.ts <basemap.pmtiles> <out-dir>");
  Deno.exit(2);
}

const mapVersionId = `mv_${await sha256Hex(
  "spike-s2-switzerland-z14-20261220",
)}`;

/** Whole-file hash and one hash per `PACK_CHUNK_BYTES`, in one pass. */
async function hashFile(path: string) {
  const whole = createHash("sha256");
  const chunks: string[] = [];
  let cur = createHash("sha256");
  let inChunk = 0;
  for await (
    const buf of createReadStream(path, { highWaterMark: 1 << 20 })
  ) {
    const b = buf as Uint8Array;
    whole.update(b);
    let off = 0;
    while (off < b.length) {
      const n = Math.min(PACK_CHUNK_BYTES - inChunk, b.length - off);
      cur.update(b.subarray(off, off + n));
      inChunk += n;
      off += n;
      if (inChunk === PACK_CHUNK_BYTES) {
        chunks.push(cur.digest("hex"));
        cur = createHash("sha256");
        inChunk = 0;
      }
    }
  }
  if (inChunk > 0) chunks.push(cur.digest("hex"));
  return { sha256: whole.digest("hex"), chunks };
}

async function place(
  id: string,
  role: PackFile["role"],
  part: PackFile["part"],
  ext: string,
  src: string,
): Promise<PackFile> {
  const { sha256, chunks } = await hashFile(src);
  const bytes = (await Deno.stat(src)).size;
  const path = artifactKey(mapVersionId, sha256, ext);
  const dest = `${outDir}/${path}`;
  await Deno.mkdir(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
  await Deno.remove(dest).catch(() => {});
  // Hard link when possible so the test pack costs no second copy on disk.
  await Deno.link(src, dest).catch(() => Deno.copyFile(src, dest));
  return {
    id,
    part,
    role,
    path,
    sha256,
    bytes,
    ...(bytes > PACK_CHUNK_BYTES
      ? { chunk: { bytes: PACK_CHUNK_BYTES, sha256: chunks } }
      : {}),
  };
}

const scratch = await Deno.makeTempDir({ prefix: "s2-pack-" });
await Deno.writeTextFile(
  `${scratch}/manifest.json`,
  JSON.stringify({ spike: "s2", mapVersionId }),
);
await Deno.writeFile(`${scratch}/bundle.json.gz`, new Uint8Array([0x1f, 0x8b]));
// 20 MiB of seeded noise standing in for a FlatGeobuf layer (three chunks).
{
  const noise = new Uint8Array(20 * 1024 * 1024);
  let s = 0x2545f491;
  for (let i = 0; i < noise.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    noise[i] = s & 0xff;
  }
  await Deno.writeFile(`${scratch}/layer.fgb`, noise);
}

const files: PackFile[] = [
  await place(
    "manifest",
    "manifest",
    "gameData",
    "manifest.json",
    `${scratch}/manifest.json`,
  ),
  await place(
    "bundle",
    "bundle",
    "gameData",
    "json.gz",
    `${scratch}/bundle.json.gz`,
  ),
  await place(
    "layer:coastline",
    "layer",
    "gameData",
    "fgb",
    `${scratch}/layer.fgb`,
  ),
  await place("basemap", "basemap", "basemap", "pmtiles", basemapPath),
];
const sum = (part: PackFile["part"]) =>
  files.filter((f) => f.part === part).reduce((n, f) => n + f.bytes, 0);
const pack = PackManifest.parse({
  format: "jetlag.map-pack",
  formatVersion: 1,
  mapVersionId,
  sizes: {
    gameDataBytes: sum("gameData"),
    basemapBytes: sum("basemap"),
    totalBytes: sum("gameData") + sum("basemap"),
  },
  files,
});
const enc = await encodePackManifest(pack);
const dest = `${outDir}/${enc.path}`;
await Deno.mkdir(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
await Deno.writeFile(dest, enc.data);
await Deno.writeTextFile(
  `${outDir}/index.json`,
  JSON.stringify({ mapVersionId, packManifest: enc.path, sha256: enc.sha256 }),
);
await Deno.remove(scratch, { recursive: true });
console.log(`pack ${mapVersionId}`);
console.log(`manifest ${enc.path} (${enc.bytes} bytes)`);
for (const f of files) console.log(`  ${f.id} ${f.bytes} ${f.path}`);

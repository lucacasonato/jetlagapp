// SPIKE S2 (throwaway). Web backend: the pack in OPFS, downloaded in 8 MiB
// Range chunks with a sha256 check per chunk, readable by PMTiles through a
// custom Source over File.slice(). Layout: `packs/<mapVersionId>/<sha>.<ext>`
// with a `<name>.state` file holding the count of verified chunks (and `done`
// once the file is whole), and `complete.json` when every file is.

const hex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256(buf) {
  return hex(await crypto.subtle.digest("SHA-256", buf));
}

async function dirOf(mapVersionId, create) {
  const root = await navigator.storage.getDirectory();
  const packs = await root.getDirectoryHandle("packs", { create });
  return packs.getDirectoryHandle(mapVersionId, { create });
}

async function readJson(dir, name) {
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    return JSON.parse(await f.text());
  } catch {
    return null;
  }
}

async function writeJson(dir, name, value) {
  const w = await (await dir.getFileHandle(name, { create: true }))
    .createWritable();
  await w.write(JSON.stringify(value));
  await w.close();
}

const fileName = (f) => f.path.slice(f.path.lastIndexOf("/") + 1);

export async function status(mapVersionId) {
  let dir;
  try {
    dir = await dirOf(mapVersionId, false);
  } catch {
    return { state: "none", bytesDone: 0 };
  }
  if (await readJson(dir, "complete.json")) {
    return { state: "complete", bytesDone: 0 };
  }
  return { state: "partial", bytesDone: 0 };
}

export async function remove(mapVersionId) {
  const root = await navigator.storage.getDirectory();
  try {
    const packs = await root.getDirectoryHandle("packs");
    await packs.removeEntry(mapVersionId, { recursive: true });
  } catch { /* nothing stored */ }
}

export async function estimate() {
  const e = await navigator.storage.estimate();
  return { used: e.usage ?? 0, free: (e.quota ?? 0) - (e.usage ?? 0) };
}

/**
 * Downloads every file of the pack. `opts.stopAfterChunks` throws after that
 * many chunks, to test resume without killing the page.
 */
export async function download(base, pack, onProgress, opts = {}) {
  if (navigator.storage.persist) await navigator.storage.persist();
  const est = await estimate();
  if (est.free < pack.sizes.totalBytes) {
    throw new Error(`not enough space: ${est.free} < ${pack.sizes.totalBytes}`);
  }
  const dir = await dirOf(pack.mapVersionId, true);
  const total = pack.sizes.totalBytes;
  let done = 0;
  let resumedFrom = 0;
  let fetched = 0;
  let chunks = 0;
  const t0 = performance.now();
  for (const f of pack.files) {
    const name = fileName(f);
    // No rename: Safari's FileSystemFileHandle.move() takes different
    // arguments. The state file says when the file is whole.
    const state = (await readJson(dir, `${name}.state`)) ?? { chunks: 0 };
    if (state.done) {
      done += f.bytes;
      resumedFrom += f.bytes;
      continue;
    }
    const part = await dir.getFileHandle(name, { create: true });
    const chunkBytes = f.chunk?.bytes ?? f.bytes;
    const count = f.chunk ? f.chunk.sha256.length : 1;
    // Anything past the verified prefix is discarded.
    let verified = Math.min(state.chunks, count);
    done += Math.min(verified * chunkBytes, f.bytes);
    resumedFrom += Math.min(verified * chunkBytes, f.bytes);
    for (let i = verified; i < count; i++) {
      const start = i * chunkBytes;
      const end = Math.min(start + chunkBytes, f.bytes) - 1;
      const res = await fetch(`${base}/${f.path}`, {
        headers: { Range: `bytes=${start}-${end}` },
      });
      if (res.status !== 206 && !(res.status === 200 && count === 1)) {
        throw new Error(`${name} chunk ${i}: HTTP ${res.status}`);
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength !== end - start + 1) {
        throw new Error(`${name} chunk ${i}: short body`);
      }
      const want = f.chunk ? f.chunk.sha256[i] : f.sha256;
      if (await sha256(buf) !== want) {
        throw new Error(`${name} chunk ${i}: sha256 mismatch`);
      }
      const w = await part.createWritable({ keepExistingData: true });
      await w.seek(start);
      await w.write(buf);
      await w.close();
      verified = i + 1;
      await writeJson(dir, `${name}.state`, { chunks: verified });
      done += buf.byteLength;
      fetched += buf.byteLength;
      chunks++;
      onProgress?.({ bytesDone: done, bytesTotal: total, file: name });
      if (opts.stopAfterChunks && chunks >= opts.stopAfterChunks) {
        throw new Error("interrupted");
      }
    }
    // Whole-file check by size; the chunk hashes cover every byte.
    const size = (await part.getFile()).size;
    if (size !== f.bytes) {
      throw new Error(`${name}: size ${size} != ${f.bytes}`);
    }
    await writeJson(dir, `${name}.state`, { chunks: verified, done: true });
  }
  await writeJson(dir, "complete.json", { mapVersionId: pack.mapVersionId });
  return {
    ms: Math.round(performance.now() - t0),
    fetchedBytes: fetched,
    resumedFromBytes: resumedFrom,
  };
}

/** A PMTiles Source over an OPFS file. */
export async function pmtilesSource(mapVersionId, file) {
  const dir = await dirOf(mapVersionId, false);
  const blob = await (await dir.getFileHandle(fileName(file))).getFile();
  return {
    getKey: () => `opfs-${mapVersionId}-${fileName(file)}`,
    async getBytes(offset, length) {
      return {
        data: await blob.slice(offset, offset + length).arrayBuffer(),
      };
    },
  };
}

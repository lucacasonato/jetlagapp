/**
 * Reads entries of a ZIP file as byte streams, without loading the archive or
 * the entries into memory. Stored and deflated entries, ZIP64 sizes. A GTFS
 * feed's `stop_times.txt` can be gigabytes, so entries are only ever streamed.
 */

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Largest entry that will be inflated (bytes). A guard against zip bombs. */
const MAX_ENTRY_BYTES = 16 * 1024 ** 3;

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

export interface ZipEntry {
  /** Name as stored, including any directory. */
  path: string;
  method: number;
  compressedBytes: number;
  uncompressedBytes: number;
  localOffset: number;
}

async function readAt(
  file: Deno.FsFile,
  offset: number,
  length: number,
): Promise<DataView> {
  const buffer = new Uint8Array(length);
  await file.seek(offset, Deno.SeekMode.Start);
  let got = 0;
  while (got < length) {
    const n = await file.read(buffer.subarray(got));
    if (n === null) throw new ZipError("unexpected end of file");
    got += n;
  }
  return new DataView(buffer.buffer);
}

export class ZipArchive {
  readonly #path: string;
  /** Entries by lower-cased base name (`stop_times.txt`), directories skipped. */
  readonly entries = new Map<string, ZipEntry>();

  private constructor(path: string) {
    this.#path = path;
  }

  static async open(path: string): Promise<ZipArchive> {
    const zip = new ZipArchive(path);
    const file = await Deno.open(path, { read: true });
    try {
      await zip.#readDirectory(file);
    } finally {
      file.close();
    }
    return zip;
  }

  async #readDirectory(file: Deno.FsFile): Promise<void> {
    const size = (await file.stat()).size;
    const tailLength = Math.min(size, 22 + 0xffff);
    const tail = await readAt(file, size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tailLength - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError("not a zip file");

    let count = tail.getUint16(eocd + 10, true);
    let directorySize = tail.getUint32(eocd + 12, true);
    let directoryOffset = tail.getUint32(eocd + 16, true);
    const locator = eocd - 20;
    if (
      (count === 0xffff || directorySize === 0xffffffff ||
        directoryOffset === 0xffffffff) &&
      locator >= 0 && tail.getUint32(locator, true) === EOCD64_LOCATOR
    ) {
      const at = Number(tail.getBigUint64(locator + 8, true));
      const z64 = await readAt(file, at, 56);
      if (z64.getUint32(0, true) !== EOCD64) {
        throw new ZipError("bad zip64 directory");
      }
      count = Number(z64.getBigUint64(32, true));
      directorySize = Number(z64.getBigUint64(40, true));
      directoryOffset = Number(z64.getBigUint64(48, true));
    }

    const directory = await readAt(file, directoryOffset, directorySize);
    const decoder = new TextDecoder();
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (p + 46 > directory.byteLength) throw new ZipError("bad directory");
      if (directory.getUint32(p, true) !== CENTRAL) {
        throw new ZipError("bad directory entry");
      }
      const flags = directory.getUint16(p + 8, true);
      const method = directory.getUint16(p + 10, true);
      let compressedBytes = directory.getUint32(p + 20, true);
      let uncompressedBytes = directory.getUint32(p + 24, true);
      const nameLength = directory.getUint16(p + 28, true);
      const extraLength = directory.getUint16(p + 30, true);
      const commentLength = directory.getUint16(p + 32, true);
      let localOffset = directory.getUint32(p + 42, true);
      const nameBytes = new Uint8Array(
        directory.buffer,
        p + 46,
        nameLength,
      );
      const path = decoder.decode(nameBytes);
      // ZIP64 extra field: only the fields that overflowed are present, in this order.
      let e = p + 46 + nameLength;
      const extraEnd = e + extraLength;
      while (e + 4 <= extraEnd) {
        const id = directory.getUint16(e, true);
        const length = directory.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (uncompressedBytes === 0xffffffff) {
            uncompressedBytes = Number(directory.getBigUint64(q, true));
            q += 8;
          }
          if (compressedBytes === 0xffffffff) {
            compressedBytes = Number(directory.getBigUint64(q, true));
            q += 8;
          }
          if (localOffset === 0xffffffff) {
            localOffset = Number(directory.getBigUint64(q, true));
          }
        }
        e += 4 + length;
      }
      p += 46 + nameLength + extraLength + commentLength;

      if ((flags & 1) !== 0) throw new ZipError("encrypted entries");
      if (path.endsWith("/")) continue;
      if (method !== 0 && method !== 8) {
        throw new ZipError(`compression method ${method}`);
      }
      const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
      // A feed with the same file twice is ambiguous: the first one wins.
      if (!this.entries.has(base)) {
        this.entries.set(base, {
          path,
          method,
          compressedBytes,
          uncompressedBytes,
          localOffset,
        });
      }
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The entry's bytes, inflated. The stream reads the file as it is consumed. */
  async stream(name: string): Promise<ReadableStream<Uint8Array>> {
    const entry = this.entries.get(name);
    if (!entry) throw new ZipError(`no ${name} in the archive`);
    if (entry.uncompressedBytes > MAX_ENTRY_BYTES) {
      throw new ZipError(`${name} is too large`);
    }
    const file = await Deno.open(this.#path, { read: true });
    let remaining = entry.compressedBytes;
    try {
      const header = await readAt(file, entry.localOffset, 30);
      if (header.getUint32(0, true) !== LOCAL) {
        throw new ZipError("bad local header");
      }
      const start = entry.localOffset + 30 + header.getUint16(26, true) +
        header.getUint16(28, true);
      await file.seek(start, Deno.SeekMode.Start);
    } catch (error) {
      file.close();
      throw error;
    }
    const raw = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (remaining === 0) {
          file.close();
          controller.close();
          return;
        }
        const buffer = new Uint8Array(Math.min(65536, remaining));
        const n = await file.read(buffer);
        if (n === null) {
          file.close();
          controller.error(new ZipError("unexpected end of file"));
          return;
        }
        remaining -= n;
        controller.enqueue(buffer.subarray(0, n));
      },
      cancel() {
        file.close();
      },
    });
    if (entry.method === 0) return raw;
    let total = 0;
    const inflate = new DecompressionStream(
      "deflate-raw",
    ) as unknown as TransformStream<Uint8Array, Uint8Array>;
    return raw.pipeThrough(inflate).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          total += chunk.byteLength;
          if (total > MAX_ENTRY_BYTES) throw new ZipError("entry too large");
          controller.enqueue(chunk);
        },
      }),
    );
  }
}

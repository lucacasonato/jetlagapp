// A small zip writer for data exports (05 §5.6). Entries are stored without
// compression: the archive is mostly photos and audio that are already
// compressed, and the JSON is small. Sizes and checksums follow each entry in
// a data descriptor, so a file can be written while it is read from the
// network. Archives and entries stay below 4 GiB (no zip64).
import { crc32 } from "node:zlib";

const encoder = new TextEncoder();

const FLAGS = 0x0008 | 0x0800; // data descriptor, UTF-8 names
const MAX_32 = 0xffff_ffff;
const MAX_ENTRIES = 0xffff;

export class ZipError extends Error {
  constructor(readonly code: "zip.too_large" | "zip.invalid_name") {
    super(code);
    this.name = "ZipError";
  }
}

interface Entry {
  name: Uint8Array;
  offset: number;
  crc: number;
  size: number;
}

function dosDateTime(
  at: Temporal.Instant,
): { dosDate: number; dosClock: number } {
  const t = at.toZonedDateTimeISO("UTC");
  const year = Math.min(Math.max(t.year, 1980), 2107);
  return {
    dosDate: ((year - 1980) << 9) | (t.month << 5) | t.day,
    dosClock: (t.hour << 11) | (t.minute << 5) | (t.second >> 1),
  };
}

export class ZipWriter {
  readonly #sink: WritableStreamDefaultWriter<Uint8Array>;
  readonly #stamp: { dosDate: number; dosClock: number };
  readonly #entries: Entry[] = [];
  readonly #names = new Set<string>();
  #offset = 0;

  /** `at` is the modification time of every entry. */
  constructor(
    sink: WritableStreamDefaultWriter<Uint8Array>,
    at: Temporal.Instant,
  ) {
    this.#sink = sink;
    this.#stamp = dosDateTime(at);
  }

  async addBytes(name: string, bytes: Uint8Array): Promise<void> {
    await this.addStream(name, new Blob([bytes as BlobPart]).stream());
  }

  async addStream(
    name: string,
    stream: ReadableStream<Uint8Array>,
  ): Promise<void> {
    const encoded = encoder.encode(name);
    if (
      name === "" || name.startsWith("/") || name.includes("\\") ||
      name.split("/").some((s) => s === ".." || s === ".") ||
      this.#names.has(name) || encoded.length > 0xffff
    ) {
      throw new ZipError("zip.invalid_name");
    }
    if (this.#entries.length >= MAX_ENTRIES) {
      throw new ZipError("zip.too_large");
    }
    this.#names.add(name);

    const offset = this.#offset;
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, FLAGS, true);
    header.setUint16(10, this.#stamp.dosClock, true);
    header.setUint16(12, this.#stamp.dosDate, true);
    header.setUint16(26, encoded.length, true);
    await this.#write(new Uint8Array(header.buffer), encoded);

    let crc = 0;
    let size = 0;
    for await (const chunk of stream) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      if (size > MAX_32) throw new ZipError("zip.too_large");
      await this.#write(chunk);
    }

    const descriptor = new DataView(new ArrayBuffer(16));
    descriptor.setUint32(0, 0x08074b50, true);
    descriptor.setUint32(4, crc, true);
    descriptor.setUint32(8, size, true);
    descriptor.setUint32(12, size, true);
    await this.#write(new Uint8Array(descriptor.buffer));
    this.#entries.push({ name: encoded, offset, crc, size });
  }

  /** Writes the directory and returns the size of the archive. */
  async finish(): Promise<number> {
    const start = this.#offset;
    for (const entry of this.#entries) {
      const view = new DataView(new ArrayBuffer(46));
      view.setUint32(0, 0x02014b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, FLAGS, true);
      view.setUint16(12, this.#stamp.dosClock, true);
      view.setUint16(14, this.#stamp.dosDate, true);
      view.setUint32(16, entry.crc, true);
      view.setUint32(20, entry.size, true);
      view.setUint32(24, entry.size, true);
      view.setUint16(28, entry.name.length, true);
      view.setUint32(42, entry.offset, true);
      await this.#write(new Uint8Array(view.buffer), entry.name);
    }
    const directorySize = this.#offset - start;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.#entries.length, true);
    end.setUint16(10, this.#entries.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, start, true);
    await this.#write(new Uint8Array(end.buffer));
    return this.#offset;
  }

  async #write(...chunks: Uint8Array[]): Promise<void> {
    for (const chunk of chunks) {
      await this.#sink.write(chunk);
      this.#offset += chunk.length;
      if (this.#offset > MAX_32) throw new ZipError("zip.too_large");
    }
  }
}

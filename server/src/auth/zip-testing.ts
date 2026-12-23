// A reader for the archives `ZipWriter` makes, for tests. It checks the
// directory, the sizes and the CRC of every entry.
import { crc32 } from "node:zlib";

const decoder = new TextDecoder();

export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  if (view.getUint32(end, true) !== 0x06054b50) {
    throw new Error("no end record");
  }
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("bad entry");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (method !== 0) throw new Error("not stored");
    if (view.getUint32(offset, true) !== 0x04034b50) {
      throw new Error("bad header");
    }
    const localName = view.getUint16(offset + 26, true);
    const localExtra = view.getUint16(offset + 28, true);
    const start = offset + 30 + localName + localExtra;
    const data = bytes.subarray(start, start + size);
    if (crc32(data) !== crc) throw new Error(`bad checksum for ${name}`);
    const descriptor = start + size;
    if (view.getUint32(descriptor, true) !== 0x08074b50) {
      throw new Error("no descriptor");
    }
    if (
      view.getUint32(descriptor + 4, true) !== crc ||
      view.getUint32(descriptor + 8, true) !== size
    ) throw new Error("descriptor mismatch");
    out.set(name, data);
    at += 46 + nameLength;
  }
  return out;
}

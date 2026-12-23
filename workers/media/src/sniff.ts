// The type of a file from its first bytes. The declared type comes from the
// client and means nothing here.
import type { MediaKind } from "@jetlag/api";

export type Container =
  | "jpeg"
  | "png"
  | "webp"
  /** HEIC or AVIF. */
  | "heif"
  /** MP4, MOV or M4A: the brand doesn't tell video from audio. */
  | "isobmff"
  | "matroska"
  | "ogg"
  | "mp3"
  | "adts";

const ascii = (b: Uint8Array, at: number, text: string): boolean =>
  text.length + at <= b.length &&
  [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** ftyp brands of still images. Anything else is a movie or a sound. */
const HEIF_BRANDS = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevc",
  "hevx",
  "mif1",
  "msf1",
  "avif",
  "avis",
]);

export function sniff(head: Uint8Array): Container | undefined {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (
    head[0] === 0x89 && ascii(head, 1, "PNG") && head[4] === 0x0d &&
    head[5] === 0x0a
  ) return "png";
  if (ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP")) return "webp";
  if (ascii(head, 4, "ftyp")) {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    return HEIF_BRANDS.has(brand) ? "heif" : "isobmff";
  }
  if (
    head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3
  ) {
    return "matroska";
  }
  if (ascii(head, 0, "OggS")) return "ogg";
  if (ascii(head, 0, "ID3")) return "mp3";
  if (head[0] === 0xff && head[1] !== undefined) {
    // MPEG audio frame sync, then ADTS AAC (layer bits are 00 for AAC).
    if ((head[1] & 0xf6) === 0xf0) return "adts";
    if ((head[1] & 0xe0) === 0xe0) return "mp3";
  }
  return undefined;
}

/** Kinds a container can hold. */
export const CONTAINER_KINDS: Record<Container, readonly MediaKind[]> = {
  jpeg: ["image"],
  png: ["image"],
  webp: ["image"],
  heif: ["image"],
  isobmff: ["video", "audio"],
  matroska: ["video", "audio"],
  ogg: ["audio"],
  mp3: ["audio"],
  adts: ["audio"],
};

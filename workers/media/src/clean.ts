// Checks that a processed file carries no metadata. The worker runs these on
// every file it made, before the file goes into the bucket. They read the
// bytes themselves (JPEG segments, MP4 boxes) instead of asking the tool that
// wrote the file, because the point is not to trust that tool.
//
// The checks are strict where the output format is known: a JPEG may hold the
// image and a JFIF header, nothing else. A file the check can't parse counts
// as unclean.

export class UncleanOutput extends Error {
  readonly code = "media.output_unclean";
  /** What was found, for example `jpeg:APP1`. Never file content. */
  readonly found: string;

  constructor(found: string) {
    super(`media output is not clean: ${found}`);
    this.name = "UncleanOutput";
    this.found = found;
  }
}

const text = (b: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...b.subarray(at, at + length));

/**
 * Byte patterns of metadata blocks and location tags. They are long enough
 * that compressed picture data won't hit them by chance.
 */
const SIGNATURES = [
  "Exif\0\0",
  "http://ns.adobe.com/",
  "Photoshop 3.0",
  "GPSLatitude",
  "GPSLongitude",
  "ISO6709",
  "com.apple.quicktime",
  "MakerNote",
];

function assertNoSignatures(bytes: Uint8Array, format: string): void {
  const latin1 = new TextDecoder("latin1").decode(bytes);
  for (const signature of SIGNATURES) {
    if (latin1.includes(signature)) {
      throw new UncleanOutput(`${format}:signature`);
    }
  }
}

/**
 * A JPEG may hold only the picture and a plain JFIF header. Every other
 * application segment (Exif, XMP, ICC, IPTC, maker notes) and comment is
 * refused, and so is anything after the end of the image.
 */
export function assertCleanJpeg(bytes: Uint8Array): void {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new UncleanOutput("jpeg:not_jpeg");
  }
  let i = 2;
  let ended = false;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) throw new UncleanOutput("jpeg:bad_marker");
    // Fill bytes before a marker.
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++]!;
    if (marker === 0xd9) {
      ended = true;
      break;
    }
    // Markers without a length: RSTn, TEM.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (i + 2 > bytes.length) throw new UncleanOutput("jpeg:truncated");
    const length = (bytes[i]! << 8) | bytes[i + 1]!;
    if (length < 2 || i + length > bytes.length) {
      throw new UncleanOutput("jpeg:truncated");
    }
    if (marker === 0xe0) {
      // JFIF without a thumbnail. JFXX holds thumbnails.
      const jfif = text(bytes, i + 2, 5) === "JFIF\0";
      if (!jfif || bytes[i + 2 + 12] !== 0 || bytes[i + 2 + 13] !== 0) {
        throw new UncleanOutput("jpeg:APP0");
      }
    } else if (marker >= 0xe1 && marker <= 0xef) {
      throw new UncleanOutput(`jpeg:APP${marker - 0xe0}`);
    } else if (marker === 0xfe) {
      throw new UncleanOutput("jpeg:COM");
    }
    i += length;
    if (marker === 0xda) {
      // Entropy-coded data. Skip to the next real marker.
      while (i < bytes.length) {
        if (bytes[i] === 0xff) {
          const next = bytes[i + 1];
          if (next === undefined) throw new UncleanOutput("jpeg:truncated");
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            i += 2;
            continue;
          }
          if (next === 0xff) {
            i++;
            continue;
          }
          break;
        }
        i++;
      }
    }
  }
  if (!ended) throw new UncleanOutput("jpeg:no_end");
  if (i < bytes.length) throw new UncleanOutput("jpeg:trailing_data");
  assertNoSignatures(bytes, "jpeg");
}

interface Box {
  type: string;
  /** Start of the content (after the header). */
  body: number;
  end: number;
}

function* boxes(
  b: Uint8Array,
  start: number,
  end: number,
  format: string,
): Generator<Box> {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = start;
  while (at < end) {
    if (at + 8 > end) throw new UncleanOutput(`${format}:truncated_box`);
    let size = view.getUint32(at);
    const type = text(b, at + 4, 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) throw new UncleanOutput(`${format}:truncated_box`);
      const big = view.getBigUint64(at + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new UncleanOutput(`${format}:truncated_box`);
      }
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) {
      throw new UncleanOutput(`${format}:truncated_box`);
    }
    yield { type, body: at + header, end: at + size };
    at += size;
  }
}

/** Item types of an AVIF image. `Exif` and `mime` (XMP) items are metadata. */
const AVIF_ITEM_TYPES = new Set(["av01", "grid", "iovl", "iden"]);

/** An AVIF holds image items and nothing else: no Exif, XMP or ICC item. */
export function assertCleanAvif(bytes: Uint8Array): void {
  let sawItems = false;
  for (const top of boxes(bytes, 0, bytes.length, "avif")) {
    if (!["ftyp", "meta", "mdat", "free"].includes(top.type)) {
      throw new UncleanOutput(`avif:${top.type}`);
    }
    if (top.type !== "meta") continue;
    // `meta` is a full box: four bytes of version and flags first.
    for (const box of boxes(bytes, top.body + 4, top.end, "avif")) {
      if (box.type === "iinf") {
        const version = bytes[box.body]!;
        const countSize = version === 0 ? 2 : 4;
        for (
          const item of boxes(bytes, box.body + 4 + countSize, box.end, "avif")
        ) {
          if (item.type !== "infe") throw new UncleanOutput("avif:iinf");
          const infeVersion = bytes[item.body]!;
          if (infeVersion < 2) throw new UncleanOutput("avif:infe_version");
          const typeAt = item.body + 4 + (infeVersion === 2 ? 2 : 4) + 2;
          if (typeAt + 4 > item.end) throw new UncleanOutput("avif:infe");
          const itemType = text(bytes, typeAt, 4);
          if (!AVIF_ITEM_TYPES.has(itemType)) {
            throw new UncleanOutput(`avif:item_${itemType.trim()}`);
          }
          sawItems = true;
        }
      }
    }
  }
  if (!sawItems) throw new UncleanOutput("avif:no_items");
  assertNoSignatures(bytes, "avif");
}

/** Handler types of the tracks we keep. */
const TRACK_HANDLERS = new Set(["vide", "soun"]);
const KNOWN_IN_MOOV = new Set(["mvhd", "trak", "udta", "iods", "free"]);
const KNOWN_IN_TRAK = new Set(["tkhd", "edts", "mdia", "udta", "free"]);

/**
 * Creation and modification time of a `mvhd`, `tkhd` or `mdhd`. They show
 * when a file was made, so they must be zero.
 */
function assertTimesZero(b: Uint8Array, box: Box, name: string): void {
  const version = b[box.body]!;
  const length = version === 1 ? 16 : 8;
  for (let i = 0; i < length; i++) {
    if (b[box.body + 4 + i] !== 0) throw new UncleanOutput(`mp4:${name}_time`);
  }
}

/**
 * `udta` may hold only the empty `meta` that ffmpeg writes: a handler and an
 * empty item list. Location (`©xyz`, `loci`) and tags sit in `udta`.
 */
function assertEmptyUdta(b: Uint8Array, udta: Box): void {
  for (const child of boxes(b, udta.body, udta.end, "mp4")) {
    if (child.type === "free") continue;
    if (child.type !== "meta") throw new UncleanOutput("mp4:udta");
    for (const item of boxes(b, child.body + 4, child.end, "mp4")) {
      const empty = item.end - item.body === 0;
      if (item.type === "hdlr" || (item.type === "ilst" && empty)) continue;
      throw new UncleanOutput("mp4:udta_meta");
    }
  }
}

/** MP4 and M4A: a movie header, tracks of sound or picture, and the media data. */
export function assertCleanMp4(bytes: Uint8Array): void {
  let sawMovie = false;
  for (const top of boxes(bytes, 0, bytes.length, "mp4")) {
    if (!["ftyp", "moov", "mdat", "free", "skip"].includes(top.type)) {
      // `meta`, `uuid` (XMP) and anything else at the top level.
      throw new UncleanOutput(`mp4:${top.type}`);
    }
    if (top.type !== "moov") continue;
    sawMovie = true;
    for (const box of boxes(bytes, top.body, top.end, "mp4")) {
      if (!KNOWN_IN_MOOV.has(box.type)) {
        throw new UncleanOutput(`mp4:moov_${box.type}`);
      }
      if (box.type === "mvhd") assertTimesZero(bytes, box, "mvhd");
      if (box.type === "udta") assertEmptyUdta(bytes, box);
      if (box.type === "trak") assertTrack(bytes, box);
    }
  }
  if (!sawMovie) throw new UncleanOutput("mp4:no_moov");
  assertNoSignatures(bytes, "mp4");
}

function assertTrack(bytes: Uint8Array, trak: Box): void {
  let handler: string | undefined;
  for (const box of boxes(bytes, trak.body, trak.end, "mp4")) {
    if (!KNOWN_IN_TRAK.has(box.type)) {
      throw new UncleanOutput(`mp4:trak_${box.type}`);
    }
    if (box.type === "tkhd") assertTimesZero(bytes, box, "tkhd");
    if (box.type === "udta") assertEmptyUdta(bytes, box);
    if (box.type !== "mdia") continue;
    for (const inner of boxes(bytes, box.body, box.end, "mp4")) {
      if (inner.type === "mdhd") assertTimesZero(bytes, inner, "mdhd");
      if (inner.type === "hdlr") {
        // version and flags, pre_defined, then the handler type.
        handler = text(bytes, inner.body + 8, 4);
      }
    }
  }
  if (handler === undefined || !TRACK_HANDLERS.has(handler)) {
    // GPS and other timed-metadata tracks have handler `meta` or `text`.
    throw new UncleanOutput(`mp4:track_${handler ?? "none"}`);
  }
}

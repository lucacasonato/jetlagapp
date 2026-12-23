// Test files with private data in them, made on the spot: a photo with GPS
// in its EXIF, XMP and IPTC, a video with location atoms and a voice recording
// with tags. Nothing is downloaded or checked in.
import { deflateSync } from "node:zlib";

export const FIXTURE_LAT = 52.52;
export const FIXTURE_LON = 13.405;
/** Strings that must not survive. */
export const SECRETS = [
  "FixtureCam",
  "SECRETMAKERNOTE",
  "Berlin-Mitte",
  "2026:12:23 10:11:12",
  "secret title",
];

const enc = new TextEncoder();

/** An 8-bit RGB PNG with a gradient, so that downscaling has something to do. */
export function makePng(width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = (x * 255 / width) | 0;
      raw[row + 2 + x * 3] = (y * 255 / height) | 0;
      raw[row + 3 + x * 3] = ((x + y) * 255 / (width + height)) | 0;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(enc.encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ];
  return concat(parts);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** Value bytes, or an offset to patch in. */
  value: Uint8Array | { ifd: "gps" | "exif" };
}

const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const UNDEFINED = 7;

const ascii = (text: string) => enc.encode(`${text}\0`);
const short = (n: number) => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
};
const rationals = (...pairs: [number, number][]) => {
  const b = new Uint8Array(pairs.length * 8);
  const v = new DataView(b.buffer);
  pairs.forEach(([n, d], i) => {
    v.setUint32(i * 8, n, true);
    v.setUint32(i * 8 + 4, d, true);
  });
  return b;
};

/** Little-endian TIFF with Make, Model, Orientation, an Exif IFD and a GPS IFD. */
function exifBlock(orientation: number): Uint8Array {
  const deg = (value: number): [number, number][] => {
    const d = Math.floor(value);
    const m = Math.floor((value - d) * 60);
    const s = Math.round(((value - d) * 60 - m) * 60 * 100);
    return [[d, 1], [m, 1], [s, 100]];
  };
  const ifd0: Entry[] = [
    { tag: 0x010f, type: ASCII, count: 11, value: ascii("FixtureCam") },
    { tag: 0x0110, type: ASCII, count: 11, value: ascii("FixtureCam") },
    { tag: 0x0112, type: SHORT, count: 1, value: short(orientation) },
    { tag: 0x8769, type: LONG, count: 1, value: { ifd: "exif" } },
    { tag: 0x8825, type: LONG, count: 1, value: { ifd: "gps" } },
  ];
  const exif: Entry[] = [
    {
      tag: 0x9003,
      type: ASCII,
      count: 20,
      value: ascii("2026:12:23 10:11:12"),
    },
    {
      tag: 0x927c,
      type: UNDEFINED,
      count: 16,
      value: enc.encode("SECRETMAKERNOTE\0"),
    },
  ];
  const gps: Entry[] = [
    { tag: 0x0001, type: ASCII, count: 2, value: ascii("N") },
    {
      tag: 0x0002,
      type: RATIONAL,
      count: 3,
      value: rationals(...deg(FIXTURE_LAT)),
    },
    { tag: 0x0003, type: ASCII, count: 2, value: ascii("E") },
    {
      tag: 0x0004,
      type: RATIONAL,
      count: 3,
      value: rationals(...deg(FIXTURE_LON)),
    },
  ];

  // Lay out: header, IFD0, Exif IFD, GPS IFD, then out-of-line values.
  const size = (e: Entry[]) => 2 + e.length * 12 + 4;
  const at = { ifd0: 8, exif: 0, gps: 0 };
  at.exif = at.ifd0 + size(ifd0);
  at.gps = at.exif + size(exif);
  let dataAt = at.gps + size(gps);
  const out: number[] = [];
  const data: number[] = [];
  const write = (entries: Entry[]) => {
    const block = new Uint8Array(size(entries));
    const v = new DataView(block.buffer);
    v.setUint16(0, entries.length, true);
    entries.forEach((e, i) => {
      const o = 2 + i * 12;
      v.setUint16(o, e.tag, true);
      v.setUint16(o + 2, e.type, true);
      v.setUint32(o + 4, e.count, true);
      if ("ifd" in e.value) {
        v.setUint32(o + 8, at[e.value.ifd], true);
      } else if (e.value.length <= 4) {
        block.set(e.value, o + 8);
      } else {
        v.setUint32(o + 8, dataAt, true);
        data.push(...e.value);
        dataAt += e.value.length;
        // Values start on even offsets.
        if (dataAt % 2 === 1) {
          data.push(0);
          dataAt++;
        }
      }
    });
    out.push(...block);
  };
  write(ifd0);
  write(exif);
  write(gps);
  const header = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);
  return concat([header, new Uint8Array(out), new Uint8Array(data)]);
}

function segment(marker: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  out[0] = 0xff;
  out[1] = marker;
  new DataView(out.buffer).setUint16(2, body.length + 2);
  out.set(body, 4);
  return out;
}

const XMP = `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="52,31.2N" exif:GPSLongitude="13,24.3E"/>
</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

/** IPTC-IIM in a Photoshop resource block: city, 2:90. */
function iptc(): Uint8Array {
  const city = enc.encode("Berlin-Mitte");
  const record = new Uint8Array([0x1c, 2, 90, 0, city.length, ...city]);
  const resource = new Uint8Array([
    ...enc.encode("8BIM"),
    0x04,
    0x04,
    0,
    0,
    0,
    0,
    0,
    record.length,
    ...record,
  ]);
  return concat([enc.encode("Photoshop 3.0\0"), resource]);
}

/**
 * Puts EXIF (with GPS, a maker note and a capture time), XMP with GPS, an IPTC
 * city and a comment into a JPEG, right after its first marker.
 */
export function addJpegMetadata(
  jpeg: Uint8Array,
  options: { orientation?: number } = {},
): Uint8Array {
  const segments = [
    segment(
      0xe1,
      concat([enc.encode("Exif\0\0"), exifBlock(options.orientation ?? 1)]),
    ),
    segment(
      0xe1,
      concat([enc.encode("http://ns.adobe.com/xap/1.0/\0"), enc.encode(XMP)]),
    ),
    segment(0xed, iptc()),
    segment(0xfe, enc.encode("taken at 52.5200N 13.4050E")),
  ];
  // Insert after SOI and any JFIF header.
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) {
    at = 4 + ((jpeg[4]! << 8) | jpeg[5]!);
  }
  return concat([jpeg.subarray(0, at), ...segments, jpeg.subarray(at)]);
}

const decoder = new TextDecoder("latin1");

export function containsText(bytes: Uint8Array, text: string): boolean {
  return decoder.decode(bytes).includes(text);
}

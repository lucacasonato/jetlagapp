import type { RedactMark } from "@jetlag/ui/redact";
import { describe, expect, test } from "vitest";
import {
  burnMarks,
  JpegFormatError,
  type Pixels,
  stripJpegMetadata,
} from "./redact-pixels.ts";

/** A picture of vertical stripes, one pixel wide, black and white. */
function stripes(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = x % 2 === 0 ? 255 : 0;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

const at = (p: Pixels, x: number, y: number) =>
  Array.from(p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4));

describe("burnMarks", () => {
  test("a box turns its pixels black and leaves the rest", () => {
    const pixels = stripes(100, 50);
    const box: RedactMark = {
      kind: "box",
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.4,
    };
    burnMarks(pixels, [box]);
    // x 10..39, y 10..29 are inside.
    for (const [x, y] of [[10, 10], [39, 29], [24, 20]] as const) {
      expect(at(pixels, x, y)).toEqual([0, 0, 0, 255]);
    }
    expect(at(pixels, 40, 20)).toEqual([255, 255, 255, 255]);
    expect(at(pixels, 10, 30)).toEqual([255, 255, 255, 255]);
    expect(at(pixels, 9, 20)).toEqual([0, 0, 0, 255]); // an odd stripe, outside
    expect(at(pixels, 8, 20)).toEqual([255, 255, 255, 255]);
  });

  test("a pixelate stroke replaces what it covers with the mean of each cell", () => {
    // 480 by 240: cells of 20 pixels. The stripes average to mid grey.
    const pixels = stripes(480, 240);
    const stroke: RedactMark = {
      kind: "pixelate",
      radius: 20 / 480,
      points: [{ x: 100 / 480, y: 0.5 }, { x: 200 / 480, y: 0.5 }],
    };
    burnMarks(pixels, [stroke]);
    // Along the stroke no stripe is left: every pixel is the cell's mean.
    for (let x = 100; x <= 200; x++) {
      const [r, g, b] = at(pixels, x, 120);
      expect([r, g, b]).toEqual([128, 128, 128]);
    }
    // The round end reaches 20 pixels past the last point, and no further.
    expect(at(pixels, 219, 120)[0]).toBe(128);
    expect(at(pixels, 230, 120)[0]).toBe(255);
    // Above the stroke the stripes are still there.
    expect(at(pixels, 150, 90)[0]).toBe(255);
    expect(at(pixels, 151, 90)[0]).toBe(0);
  });

  test("a single tap is a round dot", () => {
    const pixels = stripes(480, 480);
    burnMarks(pixels, [
      { kind: "pixelate", radius: 15 / 480, points: [{ x: 0.5, y: 0.5 }] },
    ]);
    expect(at(pixels, 240, 240)[0]).toBe(128);
    expect(at(pixels, 241, 240)[0]).toBe(128);
    // The corner of the dot's square is outside the circle.
    expect(at(pixels, 252, 252)[0]).toBe(255);
  });

  test("a box drawn on a stroke stays black", () => {
    const pixels = stripes(360, 180);
    burnMarks(pixels, [
      { kind: "box", x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
      { kind: "pixelate", radius: 0.1, points: [{ x: 0.5, y: 0.5 }] },
    ]);
    expect(at(pixels, 180, 90)).toEqual([0, 0, 0, 255]);
  });

  test("no marks, no change", () => {
    const pixels = stripes(20, 20);
    const before = Array.from(pixels.data);
    burnMarks(pixels, []);
    expect(Array.from(pixels.data)).toEqual(before);
  });
});

/** A JPEG segment: marker and payload, with its length. */
function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

describe("stripJpegMetadata", () => {
  const jfif = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  // EXIF with a GPS IFD pointer and coordinates, as a phone writes them.
  const exif = segment(0xe1, [
    ...ascii("Exif"),
    0,
    0,
    ...ascii("MM"),
    0,
    42,
    ...ascii("GPSLatitude 47.3769 GPSLongitude 8.5417"),
  ]);
  const xmp = segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/ <x:xmpmeta/>"));
  const icc = segment(0xe2, ascii("ICC_PROFILE"));
  const comment = segment(0xfe, ascii("taken at the hiding spot"));
  const quant = segment(0xdb, [0, ...new Array(64).fill(1)]);
  const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34];
  const end = [0xff, 0xd9];

  test("drops EXIF, GPS, XMP, ICC and comments, and keeps the picture", () => {
    const input = new Uint8Array([
      0xff,
      0xd8,
      ...jfif,
      ...exif,
      ...xmp,
      ...icc,
      ...comment,
      ...quant,
      ...scan,
      ...end,
    ]);
    const out = stripJpegMetadata(input);
    expect(Array.from(out)).toEqual([
      0xff,
      0xd8,
      ...jfif,
      ...quant,
      ...scan,
      ...end,
    ]);
    const text = new TextDecoder("latin1").decode(out);
    expect(text).not.toContain("Exif");
    expect(text).not.toContain("GPS");
    expect(text).not.toContain("xmpmeta");
    expect(text).not.toContain("hiding spot");
  });

  test("a clean JPEG comes back the same", () => {
    const input = new Uint8Array([
      0xff,
      0xd8,
      ...jfif,
      ...quant,
      ...scan,
      ...end,
    ]);
    expect(Array.from(stripJpegMetadata(input))).toEqual(Array.from(input));
  });

  test("anything else is refused", () => {
    expect(() => stripJpegMetadata(new Uint8Array([0x89, 0x50, 0x4e, 0x47])))
      .toThrow(JpegFormatError);
    expect(() =>
      stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x40, 0]))
    )
      .toThrow(JpegFormatError);
  });
});

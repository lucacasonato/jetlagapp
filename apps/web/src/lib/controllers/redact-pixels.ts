// Burns the redactor's marks into a photo's pixels, and drops what a JPEG
// carries besides its picture. Pure functions over bytes: `photo.ts` calls
// them between drawing the picture on a canvas and encoding it, so the
// original pixels never reach the file that is sent, nor its preview.
import { cellSize, type RedactMark } from "@jetlag/ui/redact";

/** RGBA pixels, row by row, as a canvas `ImageData` holds them. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** Squared distance from (px, py) to the segment from a to b. */
function distance2(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0
    ? 0
    : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length2));
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** Which pixels the pixelate strokes cover: 1 for covered. */
function strokeMask(
  pixels: Pixels,
  marks: readonly RedactMark[],
): Uint8Array | undefined {
  const { width, height } = pixels;
  const long = Math.max(width, height);
  let mask: Uint8Array | undefined;
  for (const mark of marks) {
    if (mark.kind !== "pixelate" || mark.points.length === 0) continue;
    mask ??= new Uint8Array(width * height);
    const r = mark.radius * long;
    const r2 = r * r;
    const points = mark.points.map((p) => ({
      x: p.x * width,
      y: p.y * height,
    }));
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[i + 1] ?? a;
      if (i > 0 && points[i + 1] === undefined) break;
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r));
      const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + r));
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r));
      const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (distance2(x + 0.5, y + 0.5, a.x, a.y, b.x, b.y) <= r2) {
            mask[y * width + x] = 1;
          }
        }
      }
    }
  }
  return mask;
}

/**
 * Burns the marks into the pixels, in place. A pixelate stroke turns every
 * pixel it covers into the mean colour of its mosaic cell; a box turns its
 * pixels black. Strokes first, boxes on top, as the editor draws them.
 */
export function burnMarks(pixels: Pixels, marks: readonly RedactMark[]): void {
  const { width, height, data } = pixels;
  const mask = strokeMask(pixels, marks);
  if (mask !== undefined) {
    const cell = cellSize({ width, height });
    for (let top = 0; top < height; top += cell) {
      for (let left = 0; left < width; left += cell) {
        const bottom = Math.min(height, top + cell);
        const right = Math.min(width, left + cell);
        let covered = false;
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) {
            const i = y * width + x;
            if (mask[i] === 1) covered = true;
            r += data[i * 4]!;
            g += data[i * 4 + 1]!;
            b += data[i * 4 + 2]!;
            n++;
          }
        }
        if (!covered) continue;
        r = Math.round(r / n);
        g = Math.round(g / n);
        b = Math.round(b / n);
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) {
            const i = y * width + x;
            if (mask[i] !== 1) continue;
            data[i * 4] = r;
            data[i * 4 + 1] = g;
            data[i * 4 + 2] = b;
            data[i * 4 + 3] = 255;
          }
        }
      }
    }
  }
  for (const mark of marks) {
    if (mark.kind !== "box") continue;
    // A box covers every pixel it touches; the epsilon keeps a rounding
    // error from adding a row.
    const x0 = Math.max(0, Math.floor(mark.x * width + 1e-9));
    const x1 = Math.min(width, Math.ceil((mark.x + mark.width) * width - 1e-9));
    const y0 = Math.max(0, Math.floor(mark.y * height + 1e-9));
    const y1 = Math.min(
      height,
      Math.ceil((mark.y + mark.height) * height - 1e-9),
    );
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
}

/** Not a JPEG this module understands. */
export class JpegFormatError extends Error {}

/**
 * The JPEG without its metadata: every APP segment but the JFIF header
 * (APP0) goes, which takes EXIF and GPS (APP1), XMP, ICC profiles and maker
 * notes with it, and so do comments. The picture data is copied as it is.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new JpegFormatError("no start of image");
  }
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  for (;;) {
    if (at + 4 > bytes.length || bytes[at] !== 0xff) {
      throw new JpegFormatError("broken segment");
    }
    const marker = bytes[at + 1]!;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Start of scan: the rest is picture data and the end marker.
    if (marker === 0xda) {
      kept.push(bytes.subarray(at));
      break;
    }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) {
      throw new JpegFormatError("segment past the end");
    }
    const metadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!metadata) kept.push(bytes.subarray(at, end));
    at = end;
  }
  const out = new Uint8Array(kept.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of kept) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

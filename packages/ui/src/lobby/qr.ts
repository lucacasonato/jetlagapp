import { encode } from "uqr";

/** A QR code as a grid of modules and one SVG path that draws them. */
export interface QrDrawing {
  /** Modules per side, without the quiet zone. */
  readonly size: number;
  /** Path data in module units: one square for each dark module. */
  readonly path: string;
}

/**
 * Encodes text as a QR code with error correction level M (15%): enough for a
 * link shown on a screen and scanned in the sun, small enough to scan fast.
 * The path is drawn in module units, so the SVG scales to any size.
 */
export function qrDrawing(text: string): QrDrawing {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const parts: string[] = [];
  data.forEach((row, y) => {
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x++;
        continue;
      }
      // Runs of dark modules are one rectangle.
      let end = x;
      while (end < size && row[end]) end++;
      parts.push(`M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  });
  return { size, path: parts.join("") };
}

// Colour difference for normal vision and the three common colour-vision
// deficiencies (Machado et al. 2009, full severity), on opaque sRGB colours.
import { parseHex } from "./contrast.ts";

export type Vision = "normal" | "protan" | "deutan" | "tritan";
export const VISIONS: readonly Vision[] = [
  "normal",
  "protan",
  "deutan",
  "tritan",
];

const MATRICES: Record<
  Exclude<Vision, "normal">,
  readonly (readonly number[])[]
> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const toLinear = (v: number): number => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

function lab(linear: readonly number[]): [number, number, number] {
  const [r, g, b] = linear as [number, number, number];
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** The colour as seen with `vision`, in CIE Lab. */
function seen(hex: string, vision: Vision): [number, number, number] {
  const linear = parseHex(hex).map(toLinear);
  if (vision === "normal") return lab(linear);
  const m = MATRICES[vision];
  return lab(
    m.map((row) =>
      Math.min(
        1,
        Math.max(
          0,
          row[0]! * linear[0]! + row[1]! * linear[1]! + row[2]! * linear[2]!,
        ),
      )
    ),
  );
}

/** CIE76 colour difference as seen with `vision`. Around 10 is easy to tell apart side by side. */
export function colourDifference(a: string, b: string, vision: Vision): number {
  const [l1, a1, b1] = seen(a, vision);
  const [l2, a2, b2] = seen(b, vision);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

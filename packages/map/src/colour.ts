// Colour helpers for the map style. Every input is a token value (`#RRGGBB`
// or `#RRGGBBAA`, as `@jetlag/tokens` resolves them). Nothing here holds a
// colour of its own: the style only mixes and fades what the tokens give.

export type Rgba = readonly [number, number, number, number];

export function parseHex(hex: string): Rgba {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (m === null) throw new RangeError(`not a colour token: ${hex}`);
  const n = Number.parseInt(m[1]!, 16);
  const a = m[2] === undefined ? 255 : Number.parseInt(m[2], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a / 255];
}

const two = (v: number): string =>
  Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");

export function toHex([r, g, b, a]: Rgba): string {
  return `#${two(r)}${two(g)}${two(b)}${a >= 1 ? "" : two(a * 255)}`;
}

/** `t` of `b` over `a`, in sRGB. The result is opaque if both are. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  const k = Math.min(1, Math.max(0, t));
  return toHex([
    x[0] + (y[0] - x[0]) * k,
    x[1] + (y[1] - x[1]) * k,
    x[2] + (y[2] - x[2]) * k,
    x[3] + (y[3] - x[3]) * k,
  ]);
}

/** The colour with its alpha multiplied by `opacity`. */
export function fade(hex: string, opacity: number): string {
  const [r, g, b, a] = parseHex(hex);
  return toHex([r, g, b, a * opacity]);
}

/** The colour with alpha forced to `alpha`. */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex([r, g, b, alpha]);
}

/** Relative luminance (WCAG), for picking text on a coloured disc. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Contrast ratio of two colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Of `candidates`, the one with the most contrast on `background`. */
export function bestContrast(
  background: string,
  candidates: readonly string[],
): string {
  let best = candidates[0]!;
  for (const c of candidates) {
    if (contrast(background, c) > contrast(background, best)) best = c;
  }
  return best;
}

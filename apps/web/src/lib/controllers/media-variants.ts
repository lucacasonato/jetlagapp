// Which file of a picture to show, and how files of the media cache are named
// (03 §9.6). The media worker makes a picture at 320, 1024 and 2048 px, in
// JPEG and AVIF. A bubble shows the smallest that is sharp at the screen's
// pixel density, after a blurred 320 px placeholder; the viewer takes the
// largest. A file already on this device is used before one is asked for.
//
// A file is named by what it is, never by its address: an address is signed
// and ends within minutes, so a cache keyed by it would miss every time.

/** The widths of the worker's pictures. */
export const SIZES = [320, 1024, 2048] as const;
export type Size = (typeof SIZES)[number];

/** The width of a picture bubble on the screen, in CSS pixels. */
export const BUBBLE_WIDTH = 320;
/** The width of one picture of several (a two-column grid). */
export const GRID_WIDTH = 160;

/** The name of a worker's file: `1024.avif`, `2048.jpg`. */
export const variantName = (size: Size, format: "jpeg" | "avif"): string =>
  `${size}.${format === "jpeg" ? "jpg" : "avif"}`;

/** The client's own preview, which only its sender is given. */
export const OWN_THUMB = "thumb";
/** The file as it was uploaded, which only its sender is given. */
export const ORIGINAL = "original";
/** The one file of a video or a voice message. */
export const FILE = "file";

/** Where a file of the media cache is kept. Names the file, not its address. */
export const cacheKey = (mediaId: string, name: string): string =>
  `${mediaId}/${name}`;

/** The media id a key of the media cache belongs to. */
export const mediaIdOf = (key: string): string =>
  key.slice(0, key.indexOf("/"));

/** The name part of a key of the media cache. */
export const nameOf = (key: string): string => key.slice(key.indexOf("/") + 1);

/** How sharp a file is: its width, or a size no picture of ours reaches. */
export function rankOf(name: string): number {
  const size = /^(\d+)\./.exec(name)?.[1];
  if (size !== undefined) return Number(size);
  if (name === OWN_THUMB) return 320;
  return 4096;
}

const isAvif = (name: string): boolean => name.endsWith(".avif");

/**
 * The smallest worker size that is sharp on a screen: at least as many
 * pixels as the picture covers. The largest when none is.
 */
export function sizeFor(cssWidth: number, pixelRatio: number): Size {
  const needed = Math.ceil(cssWidth * Math.max(1, pixelRatio));
  return SIZES.find((size) => size >= needed) ?? SIZES[SIZES.length - 1]!;
}

export interface PickInput {
  /** Names the server offers for the picture. */
  readonly offered: readonly string[];
  /** Names already on this device: in the cache or loaded. */
  readonly have: ReadonlySet<string>;
  /** The size that is sharp for the place the picture is shown in. */
  readonly target: Size;
  /** The browser decodes AVIF. */
  readonly avif: boolean;
}

export interface Picked {
  /** What to show sharp now: on this device already. */
  readonly show?: string;
  /** What to load, when nothing on this device is sharp enough. */
  readonly load?: string;
  /** The small picture to show, blurred, until `show` is there. */
  readonly placeholder?: string;
}

/** Of names of one size, the one to take: AVIF where it decodes. */
function prefer(names: readonly string[], avif: boolean): string | undefined {
  return names.find((n) => isAvif(n) === avif) ?? names[0];
}

/** The largest of `names`, by rank. */
function sharpest(names: Iterable<string>, avif: boolean): string | undefined {
  const all = [...names];
  const top = Math.max(...all.map(rankOf));
  return prefer(all.filter((n) => rankOf(n) === top), avif);
}

export function pickVariants(input: PickInput): Picked {
  const { offered, have, target, avif } = input;
  const picked: { show?: string; load?: string; placeholder?: string } = {};

  // The small picture: from this device first, else the smallest offered.
  const small = (names: Iterable<string>) =>
    prefer([...names].filter((n) => rankOf(n) === 320), avif);
  const placeholder = small(have) ?? small(offered);
  if (placeholder !== undefined) picked.placeholder = placeholder;

  // What would be loaded: the smallest size that is sharp enough, else the
  // sharpest there is. Only names with an address count.
  const sharp = offered.filter((n) => rankOf(n) >= target);
  const want = sharp.length > 0
    ? prefer(
      sharp.filter((n) => rankOf(n) === Math.min(...sharp.map(rankOf))),
      avif,
    )
    : sharpest(offered, avif);

  // What is on this device already and sharp enough is used at once, the
  // sharpest of it: a 2048 px picture fetched for the viewer shows in the
  // bubble too.
  const best = have.size === 0 ? undefined : sharpest(have, avif);
  // With nothing to load (offline, or the server has no more), what there is.
  const needed = want === undefined ? 0 : Math.min(target, rankOf(want));
  if (best !== undefined && rankOf(best) >= needed) {
    picked.show = best;
    return picked;
  }
  if (want !== undefined) picked.load = want;
  return picked;
}

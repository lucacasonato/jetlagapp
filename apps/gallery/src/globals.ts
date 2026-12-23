import type { Direction } from "@jetlag/ui";

// The toolbar toggles (04 §3.4). Each list is the source for the toolbar
// items, the decorator's validation and the visual-regression variants.

export const LOOKS = ["triptych", "ios", "android", "web"] as const;
export const THEMES = ["light", "dark", "sunlight"] as const;
export const ROLES = ["neutral", "hider", "seeker"] as const;
export const DENSITIES = ["default", "glove"] as const;
/** `auto` follows the locale. */
export const DIRECTIONS = ["auto", "ltr", "rtl"] as const;
export const LOCALES = ["en", "de", "ar", "ja", "en-XA", "ar-XB"] as const;
/** Percent of the root font size (04 §4.2). */
export const FONT_SCALES = ["100", "135", "200", "310"] as const;

export type Look = Exclude<(typeof LOOKS)[number], "triptych">;
export type LookMode = (typeof LOOKS)[number];
export type Theme = (typeof THEMES)[number];
export type Role = (typeof ROLES)[number];
export type Density = (typeof DENSITIES)[number];
export type DirectionMode = (typeof DIRECTIONS)[number];
export type GalleryLocale = (typeof LOCALES)[number];
export type FontScale = (typeof FONT_SCALES)[number];

export interface GalleryGlobals {
  readonly look: LookMode;
  readonly theme: Theme;
  readonly role: Role;
  readonly density: Density;
  readonly dir: DirectionMode;
  readonly locale: GalleryLocale;
  readonly fontScale: FontScale;
}

export const DEFAULT_GLOBALS: GalleryGlobals = {
  look: "triptych",
  theme: "light",
  role: "neutral",
  density: "default",
  dir: "auto",
  locale: "en",
  fontScale: "100",
};

const RTL_LOCALES: readonly GalleryLocale[] = ["ar", "ar-XB"];

export function localeDirection(locale: GalleryLocale): Direction {
  return RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
}

export function resolveDirection(
  mode: DirectionMode,
  locale: GalleryLocale,
): Direction {
  return mode === "auto" ? localeDirection(locale) : mode;
}

function pick<T extends string>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return options.find((option) => option === value) ?? fallback;
}

/** Reads the toolbar globals, falling back to defaults for unknown values. */
export function readGlobals(raw: Record<string, unknown>): GalleryGlobals {
  const d = DEFAULT_GLOBALS;
  return {
    look: pick(LOOKS, raw["look"], d.look),
    theme: pick(THEMES, raw["theme"], d.theme),
    role: pick(ROLES, raw["role"], d.role),
    density: pick(DENSITIES, raw["density"], d.density),
    dir: pick(DIRECTIONS, raw["dir"], d.dir),
    locale: pick(LOCALES, raw["locale"], d.locale),
    fontScale: pick(FONT_SCALES, String(raw["fontScale"]), d.fontScale),
  };
}

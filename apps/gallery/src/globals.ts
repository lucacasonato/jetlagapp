import type {
  Density,
  Direction,
  Role,
  ThemeName,
  ViewerRole,
} from "@jetlag/ui";

// The toolbar toggles (04 §3.4). Each list is the source for the toolbar
// items, the decorator's validation and the visual-regression variants.

export const LOOKS = ["triptych", "ios", "android", "web"] as const;
export const THEMES = [
  "light",
  "dark",
  "sunlight",
] as const satisfies readonly ThemeName[];
export const ROLES = [
  "neutral",
  "hider",
  "seeker",
] as const satisfies readonly Role[];
export const DENSITIES = [
  "default",
  "glove",
] as const satisfies readonly Density[];
/** `auto` follows the locale. */
export const DIRECTIONS = ["auto", "ltr", "rtl"] as const;
/**
 * `en` has a catalog. `en-XA` and `ar-XB` are the generated pseudo-locales.
 * `de`, `ar` and `ja` have no translations yet: they show the English text
 * and format numbers, dates and units in that locale.
 */
export const LOCALES = ["en", "de", "ar", "ja", "en-XA", "ar-XB"] as const;
/** Percent of the root font size (04 §4.2). */
export const FONT_SCALES = ["100", "135", "200", "310"] as const;
/**
 * The unit system of the game context (V2-2), or `none` for no game: the
 * locale then picks the units and the device picks the time zone.
 */
export const UNITS = ["metric", "imperial", "none"] as const;
/**
 * The game time zone (V2-4). The toolbar value is a short key, because
 * Storybook drops global values with a slash from the URL.
 */
export const TIME_ZONES = ["zurich", "tokyo", "los-angeles"] as const;

/** The IANA zone of each toolbar value. */
export const TIME_ZONE_IDS = {
  zurich: "Europe/Zurich",
  tokyo: "Asia/Tokyo",
  "los-angeles": "America/Los_Angeles",
} as const satisfies Record<(typeof TIME_ZONES)[number], string>;

export type LookMode = (typeof LOOKS)[number];
export type Theme = (typeof THEMES)[number];
export type GalleryRole = (typeof ROLES)[number];
export type GalleryDensity = (typeof DENSITIES)[number];
export type DirectionMode = (typeof DIRECTIONS)[number];
export type GalleryLocale = (typeof LOCALES)[number];
export type FontScale = (typeof FONT_SCALES)[number];
export type GalleryUnits = (typeof UNITS)[number];
export type GalleryTimeZone = (typeof TIME_ZONES)[number];

export interface GalleryGlobals {
  readonly look: LookMode;
  readonly theme: Theme;
  readonly role: GalleryRole;
  readonly density: GalleryDensity;
  readonly dir: DirectionMode;
  readonly locale: GalleryLocale;
  readonly fontScale: FontScale;
  readonly units: GalleryUnits;
  readonly timeZone: GalleryTimeZone;
}

export const DEFAULT_GLOBALS: GalleryGlobals = {
  look: "triptych",
  theme: "light",
  role: "neutral",
  density: "default",
  dir: "auto",
  locale: "en",
  fontScale: "100",
  units: "metric",
  timeZone: "zurich",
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

/** The role the viewer has in the game context for a toolbar role. */
export function viewerRole(role: GalleryRole): ViewerRole {
  return role === "neutral" ? "spectator" : role;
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
    units: pick(UNITS, raw["units"], d.units),
    timeZone: pick(TIME_ZONES, raw["timeZone"], d.timeZone),
  };
}

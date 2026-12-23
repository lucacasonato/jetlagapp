import { getContext, setContext } from "svelte";

// What `ThemeProvider` and `LookProvider` tell the components below them
// (04 §5.1). Components read tokens through CSS, so most of them never need
// this. It is for the ones that behave differently per look or direction.

export const THEME_NAMES = ["system", "light", "dark", "sunlight"] as const;
export const ROLE_NAMES = ["neutral", "hider", "seeker"] as const;
export const LOOK_NAMES = ["ios", "android", "web"] as const;
export const DENSITY_NAMES = ["default", "glove"] as const;
export const MOTION_NAMES = ["system", "full", "reduced"] as const;

/** `system` follows the operating system's light or dark setting. */
export type ThemeName = (typeof THEME_NAMES)[number];
export type Role = (typeof ROLE_NAMES)[number];
export type Look = (typeof LOOK_NAMES)[number];
export type Density = (typeof DENSITY_NAMES)[number];
/** `system` follows the operating system's reduced-motion setting. */
export type MotionPreference = (typeof MOTION_NAMES)[number];
export type Direction = "ltr" | "rtl";

export interface ThemeContext {
  readonly theme: ThemeName;
  readonly role: Role;
  readonly look: Look;
  readonly density: Density;
  readonly motion: MotionPreference;
  readonly dir: Direction;
  /** BCP 47 tag used for formatting and as the `lang` of the subtree. */
  readonly locale: string;
}

const KEY = Symbol("jetlag.theme");

export function setThemeContext(value: ThemeContext): void {
  setContext(KEY, value);
}

export function getThemeContext(): ThemeContext {
  const value = getContext<ThemeContext | undefined>(KEY);
  if (value === undefined) {
    throw new Error("No theme context: wrap the component in a ThemeProvider.");
  }
  return value;
}

/** The theme context, or `undefined` outside a provider. */
export function getOptionalThemeContext(): ThemeContext | undefined {
  return getContext<ThemeContext | undefined>(KEY);
}

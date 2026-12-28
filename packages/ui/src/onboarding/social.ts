// Which sign-in providers to list, and in what order (04 §5.4), and which
// style of each provider's button to draw.
//
// Apple's and Google's rules do not fix an order; each platform puts its own
// provider first: Google on Android, Apple everywhere else.

import type { Look, ThemeName } from "../context/theme.ts";

export type SocialProvider = "apple" | "google";

/** Apple's three styles: a black button, a white one, a white one with an outline. */
export type AppleVariant = "black" | "white" | "outline";
/** Google's three themes. */
export type GoogleVariant = "light" | "dark" | "neutral";
export type SocialVariant = AppleVariant | GoogleVariant;

/** The titles both providers allow: "Sign in with …" and "Continue with …". */
export type SocialWording = "signIn" | "continue";

export const APPLE_VARIANTS: readonly AppleVariant[] = [
  "black",
  "white",
  "outline",
];
export const GOOGLE_VARIANTS: readonly GoogleVariant[] = [
  "light",
  "dark",
  "neutral",
];

export function socialProviderOrder(look: Look): readonly SocialProvider[] {
  return look === "android" ? ["google", "apple"] : ["apple", "google"];
}

/**
 * Whether the page behind the button is dark. `system` follows the operating
 * system; `sunlight` is a light theme.
 */
export function socialSchemeIsDark(
  theme: ThemeName,
  systemDark: boolean,
): boolean {
  return theme === "dark" || (theme === "system" && systemDark);
}

/**
 * The style to use when the caller does not pick one. Both buttons get the
 * same fill so neither is more prominent than the other (both guidelines ask
 * for that): dark buttons on a light page (Apple black, Google dark) and white
 * ones on a dark page (Apple white, Google light). Apple's black style is
 * never used on a dark background.
 */
export function defaultSocialVariant(
  provider: SocialProvider,
  dark: boolean,
): SocialVariant {
  if (provider === "apple") return dark ? "white" : "black";
  return dark ? "light" : "dark";
}

/** Whether `variant` is one of `provider`'s own styles. */
export function isVariantOf(
  provider: SocialProvider,
  variant: SocialVariant,
): boolean {
  return provider === "apple"
    ? (APPLE_VARIANTS as readonly SocialVariant[]).includes(variant)
    : (GOOGLE_VARIANTS as readonly SocialVariant[]).includes(variant);
}

/**
 * The corners of both buttons in a look, matching the app's other buttons.
 * Both providers allow a pill and a rectangle: pills on iOS and Android (the
 * app's buttons are capsules there), Google's 4-at-40 rectangle on the web.
 */
export function socialShape(look: Look): "rect" | "pill" {
  return look === "web" ? "rect" : "pill";
}

/**
 * Which colour of Apple logo goes on an Apple style. The logo and the title
 * are both white or both black. Only the black style has a white logo.
 */
export function appleLogoColour(variant: AppleVariant): "white" | "black" {
  return variant === "black" ? "white" : "black";
}

/** The catalog key of a provider's title. */
export function socialTitleKey(
  provider: SocialProvider,
  wording: SocialWording,
): string {
  return SOCIAL_TITLE_KEYS[provider][wording];
}

// Literal keys, so the catalog check sees each one used.
const SOCIAL_TITLE_KEYS: Record<
  SocialProvider,
  Record<SocialWording, string>
> = {
  apple: {
    signIn: "onboarding.social.apple",
    continue: "onboarding.social.appleContinue",
  },
  google: {
    signIn: "onboarding.social.google",
    continue: "onboarding.social.googleContinue",
  },
};

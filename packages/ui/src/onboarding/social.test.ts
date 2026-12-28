import { expect, test } from "vitest";
import {
  appleLogoColour,
  defaultSocialVariant,
  isVariantOf,
  socialProviderOrder,
  socialSchemeIsDark,
  socialShape,
  socialTitleKey,
} from "./social.ts";

test("Google comes first on Android, Apple first elsewhere", () => {
  expect(socialProviderOrder("android")).toEqual(["google", "apple"]);
  expect(socialProviderOrder("ios")).toEqual(["apple", "google"]);
  expect(socialProviderOrder("web")).toEqual(["apple", "google"]);
});

test("the default styles give both buttons the same fill, and Apple black never sits on a dark page", () => {
  expect(defaultSocialVariant("apple", false)).toBe("black");
  expect(defaultSocialVariant("google", false)).toBe("dark");
  expect(defaultSocialVariant("apple", true)).toBe("white");
  expect(defaultSocialVariant("google", true)).toBe("light");
});

test("the page is dark in the dark theme, and in the system theme when the system is dark", () => {
  expect(socialSchemeIsDark("dark", false)).toBe(true);
  expect(socialSchemeIsDark("system", true)).toBe(true);
  expect(socialSchemeIsDark("system", false)).toBe(false);
  expect(socialSchemeIsDark("light", true)).toBe(false);
  expect(socialSchemeIsDark("sunlight", true)).toBe(false);
});

test("a provider only takes its own styles", () => {
  expect(isVariantOf("apple", "outline")).toBe(true);
  expect(isVariantOf("apple", "neutral")).toBe(false);
  expect(isVariantOf("google", "neutral")).toBe(true);
  expect(isVariantOf("google", "black")).toBe(false);
});

test("pills where the app's buttons are pills, Google's rectangle on the web", () => {
  expect(socialShape("ios")).toBe("pill");
  expect(socialShape("android")).toBe("pill");
  expect(socialShape("web")).toBe("rect");
});

test("the Apple logo has the title's colour", () => {
  expect(appleLogoColour("black")).toBe("white");
  expect(appleLogoColour("white")).toBe("black");
  expect(appleLogoColour("outline")).toBe("black");
});

test("each title is a catalog key", () => {
  expect(socialTitleKey("apple", "signIn")).toBe("onboarding.social.apple");
  expect(socialTitleKey("google", "continue")).toBe(
    "onboarding.social.googleContinue",
  );
});

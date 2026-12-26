import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const setting = (text: string, key: string): string => {
  const match = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(text);
  if (match?.[1] === undefined) throw new Error(`missing ${key}`);
  return match[1].trim();
};

const gradleProperties = read("android/gradle.properties");

describe("sign-in configuration (05 §5.3)", () => {
  it("asks for Sign in with Apple on iOS", () => {
    expect(read("ios/App/App/App.entitlements")).toContain(
      "com.apple.developer.applesignin",
    );
  });

  it("points debug builds at the dev issuer and release builds at nothing", () => {
    const debugHost = setting(
      read("ios/App/Config/Debug.xcconfig"),
      "JETLAG_DEV_IDP_HOST",
    );
    expect(debugHost).toBe(setting(gradleProperties, "jetlagDevIdpHostDebug"));
    expect(debugHost).toMatch(/^localhost:\d+$/);
    // Release inherits the empty value of Base.xcconfig.
    expect(read("ios/App/Config/Release.xcconfig")).not.toContain(
      "JETLAG_DEV_IDP_HOST",
    );
    expect(read("ios/App/Config/Base.xcconfig")).toMatch(
      /^JETLAG_DEV_IDP_HOST =\s*$/m,
    );
    expect(read("android/app/build.gradle")).toContain(
      '"JETLAG_DEV_IDP_HOST", "\\"\\""',
    );
  });

  it("takes the dev issuer's redirect only in the Android debug source set", () => {
    expect(read("android/app/src/debug/AndroidManifest.xml")).toContain(
      'android:scheme="jetlag-dev"',
    );
    expect(read("android/app/src/main/AndroidManifest.xml")).not.toContain(
      "jetlag-dev",
    );
  });

  it("keeps the Google client ids as placeholders the apps recognise", () => {
    // Neither ends in `.apps.googleusercontent.com`, so Google sign-in
    // reports a missing client id instead of calling Google with a made-up one.
    const ios = setting(
      read("ios/App/Config/Base.xcconfig"),
      "JETLAG_GOOGLE_IOS_CLIENT_ID",
    );
    const android = setting(gradleProperties, "jetlagGoogleServerClientId");
    expect(ios).not.toMatch(/\.apps\.googleusercontent\.com$/);
    expect(android).not.toMatch(/\.apps\.googleusercontent\.com$/);
  });
});

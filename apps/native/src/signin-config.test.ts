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

  it("has the iOS Google client id and its reversed URL scheme", () => {
    const xcconfig = read("ios/App/Config/Base.xcconfig");
    const id = setting(xcconfig, "JETLAG_GOOGLE_IOS_CLIENT_ID");
    expect(id).toMatch(/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
    expect(setting(xcconfig, "JETLAG_GOOGLE_IOS_REVERSED_CLIENT_ID")).toBe(
      `com.googleusercontent.apps.${
        id.replace(".apps.googleusercontent.com", "")
      }`,
    );
  });

  it("has the Android Google server client id, the Web client", () => {
    expect(setting(gradleProperties, "jetlagGoogleServerClientId")).toMatch(
      /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/,
    );
  });
});

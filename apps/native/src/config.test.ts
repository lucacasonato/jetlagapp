import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../capacitor.config.ts";

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const setting = (text: string, key: string): string => {
  const match = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(text);
  if (match?.[1] === undefined) throw new Error(`missing ${key}`);
  return match[1].trim();
};

const xcconfig = read("ios/App/Config/Base.xcconfig");
const gradleProperties = read("android/gradle.properties");

describe("native shell identity", () => {
  it("keeps the bridge from logging plugin calls (they carry locations)", () => {
    expect(config.loggingBehavior).toBe("none");
  });

  it("uses one app id on both platforms", () => {
    expect(setting(xcconfig, "PRODUCT_BUNDLE_IDENTIFIER")).toBe(config.appId);
    expect(setting(gradleProperties, "jetlagApplicationId")).toBe(
      config.appId,
    );
  });

  it("uses one link domain on both platforms", () => {
    expect(setting(xcconfig, "JETLAG_LINK_DOMAIN")).toBe(
      setting(gradleProperties, "jetlagLinkHost"),
    );
  });

  it("sends the deadline courier to the same API host on both platforms", () => {
    expect(setting(xcconfig, "JETLAG_API_HOST")).toBe(
      setting(gradleProperties, "jetlagApiHost"),
    );
    expect(setting(read("ios/App/Config/Debug.xcconfig"), "JETLAG_API_HOST"))
      .toBe(setting(gradleProperties, "jetlagApiHostDebug"));
    expect(read("ios/App/App/Info.plist")).toContain("$(JETLAG_API_HOST)");
  });

  it("allows the same bucket hosts on both platforms", () => {
    expect(setting(xcconfig, "JETLAG_BUCKET_HOSTS")).toBe(
      setting(gradleProperties, "jetlagBucketHosts"),
    );
    expect(
      setting(read("ios/App/Config/Debug.xcconfig"), "JETLAG_BUCKET_HOSTS"),
    ).toBe(setting(gradleProperties, "jetlagBucketHostsDebug"));
    expect(read("ios/App/App/Info.plist")).toContain("$(JETLAG_BUCKET_HOSTS)");
    // Release builds have no local host, and nothing but hosts is listed.
    for (
      const hosts of [
        setting(xcconfig, "JETLAG_BUCKET_HOSTS"),
        setting(read("ios/App/Config/Debug.xcconfig"), "JETLAG_BUCKET_HOSTS"),
      ]
    ) {
      for (const host of hosts.split(",")) {
        expect(host).toMatch(/^[a-z0-9.-]+(:\d+)?$/);
      }
    }
    expect(setting(xcconfig, "JETLAG_BUCKET_HOSTS")).not.toContain("localhost");
  });

  it("targets iOS 18", () => {
    const pbxproj = read("ios/App/App.xcodeproj/project.pbxproj");
    const targets = pbxproj.match(/IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g);
    // The app, the UI test target and the widget extension, each Debug and
    // Release.
    expect(targets).toEqual(
      Array(6).fill("IPHONEOS_DEPLOYMENT_TARGET = 18.0;"),
    );
    expect(read("ios/App/CapApp-SPM/Package.swift")).toContain(".iOS(.v18)");
  });
});

describe("universal and app links", () => {
  it("declares applinks and webcredentials on iOS", () => {
    const entitlements = read("ios/App/App/App.entitlements");
    expect(entitlements).toContain("applinks:$(JETLAG_LINK_DOMAIN)");
    expect(entitlements).toContain("webcredentials:$(JETLAG_LINK_DOMAIN)");
  });

  it("declares a verified https intent filter on Android", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:autoVerify="true"');
    expect(manifest).toContain('android:host="${linkHost}"');
  });
});

describe("Android backups", () => {
  it("keeps app data (tokens, the offline store, positions) out of backups", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:allowBackup="false"');
  });
});

describe("debug-only local TLS trust", () => {
  it("trusts user CAs only in the Android debug source set", () => {
    expect(read("android/app/src/debug/AndroidManifest.xml")).toContain(
      "networkSecurityConfig",
    );
    expect(
      read("android/app/src/debug/res/xml/network_security_config.xml"),
    ).toContain('<certificates src="user" />');
    const main = read("android/app/src/main/AndroidManifest.xml");
    expect(main).not.toContain("networkSecurityConfig");
    expect(main).not.toContain("usesCleartextTraffic");
    expect(main).not.toContain("ACCESS_LOCAL_NETWORK");
  });

  it("keeps ATS exceptions out of the shared iOS Info.plist", () => {
    expect(read("ios/App/App/Info.plist")).not.toContain(
      "NSAppTransportSecurity",
    );
  });

  it("enables the iOS debug exception in Debug only", () => {
    expect(
      setting(
        read("ios/App/Config/Debug.xcconfig"),
        "JETLAG_DEBUG_LOCAL_NETWORKING",
      ),
    )
      .toBe("YES");
    expect(
      setting(
        read("ios/App/Config/Release.xcconfig"),
        "JETLAG_DEBUG_LOCAL_NETWORKING",
      ),
    )
      .toBe("NO");
  });
});

import { expect, test } from "vitest";
import { hasCapability, requireCapability } from "./capabilities.ts";
import { isBridgeError } from "./errors.ts";
import { BridgeHello } from "./schemas.ts";
import { BRIDGE_VERSION, checkCompatibility } from "./version.ts";

test("same version is ok", () => {
  expect(checkCompatibility({ bridgeVersion: BRIDGE_VERSION })).toBe("ok");
});

test("a newer native minor is ok", () => {
  expect(
    checkCompatibility({
      bridgeVersion: {
        major: BRIDGE_VERSION.major,
        minor: BRIDGE_VERSION.minor + 1,
      },
    }),
  ).toBe("ok");
});

test("an older native minor is reported so the app can feature-detect", () => {
  expect(
    checkCompatibility(
      { bridgeVersion: { major: 2, minor: 0 } },
      { major: 2, minor: 3 },
    ),
  ).toBe("nativeMinorBehind");
});

test("a major mismatch refuses to run, in both directions", () => {
  expect(
    checkCompatibility(
      { bridgeVersion: { major: 1, minor: 9 } },
      { major: 2, minor: 0 },
    ),
  ).toBe("majorMismatch");
  expect(
    checkCompatibility(
      { bridgeVersion: { major: 3, minor: 0 } },
      { major: 2, minor: 0 },
    ),
  ).toBe("majorMismatch");
});

test("capability helpers", () => {
  const bridge = { capabilities: new Set(["share.v1", "someFutureThing.v7"]) };
  expect(hasCapability(bridge, "share.v1")).toBe(true);
  expect(hasCapability(bridge, "liveActivity.v1")).toBe(false);
  expect(() => requireCapability(bridge, "share.v1")).not.toThrow();
  try {
    requireCapability(bridge, "liveActivity.v1");
    expect.unreachable();
  } catch (e) {
    expect(isBridgeError(e, "unsupported")).toBe(true);
    expect((e as { capability?: string }).capability).toBe("liveActivity.v1");
  }
});

test("hello schema accepts unknown capability ids", () => {
  const hello = {
    bridgeVersion: { major: 1, minor: 0 },
    nativeBuild: "2026.12.3",
    platform: "ios",
    osVersion: "18.2",
    locale: "de-CH",
    capabilities: ["liveActivity.v1", "fromTheFuture.v2"],
  };
  expect(BridgeHello.safeParse(hello).success).toBe(true);
  expect(BridgeHello.safeParse({ ...hello, platform: "tv" }).success).toBe(
    false,
  );
});

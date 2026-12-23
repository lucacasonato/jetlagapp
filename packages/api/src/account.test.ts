import { expect, test } from "vitest";
import {
  pushRegistration,
  zDisplayName,
  zLocale,
  zProfileUpdate,
  zPushRegistration,
} from "./account.ts";

test("display names are trimmed, 1 to 50 characters, without control characters", () => {
  expect(zDisplayName.parse("  Ada  ")).toBe("Ada");
  expect(zDisplayName.safeParse("   ").success).toBe(false);
  expect(zDisplayName.safeParse("x".repeat(50)).success).toBe(true);
  expect(zDisplayName.safeParse("x".repeat(51)).success).toBe(false);
  expect(zDisplayName.safeParse("a\nb").success).toBe(false);
  expect(zDisplayName.safeParse("Zoë 🦊").success).toBe(true);
});

test("locales are BCP 47 tags", () => {
  expect(zLocale.safeParse("de-CH").success).toBe(true);
  expect(zLocale.safeParse("not a locale").success).toBe(false);
});

test("a profile update refuses fields it does not know", () => {
  expect(zProfileUpdate.safeParse({ displayName: "Ada" }).success).toBe(true);
  expect(zProfileUpdate.safeParse({ avatarMediaId: null }).success).toBe(true);
  expect(zProfileUpdate.safeParse({ verifiedAt: "x" }).success).toBe(false);
});

test("push registrations are told apart by provider", () => {
  const apns = {
    provider: "apns",
    token: "token-1234567890",
    environment: "sandbox",
    bundleId: "app.jetlag",
  };
  expect(zPushRegistration.parse(apns)).toMatchObject({
    timeSensitiveEnabled: false,
  });
  expect(zPushRegistration.safeParse({ ...apns, provider: "x" }).success).toBe(
    false,
  );
  const withDevice = pushRegistration({ deviceId: zDisplayName });
  expect(withDevice.safeParse(apns).success).toBe(false);
  expect(withDevice.safeParse({ ...apns, deviceId: "dev_1" }).success).toBe(
    true,
  );
});

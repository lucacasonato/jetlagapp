import { expect, test } from "vitest";
import { socialProviderOrder } from "./social.ts";

test("Google comes first on Android, Apple first elsewhere", () => {
  expect(socialProviderOrder("android")).toEqual(["google", "apple"]);
  expect(socialProviderOrder("ios")).toEqual(["apple", "google"]);
  expect(socialProviderOrder("web")).toEqual(["apple", "google"]);
});

import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { avdConfig, chooseImage } from "./android.ts";

const ARM = "arm64-v8a";

Deno.test("chooseImage takes the newest rootable image", () => {
  const image = chooseImage(
    [
      { api: "android-37.0", tag: "google_apis_playstore", abi: ARM },
      { api: "android-36", tag: "google_apis", abi: ARM },
      { api: "android-36.1", tag: "google_apis", abi: ARM },
      { api: "android-35", tag: "google_apis", abi: "x86_64" },
    ],
    ARM,
  );
  assertEquals(image.api, "android-36.1");
});

Deno.test("chooseImage explains what is missing", () => {
  assertThrows(
    () =>
      chooseImage(
        [{ api: "android-37.0", tag: "google_apis_playstore", abi: ARM }],
        ARM,
      ),
    Error,
    "google_apis",
  );
});

Deno.test("avdConfig points at the image", () => {
  const config = avdConfig({
    api: "android-36.1",
    tag: "google_apis",
    abi: ARM,
  });
  assertStringIncludes(
    config,
    "image.sysdir.1=system-images/android-36.1/google_apis/arm64-v8a/",
  );
  assertStringIncludes(config, "AvdId=jetlag-dev");
});

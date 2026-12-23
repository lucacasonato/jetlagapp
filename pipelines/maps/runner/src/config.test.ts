import { assertEquals, assertThrows } from "@std/assert";
import { ConfigError, parseConfig } from "./config.ts";

const ENV = {
  PIPELINE_TOKEN: "0123456789abcdef",
  S3_ENDPOINT: "https://localhost:9443/",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

Deno.test("defaults", () => {
  const config = parseConfig(ENV);
  assertEquals(config.port, 8090);
  assertEquals(config.s3!.endpoint, "https://localhost:9443");
  assertEquals(config.s3!.bucket, "maps");
  assertEquals(config.concurrency, 1);
  assertEquals(config.geofabrikBase, "https://download.geofabrik.de");
  assertEquals(config.landBase, "https://osmdata.openstreetmap.de/download");
  assertEquals(config.demBase, "https://copernicus-dem-30m.s3.amazonaws.com");
  assertEquals(config.limits.maxExtractBytes, 2048 * 1024 * 1024);
});

Deno.test("every problem is listed", () => {
  const error = assertThrows(
    () => parseConfig({ PIPELINE_TOKEN: "short", PORT: "x" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.split(":")[0]).sort(), [
    "PIPELINE_TOKEN",
    "PORT",
    "S3_ACCESS_KEY_ID",
    "S3_ENDPOINT",
    "S3_SECRET_ACCESS_KEY",
  ]);
});

Deno.test("a store directory stands in for S3", () => {
  const config = parseConfig({
    PIPELINE_TOKEN: ENV.PIPELINE_TOKEN,
    STORE_DIR: "/var/store",
  });
  assertEquals(config.s3, undefined);
  assertEquals(config.storeDir, "/var/store");
});

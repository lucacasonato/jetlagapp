import { assertEquals, assertThrows } from "@std/assert";
import { ConfigError, parseConfig } from "./config.ts";

const ENV = {
  MEDIA_WORKER_TOKEN: "0123456789abcdef",
  S3_ENDPOINT: "https://bucket.example/",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

Deno.test("worker config: needs a token and the bucket, the rest has defaults", () => {
  const config = parseConfig(ENV);
  assertEquals(config.port, 8080);
  assertEquals(config.concurrency, 1);
  assertEquals(config.s3.bucket, "media");
  assertEquals(config.s3.endpoint, "https://bucket.example");
  assertEquals(config.s3.caCert, undefined);

  const withCa = parseConfig({ ...ENV, S3_CA_FILE: "ca.pem" }, () => "PEM");
  assertEquals(withCa.s3.caCert, "PEM");

  const error = assertThrows(() => parseConfig({}), ConfigError);
  for (
    const name of [
      "MEDIA_WORKER_TOKEN",
      "S3_ENDPOINT",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ]
  ) {
    assertEquals(error.message.includes(name), true, name);
  }
  assertThrows(
    () => parseConfig({ ...ENV, MEDIA_WORKER_TOKEN: "short" }),
    ConfigError,
  );
});

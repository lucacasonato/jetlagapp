import { assert, assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import {
  bareEtag,
  hexToBase64,
  ObjectStorageError,
  S3ObjectStorage,
} from "./s3.ts";
import { FakeS3Server } from "./s3-testing.ts";

const config = {
  endpoint: "https://s3.test:9443",
  bucket: "media",
  region: "us-east-1",
  accessKeyId: "key",
  secretAccessKey: "secret",
};

const clock = () =>
  new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00.789Z"));

const SHA = "ab".repeat(32);

Deno.test("presigned PUT is a SigV4 query URL for one key with the checksum signed", async () => {
  const storage = new S3ObjectStorage(config, clock());
  const signed = await storage.presignPut("quarantine/med_1/original", {
    expires: Temporal.Duration.from({ hours: 6 }),
    sha256: SHA,
  });
  const url = new URL(signed.url);
  assertEquals(url.origin, "https://s3.test:9443");
  assertEquals(url.pathname, "/media/quarantine/med_1/original");
  const q = url.searchParams;
  assertEquals(q.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assertEquals(q.get("X-Amz-Date"), "20261223T100000Z");
  assertEquals(q.get("X-Amz-Expires"), "21600");
  assertEquals(q.get("X-Amz-SignedHeaders"), "host;x-amz-checksum-sha256");
  assertEquals(
    q.get("X-Amz-Credential"),
    "key/20261223/us-east-1/s3/aws4_request",
  );
  assertEquals(q.get("X-Amz-Signature")?.length, 64);
  assertEquals(signed.headers, { "x-amz-checksum-sha256": hexToBase64(SHA) });
  assertEquals(signed.expiresAt.toString(), "2026-12-23T16:00:00Z");
});

Deno.test("presigning is deterministic and depends on the key and the method", async () => {
  const storage = new S3ObjectStorage(config, clock());
  const expires = Temporal.Duration.from({ minutes: 15 });
  const a = await storage.presignGet("media/a", { expires });
  const again = await storage.presignGet("media/a", { expires });
  const b = await storage.presignGet("media/b", { expires });
  const put = await storage.presignPut("media/a", { expires });
  assertEquals(a.url, again.url);
  const signature = (u: string) =>
    new URL(u).searchParams.get("X-Amz-Signature");
  assert(signature(a.url) !== signature(b.url));
  assert(signature(a.url) !== signature(put.url));
  assertEquals(put.headers, {});
});

Deno.test("part URLs carry the part number and upload id", async () => {
  const storage = new S3ObjectStorage(config, clock());
  const part = await storage.presignPart("media/a", "up 1", 7, {
    expires: Temporal.Duration.from({ hours: 1 }),
  });
  const q = new URL(part.url).searchParams;
  assertEquals(q.get("partNumber"), "7");
  assertEquals(q.get("uploadId"), "up 1");
});

Deno.test("expiry is capped at seven days", async () => {
  const storage = new S3ObjectStorage(config, clock());
  const signed = await storage.presignGet("media/a", {
    expires: Temporal.Duration.from({ hours: 24 * 30 }),
  });
  assertEquals(
    new URL(signed.url).searchParams.get("X-Amz-Expires"),
    String(7 * 24 * 3600),
  );
});

Deno.test("ETags compare without quotes or XML escapes", () => {
  assertEquals(bareEtag('"abc"'), "abc");
  assertEquals(bareEtag("&#34;abc&#34;"), "abc");
  assertEquals(bareEtag("&quot;abc&quot;-3"), "abc-3");
});

Deno.test("a bucket that can't be reached is an error without the URL in it", async () => {
  const c = clock();
  const server = FakeS3Server.start(c);
  const storage = new S3ObjectStorage(server.config, c);
  await server.close();
  const error = await assertRejects(
    () => storage.head("media/a"),
    ObjectStorageError,
  );
  assertEquals(error.status, 0);
  assert(!error.message.includes("127.0.0.1"));
  assert(!JSON.stringify(error).includes("127.0.0.1"));
});

Deno.test("the fake S3 server checks signatures", async () => {
  const c = clock();
  const server = FakeS3Server.start(c);
  try {
    const storage = new S3ObjectStorage(server.config, c);
    const wrongSecret = new S3ObjectStorage(
      { ...server.config, secretAccessKey: "other" },
      c,
    );
    await assertRejects(
      () => wrongSecret.head("media/a"),
      ObjectStorageError,
      "403",
    );
    assertEquals(await storage.head("media/a"), null);
    server.put("media/a", new Uint8Array([1, 2, 3]));
    assertEquals((await storage.head("media/a"))?.size, 3);
    const hashed = await storage.sha256("media/a");
    assertEquals(hashed?.size, 3);
    assertEquals(hashed?.sha256.length, 64);
    await storage.delete("media/a");
    assertEquals(await storage.head("media/a"), null);
  } finally {
    await server.close();
  }
});

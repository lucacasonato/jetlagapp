import { assertEquals, assertStringIncludes } from "@std/assert";
import { corsConfiguration, S3 } from "./s3.ts";

Deno.test("presign builds a SigV4 query-string URL", async () => {
  const s3 = new S3({ endpoint: "https://localhost:9443" });
  const url = new URL(
    await s3.presign("PUT", "/media/a.bin?partNumber=2&uploadId=u1", {
      expires: Temporal.Duration.from({ hours: 1 }),
    }),
  );
  assertEquals(url.origin, "https://localhost:9443");
  assertEquals(url.pathname, "/media/a.bin");
  assertEquals(url.searchParams.get("partNumber"), "2");
  assertEquals(url.searchParams.get("uploadId"), "u1");
  assertEquals(url.searchParams.get("X-Amz-Expires"), "3600");
  assertEquals(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assertStringIncludes(
    url.searchParams.get("X-Amz-Credential") ?? "",
    "jetlag-dev/",
  );
  assertEquals(url.searchParams.get("X-Amz-Signature")?.length, 64);
});

Deno.test("CORS configuration lists every origin and exposes ETag", () => {
  const xml = corsConfiguration(["https://a.test", "https://b.test"]);
  assertStringIncludes(xml, "<AllowedOrigin>https://a.test</AllowedOrigin>");
  assertStringIncludes(xml, "<AllowedOrigin>https://b.test</AllowedOrigin>");
  assertStringIncludes(xml, "<ExposeHeader>ETag</ExposeHeader>");
});

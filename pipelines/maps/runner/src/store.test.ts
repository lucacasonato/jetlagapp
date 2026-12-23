import { assert, assertEquals, assertRejects } from "@std/assert";
import { FsStore, MemoryStore, S3Store, StoreError } from "./store.ts";

/** A tiny S3: path-style PUT, GET, HEAD and ListObjectsV2, with a page size of 2. */
function fakeS3() {
  const objects = new Map<string, Uint8Array>();
  const uploads = new Map<string, Map<number, Uint8Array>>();
  const requests: { method: string; auth: boolean; length: string | null }[] =
    [];
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    onListen: () => {},
  }, async (request) => {
    const url = new URL(request.url);
    requests.push({
      method: request.method,
      auth: (request.headers.get("authorization") ?? "").startsWith(
        "AWS4-HMAC-SHA256",
      ),
      length: request.headers.get("content-length"),
    });
    const [, bucket, ...rest] = url.pathname.split("/");
    if (bucket !== "maps") return new Response("no bucket", { status: 404 });
    const key = decodeURIComponent(rest.join("/"));
    if (key === "" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix))
        .sort();
      const start = Number(url.searchParams.get("continuation-token") ?? 0);
      const page = keys.slice(start, start + 2);
      const more = start + 2 < keys.length;
      const esc = (s: string) => s.replaceAll("&", "&amp;");
      return new Response(
        `<ListBucketResult><IsTruncated>${more}</IsTruncated>` +
          (more
            ? `<NextContinuationToken>${start + 2}</NextContinuationToken>`
            : "") +
          page.map((k) =>
            `<Contents><Key>${esc(k)}</Key><Size>${
              objects.get(k)!.byteLength
            }</Size></Contents>`
          ).join("") + "</ListBucketResult>",
      );
    }
    const uploadId = url.searchParams.get("uploadId");
    if (url.searchParams.has("uploads") && request.method === "POST") {
      uploads.set("u1", new Map());
      return new Response(
        "<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>",
      );
    }
    if (uploadId && request.method === "PUT") {
      const n = Number(url.searchParams.get("partNumber"));
      uploads.get(uploadId)!.set(
        n,
        new Uint8Array(await request.arrayBuffer()),
      );
      return new Response(null, { headers: { etag: `"etag-${n}"` } });
    }
    if (uploadId && request.method === "POST") {
      const parts = uploads.get(uploadId)!;
      const xml = await request.text();
      const listed = [
        ...xml.matchAll(
          /<PartNumber>(\d+)<\/PartNumber><ETag>([^<]*)<\/ETag>/g,
        ),
      ];
      if (listed.some((m) => m[2] !== `&quot;etag-${m[1]}&quot;`)) {
        return new Response("<Error/>", { status: 400 });
      }
      const all = listed.map((m) => parts.get(Number(m[1]))!);
      const joined = new Uint8Array(all.reduce((n, p) => n + p.byteLength, 0));
      let at = 0;
      for (const part of all) {
        joined.set(part, at);
        at += part.byteLength;
      }
      objects.set(key, joined);
      uploads.delete(uploadId);
      return new Response("<CompleteMultipartUploadResult/>");
    }
    if (uploadId && request.method === "DELETE") {
      uploads.delete(uploadId);
      return new Response(null, { status: 204 });
    }
    switch (request.method) {
      case "PUT":
        objects.set(key, new Uint8Array(await request.arrayBuffer()));
        return new Response(null);
      case "GET":
      case "HEAD": {
        const bytes = objects.get(key);
        if (!bytes) return new Response("missing", { status: 404 });
        return new Response(
          request.method === "GET" ? bytes as BodyInit : null,
          {
            headers: { "content-length": String(bytes.byteLength) },
          },
        );
      }
    }
    return new Response("?", { status: 405 });
  });
  const endpoint = `http://127.0.0.1:${server.addr.port}`;
  return { objects, requests, endpoint, close: () => server.shutdown() };
}

function s3Store(endpoint: string, partBytes?: number) {
  return new S3Store({
    partBytes,
    endpoint,
    region: "us-east-1",
    accessKeyId: "key",
    secretAccessKey: "secret",
    bucket: "maps",
  });
}

Deno.test("S3Store: put, head, get, list and download", async () => {
  const s3 = fakeS3();
  try {
    const store = s3Store(s3.endpoint);
    assertEquals(await store.head("pm/a b/x.json"), null);
    assertEquals(await store.get("pm/a b/x.json"), null);

    await store.putBytes(
      "pm/a b/x.json",
      new TextEncoder().encode("{}"),
      "application/json",
    );
    assertEquals(await store.head("pm/a b/x.json"), {
      key: "pm/a b/x.json",
      size: 2,
    });
    assertEquals(
      new TextDecoder().decode((await store.get("pm/a b/x.json"))!),
      "{}",
    );
    assert(s3.requests.every((r) => r.auth), "every request is signed");

    const dir = await Deno.makeTempDir();
    try {
      const file = `${dir}/big.bin`;
      await Deno.writeFile(file, new Uint8Array(300_000).fill(7));
      await store.putFile("pm/big&1.bin", file, "application/octet-stream");
      assertEquals(s3.objects.get("pm/big&1.bin")?.byteLength, 300_000);
      // A single PUT has a content length.
      const put = s3.requests.findLast((r) => r.method === "PUT")!;
      assertEquals(put.length, "300000");

      // A file above the part size goes up in parts, in order.
      const multi = s3Store(s3.endpoint, 100_000);
      const bytes = Uint8Array.from({ length: 250_000 }, (_, i) => i % 251);
      await Deno.writeFile(`${dir}/multi.bin`, bytes);
      await multi.putFile("pm/multi.bin", `${dir}/multi.bin`, "x");
      assertEquals(s3.objects.get("pm/multi.bin"), bytes);

      const out = `${dir}/out.bin`;
      assertEquals(await store.downloadTo("pm/big&1.bin", out), true);
      assertEquals((await Deno.stat(out)).size, 300_000);
      assertEquals(await store.downloadTo("pm/missing", `${dir}/none`), false);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }

    // Listing follows continuation tokens and unescapes keys.
    await store.putBytes("pm/c", new Uint8Array(1), "x");
    await store.putBytes("other/d", new Uint8Array(1), "x");
    const listed = await store.list("pm/");
    assertEquals(listed.map((o) => o.key), [
      "pm/a b/x.json",
      "pm/big&1.bin",
      "pm/c",
      "pm/multi.bin",
    ]);
  } finally {
    await s3.close();
  }
});

Deno.test("S3Store: errors carry the status and no response body", async () => {
  const s3 = fakeS3();
  try {
    const store = new S3Store({
      endpoint: s3.endpoint,
      region: "us-east-1",
      accessKeyId: "key",
      secretAccessKey: "secret",
      bucket: "other",
    });
    let error: unknown;
    try {
      await store.putBytes("k", new Uint8Array(1), "x");
    } catch (e) {
      error = e;
    }
    assert(error instanceof StoreError);
    assertEquals(error.status, 404);
    assertEquals(error.message, "PUT k");
  } finally {
    await s3.close();
  }
});

Deno.test("MemoryStore lists by prefix in key order", async () => {
  const store = new MemoryStore();
  await store.putBytes("b/2", new Uint8Array(2));
  await store.putBytes("b/1", new Uint8Array(1));
  await store.putBytes("c/1", new Uint8Array(1));
  assertEquals(
    (await store.list("b/")).map((o) => [o.key, o.size]),
    [["b/1", 1], ["b/2", 2]],
  );
});

Deno.test("FsStore: put, head, get, list and download in a directory", async () => {
  const dir = await Deno.makeTempDir({ prefix: "fs-store-" });
  try {
    const store = new FsStore(dir);
    assertEquals(await store.head("pm/a/x.json"), null);
    assertEquals(await store.get("pm/a/x.json"), null);
    assertEquals(await store.downloadTo("pm/a/x.json", `${dir}/out`), false);

    await store.putBytes("pm/a/x.json", new TextEncoder().encode("{}"));
    await store.putBytes("pm/b/y.bin", new Uint8Array(5));
    await store.putBytes("other", new Uint8Array(1));
    assertEquals(await store.head("pm/a/x.json"), {
      key: "pm/a/x.json",
      size: 2,
    });
    assertEquals(
      new TextDecoder().decode((await store.get("pm/a/x.json"))!),
      "{}",
    );
    assertEquals((await store.list("pm/")).map((o) => [o.key, o.size]), [
      ["pm/a/x.json", 2],
      ["pm/b/y.bin", 5],
    ]);

    const file = `${dir}/source.bin`;
    await Deno.writeFile(file, new Uint8Array(7));
    await store.putFile("pm/c/z.bin", file);
    assertEquals((await store.head("pm/c/z.bin"))!.size, 7);
    assertEquals(await store.downloadTo("pm/c/z.bin", `${dir}/copy.bin`), true);
    assertEquals((await Deno.stat(`${dir}/copy.bin`)).size, 7);

    // Keys stay inside the directory.
    await assertRejects(() => store.get("pm/../../x"), StoreError);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

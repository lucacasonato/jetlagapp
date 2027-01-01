import { assertEquals, assertRejects } from "@std/assert";
import { createHash } from "node:crypto";
import { download, RANGE_MIN_BYTES, RANGE_PARTS } from "./sources.ts";
import { BuildFailure } from "./errors.ts";

const URL_ = "https://geofabrik.test/europe/x/x-261228.osm.pbf";

/** A server for one file that answers ranges, as Geofabrik does. */
function rangeServer(
  data: Uint8Array<ArrayBuffer>,
  options: { etag?: string; changed?: boolean } = {},
) {
  const asked: string[] = [];
  const fetchFn = ((_input: URL | RequestInfo, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const range = headers.get("range");
    asked.push(range ?? "all");
    const base = {
      "accept-ranges": "bytes",
      etag: options.etag ?? '"v1"',
    };
    if (range === null || options.changed) {
      return Promise.resolve(
        new Response(data, {
          headers: { ...base, "content-length": String(data.byteLength) },
        }),
      );
    }
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(range)!;
    const start = Number(a), end = Number(b);
    return Promise.resolve(
      new Response(data.slice(start, end + 1), {
        status: 206,
        headers: {
          ...base,
          "content-length": String(end - start + 1),
          "content-range": `bytes ${start}-${end}/${data.byteLength}`,
        },
      }),
    );
  }) as typeof fetch;
  return { fetchFn, asked };
}

function bytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 2654435761) >>> 24;
  return out;
}

Deno.test("a large file comes in a few ranges at once, byte for byte", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(RANGE_MIN_BYTES + 12_345);
    const { fetchFn, asked } = rangeServer(data);
    const path = `${dir}/region.osm.pbf`;
    const got = await download(URL_, path, {
      maxBytes: 2 * data.byteLength,
      fetchFn,
    });
    assertEquals(asked.length, RANGE_PARTS);
    assertEquals(asked[0], "all");
    assertEquals(got.bytes, data.byteLength);
    assertEquals(
      got.sha256,
      createHash("sha256").update(data).digest("hex"),
    );
    assertEquals(await Deno.readFile(path), data);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a small file is one request", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(1000);
    const { fetchFn, asked } = rangeServer(data);
    await download(URL_, `${dir}/f`, { maxBytes: 10_000, fetchFn });
    assertEquals(asked, ["all"]);
    assertEquals(await Deno.readFile(`${dir}/f`), data);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a file that changes between the ranges fails, and is not retried", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(RANGE_MIN_BYTES + 1);
    const { fetchFn, asked } = rangeServer(data, { changed: true });
    const error = await assertRejects(
      () =>
        download(URL_, `${dir}/f`, { maxBytes: 2 * data.byteLength, fetchFn }),
      BuildFailure,
    );
    assertEquals(error.code, "source.unavailable");
    assertEquals(asked.length, RANGE_PARTS);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

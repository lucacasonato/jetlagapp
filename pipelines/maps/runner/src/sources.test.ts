import { assertEquals, assertRejects } from "@std/assert";
import { createHash } from "node:crypto";
import {
  allowsParallelRanges,
  download,
  isGeofabrik,
  RANGE_MIN_BYTES,
  RANGE_PARTS,
  resolveExtract,
  USER_AGENT,
} from "./sources.ts";
import { BuildFailure } from "./errors.ts";
import { createLogger } from "./log.ts";

const GEOFABRIK = "https://download.geofabrik.de/europe/x/x-261228.osm.pbf";
/** A host that allows ranges, passed as `parallelHosts` where it is needed. */
const URL_ = "https://ranges.test/europe/x/x-261228.osm.pbf";
const PARALLEL = { parallelHosts: ["ranges.test"] };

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

Deno.test("a large file from a host that allows it comes in a few ranges at once, byte for byte", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(RANGE_MIN_BYTES + 12_345);
    const { fetchFn, asked } = rangeServer(data);
    const path = `${dir}/region.osm.pbf`;
    const got = await download(URL_, path, {
      maxBytes: 2 * data.byteLength,
      fetchFn,
      ...PARALLEL,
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
        download(URL_, `${dir}/f`, {
          maxBytes: 2 * data.byteLength,
          fetchFn,
          ...PARALLEL,
        }),
      BuildFailure,
    );
    assertEquals(error.code, "source.unavailable");
    assertEquals(asked.length, RANGE_PARTS);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("the host policy: parallel ranges only for listed hosts, Geofabrik never", () => {
  // The default list does not hold Geofabrik, nor osmdata; bucket hosts
  // are not download hosts (the store sets `parallel` itself).
  assertEquals(allowsParallelRanges(GEOFABRIK), false);
  assertEquals(
    allowsParallelRanges("https://osmdata.openstreetmap.de/x.zip"),
    false,
  );
  assertEquals(allowsParallelRanges("https://unknown.example/x.pbf"), false);
  assertEquals(allowsParallelRanges("not a url"), false);
  assertEquals(
    allowsParallelRanges("https://copernicus-dem-30m.s3.amazonaws.com/a.tif"),
    true,
  );
  // A listed host and its subdomains; not a host that only ends alike.
  assertEquals(allowsParallelRanges(URL_, ["ranges.test"]), true);
  assertEquals(
    allowsParallelRanges("https://a.ranges.test/x", ["ranges.test"]),
    true,
  );
  assertEquals(
    allowsParallelRanges("https://xranges.test/x", ["ranges.test"]),
    false,
  );
  assertEquals(isGeofabrik(GEOFABRIK), true);
  assertEquals(isGeofabrik("https://geofabrik.de/x"), true);
  assertEquals(isGeofabrik("https://notgeofabrik.de/x"), false);
  assertEquals(isGeofabrik("https://geofabrik.test/x"), false);
});

Deno.test("a large Geofabrik file is one request and one sequential stream", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(RANGE_MIN_BYTES + 12_345);
    const { fetchFn, asked } = rangeServer(data);
    const got = await download(GEOFABRIK, `${dir}/region.osm.pbf`, {
      maxBytes: 2 * data.byteLength,
      fetchFn,
    });
    assertEquals(asked, ["all"]);
    assertEquals(got.bytes, data.byteLength);
    assertEquals(await Deno.readFile(`${dir}/region.osm.pbf`), data);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a large file from an unlisted host is one request too", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const data = bytes(RANGE_MIN_BYTES + 1);
    const { fetchFn, asked } = rangeServer(data);
    await download(URL_, `${dir}/f`, {
      maxBytes: 2 * data.byteLength,
      fetchFn,
    });
    assertEquals(asked, ["all"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("downloads and extract probes name the pipeline with a contact URL", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const seen: (string | null)[] = [];
    const fetchFn = ((_: URL | RequestInfo, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("user-agent"));
      return Promise.resolve(
        init?.method === "HEAD"
          ? new Response(null, {
            status: 302,
            headers: { location: "/europe/monaco-261228.osm.pbf" },
          })
          : new Response("data"),
      );
    }) as typeof fetch;
    await download(GEOFABRIK, `${dir}/f`, { maxBytes: 100, fetchFn });
    const ref = await resolveExtract(
      { geofabrikBase: "https://download.geofabrik.de", basemapBase: "" },
      { region: "europe/monaco" } as never,
      fetchFn,
    );
    assertEquals(ref.date, "2026-12-28");
    assertEquals(seen, [USER_AGENT, USER_AGENT]);
    assertEquals(USER_AGENT.includes("https://github.com/"), true);
    assertEquals(USER_AGENT.includes("@"), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a Geofabrik refusal is logged as one map.geofabrik.refused line", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const lines: string[] = [];
    const logger = createLogger(
      () => Temporal.Now.instant(),
      (l) => lines.push(l),
    );
    const refused = (() =>
      Promise.reject(
        new Deno.errors.ConnectionRefused("refused"),
      )) as typeof fetch;
    await assertRejects(
      () =>
        download(GEOFABRIK, `${dir}/f`, {
          maxBytes: 100,
          fetchFn: refused,
          logger,
        }),
      BuildFailure,
    );
    const blocked = (() =>
      Promise.resolve(new Response("no", { status: 429 }))) as typeof fetch;
    await assertRejects(
      () =>
        download(GEOFABRIK, `${dir}/f`, {
          maxBytes: 100,
          fetchFn: blocked,
          logger,
        }),
      BuildFailure,
    );
    // A missing file is not a refusal, and nor is another host.
    const missing = (() =>
      Promise.resolve(new Response("no", { status: 404 }))) as typeof fetch;
    await assertRejects(() =>
      download(GEOFABRIK, `${dir}/f`, {
        maxBytes: 100,
        fetchFn: missing,
        logger,
      })
    );
    await assertRejects(() =>
      download(URL_, `${dir}/f`, { maxBytes: 100, fetchFn: refused, logger })
    );
    const logged = lines.map((l) =>
      JSON.parse(l)
    );
    assertEquals(logged.length, 2);
    assertEquals(logged[0].event, "map.geofabrik.refused");
    assertEquals(logged[0].host, "download.geofabrik.de");
    assertEquals(logged[0].error.startsWith("ConnectionRefused"), true);
    assertEquals(logged[1].status, 429);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

import type { PackManifest, PackStatus } from "@jetlag/bridge";
import { expect, test } from "vitest";
import { PackDownloader } from "./download.ts";
import { servePack } from "./serve.ts";
import { FakeStorage } from "./testing.ts";

const NOW = Temporal.Instant.from("2026-12-25T10:00:00Z");
const LATER = "2026-12-25T11:00:00Z";
const CHUNK = 4;

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
const sha256 = async (data: ArrayBuffer) =>
  hex(await crypto.subtle.digest("SHA-256", data));
const hash = (bytes: Uint8Array) => sha256(bytes.slice().buffer as ArrayBuffer);

const bytesOf = (seed: number, length: number) =>
  Uint8Array.from({ length }, (_, i) => (seed * 31 + i * 7) % 256);

interface Served {
  url: string;
  bytes: Uint8Array;
}

/** A pack in a pretend bucket: files in three chunks, one small, one empty. */
async function makePack(id: string, names: Record<string, Uint8Array>) {
  const files: PackManifest["files"] = [];
  const bucket = new Map<string, Served>();
  for (const [name, bytes] of Object.entries(names)) {
    const url = `https://bucket.example/${name}?sig=x`;
    bucket.set(url, { url, bytes });
    const whole = await hash(bytes);
    const chunked = bytes.length > CHUNK;
    const chunks: string[] = [];
    for (let at = 0; chunked && at < bytes.length; at += CHUNK) {
      chunks.push(await hash(bytes.slice(at, at + CHUNK)));
    }
    files.push({
      path: `maps/pm/${id}/${name}`,
      url,
      sha256: whole,
      bytes: bytes.length,
      ...(chunked ? { chunk: { bytes: CHUNK, sha256: chunks } } : {}),
    });
  }
  const manifest: PackManifest = {
    mapVersionId: id,
    files,
    expiresAt: LATER as PackManifest["expiresAt"],
  };
  return { manifest, bucket };
}

interface Net {
  requests: string[];
  /** Throws a network error on the n-th request (1-based). */
  failOn?: number;
  corrupt?: boolean;
  ignoreRange?: boolean;
  shortBody?: boolean;
}

function fetcher(bucket: Map<string, Served>, net: Net) {
  return (
    url: string,
    init?: { headers?: Record<string, string>; signal?: AbortSignal },
  ): Promise<Response> => {
    const range = init?.headers?.["Range"];
    net.requests.push(range === undefined ? url : `${url} ${range}`);
    if (net.failOn === net.requests.length) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    const served = bucket.get(url);
    if (served === undefined) {
      return Promise.resolve(new Response("denied", { status: 403 }));
    }
    let bytes = served.bytes;
    let status = 200;
    const match = range === undefined
      ? null
      : /^bytes=(\d+)-(\d+)$/.exec(range);
    if (match !== null && net.ignoreRange !== true) {
      bytes = bytes.slice(Number(match[1]), Number(match[2]) + 1);
      status = 206;
    }
    if (net.corrupt === true) bytes = bytes.map((b) => b ^ 0xff);
    if (net.shortBody === true) bytes = bytes.slice(0, -1);
    return Promise.resolve(new Response(bytes.slice().buffer, { status }));
  };
}

function setup(
  bucket: Map<string, Served>,
  net: Net = { requests: [] },
  storage = new FakeStorage(),
) {
  const downloads = new PackDownloader({
    storage,
    fetch: fetcher(bucket, net),
    sha256,
    now: () => NOW,
    origin: "https://app.example",
    packsPath: "/_packs/",
  });
  return { downloads, storage, net };
}

/** Waits until the download is complete or has failed. */
async function settled(
  downloads: PackDownloader,
  id: string,
): Promise<PackStatus> {
  for (let i = 0; i < 500; i++) {
    const status = await downloads.status(id);
    if (status.state === "complete" || status.state === "failed") return status;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("the download did not settle");
}

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://app.example${path}`, { headers });

const FILES = {
  [`${"1".repeat(64)}.pmtiles`]: bytesOf(1, 10),
  [`${"2".repeat(64)}.json.gz`]: bytesOf(2, 3),
  [`${"3".repeat(64)}.fgb`]: new Uint8Array(0),
};

test("a pack downloads in chunks, is verified, and is served with Range", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const { downloads, storage, net } = setup(bucket);
  expect((await downloads.status("mv_1")).state).toBe("absent");

  await downloads.download(manifest);
  const status = await settled(downloads, "mv_1");
  expect(status).toEqual({
    mapVersionId: "mv_1",
    state: "complete",
    bytesDownloaded: 13,
    totalBytes: 13,
  });
  expect(storage.persisted).toBe(1);
  // Three Range requests for the 10 byte file, one plain one for the 3 byte file.
  expect(net.requests.filter((r) => r.includes(" bytes="))).toHaveLength(3);
  expect(net.requests).toHaveLength(4);

  const name = `${"1".repeat(64)}.pmtiles`;
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${name}`, { Range: "bytes=2-6" }),
    "/_packs/",
  );
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    FILES[name]!.slice(2, 7),
  );
  expect(downloads.baseUrl("mv_1")).toBe("https://app.example/_packs/mv_1/");
});

test("chunks are written with seek, then write", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const { downloads, storage } = setup(bucket);
  await downloads.download(manifest);
  await settled(downloads, "mv_1");
  // The bytes of the files, not their state files or markers.
  const pairs = storage.writes.filter((w) => w.includes(".pmtiles "));
  // Safari wrote empty files with `write({ type: "write", position })`.
  expect(pairs).toEqual([
    `${"1".repeat(64)}.pmtiles seek 0`,
    `${"1".repeat(64)}.pmtiles write 4`,
    `${"1".repeat(64)}.pmtiles seek 4`,
    `${"1".repeat(64)}.pmtiles write 4`,
    `${"1".repeat(64)}.pmtiles seek 8`,
    `${"1".repeat(64)}.pmtiles write 2`,
  ]);
});

test("a download that stops continues from the last verified chunk", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const net: Net = { requests: [], failOn: 3 };
  const { downloads, storage } = setup(bucket, net);
  await downloads.download(manifest);
  const failed = await settled(downloads, "mv_1");
  expect(failed.state).toBe("failed");
  expect(failed.problemCode).toBe("network");
  // Two chunks (8 bytes) are verified and kept.
  expect(failed.bytesDownloaded).toBe(8);
  expect(await storage.names("versions")).toEqual([]);

  net.requests.length = 0;
  delete net.failOn;
  await downloads.download(manifest);
  expect((await settled(downloads, "mv_1")).state).toBe("complete");
  // Only the third chunk of the big file, and the small file.
  expect(net.requests.filter((r) => r.includes(" bytes="))).toEqual([
    `https://bucket.example/${"1".repeat(64)}.pmtiles?sig=x bytes=8-9`,
  ]);
});

test("a corrupt chunk fails the download and is not written", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const { downloads, storage } = setup(bucket, { requests: [], corrupt: true });
  await downloads.download(manifest);
  const status = await settled(downloads, "mv_1");
  expect(status.state).toBe("failed");
  expect(status.problemCode).toBe("hash_mismatch");
  expect(await storage.names("versions")).toEqual([]);
  // The state file never claimed a verified chunk.
  const files = await storage.names("files");
  expect(files.filter((f) => f.endsWith(".state"))).toEqual([]);
});

test("a short body, a server that ignores Range and an expired link fail", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const short = setup(bucket, { requests: [], shortBody: true });
  await short.downloads.download(manifest);
  expect((await settled(short.downloads, "mv_1")).problemCode).toBe(
    "short_body",
  );

  const whole = setup(bucket, { requests: [], ignoreRange: true });
  await whole.downloads.download(manifest);
  expect((await settled(whole.downloads, "mv_1")).problemCode).toBe(
    "http_error",
  );

  const expired = setup(bucket);
  await expired.downloads.download({
    ...manifest,
    expiresAt: "2026-12-25T10:00:00Z" as PackManifest["expiresAt"],
  });
  expect((await settled(expired.downloads, "mv_1")).problemCode).toBe(
    "manifest_expired",
  );
  expect(expired.net.requests).toEqual([]);
});

test("a pack that does not fit is refused before any download", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const storage = new FakeStorage();
  storage.quota = 12;
  const { downloads, net } = setup(bucket, { requests: [] }, storage);
  await downloads.download(manifest);
  const status = await settled(downloads, "mv_1");
  expect(status.problemCode).toBe("insufficient_storage");
  expect(net.requests).toEqual([]);
  expect((await downloads.storage()).free).toBe(12);
});

test("file names that are not one safe segment are refused", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const first = manifest.files[0]!;
  const { downloads, net } = setup(bucket);
  await downloads.download({
    ...manifest,
    files: [{ ...first, path: "maps/pm/mv_1/.." }],
  });
  expect((await settled(downloads, "mv_1")).problemCode).toBe(
    "invalid_manifest",
  );
  await downloads.download({ ...manifest, mapVersionId: "../x" });
  expect((await settled(downloads, "../x")).problemCode).toBe(
    "invalid_manifest",
  );
  expect(net.requests).toEqual([]);
});

test("a file another pack holds is not downloaded again", async () => {
  const one = await makePack("mv_1", FILES);
  const shared = `${"1".repeat(64)}.pmtiles`;
  const two = await makePack("mv_2", {
    [shared]: FILES[shared]!,
    [`${"4".repeat(64)}.json.gz`]: bytesOf(4, 2),
  });
  const { downloads, net } = setup(new Map([...one.bucket, ...two.bucket]));
  await downloads.download(one.manifest);
  await settled(downloads, "mv_1");
  net.requests.length = 0;
  await downloads.download(two.manifest);
  expect((await settled(downloads, "mv_2")).state).toBe("complete");
  expect(net.requests).toEqual([
    `https://bucket.example/${"4".repeat(64)}.json.gz?sig=x`,
  ]);
});

test("removing a pack keeps the files another pack lists", async () => {
  const one = await makePack("mv_1", FILES);
  const shared = `${"1".repeat(64)}.pmtiles`;
  const two = await makePack("mv_2", { [shared]: FILES[shared]! });
  const { downloads, storage } = setup(new Map([...one.bucket, ...two.bucket]));
  await downloads.download(one.manifest);
  await settled(downloads, "mv_1");
  await downloads.download(two.manifest);
  await settled(downloads, "mv_2");

  await downloads.remove("mv_1");
  expect((await downloads.status("mv_1")).state).toBe("absent");
  expect(await storage.names("files")).toEqual([shared, `${shared}.state`]);
  const kept = await servePack(
    storage,
    get(`/_packs/mv_2/${shared}`),
    "/_packs/",
  );
  expect(kept.status).toBe(200);
  const gone = await servePack(
    storage,
    get(`/_packs/mv_1/${shared}`),
    "/_packs/",
  );
  expect(gone.status).toBe(404);

  await downloads.remove("mv_2");
  expect(await storage.names("files")).toEqual([]);
  expect(await storage.names("versions")).toEqual([]);
});

test("a second call for a complete or running pack changes nothing", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const { downloads, net } = setup(bucket);
  await downloads.download(manifest);
  await downloads.download(manifest);
  await settled(downloads, "mv_1");
  const count = net.requests.length;
  await downloads.download(manifest);
  expect((await settled(downloads, "mv_1")).state).toBe("complete");
  expect(net.requests).toHaveLength(count);
});

test("a file marked done with the wrong size is downloaded again", async () => {
  const { manifest, bucket } = await makePack("mv_1", FILES);
  const { downloads, storage } = setup(bucket);
  await downloads.download(manifest);
  await settled(downloads, "mv_1");
  await downloads.remove("mv_1");
  // Something truncated the file but left its state behind.
  const name = `${"2".repeat(64)}.json.gz`;
  const root = await storage.getDirectory();
  const files = await (await root.getDirectoryHandle("packs"))
    .getDirectoryHandle(
      "files",
      { create: true },
    );
  await (await files.getFileHandle(name, { create: true })).createWritable()
    .then(async (w) => {
      await w.write(new Uint8Array(1));
      await w.close();
    });
  await (await files.getFileHandle(`${name}.state`, { create: true }))
    .createWritable().then(async (w) => {
      await w.write(new Blob([JSON.stringify({ chunks: 1, done: true })]));
      await w.close();
    });
  await downloads.download(manifest);
  expect((await settled(downloads, "mv_1")).state).toBe("complete");
  const served = await servePack(
    storage,
    get(`/_packs/mv_1/${name}`),
    "/_packs/",
  );
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(FILES[name]);
});

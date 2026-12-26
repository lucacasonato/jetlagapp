import { expect, test } from "vitest";
import { parsePackPath, parseRange, servePack } from "./serve.ts";
import { writeVersion } from "./store.ts";
import { FakeStorage } from "./testing.ts";

const PREFIX = "/_packs/";
const NAME = `${"a".repeat(64)}.pmtiles`;
const BYTES = Uint8Array.from({ length: 100 }, (_, i) => i);

async function stored(): Promise<FakeStorage> {
  const storage = new FakeStorage();
  const root = await storage.getDirectory();
  const packs = await root.getDirectoryHandle("packs", { create: true });
  const files = await packs.getDirectoryHandle("files", { create: true });
  const writable = await (await files.getFileHandle(NAME, { create: true }))
    .createWritable();
  await writable.write(BYTES);
  await writable.close();
  // Another file's bytes that no version lists.
  await (await files.getFileHandle("unlisted.fgb", { create: true }))
    .createWritable().then((w) => w.close());
  await writeVersion(storage, {
    mapVersionId: "mv_1",
    files: [NAME],
    bytes: 100,
  });
  return storage;
}

const get = (
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
) => new Request(`https://app.example${path}`, { method, headers });

test("ranges follow RFC 9110", () => {
  expect(parseRange(null, 100)).toBeNull();
  expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
  expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
  expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  // A suffix longer than the file is the whole file.
  expect(parseRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
  // An end past the file is cut to it.
  expect(parseRange("bytes=95-500", 100)).toEqual({ start: 95, end: 99 });
  expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
  expect(parseRange("bytes=-0", 100)).toBe("unsatisfiable");
  expect(parseRange("bytes=0-0", 0)).toBe("unsatisfiable");
  // Not usable: the whole file answers.
  expect(parseRange("bytes=9-3", 100)).toBeNull();
  expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
  expect(parseRange("items=0-1", 100)).toBeNull();
  expect(parseRange("bytes=-", 100)).toBeNull();
});

test("only a version and a file name make a pack path", () => {
  expect(parsePackPath(`/_packs/mv_1/${NAME}`, PREFIX)).toEqual(["mv_1", NAME]);
  expect(parsePackPath("/_packs/mv_1", PREFIX)).toBeUndefined();
  expect(parsePackPath("/_packs/mv_1/a/b", PREFIX)).toBeUndefined();
  expect(parsePackPath("/_packs/mv_1/..", PREFIX)).toBeUndefined();
  expect(parsePackPath("/_packs/../x", PREFIX)).toBeUndefined();
  expect(parsePackPath("/_packs/mv_1/.hidden", PREFIX)).toBeUndefined();
  expect(parsePackPath("/other/mv_1/x", PREFIX)).toBeUndefined();
});

test("a whole file answers 200 with its length and Accept-Ranges", async () => {
  const storage = await stored();
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`),
    PREFIX,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("accept-ranges")).toBe("bytes");
  expect(response.headers.get("content-length")).toBe("100");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
});

test("a range answers 206 with the bytes and Content-Range", async () => {
  const storage = await stored();
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`, { Range: "bytes=10-19" }),
    PREFIX,
  );
  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toBe("bytes 10-19/100");
  expect(response.headers.get("content-length")).toBe("10");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    BYTES.slice(10, 20),
  );
  const tail = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`, { range: "bytes=-5" }),
    PREFIX,
  );
  expect(new Uint8Array(await tail.arrayBuffer())).toEqual(BYTES.slice(95));
});

test("a range past the end is 416 and says how long the file is", async () => {
  const storage = await stored();
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`, { Range: "bytes=200-300" }),
    PREFIX,
  );
  expect(response.status).toBe(416);
  expect(response.headers.get("content-range")).toBe("bytes */100");
});

test("HEAD has the headers and no body", async () => {
  const storage = await stored();
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`, { Range: "bytes=0-9" }, "HEAD"),
    PREFIX,
  );
  expect(response.status).toBe(206);
  expect(response.headers.get("content-length")).toBe("10");
  expect(await response.text()).toBe("");
});

test("a file the version does not list, or a version that is not complete, is 404", async () => {
  const storage = await stored();
  expect(
    (await servePack(storage, get("/_packs/mv_1/unlisted.fgb"), PREFIX)).status,
  ).toBe(404);
  // The bytes are on disk, but mv_2 has no marker.
  expect(
    (await servePack(storage, get(`/_packs/mv_2/${NAME}`), PREFIX)).status,
  ).toBe(404);
  expect(
    (await servePack(storage, get("/_packs/mv_1/..%2Fx"), PREFIX)).status,
  ).toBe(404);
  expect(
    (await servePack(new FakeStorage(), get(`/_packs/mv_1/${NAME}`), PREFIX))
      .status,
  ).toBe(404);
});

test("only GET and HEAD are served", async () => {
  const storage = await stored();
  const response = await servePack(
    storage,
    get(`/_packs/mv_1/${NAME}`, {}, "POST"),
    PREFIX,
  );
  expect(response.status).toBe(405);
});

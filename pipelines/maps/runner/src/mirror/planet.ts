// The first planet of the mirror (02 §2.2.1): the newest weekly planet PBF
// from "OpenStreetMap on AWS" (Open Data, anonymous, `osm-planet-<region>`
// buckets with `planet/pbf/<year>/planet-YYMMDD.osm.pbf` and its `.md5`), or
// a directory in the same layout (tests). The file is about 100 GB, so it is
// fetched in chunks that are retried on their own.
import { createHash } from "node:crypto";
import { allowsParallelRanges, USER_AGENT } from "../sources.ts";

/** The AWS Open Data bucket nearest Railway's EU region. */
export const DEFAULT_PLANET_BASE =
  "https://osm-planet-eu-central-1.s3.amazonaws.com";

export interface PlanetFile {
  /** `planet/pbf/2026/planet-261228.osm.pbf`. */
  key: string;
  /** `2026-12-28`. */
  date: string;
}

const PLANET = /(?:^|\/)planet-(\d{2})(\d{2})(\d{2})\.osm\.pbf$/;

/** The newest planet among `keys`. */
export function newestPlanet(keys: readonly string[]): PlanetFile | undefined {
  let best: PlanetFile | undefined;
  for (const key of keys) {
    const m = PLANET.exec(key);
    if (!m) continue;
    const date = `20${m[1]}-${m[2]}-${m[3]}`;
    if (best === undefined || date > best.date) best = { key, date };
  }
  return best;
}

async function listKeys(
  base: string,
  fetchFn: typeof fetch,
): Promise<string[]> {
  if (base.startsWith("/")) {
    const out: string[] = [];
    const walk = async (rel: string) => {
      for await (const e of Deno.readDir(`${base}/${rel}`)) {
        const key = `${rel}/${e.name}`;
        if (e.isDirectory) await walk(key);
        else out.push(key);
      }
    };
    await walk("planet/pbf");
    return out;
  }
  const out: string[] = [];
  let token: string | undefined;
  do {
    const url = new URL(base);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", "planet/pbf/");
    if (token) url.searchParams.set("continuation-token", token);
    const response = await fetchFn(url, {
      headers: { "user-agent": USER_AGENT },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`planet list: ${response.status}`);
    }
    const xml = await response.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) out.push(m[1]!);
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)
        ?.[1]
      : undefined;
  } while (token !== undefined);
  return out;
}

export async function findNewestPlanet(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<PlanetFile> {
  const found = newestPlanet(await listKeys(base, fetchFn));
  if (found === undefined) throw new Error(`no planet at ${base}`);
  return found;
}

async function readText(
  url: string,
  fetchFn: typeof fetch,
): Promise<string> {
  if (url.startsWith("/")) return await Deno.readTextFile(url);
  const response = await fetchFn(url, {
    headers: { "user-agent": USER_AGENT },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${url}: ${response.status}`);
  }
  return await response.text();
}

export async function md5File(path: string): Promise<string> {
  const hash = createHash("md5");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

export interface ChunkedOptions {
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  chunkBytes?: number;
  /** Chunks fetched at once, where the host allows parallel ranges. */
  workers?: number;
  tries?: number;
  onProgress?: (bytes: number, total: number) => void;
}

/**
 * Downloads `url` to `path` in ranges of `chunkBytes`, each retried on its
 * own with backoff, every one of the same version (`If-Match`). Hosts on
 * `PARALLEL_RANGE_HOSTS` get `workers` at once, others one at a time.
 */
export async function downloadChunked(
  url: string,
  path: string,
  options: ChunkedOptions = {},
): Promise<number> {
  const fetchFn = options.fetchFn ?? fetch;
  const sleep = options.sleep ??
    ((ms) => new Promise((r) => setTimeout(r, ms)));
  const chunk = options.chunkBytes ?? 256 * 1024 * 1024;
  const tries = options.tries ?? 6;
  const head = await fetchFn(url, {
    method: "HEAD",
    headers: { "user-agent": USER_AGENT },
  });
  await head.body?.cancel();
  const size = Number(head.headers.get("content-length"));
  const etag = head.headers.get("etag");
  if (!head.ok || !Number.isFinite(size) || size <= 0) {
    throw new Error(`HEAD ${url}: ${head.status}`);
  }
  const file = await Deno.open(path, {
    write: true,
    create: true,
    truncate: true,
  });
  await file.truncate(size);
  file.close();
  let done = 0;
  const count = Math.ceil(size / chunk);
  let next = 0;
  const fetchChunk = async (i: number) => {
    const start = i * chunk;
    const end = Math.min(size, start + chunk) - 1;
    let wait = 2_000;
    for (let attempt = 1;; attempt++) {
      try {
        const r = await fetchFn(url, {
          headers: {
            "user-agent": USER_AGENT,
            range: `bytes=${start}-${end}`,
            ...(etag === null ? {} : { "if-match": etag }),
          },
        });
        if (r.status !== 206 || !r.body) {
          await r.body?.cancel();
          if (r.status === 412) throw new Error("the planet changed");
          throw new Error(`range ${start}: ${r.status}`);
        }
        const f = await Deno.open(path, { write: true });
        try {
          await f.seek(start, Deno.SeekMode.Start);
          let at = start;
          for await (const part of r.body) {
            for (let off = 0; off < part.byteLength;) {
              off += await f.write(part.subarray(off));
            }
            at += part.byteLength;
          }
          if (at !== end + 1) throw new Error(`range ${start}: short`);
        } finally {
          f.close();
        }
        done += end - start + 1;
        options.onProgress?.(done, size);
        return;
      } catch (error) {
        if (
          attempt >= tries ||
          (error instanceof Error && error.message === "the planet changed")
        ) throw error;
        await sleep(wait);
        wait = Math.min(wait * 2, 120_000);
      }
    }
  };
  const workers = allowsParallelRanges(url) ? (options.workers ?? 8) : 1;
  const worker = async () => {
    while (next < count) await fetchChunk(next++);
  };
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(workers, count) }, worker),
  );
  for (const s of settled) if (s.status === "rejected") throw s.reason;
  return size;
}

/**
 * Fetches the newest planet to `path` and checks it against its `.md5`.
 * Returns which planet it was.
 */
export async function fetchPlanet(
  base: string,
  path: string,
  options: ChunkedOptions = {},
): Promise<PlanetFile & { bytes: number; md5: string }> {
  const fetchFn = options.fetchFn ?? fetch;
  const planet = await findNewestPlanet(base, fetchFn);
  const url = `${base.replace(/\/+$/, "")}/${planet.key}`;
  const expected = (await readText(`${url}.md5`, fetchFn)).trim().split(
    /\s+/,
  )[0]!
    .toLowerCase();
  let bytes: number;
  if (url.startsWith("/")) {
    await Deno.copyFile(url, path);
    bytes = (await Deno.stat(path)).size;
  } else {
    bytes = await downloadChunked(url, path, options);
  }
  const md5 = await md5File(path);
  if (md5 !== expected) {
    await Deno.remove(path).catch(() => {});
    throw new Error(`planet md5 ${md5} is not ${expected}`);
  }
  return { ...planet, bytes, md5 };
}

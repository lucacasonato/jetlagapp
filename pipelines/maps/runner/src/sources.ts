import { createHash } from "node:crypto";
import type { BBoxDeg, BuildInputs } from "@jetlag/maps-protocol";
import { BuildFailure } from "./errors.ts";
import type { Logger } from "./log.ts";

/**
 * Names the pipeline and says where to reach its makers, as Geofabrik's usage
 * policy asks of automated clients. Sent on every download and probe.
 */
export const USER_AGENT =
  "JetLagHideAndSeek-MapPipeline/1.0 (+https://github.com/lucacasonato/jetlagapp; map builds)";

/**
 * Hosts that allow a file to be fetched in several ranges at once. Every
 * other host, Geofabrik above all (its usage policy forbids parallel and
 * segmented downloads), gets one connection and one sequential stream. Our
 * own bucket is not listed: the store asks for parallel ranges itself.
 * A host matches itself and its subdomains.
 */
export const PARALLEL_RANGE_HOSTS: readonly string[] = [
  "copernicus-dem-30m.s3.amazonaws.com",
  // OpenStreetMap on AWS (Open Data): the planet, for the mirror's bootstrap.
  "osm-planet-eu-central-1.s3.amazonaws.com",
  "osm-planet-us-west-2.s3.amazonaws.com",
];

/** Whether `url` may be fetched in parallel ranges: only listed hosts. */
export function allowsParallelRanges(
  url: string,
  hosts: readonly string[] = PARALLEL_RANGE_HOSTS,
): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Whether `url` is on Geofabrik's download server. */
export function isGeofabrik(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "geofabrik.de" || host.endsWith(".geofabrik.de");
  } catch {
    return false;
  }
}

/** Statuses that mean "go away" rather than "not found". */
const REFUSING = new Set([403, 429, 451, 503]);

/**
 * Logs `map.geofabrik.refused` when Geofabrik cannot be reached or says no.
 * Other hosts, and other statuses, are not its business.
 */
export function noteRefusal(
  logger: Logger | undefined,
  url: string,
  why: { status: number } | { error: unknown },
): void {
  if (logger === undefined || !isGeofabrik(url)) return;
  const host = new URL(url).host;
  if ("status" in why) {
    if (REFUSING.has(why.status)) {
      logger.error("map.geofabrik.refused", { host, status: why.status });
    }
    return;
  }
  const error = why.error;
  logger.error("map.geofabrik.refused", {
    host,
    error: error instanceof Error
      ? `${error.name}: ${error.message}`.slice(0, 200)
      : "unknown",
  });
}

/** A resolved OSM extract: a concrete, dated file. */
export interface ExtractRef {
  region: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** Where the file is downloaded from. */
  url: string;
  /** File name, for example `monaco-261222.osm.pbf`. */
  fileName: string;
}

export interface SourceSettings {
  geofabrikBase: string;
  basemapBase: string;
}

/** `http(s)://...` stays, a directory becomes a `file://` URL (fixtures, self-test). */
export function baseUrl(base: string): string {
  return base.startsWith("/") ? `file://${base}` : base;
}

const YYMMDD = /-(\d{2})(\d{2})(\d{2})\.osm\.pbf$/;

function dateFromYymmdd(yy: string, mm: string, dd: string): string {
  return Temporal.PlainDate.from(`20${yy}-${mm}-${dd}`).toString();
}

/**
 * Finds the extract to build from. A pinned `extractDate` needs no network.
 * Without one, the dated file behind Geofabrik's `-latest` redirect is used,
 * and the date is then part of the build's source snapshot.
 */
export async function resolveExtract(
  settings: SourceSettings,
  inputs: BuildInputs,
  fetchFn: typeof fetch = fetch,
  logger?: Logger,
): Promise<ExtractRef> {
  const base = baseUrl(settings.geofabrikBase);
  const name = inputs.region.split("/").at(-1)!;
  const dir = `${base}/${inputs.region}`;

  if (inputs.extractDate !== undefined) {
    const yymmdd = inputs.extractDate.slice(2).replaceAll("-", "");
    const fileName = `${name}-${yymmdd}.osm.pbf`;
    return {
      region: inputs.region,
      date: inputs.extractDate,
      url: `${dir}/${fileName}`,
      fileName,
    };
  }

  // Geofabrik moved some regions into folders (`europe/monaco-latest.osm.pbf`
  // answers 301 to `europe/monaco/monaco-latest.osm.pbf`, which answers 307 to
  // the dated file), so follow up to a few redirects by hand.
  let current = `${dir}/${name}-latest.osm.pbf`;
  let status = 0;
  for (let hop = 0; hop < 5; hop++) {
    let response: Response;
    try {
      response = await fetchFn(current, {
        method: "HEAD",
        redirect: "manual",
        headers: { "user-agent": USER_AGENT },
      });
    } catch (error) {
      noteRefusal(logger, current, { error });
      throw new BuildFailure("source.unavailable", { source: "osm" }, {
        cause: error,
      });
    }
    await response.body?.cancel();
    status = response.status;
    noteRefusal(logger, current, { status });
    const location = response.headers.get("location");
    if (location === null) break;
    const next = new URL(location, current).toString();
    const dated = YYMMDD.exec(next);
    if (dated) {
      const fileName = next.split("/").at(-1)!;
      return {
        region: inputs.region,
        date: dateFromYymmdd(dated[1]!, dated[2]!, dated[3]!),
        url: next,
        fileName,
      };
    }
    current = next;
  }
  throw new BuildFailure("source.unavailable", { source: "osm", status });
}

/** Source of the basemap extract: a URL for `pmtiles extract`, or a local path. */
export function basemapSource(
  settings: SourceSettings,
  build: string,
): string {
  return `${settings.basemapBase}/${build}.pmtiles`;
}

export interface Downloaded {
  sha256: string;
  bytes: number;
}

/**
 * Files at least this large are fetched as `RANGE_PARTS` range requests at
 * once, when the server allows ranges and `parallel` is set (see
 * `PARALLEL_RANGE_HOSTS`). One TCP stream over a long or lossy path stays far
 * below the link's speed; a few streams add up.
 */
export const RANGE_MIN_BYTES = 32 * 1024 * 1024;
/** Streams per file, where parallel ranges are allowed. */
export const RANGE_PARTS = 4;

/** Makes the request for `url`, or for a byte range of it. */
export type Requester = (headers: Record<string, string>) => Promise<Response>;

/**
 * Writes the body of `response` (the whole object) to `path`. With `parallel`
 * unset, it is one sequential stream. With it set, large objects
 * whose server takes ranges are fetched in `RANGE_PARTS` parts at once: the
 * first part comes from `response` itself, the others from range requests
 * with `If-Range`, so that every part is of the same version of the file.
 * Throws `fail(status)` for an answer that is not the part asked for, and
 * `tooLarge()` past `maxBytes`. Returns the bytes written.
 */
export async function writeBody(
  response: Response,
  path: string,
  options: {
    request: Requester;
    /** May the file be fetched in parallel ranges? Default no: one stream. */
    parallel?: boolean;
    maxBytes: number;
    onProgress?:
      | ((bytes: number, total: number | undefined) => void)
      | undefined;
    fail: (status: number) => Error;
    tooLarge: () => Error;
  },
): Promise<number> {
  const body = response.body!;
  const length = response.headers.get("content-length");
  const total = length === null ? undefined : Number(length);
  if (total !== undefined && total > options.maxBytes) {
    await body.cancel();
    throw options.tooLarge();
  }
  const validator = response.headers.get("etag") ??
    response.headers.get("last-modified");
  const ranged = options.parallel === true && total !== undefined &&
    total >= RANGE_MIN_BYTES &&
    response.status === 200 &&
    response.headers.get("accept-ranges") === "bytes" &&
    response.headers.get("content-encoding") === null && validator !== null;

  let bytes = 0;
  const counted = () =>
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > options.maxBytes) throw options.tooLarge();
        options.onProgress?.(bytes, total);
        controller.enqueue(chunk);
      },
    });
  if (!ranged) {
    const file = await Deno.open(path, {
      write: true,
      create: true,
      truncate: true,
    });
    await body.pipeThrough(counted()).pipeTo(file.writable);
    return bytes;
  }

  const size = total!;
  const part = Math.ceil(size / RANGE_PARTS);
  (await Deno.open(path, { write: true, create: true, truncate: true }))
    .close();
  /** Writes `stream` at `start`, at most `end - start` bytes of it. */
  const writePart = async (
    stream: ReadableStream<Uint8Array>,
    start: number,
    end: number,
  ) => {
    const file = await Deno.open(path, { write: true });
    try {
      await file.seek(start, Deno.SeekMode.Start);
      let at = start;
      // The parts' sum is the `content-length`, which is within `maxBytes`.
      const reader = stream.getReader();
      try {
        while (at < end) {
          const { done, value } = await reader.read();
          if (done) break;
          const take = value.subarray(0, Math.min(value.byteLength, end - at));
          for (let off = 0; off < take.byteLength;) {
            off += await file.write(take.subarray(off));
          }
          at += take.byteLength;
          bytes += take.byteLength;
          options.onProgress?.(bytes, total);
        }
      } finally {
        // The first part's stream goes on past its part: stop it there.
        await reader.cancel().catch(() => {});
      }
      if (at !== end) throw options.fail(0);
    } finally {
      file.close();
    }
  };
  const parts = [writePart(body, 0, Math.min(part, size))];
  for (let start = part; start < size; start += part) {
    const end = Math.min(start + part, size);
    parts.push((async () => {
      const r = await options.request({
        range: `bytes=${start}-${end - 1}`,
        "if-range": validator!,
      });
      if (
        r.status !== 206 || !r.body ||
        r.headers.get("content-range") !== `bytes ${start}-${end - 1}/${size}`
      ) {
        await r.body?.cancel();
        throw options.fail(r.status);
      }
      await writePart(r.body, start, end);
    })());
  }
  const settled = await Promise.allSettled(parts);
  for (const s of settled) if (s.status === "rejected") throw s.reason;
  return bytes;
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Downloads `url` to `path` and hashes it. Refuses files above `maxBytes`,
 * by `content-length` first and by the bytes received after that.
 */
export async function download(
  url: string,
  path: string,
  options: {
    maxBytes: number;
    onProgress?: (bytes: number, total: number | undefined) => void;
    fetchFn?: typeof fetch;
    /** What is being downloaded, for the failure: `osm` (default) or `feed`. */
    source?: string;
    /** Hosts that allow parallel ranges. Default `PARALLEL_RANGE_HOSTS`. */
    parallelHosts?: readonly string[];
    /** Told when Geofabrik refuses (`map.geofabrik.refused`). */
    logger?: Logger;
  },
): Promise<Downloaded> {
  const source = options.source ?? "osm";
  const fetchFn = options.fetchFn ?? fetch;
  const request: Requester = async (headers) => {
    try {
      return await fetchFn(url, {
        headers: { ...headers, "user-agent": USER_AGENT },
      });
    } catch (error) {
      noteRefusal(options.logger, url, { error });
      throw new BuildFailure("source.unavailable", { source }, {
        cause: error,
      });
    }
  };
  const response = await request({});
  const fail = (status: number) =>
    new BuildFailure("source.unavailable", { source, status });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    noteRefusal(options.logger, url, { status: response.status });
    throw fail(response.status);
  }
  const bytes = await writeBody(response, path, {
    request,
    parallel: allowsParallelRanges(url, options.parallelHosts),
    maxBytes: options.maxBytes,
    onProgress: options.onProgress,
    fail,
    tooLarge: () =>
      new BuildFailure("map.too_large", {
        what: source === "osm" ? "extract" : source,
        limitBytes: options.maxBytes,
      }),
  });
  return { sha256: await hashFile(path), bytes };
}

/** Area of the bbox on the sphere, in km2. */
export function bboxAreaKm2(bbox: BBoxDeg): number {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const R = 6371.0088;
  const rad = Math.PI / 180;
  return R * R * (maxLon - minLon) * rad *
    (Math.sin(maxLat * rad) - Math.sin(minLat * rad));
}

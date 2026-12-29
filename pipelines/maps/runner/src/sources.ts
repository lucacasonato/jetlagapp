import { createHash } from "node:crypto";
import type { BBoxDeg, BuildInputs } from "@jetlag/maps-protocol";
import { BuildFailure } from "./errors.ts";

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
      response = await fetchFn(current, { method: "HEAD", redirect: "manual" });
    } catch (error) {
      throw new BuildFailure("source.unavailable", { source: "osm" }, {
        cause: error,
      });
    }
    await response.body?.cancel();
    status = response.status;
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
 * Downloads `url` to `path` while hashing it. Refuses files above `maxBytes`,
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
  },
): Promise<Downloaded> {
  const source = options.source ?? "osm";
  const fetchFn = options.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url);
  } catch (error) {
    throw new BuildFailure("source.unavailable", { source }, {
      cause: error,
    });
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new BuildFailure("source.unavailable", {
      source,
      status: response.status,
    });
  }
  const length = response.headers.get("content-length");
  const total = length === null ? undefined : Number(length);
  const tooLarge = () =>
    new BuildFailure("map.too_large", {
      what: source === "osm" ? "extract" : source,
      limitBytes: options.maxBytes,
    });
  if (total !== undefined && total > options.maxBytes) {
    await response.body.cancel();
    throw tooLarge();
  }

  const hash = createHash("sha256");
  let bytes = 0;
  const file = await Deno.open(path, {
    write: true,
    create: true,
    truncate: true,
  });
  await response.body
    .pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > options.maxBytes) throw tooLarge();
          hash.update(chunk);
          options.onProgress?.(bytes, total);
          controller.enqueue(chunk);
        },
      }),
    )
    .pipeTo(file.writable);
  return { sha256: hash.digest("hex"), bytes };
}

/** Area of the bbox on the sphere, in km2. */
export function bboxAreaKm2(bbox: BBoxDeg): number {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const R = 6371.0088;
  const rad = Math.PI / 180;
  return R * R * (maxLon - minLon) * rad *
    (Math.sin(maxLat * rad) - Math.sin(minLat * rad));
}

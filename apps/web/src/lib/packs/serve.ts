// Serves pack files to the page (05 §4.6.6): `GET /_packs/<mapVersionId>/<name>`
// answers from OPFS with Range support, so GL JS reads PMTiles and FlatGeobuf
// from the device with the same requests it sends the network. The service
// worker calls this; nothing else does.
import {
  isFileName,
  isVersionId,
  openFile,
  type StorageLike,
} from "./store.ts";

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/**
 * The part of a file of `size` bytes that a `Range` header asks for (RFC 9110
 * §14). `null`: no usable header, send the whole file. `"unsatisfiable"`: 416.
 * A list of ranges is not served in parts: the whole file answers it.
 */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | "unsatisfiable" | null {
  if (header === null) return null;
  const match = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (match === null) return null;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return null;
  if (first === "") {
    // A suffix: the last `n` bytes.
    const n = Number(last);
    if (n === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(first);
  if (start >= size) return "unsatisfiable";
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  if (end < start) return null;
  return { start, end };
}

const TYPES: Record<string, string> = {
  pmtiles: "application/octet-stream",
  fgb: "application/octet-stream",
  json: "application/json",
  gz: "application/gzip",
  bin: "application/octet-stream",
};

function typeOf(name: string): string {
  return TYPES[name.slice(name.lastIndexOf(".") + 1)] ??
    "application/octet-stream";
}

/** `[mapVersionId, name]` of a `/_packs/<id>/<name>` path, if it is one. */
export function parsePackPath(
  pathname: string,
  prefix: string,
): [string, string] | undefined {
  if (!pathname.startsWith(prefix)) return undefined;
  const parts = pathname.slice(prefix.length).split("/");
  if (parts.length !== 2) return undefined;
  const [id, name] = parts as [string, string];
  return isVersionId(id) && isFileName(name) ? [id, name] : undefined;
}

/**
 * The response for a pack file request. A file the device doesn't hold is a
 * 404, not a network fetch: the page decides between pack and network by the
 * pack's status (`packSource`), not by a fallback here.
 */
export async function servePack(
  storage: StorageLike,
  request: Request,
  prefix: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const target = parsePackPath(new URL(request.url).pathname, prefix);
  const file = target === undefined
    ? undefined
    : await openFile(storage, target[0], target[1]);
  if (target === undefined || file === undefined) {
    return new Response("not found", { status: 404 });
  }
  const size = file.size;
  const headers = new Headers({
    "accept-ranges": "bytes",
    "content-type": typeOf(target[1]),
    // The files are already on the device. Keeping a second copy in the HTTP
    // cache would only use up the quota.
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  const range = parseRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const head = request.method === "HEAD";
  if (range === null) {
    headers.set("content-length", String(size));
    return new Response(head ? null : file, { status: 200, headers });
  }
  headers.set("content-length", String(range.end - range.start + 1));
  headers.set("content-range", `bytes ${range.start}-${range.end}/${size}`);
  return new Response(
    head ? null : file.slice(range.start, range.end + 1),
    { status: 206, headers },
  );
}

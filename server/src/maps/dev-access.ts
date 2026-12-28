// Map file links for the local stack (05 §17.2). There the maps live in the
// file blob store, which cannot sign URLs, so `/v1/map-versions/{id}/access`
// would answer `server.unavailable`. This store hands out links to the dev
// route `/internal/dev/maps/<key>` instead (`dev.ts`), which reads the same
// store. The links are relative to the api: clients resolve every access URL
// against the api's base, which leaves real presigned URLs as they are.
//
// Only `stack.ts` uses it, and only with `APP_ENV=local`. Dev routes have no
// authentication, like the clock route.
import type { Clock } from "@jetlag/time";
import type {
  BlobMetadata,
  BlobRange,
  BlobStore,
  PresigningBlobStore,
} from "../drivers/blob.ts";

export const DEV_MAPS_PREFIX = "/internal/dev/maps/";

export class DevPresignedStore implements PresigningBlobStore {
  readonly inner: BlobStore;
  readonly #clock: Clock;

  constructor(inner: BlobStore, clock: Clock) {
    this.inner = inner;
    this.#clock = clock;
  }

  put(
    key: string,
    bytes: Uint8Array,
    options?: { contentType?: string },
  ): Promise<BlobMetadata> {
    return this.inner.put(key, bytes, options);
  }

  get(key: string, range?: BlobRange) {
    return this.inner.get(key, range);
  }

  head(key: string): Promise<BlobMetadata | null> {
    return this.inner.head(key);
  }

  delete(key: string): Promise<void> {
    return this.inner.delete(key);
  }

  list(prefix?: string): Promise<BlobMetadata[]> {
    return this.inner.list(prefix);
  }

  presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ): Promise<{ url: string; expiresAt: Temporal.Instant }> {
    const signedAt = options.signedAt ?? this.#clock.now();
    const path = key.split("/").map(encodeURIComponent).join("/");
    return Promise.resolve({
      url: `${DEV_MAPS_PREFIX}${path}`,
      expiresAt: signedAt.add(options.expires),
    });
  }
}

/** `GET /internal/dev/maps/<key>`, with single `Range` support for PMTiles. */
export async function serveDevMap(
  store: BlobStore,
  request: Request,
  pathname: string,
): Promise<Response> {
  // The web app reads these from its own origin, as it would a bucket with
  // CORS rules. Map files are not secret, so any origin may.
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-expose-headers": "content-range, content-length, etag",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": "GET, HEAD",
        "access-control-allow-headers": "range, if-none-match",
        "access-control-max-age": "600",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: cors });
  }
  let key: string;
  try {
    key = pathname.slice(DEV_MAPS_PREFIX.length).split("/").map(
      decodeURIComponent,
    ).join("/");
  } catch {
    return new Response(null, { status: 400 });
  }
  const head = await store.head(key).catch(() => null);
  if (head === null) return new Response(null, { status: 404 });
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
  const headers = new Headers({
    "content-type": head.contentType,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
    ...cors,
  });
  if (range !== null) {
    const start = Number(range[1]);
    const end = range[2] === "" ? head.size - 1 : Math.min(
      Number(range[2]),
      head.size - 1,
    );
    if (start > end || start >= head.size) {
      headers.set("content-range", `bytes */${head.size}`);
      return new Response(null, { status: 416, headers });
    }
    const blob = await store.get(key, {
      offset: start,
      length: end - start + 1,
    });
    if (blob === null) return new Response(null, { status: 404 });
    headers.set("content-range", `bytes ${start}-${end}/${head.size}`);
    return new Response(
      request.method === "HEAD" ? null : blob.bytes as Uint8Array<ArrayBuffer>,
      { status: 206, headers },
    );
  }
  const blob = await store.get(key);
  if (blob === null) return new Response(null, { status: 404 });
  return new Response(
    request.method === "HEAD" ? null : blob.bytes as Uint8Array<ArrayBuffer>,
    { status: 200, headers },
  );
}

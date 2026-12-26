// Stand-ins for the device checks of offline packs and the deadline courier
// (NAT-07b), next to the local stack. The pages that use them are
// `apps/native/placeholder/pack-check.ts` and `courier-check.ts`.
//
//   deno task ... build --basemap <file.pmtiles>   builds two packs and uploads them to the local S3
//   deno task ... serve [--port 8453] [--rate 8]   serves the checks
//
// `serve` answers over HTTPS with the local certificate:
//
//   GET  /pack-manifest?pack=a|b[&via=s3|proxy][&expired=1]
//          a bridge `PackManifest` with presigned URLs. `via=proxy` (default) sends
//          the downloads through `/s3/...`, which throttles to `--rate` MB/s so a
//          download can be interrupted by hand; `via=s3` goes to the bucket directly.
//   POST /v1/games/{id}/courier/intents
//          the courier route of 05 §4.2 for a check without the api: needs
//          `Authorization: Bearer courier-token` and an `Idempotency-Key`, applies
//          each key once and answers a repeat with the first outcome.
//   GET  /__courier-config
//          for a check against the real local api: the contents of
//          `.local/native-check/courier.json` (`game`, `token`, `type`,
//          `payload`), or 404 when the file is not there.
//   GET  /__intents   what the route received, with the number of attempts per key
//   POST /__log       the check pages report their log lines here (the iOS web
//                     view's console can't be read from tools)
//   GET  /__slice-sha?pack=a&file=<name>&range=<a>-<b>
//          SHA-256 of a byte range of a pack file, read from the bucket
//
// The shells send the courier to `https://<JETLAG_API_HOST>`: build them with
// the port of `serve` (see apps/native/README.md).
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  artifactKey,
  PACK_CHUNK_BYTES,
  sha256Hex,
} from "../../../packages/geo/src/format/index.ts";
import { BUCKETS, LOCAL_DIR, TLS, URLS } from "./config.ts";
import { ok, S3 } from "./s3.ts";

const MiB = 1024 * 1024;
const BUCKET = BUCKETS[1];
const DESCRIPTORS = `${LOCAL_DIR}/native-check/packs.json`;
const COURIER_CONFIG = `${LOCAL_DIR}/native-check/courier.json`;

interface FileEntry {
  path: string;
  sha256: string;
  bytes: number;
  chunk?: { bytes: number; sha256: string[] };
}
interface PackDescriptor {
  mapVersionId: string;
  files: FileEntry[];
}

function flag(name: string): string | undefined {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? Deno.args[i + 1] : undefined;
}

/** Whole-file hash and one hash per `PACK_CHUNK_BYTES`, in one pass. */
async function hashFile(path: string) {
  const whole = createHash("sha256");
  const chunks: string[] = [];
  let current = createHash("sha256");
  let inChunk = 0;
  for await (const buf of createReadStream(path, { highWaterMark: MiB })) {
    const bytes = buf as Uint8Array;
    whole.update(bytes);
    let offset = 0;
    while (offset < bytes.length) {
      const n = Math.min(PACK_CHUNK_BYTES - inChunk, bytes.length - offset);
      current.update(bytes.subarray(offset, offset + n));
      inChunk += n;
      offset += n;
      if (inChunk === PACK_CHUNK_BYTES) {
        chunks.push(current.digest("hex"));
        current = createHash("sha256");
        inChunk = 0;
      }
    }
  }
  if (inChunk > 0) chunks.push(current.digest("hex"));
  return { sha256: whole.digest("hex"), chunks };
}

function s3Client(): Promise<S3> {
  return Deno.readTextFile(TLS.ca).then((caCert) =>
    new S3({ endpoint: URLS.s3, caCert })
  );
}

/**
 * Two packs of two map versions. They share the large layer and the basemap,
 * and differ in the small manifest, so the second one is a delta: a device
 * that holds the first needs to download only the manifest.
 */
async function build(): Promise<void> {
  const basemap = flag("basemap");
  if (!basemap) throw new Error("build needs --basemap <file.pmtiles>");
  const layerMiB = Number(flag("layer-mib") ?? 96);
  const s3 = await s3Client();
  const scratch = await Deno.makeTempDir({ prefix: "nat07b-" });
  const packs: Record<string, PackDescriptor> = {};
  try {
    const layer = `${scratch}/layer.fgb`;
    const noise = new Uint8Array(layerMiB * MiB);
    let s = 0x2545f491;
    for (let i = 0; i < noise.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      noise[i] = s & 0xff;
    }
    await Deno.writeFile(layer, noise);

    for (const name of ["a", "b"]) {
      const mapVersionId = `mv_${await sha256Hex(`nat07b-check-${name}`)}`;
      const manifest = `${scratch}/manifest-${name}.json`;
      await Deno.writeTextFile(
        manifest,
        JSON.stringify({ check: "nat07b", pack: name }),
      );
      const files: FileEntry[] = [];
      for (
        const [src, ext] of [[manifest, "manifest.json"], [layer, "fgb"], [
          basemap,
          "pmtiles",
        ]] as const
      ) {
        const { sha256, chunks } = await hashFile(src);
        const bytes = (await Deno.stat(src)).size;
        const path = artifactKey(mapVersionId, sha256, ext);
        const body = await Deno.readFile(src);
        await ok(
          await s3.signed("PUT", `/${BUCKET}/${path}`, { body }),
          `upload ${path}`,
        );
        files.push({
          path,
          sha256,
          bytes,
          ...(bytes > PACK_CHUNK_BYTES
            ? { chunk: { bytes: PACK_CHUNK_BYTES, sha256: chunks } }
            : {}),
        });
        console.log(`  ${name}: ${path} (${bytes} bytes)`);
      }
      packs[name] = { mapVersionId, files };
    }
  } finally {
    await Deno.remove(scratch, { recursive: true });
    s3.close();
  }
  await Deno.mkdir(`${LOCAL_DIR}/native-check`, { recursive: true });
  await Deno.writeTextFile(DESCRIPTORS, JSON.stringify(packs, null, 2));
  console.log(`wrote ${DESCRIPTORS}`);
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-expose-headers": "*",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });

async function serve(): Promise<void> {
  const port = Number(flag("port") ?? 8453);
  const rate = Number(flag("rate") ?? 8) * 1e6;
  // Without `build` there are no packs; the courier check needs none.
  const descriptors = await Deno.readTextFile(DESCRIPTORS).catch(() => "{}");
  const packs = JSON.parse(descriptors) as Record<
    string,
    PackDescriptor
  >;
  const s3 = await s3Client();
  const intents = new Map<string, { attempts: number; outcome: unknown }>();
  let streamSeq = 0;

  const manifest = async (url: URL) => {
    const pack = packs[url.searchParams.get("pack") ?? "a"];
    if (!pack) return json({ code: "pack.unknown" }, 404);
    const via = url.searchParams.get("via") ?? "proxy";
    const expired = url.searchParams.has("expired");
    const files = [];
    for (const file of pack.files) {
      let target = await s3.presign("GET", `/${BUCKET}/${file.path}`);
      // A signature that does not verify: what an expired URL does.
      if (expired) {
        target = target.replace(/(X-Amz-Signature=)[0-9a-f]{4}/, "$10000");
      }
      files.push({
        ...file,
        url: via === "s3"
          ? target
          : `https://localhost:${port}/s3?u=${encodeURIComponent(target)}`,
      });
    }
    return json({
      mapVersionId: pack.mapVersionId,
      files,
      expiresAt: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
    });
  };

  /** The presigned URL, relayed at `--rate` MB/s with the Range the caller sent. */
  const proxy = async (request: Request, url: URL) => {
    const target = url.searchParams.get("u");
    if (!target || !target.startsWith(URLS.s3)) {
      return new Response("bad target", { status: 400 });
    }
    const range = request.headers.get("range");
    console.log(
      `[s3] ${range ?? "whole"} ${target.split("?")[0]!.split("/").pop()}`,
    );
    const upstream = await s3.fetch(target, {
      headers: range ? { range } : {},
    });
    const headers = new Headers(CORS);
    for (const name of ["content-type", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (!upstream.body) {
      return new Response(null, { status: upstream.status, headers });
    }
    const length = upstream.headers.get("content-length");
    if (length) headers.set("content-length", length);
    const piece = Math.max(65536, Math.floor(rate / 20));
    const reader = upstream.body.getReader();
    const throttled = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        for (let i = 0; i < value.length; i += piece) {
          controller.enqueue(value.subarray(i, i + piece));
          if (rate > 0) {
            await new Promise((r) => setTimeout(r, 1000 * piece / rate));
          }
        }
      },
      cancel: () => reader.cancel(),
    });
    return new Response(throttled, { status: upstream.status, headers });
  };

  const sliceSha = async (url: URL) => {
    const pack = packs[url.searchParams.get("pack") ?? "a"];
    const file = pack?.files.find((f) =>
      f.path.endsWith(url.searchParams.get("file") ?? "?")
    );
    const range = /^(\d+)-(\d+)$/.exec(url.searchParams.get("range") ?? "");
    if (!pack || !file || !range) return json({ code: "request.invalid" }, 400);
    const response = await s3.fetch(
      await s3.presign("GET", `/${BUCKET}/${file.path}`),
      { headers: { range: `bytes=${range[1]}-${range[2]}` } },
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    return json({ sha256: await sha256Hex(bytes), bytes: bytes.length });
  };

  const intent = async (request: Request, game: string) => {
    if (request.headers.get("authorization") !== "Bearer courier-token") {
      return json({ code: "auth.unauthenticated" }, 401);
    }
    const key = request.headers.get("idempotency-key");
    if (!key) return json({ code: "idempotency.key_missing" }, 400);
    const body = await request.text();
    const known = intents.get(key);
    if (known) {
      known.attempts++;
      console.log(
        `[intent] ${game} key=${key} repeat (attempt ${known.attempts})`,
      );
      return json(known.outcome);
    }
    const outcome = {
      requestId: key,
      accepted: true,
      receivedAt: new Date().toISOString(),
      streamSeq: ++streamSeq,
    };
    intents.set(key, { attempts: 1, outcome });
    console.log(`[intent] ${game} key=${key} applied ${body.slice(0, 80)}`);
    return json(outcome);
  };

  Deno.serve({
    port,
    cert: await Deno.readTextFile(TLS.cert),
    key: await Deno.readTextFile(TLS.key),
    onListen: () => console.log(`native checks on https://localhost:${port}`),
  }, async (request) => {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (url.pathname === "/pack-manifest") return await manifest(url);
    if (url.pathname === "/s3") return await proxy(request, url);
    if (url.pathname === "/__log") {
      console.log(`[page] ${(await request.text()).slice(0, 500)}`);
      return json({});
    }
    if (url.pathname === "/__slice-sha") return await sliceSha(url);
    if (url.pathname === "/__intents") {
      return json(
        [...intents].map(([key, v]) => ({ key, attempts: v.attempts })),
      );
    }
    if (url.pathname === "/__courier-config") {
      const text = await Deno.readTextFile(COURIER_CONFIG).catch(() => null);
      return text === null
        ? json({ code: "route.not_found" }, 404)
        : new Response(text, {
          headers: { ...CORS, "content-type": "application/json" },
        });
    }
    const match = /^\/v1\/games\/([A-Za-z0-9_-]+)\/courier\/intents$/.exec(
      url.pathname,
    );
    if (match && request.method === "POST") {
      return await intent(request, match[1]!);
    }
    return json({ code: "route.not_found" }, 404);
  });
}

const command = Deno.args[0];
if (command === "build") await build();
else if (command === "serve") await serve();
else {
  console.error("usage: native-check-server.ts build --basemap <file> | serve");
  Deno.exit(2);
}

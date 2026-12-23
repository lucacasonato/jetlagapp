// SPIKE S2 (throwaway). Static server with HTTP Range, standing in for the
// object store (presigned GETs) and for the dev web server.
//
//   deno run -A spikes/s2/server.ts --pack /tmp/s2/serve --web /tmp/s2/www \
//     [--port 8099] [--rate 40] [--corrupt <range start offset>]
//
// `--rate` throttles bodies to N MB/s so a download can be interrupted by hand.
// `GET /__stats` returns request counters; `POST /__log` prints the body (the
// page reports results here).
function flag(name: string, fallback?: string): string {
  const i = Deno.args.indexOf(`--${name}`);
  const v = i >= 0 ? Deno.args[i + 1] : fallback;
  if (v === undefined) throw new Error(`missing --${name}`);
  return v;
}
const args = {
  pack: flag("pack"),
  web: flag("web"),
  port: flag("port", "8099"),
  rate: flag("rate", "0"),
  corrupt: flag("corrupt", "-1"),
};
// Flips one byte of the response whose Range starts here (tamper test).
const corruptAt = Number(args.corrupt);
const packDir = args.pack;
const webDir = args.web;
const rate = Number(args.rate) * 1e6; // bytes per second, 0 = unlimited

const TYPES: Record<string, string> = {
  html: "text/html",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  png: "image/png",
  pbf: "application/x-protobuf",
  pmtiles: "application/octet-stream",
  fgb: "application/octet-stream",
};

let requests = 0;
let rangeRequests = 0;
let bytesSent = 0;

function parseRange(h: string, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(h);
  if (!m) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    if (m[2] === "") return null;
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return null;
  return [start, end];
}

function body(
  file: Deno.FsFile,
  length: number,
  corrupt = false,
): ReadableStream<Uint8Array> {
  let left = length;
  let first = corrupt;
  const piece = rate > 0 ? Math.max(65536, Math.floor(rate / 20)) : 1 << 20;
  return new ReadableStream({
    async pull(ctl) {
      if (left <= 0) {
        file.close();
        ctl.close();
        return;
      }
      const buf = new Uint8Array(Math.min(piece, left));
      const n = await file.read(buf);
      if (n === null) {
        file.close();
        ctl.close();
        return;
      }
      if (first) {
        buf[0] ^= 0xff;
        first = false;
      }
      left -= n;
      bytesSent += n;
      ctl.enqueue(buf.subarray(0, n));
      if (rate > 0) await new Promise((r) => setTimeout(r, (n / rate) * 1000));
    },
    cancel() {
      try {
        file.close();
      } catch { /* already closed */ }
    },
  });
}

Deno.serve({ port: Number(args.port), hostname: "0.0.0.0" }, async (req) => {
  const url = new URL(req.url);
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "range",
    "access-control-expose-headers":
      "content-range,content-length,accept-ranges",
  };
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (url.pathname === "/__stats") {
    return Response.json({ requests, rangeRequests, bytesSent }, {
      headers: cors,
    });
  }
  if (url.pathname === "/__log") {
    console.log("[page]", await req.text());
    return new Response("ok", { headers: cors });
  }
  requests++;
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") ||
    "index.html";
  if (rel.split("/").includes("..")) {
    return new Response("bad", { status: 400 });
  }
  const fromPack = rel.startsWith("maps/") || rel === "index.json";
  const path = fromPack ? `${packDir}/${rel}` : `${webDir}/${rel}`;
  let file: Deno.FsFile;
  let size: number;
  try {
    file = await Deno.open(path);
    size = (await file.stat()).size;
  } catch {
    return new Response("not found", { status: 404, headers: cors });
  }
  const ext = rel.slice(rel.lastIndexOf(".") + 1);
  const headers: Record<string, string> = {
    ...cors,
    "content-type": TYPES[ext] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "no-store",
  };
  const range = req.headers.get("range");
  if (range) {
    rangeRequests++;
    const r = parseRange(range, size);
    if (!r) {
      file.close();
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${size}` },
      });
    }
    const [start, end] = r;
    await file.seek(start, Deno.SeekMode.Start);
    const len = end - start + 1;
    console.log(`GET ${rel.slice(-40)} ${range}`);
    return new Response(
      req.method === "HEAD" ? null : body(file, len, start === corruptAt),
      {
        status: 206,
        headers: {
          ...headers,
          "content-range": `bytes ${start}-${end}/${size}`,
          "content-length": String(len),
        },
      },
    );
  }
  console.log(`GET ${rel.slice(-40)}`);
  return new Response(req.method === "HEAD" ? null : body(file, size), {
    headers: { ...headers, "content-length": String(size) },
  });
});

// Serves `build/` the way the Railway Website will (05 §17.2: "preview serves
// exactly what ships"): the same files, the SPA fallback and the headers from
// `_headers`. It also forwards the api paths to the local api, so the page and
// the api share an origin: the api has no CORS for browsers yet, and the web
// refresh cookie is SameSite=Strict.
//
//   node scripts/serve.ts
//
//   JETLAG_PORT_OFFSET   moves the port like the stack's (default 0: port 4173)
//   JETLAG_API_URL       the api to forward to (default https://localhost:8443,
//                        moved by the offset)
//   JETLAG_MAPS_DIR      the stack's blob directory. When set, `/_maps/<version>/manifest`
//                        and `/_maps/file/<key>` serve the published map files from it.
//                        This stands in for the map access of 05 §4.6.6 (not built yet).
//
// It serves https when `.local/tls` has the stack's certificate, because the
// api only accepts https origins for the refresh cookie.
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import {
  createServer as createHttp,
  type IncomingMessage,
  request as httpRequest,
  type Server,
} from "node:http";
import {
  createServer as createHttps,
  request as httpsRequest,
} from "node:https";
import type { Socket } from "node:net";
import { extname, join, normalize } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { headersFor, parseHeaders } from "../src/build/headers.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const root = here("../build/");
const tlsDir = here("../../../.local/tls/");

const offset = Number(process.env["JETLAG_PORT_OFFSET"] ?? 0);
const port = Number(process.env["PORT"] ?? 4173 + offset);
const target = new URL(
  process.env["JETLAG_API_URL"] ?? `https://localhost:${8443 + offset}`,
);
// The stack's own certificate authority, so the forward trusts the api.
const ca = existsSync(`${tlsDir}rootCA.pem`)
  ? readFileSync(`${tlsDir}rootCA.pem`)
  : undefined;

const mapsDir = process.env["JETLAG_MAPS_DIR"];

const API_PATHS = ["/v1/", "/healthz", "/readyz", "/internal/dev/"];
const isApi = (path: string) =>
  API_PATHS.some((prefix) => path === prefix || path.startsWith(prefix));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const rules = parseHeaders(await readFile(`${root}_headers`, "utf8"));

async function fileFor(path: string): Promise<string | undefined> {
  const clean = normalize(decodeURIComponent(path)).replace(
    /^(\.\.[/\\])+/,
    "",
  );
  const file = join(root, clean);
  if (!file.startsWith(root)) return undefined;
  try {
    if ((await stat(file)).isFile()) return file;
  } catch {
    // Falls through to the fallback below.
  }
  // The SPA fallback: a path that is not a file is a route, even with a dot in
  // it (`/auth/link/vch_abc.def`). Missing build assets stay a 404.
  return clean.startsWith("/_app/") ? undefined : join(root, "index.html");
}

function forward(
  request: IncomingMessage,
  response: import("node:http").ServerResponse,
): void {
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  const upstream = send({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    method: request.method,
    path: request.url,
    headers: request.headers,
    ...(ca === undefined ? {} : { ca }),
  }, (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
    answer.on("error", () => response.destroy());
  });
  // A page that navigates away drops its requests, and the api may drop a
  // reply half way. Neither stops the server.
  upstream.on("error", () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  });
  response.on("close", () => upstream.destroy());
  request.pipe(upstream);
}

function forwardUpgrade(
  request: IncomingMessage,
  socket: Socket,
  head: Buffer,
): void {
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  const upstream = send({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    method: request.method,
    path: request.url,
    headers: request.headers,
    ...(ca === undefined ? {} : { ca }),
  });
  upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
    const lines = [`HTTP/1.1 101 Switching Protocols`];
    for (const [name, value] of Object.entries(answer.headers)) {
      for (const item of [value].flat()) lines.push(`${name}: ${item}`);
    }
    socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstreamSocket.write(head);
    upstreamSocket.pipe(socket).pipe(upstreamSocket);
    upstreamSocket.on("error", () => socket.destroy());
    socket.on("error", () => upstreamSocket.destroy());
  });
  upstream.on("response", () => socket.destroy());
  upstream.on("error", () => socket.destroy());
  upstream.end();
}

/** The published map files of the stack, for local runs (see `JETLAG_MAPS_DIR`). */
async function serveMap(
  path: string,
  response: import("node:http").ServerResponse,
): Promise<void> {
  const notFound = (): void => void response.writeHead(404).end();
  if (mapsDir === undefined) return notFound();
  const manifest = /^\/_maps\/(mv_[A-Za-z0-9_-]+)\/manifest$/.exec(path);
  let file: string | undefined;
  if (manifest !== null) {
    const dir = join(mapsDir, "maps", "pm", manifest[1]!);
    const names = await readdir(dir).catch(() => [] as string[]);
    const found = names.find((name) => name.endsWith(".manifest.json"));
    file = found === undefined ? undefined : join(dir, found);
  } else if (path.startsWith("/_maps/file/")) {
    const key = normalize(
      decodeURIComponent(path.slice("/_maps/file/".length)),
    );
    if (key.startsWith("maps/") && !key.includes("..")) {
      file = join(mapsDir, key);
    }
  }
  if (file === undefined) return notFound();
  try {
    response.writeHead(200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
    }).end(await readFile(file));
  } catch {
    notFound();
  }
}

async function handle(
  request: IncomingMessage,
  response: import("node:http").ServerResponse,
): Promise<void> {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (isApi(path)) return forward(request, response);
  if (path.startsWith("/_maps/")) return serveMap(path, response);
  const file = await fileFor(path);
  if (file === undefined) {
    response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return;
  }
  const headers: Record<string, string> = {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
  };
  for (const [name, value] of headersFor(rules, path)) headers[name] = value;
  response.writeHead(200, headers).end(await readFile(file));
}

const tls = existsSync(`${tlsDir}cert.pem`) && existsSync(`${tlsDir}key.pem`)
  ? {
    cert: readFileSync(`${tlsDir}cert.pem`),
    key: readFileSync(`${tlsDir}key.pem`),
  }
  : undefined;
const server: Server = tls === undefined
  ? createHttp((request, response) => void handle(request, response))
  : createHttps(tls, (request, response) => void handle(request, response));
server.on("upgrade", (request, socket, head) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (isApi(path)) forwardUpgrade(request, socket as Socket, head);
  else socket.destroy();
});
server.listen(port, () => {
  console.log(
    `web: serving build/ on ${
      tls === undefined ? "http" : "https"
    }://localhost:${port}, api ${target.origin}`,
  );
});

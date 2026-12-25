// Stand-in for the location uplink of the API (05 §4.4, §8.2), for the device
// check of location sharing (NAT-04b). It answers `POST /v1/games/{id}/locations`
// as the real route does: the same request schema (`zLocUpload` of `@jetlag/api`),
// gzip bodies, a bearer token, and `{accepted, dropped, sharing}` back. It keeps
// every fix it received, in arrival order, so a driver can check order and cadence.
//
// Test controls (not part of the API):
//   GET  /__locations        every fix received, with batch and receipt time
//   POST /__mode             {sharing?: boolean, status?: number} for later uploads
//   POST /__reset            forgets fixes and resets the mode
//   GET  /__cmd?after=<n>    the next command for the check page, or null
//   POST /__cmd              queues a command for the check page
//   POST /__log              the check page reports its log lines here
//
//   deno run --allow-net --allow-read --allow-env location-check-server.ts [--port 8465]
//
// The shells send uploads to `https://<JETLAG_API_HOST>`: build them with the
// port of this server (see the NAT-04b section of apps/android/README.md).
import { zLocUpload } from "../../../packages/api/src/realtime.ts";
import { TLS } from "./config.ts";

export interface ReceivedFix {
  at: string;
  lat: number;
  lng: number;
  acc: number;
  src: string;
  batchSeq: number;
  /** Epoch milliseconds on this machine when the batch arrived. */
  receivedAtMs: number;
}

export interface Mode {
  sharing: boolean;
  /** When not 200, uploads fail with this status and keep nothing. */
  status: number;
}

export interface Command {
  id: number;
  kind: "start" | "update" | "stop";
  profile?: string;
  until?: string;
  token?: string;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });

async function inflate(request: Request): Promise<string> {
  const body = request.body;
  if (!body) return "";
  const encoding = request.headers.get("content-encoding");
  if (encoding === "gzip") {
    return await new Response(
      body.pipeThrough(new DecompressionStream("gzip")),
    ).text();
  }
  return await new Response(body).text();
}

export interface CheckServer {
  fixes: ReceivedFix[];
  batches: { seq: number; size: number; receivedAtMs: number }[];
  mode: Mode;
  commands: Command[];
  /** Tokens seen on uploads, to see that the one the page started with is used. */
  tokens: Set<string>;
  /** What the check page reported through `/__log`. */
  log: string[];
  stop(): Promise<void>;
}

export async function serve(port: number): Promise<CheckServer> {
  const state: CheckServer = {
    fixes: [],
    batches: [],
    mode: { sharing: true, status: 200 },
    commands: [],
    tokens: new Set(),
    log: [],
    stop: () => Promise.resolve(),
  };
  const server = Deno.serve({
    port,
    cert: await Deno.readTextFile(TLS.cert),
    key: await Deno.readTextFile(TLS.key),
    onListen: () => {},
  }, async (request) => {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const upload = /^\/v1\/games\/([A-Za-z0-9_-]+)\/locations$/.exec(
      url.pathname,
    );
    if (upload && request.method === "POST") {
      const auth = request.headers.get("authorization") ?? "";
      if (!auth.startsWith("Bearer ")) {
        return json({ code: "auth.unauthenticated" }, 401);
      }
      state.tokens.add(auth.slice(7));
      if (state.mode.status !== 200) {
        return json({ code: "server.unavailable" }, state.mode.status);
      }
      let parsed;
      try {
        parsed = zLocUpload.safeParse({
          ...JSON.parse(await inflate(request)),
          gameId: upload[1],
        });
      } catch {
        return json({ code: "request.invalid" }, 400);
      }
      if (!parsed.success) return json({ code: "request.invalid" }, 422);
      const receivedAtMs = Date.now();
      state.batches.push({
        seq: parsed.data.batchSeq,
        size: parsed.data.fixes.length,
        receivedAtMs,
      });
      for (const f of parsed.data.fixes) {
        state.fixes.push({
          at: f.at,
          lat: f.lat,
          lng: f.lng,
          acc: f.acc,
          src: f.src,
          batchSeq: parsed.data.batchSeq,
          receivedAtMs,
        });
      }
      return json({
        accepted: parsed.data.fixes.length,
        dropped: 0,
        sharing: state.mode.sharing,
      });
    }
    switch (url.pathname) {
      case "/__locations":
        return json({ fixes: state.fixes, batches: state.batches });
      case "/__mode":
        Object.assign(state.mode, await request.json());
        return json(state.mode);
      case "/__reset":
        state.fixes.length = 0;
        state.batches.length = 0;
        state.mode = { sharing: true, status: 200 };
        return json({});
      case "/__cmd": {
        if (request.method === "POST") {
          const command = {
            ...(await request.json()),
            id: state.commands.length + 1,
          } as Command;
          state.commands.push(command);
          return json(command);
        }
        const after = Number(url.searchParams.get("after") ?? 0);
        return json(state.commands.find((c) => c.id > after) ?? null);
      }
      case "/__log": {
        const line = (await request.text()).slice(0, 500);
        state.log.push(line);
        console.log(`[page] ${line}`);
        return json({});
      }
    }
    return json({ code: "route.not_found" }, 404);
  });
  state.stop = async () => {
    await server.shutdown();
  };
  return state;
}

if (import.meta.main) {
  const i = Deno.args.indexOf("--port");
  const port = i >= 0 ? Number(Deno.args[i + 1]) : 8465;
  await serve(port);
  console.log(`location check server on https://localhost:${port}`);
}

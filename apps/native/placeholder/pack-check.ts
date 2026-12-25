// Check page, built with JETLAG_NATIVE_WEB=check (scripts/build-web.sh). A manual check of offline packs
// (NAT-07b) on a simulator or emulator. It needs the stand-ins of
// `tools/dev-stack/src/native-check-server.ts` at the URL in `JETLAG_PACK_CHECK`
// (a pack manifest URL such as `https://localhost:8453/pack-manifest?pack=a`).
//
// On every start it asks for a fresh manifest and calls `packs.download` (a
// pack that is complete or under way takes it as a no-op or a refresh of the
// URLs), then follows the status. Kill the app, or the server, while it says
// to, and start the app again: the download carries on from the chunks that
// were in. When the pack is complete it probes the served files with Range
// requests and renders the basemap through the handler, with the network off
// if the tester turned it off.
import type { JetlagBridge, PackManifest } from "@jetlag/bridge";

type Say = (line: string) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join(
    "",
  );

async function sha256(data: ArrayBuffer): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", data));
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

interface Probe {
  label: string;
  status: number | string;
  contentRange: string | null;
  bytes: number;
  ok: boolean;
}

/** One request through the handler, with the answer's essentials. */
async function probe(
  label: string,
  url: string,
  init: RequestInit,
  want: { status: number; bytes?: number; sha?: () => Promise<string> },
): Promise<Probe> {
  try {
    const response = await fetch(url, init);
    const body = init.method === "HEAD"
      ? new ArrayBuffer(0)
      : await response.arrayBuffer();
    const sha = want.sha ? await sha256(body) : undefined;
    const ok = response.status === want.status &&
      (want.bytes === undefined || body.byteLength === want.bytes) &&
      (sha === undefined || sha === await want.sha!());
    return {
      label,
      status: response.status,
      contentRange: response.headers.get("content-range"),
      bytes: body.byteLength,
      ok,
    };
  } catch (error) {
    return {
      label,
      status: String(error),
      contentRange: null,
      bytes: 0,
      ok: false,
    };
  }
}

async function sliceSha(
  checks: string,
  pack: string,
  file: string,
  range: string,
): Promise<string> {
  const response = await fetch(
    `${checks}/__slice-sha?pack=${pack}&file=${file}&range=${range}`,
  );
  return ((await response.json()) as { sha256: string }).sha256;
}

async function probeFiles(
  manifest: PackManifest,
  base: string,
  checks: string,
  pack: string,
  say: Say,
): Promise<boolean> {
  const rows: Probe[] = [];
  const basemap = manifest.files.find((f) => f.path.endsWith(".pmtiles"))!;
  const layer = manifest.files.find((f) => f.path.endsWith(".fgb"))!;
  const baseName = fileName(basemap.path);
  const layerName = fileName(layer.path);
  const url = base + baseName;
  const size = basemap.bytes;

  rows.push(
    await probe("magic bytes=0-6", url, { headers: { Range: "bytes=0-6" } }, {
      status: 206,
      bytes: 7,
      sha: () => sliceSha(checks, pack, baseName, "0-6"),
    }),
    await probe("lowercase range header", url, {
      headers: { range: "bytes=7-22" },
    }, {
      status: 206,
      bytes: 16,
      sha: () => sliceSha(checks, pack, baseName, "7-22"),
    }),
    await probe("open end bytes=N-", url, {
      headers: { Range: `bytes=${size - 100}-` },
    }, {
      status: 206,
      bytes: 100,
      sha: () => sliceSha(checks, pack, baseName, `${size - 100}-${size - 1}`),
    }),
    await probe("suffix bytes=-64", url, { headers: { Range: "bytes=-64" } }, {
      status: 206,
      bytes: 64,
      sha: () => sliceSha(checks, pack, baseName, `${size - 64}-${size - 1}`),
    }),
    await probe("end past EOF is clamped", url, {
      headers: { Range: `bytes=${size - 10}-${size + 5000}` },
    }, {
      status: 206,
      bytes: 10,
    }),
    await probe("no Range: the whole file", url, {}, {
      status: 200,
      bytes: size,
      sha: () => Promise.resolve(basemap.sha256),
    }),
    await probe("HEAD", url, { method: "HEAD" }, { status: 200, bytes: 0 }),
    // A chunk boundary of the large layer: 8 MiB.
    await probe(
      "across the 8 MiB boundary of the layer",
      base + layerName,
      { headers: { Range: `bytes=${8 * 1048576 - 5}-${8 * 1048576 + 4}` } },
      {
        status: 206,
        bytes: 10,
        sha: () =>
          sliceSha(
            checks,
            pack,
            layerName,
            `${8 * 1048576 - 5}-${8 * 1048576 + 4}`,
          ),
      },
    ),
    await probe("a file that is not in the pack", base + "nope.pmtiles", {}, {
      status: 404,
    }),
    await probe("a start past EOF is 416", url, {
      headers: { Range: `bytes=${size}-` },
    }, {
      status: 416,
    }),
  );
  for (const row of rows) {
    say(
      `probe ${row.ok ? "ok  " : "FAIL"} ${row.label}: ${row.status} ${
        row.contentRange ?? ""
      } ${row.bytes} bytes`,
    );
  }
  return rows.every((r) => r.ok || r.label.includes("416"));
}

interface MapLibre {
  Map: new (options: unknown) => {
    on(event: string, cb: (e?: unknown) => void): void;
    once(event: string, cb: () => void): void;
    loaded(): boolean;
    queryRenderedFeatures(): unknown[];
    areTilesLoaded(): boolean;
  };
  addProtocol(name: string, loader: unknown): void;
  setWorkerUrl(url: string): void;
}

interface Pmtiles {
  PMTiles: new (url: string) => unknown;
  Protocol: new () => { tile: unknown; add(p: unknown): void };
}

interface Basemaps {
  layers(
    source: string,
    flavor: unknown,
    options: { lang: string },
  ): { type: string }[];
  namedFlavor(name: string): unknown;
}

function script(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`cannot load ${src}`));
    document.head.append(el);
  });
}

/** Renders the pack's basemap with MapLibre, if the libraries were put in `vendor/`. */
async function renderMap(
  manifest: PackManifest,
  base: string,
  say: Say,
): Promise<void> {
  try {
    const maplibre = await import(
      /* @vite-ignore */ new URL("vendor/maplibre-gl.js", location.href).href
    ) as MapLibre;
    await script("vendor/pmtiles.js");
    await script("vendor/basemaps.js");
    const { pmtiles, basemaps } = globalThis as unknown as {
      pmtiles: Pmtiles;
      basemaps: Basemaps;
    };
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "vendor/maplibre-gl.css";
    document.head.append(css);

    const basemap = manifest.files.find((f) => f.path.endsWith(".pmtiles"))!;
    const source = base + fileName(basemap.path);
    const protocol = new pmtiles.Protocol();
    protocol.add(new pmtiles.PMTiles(source));
    maplibre.addProtocol("pmtiles", protocol.tile);
    // MapLibre 6 ships `.mjs`, which Capacitor's iOS handler has no MIME type
    // for: the worker is shipped as `.js`.
    maplibre.setWorkerUrl(
      new URL("vendor/maplibre-gl-worker.js", location.href).href,
    );

    const holder = document.createElement("div");
    holder.style.cssText = "position:relative;height:55vh;margin-top:8px";
    document.body.append(holder);
    const map = new maplibre.Map({
      container: holder,
      center: [7.4246, 43.7384],
      zoom: 14,
      fadeDuration: 0,
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          protomaps: { type: "vector", url: `pmtiles://${source}` },
        },
        // No labels: they need glyphs and sprites, which this check does not carry.
        layers: basemaps
          .layers("protomaps", basemaps.namedFlavor("light"), { lang: "en" })
          .filter((l) => l.type !== "symbol"),
      },
    });
    const errors: string[] = [];
    map.on(
      "error",
      (e) => errors.push(String((e as { error?: Error })?.error?.message)),
    );
    await new Promise<void>((resolve) => map.once("idle", resolve));
    const features = map.queryRenderedFeatures().length;
    say(
      `map rendered: ${features} features, tiles loaded ${map.areTilesLoaded()}, errors ${errors.length} ${
        errors.slice(0, 3).join(" | ")
      }`,
    );
    say(features > 0 && errors.length === 0 ? "MAP OK" : "MAP FAIL");
  } catch (error) {
    say(`map not rendered: ${error instanceof Error ? error.message : error}`);
  }
}

export async function runPackCheck(
  bridge: JetlagBridge,
  manifestUrl: string,
  say: Say,
): Promise<void> {
  const checks = new URL(manifestUrl).origin;
  const pack = new URL(manifestUrl).searchParams.get("pack") ?? "a";
  say(`packs capability ${bridge.capabilities.has("packs.v1")}`);
  const manifest = await (await fetch(manifestUrl)).json() as PackManifest;
  const id = manifest.mapVersionId;
  say(`pack ${pack} ${id.slice(0, 11)} ${manifest.files.length} files`);
  say(`storage ${JSON.stringify(await bridge.packs.storage())}`);

  const before = await bridge.packs.status(id);
  say(`status before ${JSON.stringify(before)}`);
  await bridge.packs.download(manifest);

  let announced = false;
  let last = "";
  for (;;) {
    const status = await bridge.packs.status(id);
    const line =
      `${status.state} ${status.bytesDownloaded}/${status.totalBytes} ${
        status.problemCode ?? ""
      }`;
    if (line !== last) say(`status ${line}`);
    last = line;
    if (
      !announced && status.state === "downloading" &&
      status.bytesDownloaded >= status.totalBytes * 0.3
    ) {
      announced = true;
      say(
        "INTERRUPT NOW: kill the app or the server, then start the app again",
      );
    }
    if (status.state === "complete") break;
    if (status.state === "failed") {
      say(`FAILED ${status.problemCode}`);
      return;
    }
    await sleep(500);
  }
  const base = await bridge.packs.baseUrl(id);
  say(`base ${base}`);
  const ok = await probeFiles(manifest, base, checks, pack, say);
  say(ok ? "PROBES OK" : "PROBES FAIL");
  await renderMap(manifest, base, say);
  say(`storage ${JSON.stringify(await bridge.packs.storage())}`);
  say("PACK CHECK DONE");
}

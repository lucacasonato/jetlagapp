// SPIKE S2 (throwaway). Test page: downloads the pack (native plugin in the
// shells, OPFS on the web), then pans and zooms a MapLibre map on it and
// reports the frame rate. Results go to the console (`[s2] ...`) and to the
// server's /__log.
import * as maplibregl from "./maplibre-gl.js";
import * as opfs from "./opfs.js";

const params = new URLSearchParams(location.search);
const cap = globalThis.Capacitor;
const native = cap?.isNativePlatform?.() === true;
const plugin = native ? cap.registerPlugin("PackSpike") : null;
// Native shells reach the dev server on localhost (adb reverse on Android).
const base = params.get("base") ??
  (native ? "http://localhost:8099" : location.origin);
const platform = native ? cap.getPlatform() : "web";

const out = document.getElementById("log");
function log(msg) {
  const line = `[s2] ${msg}`;
  console.log(line);
  out.textContent = `${msg}\n${out.textContent}`.slice(0, 4000);
  fetch(`${base}/__log`, { method: "POST", body: `${platform} ${msg}` })
    .catch(() => {});
}

async function sha256Hex(buf) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function loadPack() {
  try {
    const index = await (await fetch(`${base}/index.json`)).json();
    const bytes = await (await fetch(`${base}/${index.packManifest}`))
      .arrayBuffer();
    if (await sha256Hex(bytes) !== index.sha256) {
      throw new Error("pack manifest hash mismatch");
    }
    const text = new TextDecoder().decode(bytes);
    try {
      localStorage.setItem("s2.pack", text);
    } catch { /* storage unavailable */ }
    return JSON.parse(text);
  } catch (e) {
    // Offline: the manifest fetched when the pack was downloaded.
    const cached = localStorage.getItem("s2.pack");
    if (!cached) throw e;
    log("server unreachable, using the stored pack manifest");
    return JSON.parse(cached);
  }
}

const backend = native
  ? {
    status: (id) => plugin.status({ mapVersionId: id }),
    remove: (id) => plugin.remove({ mapVersionId: id }),
    download: (pack, onProgress, opts) => {
      plugin.addListener("progress", onProgress);
      return plugin.download({
        baseUrl: base,
        manifest: JSON.stringify(pack),
        ...opts,
      });
    },
  }
  : {
    status: (id) => opfs.status(id),
    remove: (id) => opfs.remove(id),
    download: (pack, onProgress, opts) =>
      opfs.download(base, pack, onProgress, opts),
  };

let lastShown = 0;
function onProgress(p) {
  const now = performance.now();
  if (now - lastShown < 500) return;
  lastShown = now;
  const pct = ((p.bytesDone / p.bytesTotal) * 100).toFixed(1);
  document.getElementById("status").textContent = `download ${pct}% ${
    (p.bytesDone / 1e6).toFixed(0)
  }/${(p.bytesTotal / 1e6).toFixed(0)} MB`;
}

async function ensurePack(pack) {
  const st = await backend.status(pack.mapVersionId);
  log(`pack status: ${st.state}`);
  if (st.state === "complete") return;
  const stopAfterChunks = Number(params.get("stopAfterChunks") ?? 0);
  try {
    const r = await backend.download(pack, onProgress, {
      stopAfterChunks,
    });
    log(`download done: ${JSON.stringify(r)}`);
  } catch (e) {
    log(`download stopped: ${e.message ?? e}`);
    throw e;
  }
}

/** Range conformance of the native handler, on the basemap file. */
async function probeRanges(pack) {
  const file = pack.files.find((f) => f.role === "basemap");
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  const url = `${location.origin}/_packs/${pack.mapVersionId}/${name}`;
  const size = file.bytes;
  const cases = [
    ["a-b", "bytes=0-15", "GET"],
    ["mid a-b", "bytes=100000000-100000015", "GET"],
    ["mid a-b 64k", "bytes=200000000-200065535", "GET"],
    ["mid again", "bytes=100000000-100000015", "GET"],
    ["a- (tail)", `bytes=${size - 100}-`, "GET"],
    ["suffix -n", "bytes=-16", "GET"],
    ["past EOF end", `bytes=${size - 10}-${size + 999}`, "GET"],
    ["start past EOF", `bytes=${size + 5}-`, "GET"],
    ["HEAD with range", "bytes=0-15", "HEAD"],
  ];
  const rows = [];
  for (const [label, range, method] of cases) {
    try {
      const r = await fetch(url, { method, headers: { Range: range } });
      const body = method === "HEAD" ? 0 : (await r.arrayBuffer()).byteLength;
      rows.push({
        label,
        status: r.status,
        contentRange: r.headers.get("content-range"),
        len: r.headers.get("content-length"),
        body,
        cache: r.headers.get("cache-control"),
      });
    } catch (e) {
      rows.push({ label, error: String(e) });
    }
  }
  const first = await fetch(url, { headers: { Range: "bytes=0-6" } });
  const magic = new TextDecoder().decode(await first.arrayBuffer());
  log(`range probe magic=${magic} ${JSON.stringify(rows)}`);
}

async function buildStyle(pack) {
  const pmtiles = globalThis.pmtiles;
  const basemaps = globalThis.basemaps;
  const file = pack.files.find((f) => f.role === "basemap");
  let source;
  if (native) {
    // The shell serves the pack at <origin>/_packs/<mapVersionId>/ with Range.
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    source = `${location.origin}/_packs/${pack.mapVersionId}/${name}`;
  } else {
    source = await opfs.pmtilesSource(pack.mapVersionId, file);
  }
  const p = new pmtiles.PMTiles(source);
  const protocol = new pmtiles.Protocol();
  protocol.add(p);
  maplibregl.addProtocol("pmtiles", protocol.tile);
  const key = native ? source : source.getKey();
  const app = new URL(".", location.href).href;
  return {
    version: 8,
    glyphs: `${app}assets/fonts/{fontstack}/{range}.pbf`,
    sprite: `${app}assets/sprites/light`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${key}`,
        attribution: "OpenStreetMap",
      },
    },
    layers: basemaps.layers("protomaps", basemaps.namedFlavor("light"), {
      lang: "en",
    }),
  };
}

const raf = () => new Promise((r) => requestAnimationFrame(r));

/** Runs `step(t, dt)` every frame for `ms`, returns the frame intervals. */
async function frames(ms, step) {
  const deltas = [];
  let prev = await raf();
  const t0 = prev;
  for (;;) {
    const now = await raf();
    deltas.push(now - prev);
    prev = now;
    if (now - t0 >= ms) break;
    step(now - t0, now - prev);
  }
  return deltas;
}

function summarize(deltas) {
  const sorted = [...deltas].sort((a, b) => a - b);
  const total = deltas.reduce((a, b) => a + b, 0);
  const pick = (q) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    frames: deltas.length,
    fps: +(deltas.length / (total / 1000)).toFixed(1),
    p50ms: +pick(0.5).toFixed(1),
    p95ms: +pick(0.95).toFixed(1),
    p99ms: +pick(0.99).toFixed(1),
    maxMs: +sorted[sorted.length - 1].toFixed(1),
    over33ms: deltas.filter((d) => d > 33.4).length,
  };
}

async function idle(map) {
  if (map.loaded() && !map.isMoving()) return;
  await new Promise((r) => map.once("idle", r));
}

async function bench(pack) {
  // The display's own rate: requestAnimationFrame with nothing to draw.
  const baseline = summarize(await frames(2000, () => {}));
  log(`baseline rAF ${baseline.fps} fps`);
  const serverReachable = await fetch(`${base}/__stats`).then(
    () => true,
    () => false,
  );
  log(`server reachable: ${serverReachable}`);
  maplibregl.setWorkerUrl(new URL("maplibre-gl-worker.js", location.href).href);
  const style = await buildStyle(pack);
  const errors = { tile: 0, other: 0 };
  const map = new maplibregl.Map({
    container: "map",
    style,
    center: [8.54, 47.37],
    zoom: 10,
    fadeDuration: 0,
    attributionControl: false,
  });
  map.on("error", (e) => {
    const m = String(e.error?.message ?? e.error);
    if (/glyph|font|\.pbf|sprite/i.test(m)) return;
    if (/tile|pmtiles|range/i.test(m)) errors.tile++;
    else errors.other++;
    if (errors.tile + errors.other < 6) log(`map error: ${m}`);
  });
  const t0 = performance.now();
  await new Promise((r) => map.once("load", r));
  await idle(map);
  const firstRenderMs = Math.round(performance.now() - t0);
  log(`first render ${firstRenderMs} ms`);
  const results = {
    platform,
    source: native ? "scheme handler" : "opfs",
    ua: navigator.userAgent,
    dpr: devicePixelRatio,
    viewport: [innerWidth, innerHeight],
    firstRenderMs,
    baselineFps: baseline.fps,
    serverReachable,
  };

  // Pan: constant speed east-west over Zurich at z12, then south at z13.
  map.jumpTo({ center: [8.54, 47.37], zoom: 12 });
  await idle(map);
  results.pan = summarize(
    await frames(10000, (t) => {
      const lng = 8.3 + 0.5 * (0.5 - 0.5 * Math.cos(t / 10000 * Math.PI * 2));
      map.jumpTo({ center: [lng, 47.37 + 0.05 * Math.sin(t / 1500)] });
    }),
  );
  log(`pan ${JSON.stringify(results.pan)}`);

  // Zoom: sweep z6 to z14 and back over a fixed point (cold tiles at depth).
  map.jumpTo({ center: [7.45, 46.95], zoom: 6 });
  await idle(map);
  results.zoom = summarize(
    await frames(12000, (t) => {
      const k = 0.5 - 0.5 * Math.cos(t / 12000 * Math.PI * 2);
      map.jumpTo({ zoom: 6 + 8 * k });
    }),
  );
  log(`zoom ${JSON.stringify(results.zoom)}`);

  // Fly between cities (what a player does between hiding zones).
  const cities = [[6.14, 46.2], [7.59, 47.56], [9.37, 47.42], [8.3, 47.05], [
    9.02,
    46.0,
  ]];
  const fly = [];
  for (const c of cities) {
    let moving = true;
    map.once("moveend", () => moving = false);
    map.flyTo({ center: c, zoom: 11, speed: 1.2, essential: true });
    let prev = performance.now();
    while (moving) {
      const now = await raf();
      fly.push(now - prev);
      prev = now;
    }
  }
  results.fly = summarize(fly);
  log(`fly ${JSON.stringify(results.fly)}`);

  await idle(map);
  results.errors = errors;
  const st = await fetch(`${base}/__stats`).then((r) => r.json()).catch(() =>
    null
  );
  results.serverStats = st;
  log(`RESULT ${JSON.stringify(results)}`);
  document.getElementById("status").textContent =
    `pan ${results.pan.fps} zoom ${results.zoom.fps} fly ${results.fly.fps} fps`;
  return map;
}

document.getElementById("remove").onclick = async () => {
  const pack = await loadPack();
  await backend.remove(pack.mapVersionId);
  log("removed");
};
document.getElementById("run").onclick = () =>
  main().catch((e) => log(`error ${e.message ?? e}`));

async function main() {
  if (params.get("remove") === "1") {
    await backend.remove((await loadPack()).mapVersionId);
    log("removed");
  }
  const pack = await loadPack();
  log(`pack ${pack.mapVersionId.slice(0, 12)} ${pack.sizes.totalBytes} bytes`);
  await ensurePack(pack);
  if (native) await probeRanges(pack);
  if (params.get("bench") === "0") return;
  await bench(pack);
}

main().catch((e) => log(`error ${e.message ?? e}`));

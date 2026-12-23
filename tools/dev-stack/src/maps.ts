import { createHash } from "node:crypto";
import { TLS, URLS } from "./config.ts";
import { ok, S3 } from "./s3.ts";

/** Monaco: the smallest Geofabrik region with a railway station. */
const DEFAULTS = {
  region: "europe/monaco",
  bbox: "7.409,43.724,7.440,43.752",
  tz: "Europe/Monaco",
};

/** Latest Protomaps build that exists (they are daily). */
async function latestBasemapBuild(): Promise<string> {
  let day = Temporal.Now.plainDateISO("UTC");
  for (let i = 0; i < 14; i++, day = day.subtract({ days: 1 })) {
    const build = day.toString().replaceAll("-", "");
    const response = await fetch(
      `https://build.protomaps.com/${build}.pmtiles`,
      {
        method: "HEAD",
      },
    );
    await response.body?.cancel();
    if (response.ok) return build;
  }
  throw new Error("no Protomaps build found in the last 14 days");
}

interface BuildStatus {
  buildId: string;
  state: "running" | "succeeded" | "failed" | "lost";
  result?: {
    mapVersionId: string;
    manifestPath: string;
    cached: boolean;
    gameDataBytes: number;
    basemapBytes: number;
    pack?: { path: string; sha256: string; totalBytes: number };
    delta?: { path: string; sha256: string; from: string };
  };
  events: { seq: number; type: string; [key: string]: unknown }[];
}

function describe(e: BuildStatus["events"][number]): string {
  const detail = (key: string) => (e[key] === undefined ? "" : ` ${e[key]}`);
  switch (e.type) {
    case "step.started":
      return `start  ${e.step} (${e.index}/${e.count})`;
    case "step.progress":
      return `       ${e.step}: ${e.code}${detail("bytes")}${detail("count")}`;
    case "step.finished":
      return `done   ${e.step}${e.cached ? " (cached)" : ""} ${e.duration}`;
    case "job.failed":
      return `FAILED ${e.step}: ${e.code} (log ${e.logId})`;
    default:
      return e.type;
  }
}

/** Fetches `/{path}` from the local S3 and checks its SHA-256. */
async function getVerified(
  s3: S3,
  path: string,
  sha256: string,
): Promise<Uint8Array> {
  const response = await ok(await s3.signed("GET", `/${path}`), path);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
    throw new Error(`${path}: stored bytes don't match their hash`);
  }
  return bytes;
}

/**
 * `pnpm dev:maps`: asks the running api (`pnpm dev:stack --pipeline`) to
 * build a map, follows the progress and checks the artifacts in the local S3.
 */
export async function maps(args: Record<string, string>): Promise<void> {
  const s3 = new S3({
    endpoint: URLS.s3,
    caCert: await Deno.readTextFile(TLS.ca),
  });
  try {
    const bbox = (args.bbox ?? DEFAULTS.bbox).split(",").map(Number);
    if (bbox.length !== 4 || bbox.some(Number.isNaN)) {
      throw new Error("--bbox needs minLon,minLat,maxLon,maxLat");
    }
    const inputs = {
      region: args.region ?? DEFAULTS.region,
      border: { bbox },
      primaryTimeZone: args.tz ?? DEFAULTS.tz,
      basemapBuild: args["basemap-build"] ?? await latestBasemapBuild(),
      transit: {
        ...(args.modes === undefined ? {} : { modes: args.modes.split(",") }),
        feeds: (args.feeds ?? "").split(",").filter((id) => id !== "").map((
          id,
        ) =>
          id.startsWith("mdb:")
            ? { catalog: "mdb", feedId: id.slice(4) }
            : { catalog: "transitous", feedId: id }
        ),
        osm: { enabled: args["no-osm"] === undefined },
      },
    };
    console.log(
      `building ${inputs.region} with basemap build ${inputs.basemapBuild}`,
    );

    const started = await s3.fetch(`${URLS.api}/internal/map-builds`, {
      method: "POST",
      body: JSON.stringify({ inputs, previousVersion: args.previous }),
    }).catch(() => {
      throw new Error(
        `api not reachable at ${URLS.api}. Run pnpm dev:stack --pipeline`,
      );
    });
    if (started.status === 404) {
      throw new Error(
        "the api has no map builds. Run pnpm dev:stack --pipeline",
      );
    }
    await ok(started, "start build");
    const { buildId } = await started.json() as { buildId: string };

    let seen = 0;
    let status: BuildStatus;
    while (true) {
      const response = await ok(
        await s3.fetch(
          `${URLS.api}/internal/map-builds/${buildId}?after=${seen}`,
        ),
        "build status",
      );
      status = await response.json() as BuildStatus;
      for (const event of status.events) {
        console.log(`  ${String(event.seq).padStart(3)}  ${describe(event)}`);
        seen = event.seq;
      }
      if (status.state !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (status.state !== "succeeded" || !status.result) {
      throw new Error(`build ${status.state}`);
    }

    // Read the manifest back from S3 and check every file it lists.
    const { manifestPath, mapVersionId, cached } = status.result;
    const manifestResponse = await ok(
      await s3.signed("GET", `/${manifestPath}`),
      "manifest",
    );
    const manifest = await manifestResponse.json() as {
      files: {
        id: string;
        status: string;
        path?: string;
        sha256?: string;
        bytes?: number;
      }[];
    };
    console.log(`\nversion ${mapVersionId}${cached ? " (reused)" : ""}`);
    for (const file of manifest.files) {
      if (file.status !== "present") continue;
      const response = await ok(
        await s3.signed("GET", `/${file.path}`),
        file.id,
      );
      const bytes = new Uint8Array(await response.arrayBuffer());
      const sha = createHash("sha256").update(bytes).digest("hex");
      if (sha !== file.sha256 || bytes.length !== file.bytes) {
        throw new Error(`${file.id}: stored bytes don't match the manifest`);
      }
      console.log(
        `  ${file.id.padEnd(8)} ${
          String(bytes.length).padStart(10)
        } bytes  ${file.path}`,
      );
    }
    console.log(`  manifest ${manifestPath}`);

    // The pack lists every file again, with the size estimate.
    const { pack, delta } = status.result;
    if (!pack) throw new Error("the build has no pack");
    const packManifest = JSON.parse(
      new TextDecoder().decode(await getVerified(s3, pack.path, pack.sha256)),
    ) as {
      sizes: {
        gameDataBytes: number;
        basemapBytes: number;
        totalBytes: number;
      };
      files: { id: string; path: string; sha256: string; bytes: number }[];
    };
    for (const file of packManifest.files) {
      const bytes = await getVerified(s3, file.path, file.sha256);
      if (bytes.length !== file.bytes) {
        throw new Error(`${file.id}: pack size doesn't match the stored file`);
      }
    }
    const { sizes } = packManifest;
    console.log(
      `  pack     ${packManifest.files.length} files, game data ${sizes.gameDataBytes} bytes, basemap ${sizes.basemapBytes} bytes, total ${sizes.totalBytes} bytes\n           ${pack.path}`,
    );
    if (args.previous && !delta) {
      console.log("  no delta: the previous version has no pack");
    }
    if (delta) {
      const parsed = JSON.parse(
        new TextDecoder().decode(
          await getVerified(s3, delta.path, delta.sha256),
        ),
      ) as {
        download: { id: string }[];
        reuse: { id: string }[];
        sizes: { downloadBytes: number; fullBytes: number };
      };
      const ids = (list: { id: string }[]) =>
        list.map((f) => f.id).join(", ") || "nothing";
      console.log(
        `  delta    from ${delta.from}: download ${
          ids(parsed.download)
        } (${parsed.sizes.downloadBytes} of ${parsed.sizes.fullBytes} bytes), reuse ${
          ids(parsed.reuse)
        }\n           ${delta.path}`,
      );
    }
    console.log("ok");
  } finally {
    s3.close();
  }
}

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
    };
    console.log(
      `building ${inputs.region} with basemap build ${inputs.basemapBuild}`,
    );

    const started = await s3.fetch(`${URLS.api}/internal/map-builds`, {
      method: "POST",
      body: JSON.stringify({ inputs }),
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
    console.log(`  manifest ${manifestPath}\nok`);
  } finally {
    s3.close();
  }
}

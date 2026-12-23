// SPIKE S6 (throwaway). Stand-in for `GET /v1/app/bundle` of the real API
// (05 §1.5): reads the channel and bundle metadata from the bucket, filters by
// native compatibility and rollout, and answers with a presigned download URL
// or 204.
//
//   deno run -A spikes/s6/manifest.ts
import { createHash } from "node:crypto";
import {
  BUCKET,
  type BundleMeta,
  type Channel,
  DIR,
  MANIFEST_PORT,
  openS3,
  readJson,
} from "./lib.ts";

const s3 = openS3();

function inRollout(device: string, bundleId: string, percent: number) {
  const hash = createHash("sha256").update(`${device}:${bundleId}`).digest();
  return hash.readUInt32BE(0) % 100 < percent;
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (url.pathname !== "/v1/app/bundle") {
    return new Response("not found", { status: 404, headers: cors });
  }

  const q = url.searchParams;
  const [bridgeMajor, bridgeMinor] = (q.get("bridge") ?? "0.0").split(".")
    .map(Number);
  const nativeBuild = Number(q.get("native") ?? "0");
  const device = q.get("device") ?? "";
  const exclude = new Set((q.get("exclude") ?? "").split(",").filter(Boolean));
  console.log(
    `GET ${url.search} (bridge ${bridgeMajor}.${bridgeMinor}, build ${nativeBuild})`,
  );

  const channel = await readJson<Channel>(
    s3,
    `channels/${q.get("channel") ?? "production"}.json`,
  );
  // Newest first: offer the first bundle this shell can run.
  for (const entry of channel?.bundles ?? []) {
    const meta = await readJson<BundleMeta>(
      s3,
      `bundles/${entry.bundleId}/meta.json`,
    );
    if (!meta) continue;
    const need = meta.requiresNative;
    const why = exclude.has(meta.bundleId)
      ? "excluded by device (rolled back before)"
      : need.bridgeMajor !== bridgeMajor
      ? `needs bridge major ${need.bridgeMajor}`
      : bridgeMinor < need.minBridgeMinor
      ? `needs bridge minor >= ${need.minBridgeMinor}`
      : nativeBuild < need.minBuild
      ? `needs build >= ${need.minBuild}`
      : !inRollout(device, meta.bundleId, entry.rolloutPercent)
      ? "device outside rollout"
      : null;
    if (why) {
      console.log(`  skip ${meta.bundleId}: ${why}`);
      continue;
    }
    console.log(`  offer ${meta.bundleId}`);
    const downloadUrl = await s3.presign(
      "GET",
      `/${BUCKET}/bundles/${meta.bundleId}/bundle.zip`,
    );
    return Response.json({
      bundleId: meta.bundleId,
      url: downloadUrl,
      sha256: meta.sha256,
      signature: meta.signature,
      requiresNative: meta.requiresNative,
      minServerApi: meta.minServerApi,
      rolloutPercent: entry.rolloutPercent,
    }, { headers: cors });
  }
  console.log("  204");
  return new Response(null, { status: 204, headers: cors });
}

Deno.serve({
  port: MANIFEST_PORT,
  hostname: "127.0.0.1",
  cert: Deno.readTextFileSync(`${DIR}/tls/cert.pem`),
  key: Deno.readTextFileSync(`${DIR}/tls/key.pem`),
}, handle);

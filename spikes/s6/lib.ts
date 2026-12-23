// SPIKE S6 (throwaway). Shared pieces of the publisher and the manifest server.
import { S3 } from "../../tools/dev-stack/src/s3.ts";

/** Scratch directory with keys, certificates and built bundles. */
export const DIR = Deno.env.get("S6_DIR") ?? ".local/s6";
export const S3_ENDPOINT = Deno.env.get("S6_S3") ?? "https://localhost:9543";
export const MANIFEST_PORT = 9544;
export const MANIFEST_URL = `https://localhost:${MANIFEST_PORT}`;
export const BUCKET = "app-bundles";

/** What a bundle needs from the shell it runs in (05 §1.5). */
export interface RequiresNative {
  bridgeMajor: number;
  minBridgeMinor: number;
  minBuild: number;
}

/** `bundles/<id>/meta.json` in the bucket. The manifest endpoint serves it. */
export interface BundleMeta {
  bundleId: string;
  sha256: string;
  /** base64 RSASSA-PKCS1-v1_5 over SHA-256 of `bundle.zip`. */
  signature: string;
  requiresNative: RequiresNative;
  minServerApi: number;
}

/** `channels/<name>.json`. Newest first. */
export interface Channel {
  bundles: { bundleId: string; rolloutPercent: number }[];
}

export function openS3(): S3 {
  return new S3({
    endpoint: S3_ENDPOINT,
    caCert: Deno.readTextFileSync(`${DIR}/tls/rootCA.pem`),
  });
}

export async function readJson<T>(s3: S3, key: string): Promise<T | null> {
  const response = await s3.signed("GET", `/${BUCKET}/${key}`);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) throw new Error(`GET ${key}: ${response.status}`);
  return await response.json() as T;
}

export async function put(
  s3: S3,
  key: string,
  body: Uint8Array | string,
  contentType: string,
): Promise<void> {
  const response = await s3.signed("PUT", `/${BUCKET}/${key}`, {
    body,
    headers: { "content-type": contentType },
  });
  if (!response.ok) {
    throw new Error(`PUT ${key}: ${response.status} ${await response.text()}`);
  }
  await response.body?.cancel();
}

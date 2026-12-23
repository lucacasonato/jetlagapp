// Map bundle reader (02 §2.5): bytes to a validated `MapBundle`.
//
// The v1 encoding is canonical JSON, gzip (see `@jetlag/geo/format`). The
// reader accepts gzip or plain JSON bytes, checks the content hash and the
// map version id against the manifest when one is given, and validates the
// schema and the cross-column invariants.

import {
  type MapBundle,
  type MapManifest,
  parseMapBundle,
  sha256Hex,
} from "./format/index.ts";

export type BundleReadErrorCode =
  | "hash_mismatch"
  | "version_mismatch"
  | "bad_gzip"
  | "bad_json"
  | "invalid_bundle";

export class BundleReadError extends Error {
  readonly code: BundleReadErrorCode;

  constructor(code: BundleReadErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "BundleReadError";
    this.code = code;
  }
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Parse and validate bundle JSON text. */
export function parseBundleJson(text: string): MapBundle {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new BundleReadError("bad_json", "bundle is not valid JSON", e);
  }
  try {
    return parseMapBundle(json);
  } catch (e) {
    throw new BundleReadError("invalid_bundle", "bundle failed validation", e);
  }
}

/**
 * Read a bundle file as downloaded from the object store.
 *
 * With a `manifest`, the bytes must hash to the manifest's bundle entry and
 * the bundle's `mapVersionId` must match the manifest's.
 */
export async function readBundle(
  bytes: Uint8Array,
  options: { manifest?: MapManifest } = {},
): Promise<MapBundle> {
  const { manifest } = options;
  if (manifest !== undefined) {
    const entry = manifest.files.find((f) => f.role === "bundle");
    if (entry === undefined || entry.status !== "present") {
      throw new BundleReadError(
        "hash_mismatch",
        "manifest has no present bundle file",
      );
    }
    if (entry.sha256 !== await sha256Hex(bytes)) {
      throw new BundleReadError(
        "hash_mismatch",
        "bundle bytes do not match the manifest hash",
      );
    }
  }
  let raw = bytes;
  if (isGzip(bytes)) {
    try {
      raw = await gunzip(bytes);
    } catch (e) {
      throw new BundleReadError("bad_gzip", "bundle is not valid gzip", e);
    }
  }
  const bundle = parseBundleJson(new TextDecoder().decode(raw));
  if (manifest !== undefined && bundle.mapVersionId !== manifest.mapVersionId) {
    throw new BundleReadError(
      "version_mismatch",
      "bundle and manifest are for different map versions",
    );
  }
  return bundle;
}

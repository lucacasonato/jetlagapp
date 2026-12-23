import { MapVersionId, type SourceSnapshot } from "./primitives.ts";

/**
 * Canonical JSON: object keys sorted by UTF-16 code unit, no whitespace.
 * Throws on `undefined`, non-finite numbers, bigint and functions so that two
 * different values can never serialise to the same bytes.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("canonicalJson: non-finite number");
      }
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
      }
      const obj = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(obj).sort()) {
        parts.push(`${JSON.stringify(key)}:${canonicalJson(obj[key])}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`canonicalJson: unsupported ${typeof value}`);
  }
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string"
    ? new TextEncoder().encode(data)
    : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  let out = "";
  for (const b of new Uint8Array(digest)) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

/** What a map version id is derived from (02 §1.1: inputs + source snapshot + pipeline version). */
export type MapVersionIdInput = {
  /** The frozen `MapDraft`. Opaque to the format: any JSON value. */
  inputs: unknown;
  /** Includes `pipelineVersion` and `geoAlgoVersion`. */
  sourceSnapshot: SourceSnapshot;
};

const VERSION_ID_DOMAIN = "jetlag.map-version.v1\n";

export async function computeMapVersionId(
  input: MapVersionIdInput,
): Promise<MapVersionId> {
  const hex = await sha256Hex(VERSION_ID_DOMAIN + canonicalJson(input));
  return MapVersionId.parse(`mv_${hex}`);
}

/**
 * Object-store key of an immutable artifact (05 §3.5):
 * `maps/pm/{mapVersionId}/{sha256}.{ext}`.
 */
export function artifactKey(
  mapVersionId: string,
  sha256: string,
  ext: string,
): string {
  return `maps/pm/${mapVersionId}/${sha256}.${ext}`;
}

const ARTIFACT_KEY =
  /^maps\/pm\/(mv_[0-9a-f]{64})\/([0-9a-f]{64})\.([a-z0-9.]+)$/;

export function parseArtifactKey(
  key: string,
): { mapVersionId: string; sha256: string; ext: string } | null {
  const m = ARTIFACT_KEY.exec(key);
  if (!m) return null;
  return { mapVersionId: m[1]!, sha256: m[2]!, ext: m[3]! };
}

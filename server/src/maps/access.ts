// Signed URLs for the files of a map version (05 §3.5, §4.6.6). The files sit
// in the maps bucket under content-addressed keys, so a URL names one
// immutable object. Who may ask is decided by the caller (`api/maps.ts`).
import type { Clock } from "@jetlag/time";
import {
  type ManifestFile,
  type MapManifest,
  parseMapManifest,
  sha256Hex,
} from "@jetlag/geo/format";
import { type BlobStore, canPresign } from "../drivers/blob.ts";
import { MapError } from "./errors.ts";
import type { VersionRecord } from "./library.ts";

export type AccessPart = "gameData" | "basemap";

export interface AccessFile {
  id: string;
  role: Exclude<ManifestFile["role"], "geo_index">;
  layer?: string;
  part: AccessPart;
  path: string;
  sha256: string;
  bytes: number;
  url: string;
}

export interface VersionAccess {
  mapVersionId: string;
  expiresAt: Temporal.Instant;
  manifest: { path: string; sha256: string; bytes: number; url: string };
  files: AccessFile[];
  sizes: { gameDataBytes: number; basemapBytes: number };
}

const SIGNED_DAYS = 2;
const MANIFEST_CACHE = 128;

/**
 * The URLs are signed at the start of the UTC day and last until the start of
 * the day after tomorrow: between 24 and 48 hours from any moment in the day.
 * Everyone who asks on the same day gets the same URLs, so browser and HTTP
 * caches work across the members of a room.
 */
export function accessWindow(
  now: Temporal.Instant,
): { signedAt: Temporal.Instant; expiresAt: Temporal.Instant } {
  const day = now.toZonedDateTimeISO("UTC").startOfDay();
  return {
    signedAt: day.toInstant(),
    expiresAt: day.add({ days: SIGNED_DAYS }).toInstant(),
  };
}

export class MapAccessSigner {
  readonly #store: BlobStore;
  readonly #clock: Clock;
  /** Manifests never change for a version, so a read is kept. */
  readonly #manifests = new Map<
    string,
    { manifest: MapManifest; bytes: number }
  >();

  constructor(options: { store: BlobStore; clock: Clock }) {
    this.#store = options.store;
    this.#clock = options.clock;
  }

  async access(
    version: Pick<VersionRecord, "manifestPath" | "manifestSha256">,
    options: { part?: AccessPart } = {},
  ): Promise<VersionAccess> {
    const store = this.#store;
    if (!canPresign(store)) throw new MapError("server.unavailable");
    if (version.manifestPath === null || version.manifestSha256 === null) {
      throw new MapError("map.version_unusable");
    }
    const { manifest, bytes } = await this.#manifest(
      version.manifestPath,
      version.manifestSha256,
    );
    const { signedAt, expiresAt } = accessWindow(this.#clock.now());
    const expires = expiresAt.since(signedAt);
    const sign = async (path: string) =>
      (await store.presignGet(path, { expires, signedAt })).url;

    const entries: Omit<AccessFile, "url">[] = [];
    for (const f of manifest.files) {
      if (f.status !== "present" || f.role === "geo_index") continue;
      if (options.part !== undefined && f.part !== options.part) continue;
      entries.push({
        id: f.id,
        role: f.role,
        ...(f.role === "layer" ? { layer: f.layer } : {}),
        part: f.part,
        path: f.path,
        sha256: f.sha256,
        bytes: f.bytes,
      });
    }
    const [manifestUrl, ...urls] = await Promise.all([
      sign(version.manifestPath),
      ...entries.map((f) => sign(f.path)),
    ]);
    const files = entries.map((f, i) => ({ ...f, url: urls[i]! }));
    const total = (part: AccessPart) =>
      files.filter((f) => f.part === part).reduce((n, f) => n + f.bytes, 0);
    return {
      mapVersionId: manifest.mapVersionId,
      expiresAt,
      manifest: {
        path: version.manifestPath,
        sha256: version.manifestSha256,
        bytes,
        url: manifestUrl!,
      },
      files,
      sizes: {
        gameDataBytes: total("gameData"),
        basemapBytes: total("basemap"),
      },
    };
  }

  async #manifest(
    path: string,
    sha256: string,
  ): Promise<{ manifest: MapManifest; bytes: number }> {
    const known = this.#manifests.get(sha256);
    if (known !== undefined) return known;
    const blob = await this.#store.get(path);
    if (blob === null || await sha256Hex(blob.bytes) !== sha256) {
      throw new MapError("server.unavailable");
    }
    let manifest: MapManifest;
    try {
      manifest = parseMapManifest(
        JSON.parse(new TextDecoder().decode(blob.bytes)),
      );
    } catch {
      throw new MapError("server.unavailable");
    }
    const read = { manifest, bytes: blob.bytes.byteLength };
    if (this.#manifests.size >= MANIFEST_CACHE) {
      this.#manifests.delete(this.#manifests.keys().next().value!);
    }
    this.#manifests.set(sha256, read);
    return read;
  }
}

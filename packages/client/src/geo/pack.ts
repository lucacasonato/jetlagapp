// A map version read from its offline pack (05 §4.6.6, 02 §4.7).
//
// The pack holds the same files the server loads for the pinned map version:
// the bundle, the layer files, the street file and the DEM, named in the
// version's manifest and checked against its hashes. `loadMapPack` builds the
// same `GeoMap` the server builds (`buildGeoMap`), so the hider's device
// computes the same proposed answer from the same inputs.
//
// Where the files come from is the caller's: the shell's pack directory
// (`bridge.packs`), OPFS on the web, or a map in memory in tests.
import {
  buildGeoMap,
  EngineGeoPort,
  type GeoMap,
  type GeoPortContext,
  type MapExtras,
  MapFileError,
  type MapFileSource,
  readBundle,
  readMapExtras,
  type WorkerMapData,
} from "@jetlag/geo";
import {
  type MapBundle,
  type MapManifest,
  parseMapManifest,
  sha256Hex,
} from "@jetlag/geo/format";
import type { GeoPort } from "@jetlag/rules";

export type MapPackErrorCode =
  | "manifest_invalid"
  | "manifest_mismatch"
  | "file_missing"
  | "file_invalid";

/** The pack cannot be used. The caller downloads it again. */
export class MapPackError extends Error {
  readonly code: MapPackErrorCode;
  constructor(code: MapPackErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "MapPackError";
    this.code = code;
  }
}

export interface MapPackSource {
  /** The bytes of the version's `{sha256}.manifest.json`. */
  manifest: Uint8Array;
  /** The bytes stored at a manifest path, or `null` when the file is not in the pack. */
  read: MapFileSource;
  /** The manifest's SHA-256 as the room pinned it. Checked when given. */
  manifestSha256?: string;
}

/** What the geo engine on this device needs of one map version. */
export interface MapPack {
  readonly mapVersionId: string;
  /** The same structure the server's geo engine holds. */
  readonly geoMap: GeoMap;
  /** The public map data the elimination worker loads. No hider data is part of it. */
  readonly workerMap: WorkerMapData;
  /**
   * The rules `GeoPort` on this pack: the hider's proposed answers, computed
   * on the device. It is the server's port (`EngineGeoPort`), so the same
   * inputs give the same answer and trace.
   */
  geoPort(context: GeoPortContext): GeoPort;
}

/**
 * Reads and verifies a map version from its pack. Every file must hash to its
 * manifest entry (the bundle through `readBundle`, the others through
 * `readMapExtras`). Throws `MapPackError`.
 */
export async function loadMapPack(source: MapPackSource): Promise<MapPack> {
  const manifest = await readManifest(source);
  const entry = manifest.files.find((f) => f.role === "bundle");
  if (entry === undefined || entry.status !== "present") {
    throw new MapPackError("manifest_invalid", "the manifest has no bundle");
  }
  const bundleBytes = await source.read(entry.path);
  if (bundleBytes === null) {
    throw new MapPackError(
      "file_missing",
      "the bundle file is not in the pack",
    );
  }
  let bundle;
  try {
    bundle = await readBundle(bundleBytes, { manifest });
  } catch (error) {
    throw new MapPackError("file_invalid", "the bundle is unreadable", error);
  }
  // The worker reads the DEM from its file bytes, so keep them.
  let demBytes: Uint8Array | undefined;
  let extras;
  try {
    extras = await readMapExtras(manifest, async (path) => {
      const bytes = await source.read(path);
      if (
        bytes !== null &&
        manifest.files.some((f) =>
          f.status === "present" && f.path === path && f.role === "dem"
        )
      ) {
        demBytes = bytes;
      }
      return bytes;
    });
  } catch (error) {
    if (error instanceof MapFileError) {
      throw new MapPackError(
        error.code === "missing" ? "file_missing" : "file_invalid",
        `${error.fileId}: ${error.code}`,
        error,
      );
    }
    throw error;
  }
  let stored = 0;
  for (const f of manifest.files) {
    if (f.status === "present" && f.part === "gameData") stored += f.bytes;
  }
  return mapPackOf({
    bundle,
    extras,
    bundleBytes,
    ...(demBytes === undefined ? {} : { demBytes }),
    bytes: stored,
  });
}

export interface MapPackParts {
  readonly bundle: MapBundle;
  readonly extras: MapExtras;
  /** The bundle file. The worker reads it itself. Without it the parsed bundle is sent. */
  readonly bundleBytes?: Uint8Array;
  /** The DEM file, for the worker. Without it the worker has no DEM. */
  readonly demBytes?: Uint8Array;
  /** Stored size of the game data, for memory accounting. */
  readonly bytes?: number;
}

/**
 * A pack from a bundle and extras that are already read. `loadMapPack` ends
 * here, and so does the server's loader (`buildGeoMap`).
 */
export function mapPackOf(parts: MapPackParts): MapPack {
  const { bundle, extras } = parts;
  const geoMap = buildGeoMap(bundle, extras, parts.bytes ?? 0);
  return {
    mapVersionId: bundle.mapVersionId,
    geoMap,
    workerMap: {
      bundle: parts.bundleBytes ?? bundle,
      layers: extras.layers,
      ...(extras.streets === undefined ? {} : { streets: extras.streets }),
      ...(parts.demBytes === undefined ? {} : { dem: parts.demBytes }),
    },
    geoPort: (context) => new EngineGeoPort(geoMap, context),
  };
}

async function readManifest(source: MapPackSource): Promise<MapManifest> {
  if (
    source.manifestSha256 !== undefined &&
    source.manifestSha256 !== await sha256Hex(source.manifest)
  ) {
    throw new MapPackError(
      "manifest_mismatch",
      "the manifest is not the one the room pinned",
    );
  }
  try {
    return parseMapManifest(
      JSON.parse(new TextDecoder().decode(source.manifest)),
    );
  } catch (error) {
    throw new MapPackError(
      "manifest_invalid",
      "the manifest is invalid",
      error,
    );
  }
}

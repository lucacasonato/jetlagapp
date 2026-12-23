// Reads the files of a map version that the bundle does not carry (layer
// files, the street file and the DEM) into what the answer engine takes.

import type { AnswerMap, Dem } from "../answer/types.ts";
import { type MapManifest, sha256Hex } from "../format/index.ts";
import { createDem } from "./dem.ts";
import { readLayerFile, readStreetFile } from "./layers.ts";

/** What the bundle does not carry: layer geometry, the street graph and the DEM. */
export interface MapExtras {
  readonly layers: AnswerMap["layers"];
  /** Absent: the street layer is unavailable. */
  readonly streets?: NonNullable<AnswerMap["streets"]>;
  /** Absent: the elevation layer is unavailable. */
  readonly dem?: Dem;
}

export type MapFileErrorCode = "missing" | "hash_mismatch" | "unreadable";

export class MapFileError extends Error {
  readonly code: MapFileErrorCode;
  /** The manifest id of the file: `layer:coastline`, `streets`, `dem`. */
  readonly fileId: string;

  constructor(
    code: MapFileErrorCode,
    fileId: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "MapFileError";
    this.code = code;
    this.fileId = fileId;
  }
}

/** Returns the bytes stored at a manifest path, or null when there are none. */
export type MapFileSource = (path: string) => Promise<Uint8Array | null>;

/**
 * Reads every present layer file, the street file and the DEM named in the
 * manifest. Each file must hash to its manifest entry. Absent entries give an
 * absent layer. Throws `MapFileError`.
 */
export async function readMapExtras(
  manifest: MapManifest,
  source: MapFileSource,
): Promise<MapExtras> {
  const layers: {
    -readonly [K in keyof AnswerMap["layers"]]: AnswerMap["layers"][K];
  } = {};
  let streets: AnswerMap["streets"];
  let dem: Dem | undefined;
  for (const file of manifest.files) {
    if (file.status !== "present") continue;
    if (
      file.role !== "layer" && file.role !== "streets" && file.role !== "dem"
    ) {
      continue;
    }
    const bytes = await source(file.path);
    if (bytes === null) {
      throw new MapFileError("missing", file.id, `file ${file.id} is missing`);
    }
    if (file.sha256 !== await sha256Hex(bytes)) {
      throw new MapFileError(
        "hash_mismatch",
        file.id,
        `file ${file.id} does not match the manifest hash`,
      );
    }
    try {
      if (file.role === "layer") {
        layers[file.layer] = readLayerFile(bytes, file.layer);
      } else if (file.role === "streets") {
        streets = readStreetFile(bytes);
      } else {
        dem = createDem(bytes);
      }
    } catch (error) {
      throw new MapFileError(
        "unreadable",
        file.id,
        `file ${file.id} is unreadable`,
        error,
      );
    }
  }
  return {
    layers,
    ...(streets === undefined ? {} : { streets }),
    ...(dem === undefined ? {} : { dem }),
  };
}
